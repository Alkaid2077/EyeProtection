import { downloadReportAudio, getOutdoorLogs, getPeriodReport, getProfiles } from '../../services/api'
import type { OutdoorLog, PeriodReport, Profile, ReportPeriod } from '../../types/models'
import { localDate } from '../../utils/date'
import { openProfileSwitcher } from '../../utils/profile-navigation'

type ReportTab = ReportPeriod

function comparisonText(report: PeriodReport, tab: ReportPeriod): string {
  const change = tab === 'week' ? report.change_vs_last_week : report.change_vs_last_month
  const previousLabel = tab === 'week' ? '上周' : '上月'
  if (change === null) return tab === 'week'
    ? '上周暂无记录，本周是第一个完整记录周'
    : '上月暂无记录，本月是第一个完整记录月'
  if (change > 0) return `比${previousLabel}增加 ${Math.round(change * 100)}%`
  if (change < 0) return `比${previousLabel}减少 ${Math.abs(Math.round(change * 100))}%`
  return `与${previousLabel}基本持平`
}

type HeatmapDay = { date: string; day: number; minutes: number; hours: string; level: string }

function buildHeatmap(logs: OutdoorLog[], year: number, month: number) {
  const byDate: Record<string, number> = {}
  logs.forEach((log) => {
    byDate[log.date] = (byDate[log.date] || 0) + (log.duration_minutes || 0)
  })
  const firstDay = new Date(year, month - 1, 1)
  const daysInMonth = new Date(year, month, 0).getDate()
  // 周一作为一周第一列：周日=0 → 0，周一=1 → 1，… 周六=6 → 6
  const blanks = (firstDay.getDay() + 6) % 7
  const days: HeatmapDay[] = []
  for (let d = 1; d <= daysInMonth; d++) {
    const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`
    const minutes = byDate[dateStr] || 0
    let level = 'lv0'
    if (minutes >= 120) level = 'lv3'
    else if (minutes >= 60) level = 'lv2'
    else if (minutes > 0) level = 'lv1'
    days.push({
      date: dateStr,
      day: d,
      minutes,
      hours: minutes > 0 ? (minutes / 60).toFixed(1) + 'h' : '',
      level,
    })
  }
  return { days, blanks }
}

Page({
  data: {
    loading: true,
    error: '',
    profile: null as Profile | null,
    activeTab: 'week' as ReportTab,
    weekly: null as PeriodReport | null,
    monthly: null as PeriodReport | null,
    activeReport: null as PeriodReport | null,
    comparisonText: '',
    audioState: 'idle' as 'idle' | 'loading' | 'playing' | 'paused' | 'unavailable',
    heatmapDays: [] as HeatmapDay[],
    heatmapBlanks: [] as number[],
    heatmapYear: 0,
    heatmapMonth: 0,
    trendPoints: [] as { date: string; minutes: number }[],
    weeklyTrendPoints: [] as { date: string; minutes: number }[],
    timeDistribution: [] as { hour: string; minutes: number; height: number }[],
  },
  audio: null as any,

  onShow() { this.destroyAudio(); void this.load() },
  onHide() { if (this.audio && this.data.audioState === 'playing') { this.audio.pause(); this.setData({ audioState: 'paused' }) } },
  onUnload() { this.destroyAudio() },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) {
        wx.redirectTo({ url: '/pages/profile/create?first=1' })
        return
      }
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selectedId) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      this.setData({ profile, weekly: null, monthly: null, activeReport: null, comparisonText: '' })
      await this.fetchReport(this.data.activeTab, profile.id, localDate())
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  async selectTab(event: any) {
    const tab = event.currentTarget.dataset.tab as ReportTab
    this.destroyAudio()
    const cached = this.data[tab === 'week' ? 'weekly' : 'monthly']
    if (cached) {
      this.setData({
        activeTab: tab,
        activeReport: cached,
        comparisonText: comparisonText(cached, tab),
      })
      return
    }
    const profile = this.data.profile as Profile | null
    if (!profile) return
    this.setData({ activeTab: tab, loading: true, error: '' })
    try {
      await this.fetchReport(tab, profile.id, localDate())
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  async fetchReport(tab: ReportTab, profileId: number, targetDate: string) {
    const report = await getPeriodReport(profileId, tab, targetDate)
    const key = tab === 'week' ? 'weekly' : 'monthly'
    this.setData({ [key]: report, activeReport: report, comparisonText: comparisonText(report, tab) })

    if (tab === 'week') {
      await this.loadWeeklyTrend(profileId)
    } else if (tab === 'month') {
      await this.loadMonthlyDetail(profileId, report.start_date, report.end_date)
    }
  },

  async loadMonthlyDetail(profileId: number, startDate: string, endDate: string) {
    try {
      const logs = await getOutdoorLogs(profileId)
      const [y, m] = startDate.split('-').map(Number)
      const { days, blanks } = buildHeatmap(logs, y, m)
      this.setData({
        heatmapDays: days,
        heatmapBlanks: Array(blanks).fill(0),
        heatmapYear: y,
        heatmapMonth: m,
        trendPoints: days.map((d) => ({ date: d.date.slice(5), minutes: d.minutes })),
      }, () => this.drawTrend())

      await this.loadTimeDistribution(logs, y, m)
    } catch (e) {
      console.error('heatmap_load_failed', e)
    }
  },

  async loadWeeklyTrend(profileId: number) {
    try {
      const logs = await getOutdoorLogs(profileId)
      const today = new Date()
      // 周一为一周起点: getDay() 周日=0、周一=1 … 周六=6;
      // (getDay()+6)%7 把周日映射成 6(回退6天到上周一), 其余日映射成 getDay()-1。
      // 手算验证:
      //   2026-10-25 周日 → (0+6)%7=6 → 起点 10-19(周一), 区间 10-19~10-25(本周日)
      //   2026-10-26 周一 → (1+6)%7=0 → 起点 10-26(周一), 区间 10-26~11-01(本周日)
      const weekStart = new Date(today)
      weekStart.setDate(today.getDate() - ((today.getDay() + 6) % 7))
      weekStart.setHours(0, 0, 0, 0)
      const weekEnd = new Date(weekStart)
      weekEnd.setDate(weekStart.getDate() + 6)
      // 区间终点取本周日与今天的较早者: 今天是周中时不纳入未来日期, 周日当天也不会把起点推到下周一
      const rangeEnd = today.getTime() < weekEnd.getTime() ? today : weekEnd
      // 用零填充 ISO 日期串比较, 避开 new Date('YYYY-MM-DD') 的 UTC/本地时区解析差
      const toDateStr = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const weekStartStr = toDateStr(weekStart)
      const rangeEndStr = toDateStr(rangeEnd)

      const byDate: Record<string, number> = {}
      logs.forEach((log) => {
        if (log.date >= weekStartStr && log.date <= rangeEndStr) {
          byDate[log.date] = (byDate[log.date] || 0) + (log.duration_minutes || 0)
        }
      })

      const points: { date: string; minutes: number }[] = []
      for (let i = 0; i < 7; i++) {
        const d = new Date(weekStart)
        d.setDate(weekStart.getDate() + i)
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        points.push({ date: dateStr.slice(5), minutes: byDate[dateStr] || 0 })
      }

      this.setData({ weeklyTrendPoints: points }, () => this.drawWeeklyTrend())
    } catch (e) {
      console.error('weekly_trend_load_failed', e)
    }
  },

  async loadTimeDistribution(logs: OutdoorLog[], year: number, month: number) {
    const buckets = new Array(17).fill(0)
    const startDate = `${year}-${String(month).padStart(2, '0')}-01`
    const endDate = `${year}-${String(month).padStart(2, '0')}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`

    logs.forEach((log) => {
      if (log.date < startDate || log.date > endDate) return
      if (!log.start_time || !log.end_time) return

      const [startH, startM] = log.start_time.split(':').map(Number)
      const [endH, endM] = log.end_time.split(':').map(Number)
      const startMinutes = startH * 60 + startM
      const endMinutes = endH * 60 + endM
      const duration = log.duration_minutes || (endMinutes - startMinutes)

      let current = startMinutes
      const remaining = endMinutes - current
      const minutesPerSlot = remaining / 17

      for (let i = 0; i < 17; i++) {
        const slotStart = 6 * 60 + i * 60
        const slotEnd = slotStart + 60
        if (current < slotEnd && (current + minutesPerSlot) > slotStart) {
          const overlapStart = Math.max(current, slotStart)
          const overlapEnd = Math.min(current + minutesPerSlot, slotEnd)
          const overlap = Math.max(0, overlapEnd - overlapStart)
          buckets[i] += (overlap / minutesPerSlot) * duration
        }
        current += minutesPerSlot
      }
    })

    const maxMinutes = Math.max(...buckets, 1)
    const distribution = buckets.map((minutes, i) => ({
      hour: String(6 + i),
      minutes: Math.round(minutes),
      height: Math.max(4, (minutes / maxMinutes) * 200),
    }))

    this.setData({ timeDistribution: distribution })
  },

  queryCanvasSize(canvasId: string): Promise<{ width: number; height: number }> {
    return new Promise((resolve) => {
      wx.createSelectorQuery().in(this).select(`#${canvasId}`).boundingClientRect((rect: any) => {
        const width = rect && rect.width > 0 ? rect.width : 320
        const height = rect && rect.height > 0 ? rect.height : 180
        resolve({ width, height })
      }).exec()
    })
  },

  async drawWeeklyTrend() {
    const points: { date: string; minutes: number }[] = this.data.weeklyTrendPoints
    if (points.length < 2) return
    const { width: W, height: H } = await this.queryCanvasSize('weekly-trend')
    const ctx = wx.createCanvasContext('weekly-trend', this)
    const padL = 30, padR = 10, padT = 20, padB = 26
    ctx.clearRect(0, 0, W, H)
    const maxMin = Math.max(...points.map((p) => p.minutes), 120)
    const x = (i: number) => padL + (i * (W - padL - padR)) / (points.length - 1)
    const y = (v: number) => padT + (H - padT - padB) - (v / maxMin) * (H - padT - padB)

    ctx.setStrokeStyle('#f0ede5')
    ctx.setLineWidth(1)
    ctx.setFontSize(9)
    ctx.setFillStyle('#aaa')
    ctx.setTextAlign('left')
    for (let i = 0; i <= 3; i++) {
      const v = (maxMin / 3) * i
      const py = y(v)
      ctx.fillText(Math.round(v) + '分', 2, py + 3)
      ctx.beginPath()
      ctx.moveTo(padL, py)
      ctx.lineTo(W - padR, py)
      ctx.stroke()
    }

    ctx.beginPath()
    points.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p.minutes)) : ctx.lineTo(x(i), y(p.minutes)) })
    ctx.lineTo(x(points.length - 1), y(0))
    ctx.lineTo(x(0), y(0))
    ctx.closePath()
    ctx.setFillStyle('rgba(143,191,159,0.15)')
    ctx.fill()

    ctx.beginPath()
    ctx.setStrokeStyle('#8FBF9F')
    ctx.setLineWidth(2)
    points.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p.minutes)) : ctx.lineTo(x(i), y(p.minutes)) })
    ctx.stroke()

    points.forEach((p, i) => {
      if (p.minutes > 0) {
        ctx.beginPath()
        ctx.setFillStyle('#8FBF9F')
        ctx.arc(x(i), y(p.minutes), 2.5, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.setFontSize(9)
      ctx.setFillStyle('#666')
      // 最后一个标签右对齐到右内边距: 居中时右半会被画布裁掉(如 11-01 只剩 11-0)
      const isLast = i === points.length - 1
      ctx.setTextAlign(isLast ? 'right' : 'center')
      ctx.fillText(p.date, isLast ? W - padR : x(i), H - 8)
    })
    ctx.draw()
  },

  async drawTrend() {
    const points: { date: string; minutes: number }[] = this.data.trendPoints
    if (points.length < 2) return
    const { width: W, height: H } = await this.queryCanvasSize('monthly-trend')
    const ctx = wx.createCanvasContext('monthly-trend', this)
    const padL = 30, padR = 10, padT = 20, padB = 26
    ctx.clearRect(0, 0, W, H)
    const maxMin = Math.max(...points.map((p) => p.minutes), 120)
    const x = (i: number) => padL + (i * (W - padL - padR)) / (points.length - 1)
    const y = (v: number) => padT + (H - padT - padB) - (v / maxMin) * (H - padT - padB)

    ctx.setStrokeStyle('#f0ede5')
    ctx.setLineWidth(1)
    ctx.setFontSize(9)
    ctx.setFillStyle('#aaa')
    ctx.setTextAlign('left')
    for (let i = 0; i <= 3; i++) {
      const v = (maxMin / 3) * i
      const py = y(v)
      ctx.fillText(Math.round(v) + '分', 2, py + 3)
      ctx.beginPath()
      ctx.moveTo(padL, py)
      ctx.lineTo(W - padR, py)
      ctx.stroke()
    }

    ctx.beginPath()
    points.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p.minutes)) : ctx.lineTo(x(i), y(p.minutes)) })
    ctx.lineTo(x(points.length - 1), y(0))
    ctx.lineTo(x(0), y(0))
    ctx.closePath()
    ctx.setFillStyle('rgba(143,191,159,0.15)')
    ctx.fill()

    ctx.beginPath()
    ctx.setStrokeStyle('#8FBF9F')
    ctx.setLineWidth(2)
    points.forEach((p, i) => { i === 0 ? ctx.moveTo(x(i), y(p.minutes)) : ctx.lineTo(x(i), y(p.minutes)) })
    ctx.stroke()

    points.forEach((p, i) => {
      if (p.minutes > 0) {
        ctx.beginPath()
        ctx.setFillStyle('#8FBF9F')
        ctx.arc(x(i), y(p.minutes), 2.5, 0, Math.PI * 2)
        ctx.fill()
      }
      // 每隔 3 天标一个日期（1、4、7、10…），保证月末也可见且不拥挤
      if (i % 3 === 0 || i === points.length - 1) {
        ctx.setFontSize(9)
        ctx.setFillStyle('#666')
        // 月末最后一个标签右对齐到右内边距, 避免被画布右边缘裁掉
        const isLast = i === points.length - 1
        ctx.setTextAlign(isLast ? 'right' : 'center')
        ctx.fillText(p.date.slice(3), isLast ? W - padR : x(i), H - 8)
      }
    })
    ctx.draw()
  },

  openShareCard() { wx.navigateTo({ url: '/pages/share-card/index' }) },
  destroyAudio() {
    if (this.audio) { this.audio.destroy(); this.audio = null }
    this.setData({ audioState: 'idle' })
  },
  attachAndPlay(filePath: string) {
    this.destroyAudio()
    this.audio = wx.createInnerAudioContext()
    this.audio.onPlay(() => this.setData({ audioState: 'playing' }))
    this.audio.onPause(() => this.setData({ audioState: 'paused' }))
    this.audio.onEnded(() => this.setData({ audioState: 'idle' }))
    this.audio.onError((err: any) => {
      console.error('audio_playback_error', err)
      this.setData({ audioState: 'unavailable' })
      wx.showToast({ title: '语音播放失败，请检查手机音量', icon: 'none' })
    })
    this.audio.src = filePath
    this.audio.play()
  },
  async toggleReportAudio() {
    const profile = this.data.profile
    const tab = this.data.activeTab
    if (!profile || this.data.audioState === 'loading') return
    if (this.audio && this.data.audioState === 'playing') { this.audio.pause(); this.setData({ audioState: 'paused' }); return }
    if (this.audio && this.data.audioState === 'paused') { this.audio.play(); this.setData({ audioState: 'playing' }); return }
    this.setData({ audioState: 'loading' })
    try {
      const filePath = await downloadReportAudio(profile.id, tab, localDate())
      this.attachAndPlay(filePath)
    } catch (error) {
      const message = (error as Error).message || '语音服务暂时不可用'
      console.error('audio_download_failed', { profileId: profile.id, tab, error: message })
      this.setData({ audioState: 'unavailable' })
      wx.showToast({ title: message, icon: 'none', duration: 3000 })
    }
  },
  switchProfile() { openProfileSwitcher('/pages/reports/index') },
  onShareAppMessage() {
    return { title: '本周户外报告出炉，看看娃达标了没', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
  onShareTimeline() {
    return { title: '本周户外报告出炉，看看娃达标了没', query: '', imageUrl: '/images/share-card.jpg' }
  },
})
