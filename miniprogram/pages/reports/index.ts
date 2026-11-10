import { downloadReportAudio, getOutdoorLogs, getPeriodReport, getProfiles } from '../../services/api'
import type { OutdoorLog, PeriodReport, Profile, ReportPeriod } from '../../types/models'
import { localDate } from '../../utils/date'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { formatReportPeriodLabel, isCurrentReportPeriod, shiftReportTarget } from '../../utils/report-period'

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
    trendPoints: [] as { date: string; minutes: number; future?: boolean }[],
    weeklyTrendPoints: [] as { date: string; minutes: number; future?: boolean }[],
    timeDistribution: [] as { hour: string; minutes: number; height: number }[],
    weekTargetDate: localDate(),
    monthTargetDate: localDate(),
    periodLabel: '',
    canGoNext: false,
    changingPeriod: false,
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
      const today = localDate()
      this.setData({
        profile,
        weekly: null,
        monthly: null,
        activeReport: null,
        comparisonText: '',
        weekTargetDate: today,
        monthTargetDate: today,
      })
      await this.fetchReport(this.data.activeTab, profile.id, today)
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  async selectTab(event: any) {
    const tab = event.currentTarget.dataset.tab as ReportTab
    this.destroyAudio()
    const profile = this.data.profile as Profile | null
    if (!profile) return
    const targetDate = tab === 'week' ? this.data.weekTargetDate : this.data.monthTargetDate
    this.setData({ activeTab: tab, loading: true, error: '' })
    try {
      await this.fetchReport(tab, profile.id, targetDate)
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  redrawActiveCanvas(tab: ReportTab) {
    // canvas 内容不会随页面 tab 缓存自动保留；切回已加载 tab 后重新绘制。
    // 放到下一轮渲染，确保对应 canvas 已从 wx:if 重新挂载。
    setTimeout(() => {
      if (tab === 'week' && this.data.weeklyTrendPoints.length >= 2) void this.drawWeeklyTrend()
      if (tab === 'month' && this.data.trendPoints.length > 1) void this.drawTrend()
    }, 0)
  },

  async fetchReport(tab: ReportTab, profileId: number, targetDate: string) {
    const report = await getPeriodReport(profileId, tab, targetDate)
    const key = tab === 'week' ? 'weekly' : 'monthly'
    // 大数字卡片只展示整数分钟: 后端日均/工作日/周末均值保留两位小数, 直接显示会出现 17.29 这类碎值
    const normalized: PeriodReport = {
      ...report,
      daily_average_minutes: Math.round(report.daily_average_minutes),
      weekday_average_minutes: Math.round(report.weekday_average_minutes),
      weekend_average_minutes: Math.round(report.weekend_average_minutes),
    }
    const current = isCurrentReportPeriod(tab, targetDate, localDate())
    this.setData({
      [key]: normalized,
      activeReport: normalized,
      comparisonText: comparisonText(normalized, tab),
      periodLabel: formatReportPeriodLabel(tab, normalized.start_date, normalized.end_date, current),
      canGoNext: !current,
    })

    if (tab === 'week') {
      await this.loadWeeklyTrend(profileId, normalized.start_date, normalized.end_date)
    } else if (tab === 'month') {
      await this.loadMonthlyDetail(profileId, normalized.start_date, normalized.end_date)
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
        // 今天之后的日期标记为 future, 折线不向未来下坠到 0
        trendPoints: days.map((d) => ({ date: d.date.slice(5), minutes: d.minutes, future: d.date > localDate() })),
      }, () => this.drawTrend())

      await this.loadTimeDistribution(logs, y, m)
    } catch (e) {
      console.error('heatmap_load_failed', e)
    }
  },

  async loadWeeklyTrend(profileId: number, startDate: string, endDate: string) {
    try {
      const logs = await getOutdoorLogs(profileId)
      const [year, month, day] = startDate.split('-').map(Number)
      const weekStart = new Date(year, month - 1, day)
      const currentPeriod = isCurrentReportPeriod('week', startDate, localDate())
      const rangeEndStr = currentPeriod && localDate() < endDate ? localDate() : endDate

      const byDate: Record<string, number> = {}
      logs.forEach((log) => {
        if (log.date >= startDate && log.date <= rangeEndStr) {
          byDate[log.date] = (byDate[log.date] || 0) + (log.duration_minutes || 0)
        }
      })

      const points: { date: string; minutes: number; future: boolean }[] = []
      for (let i = 0; i < 7; i++) {
        const d = new Date(weekStart)
        d.setDate(weekStart.getDate() + i)
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        // 今天之后的日期标记为 future: 折线不向未来日期下坠到 0, 避免周中误读为"当天没出门"
        points.push({ date: dateStr.slice(5), minutes: byDate[dateStr] || 0, future: dateStr > rangeEndStr })
      }

      this.setData({ weeklyTrendPoints: points }, () => this.drawWeeklyTrend())
    } catch (e) {
      console.error('weekly_trend_load_failed', e)
    }
  },

  async changePeriod(event: any) {
    if (this.data.changingPeriod) return
    const direction = Number(event.currentTarget.dataset.direction) as -1 | 1
    if (direction === 1 && !this.data.canGoNext) return
    const profile = this.data.profile as Profile | null
    if (!profile) return
    const tab = this.data.activeTab
    const key = tab === 'week' ? 'weekTargetDate' : 'monthTargetDate'
    const previousTarget = this.data[key]
    const nextTarget = shiftReportTarget(tab, previousTarget, direction, localDate())
    this.destroyAudio()
    this.setData({ changingPeriod: true, error: '', [key]: nextTarget })
    try {
      await this.fetchReport(tab, profile.id, nextTarget)
    } catch (error) {
      this.setData({ [key]: previousTarget })
      wx.showToast({ title: (error as Error).message || '该周期读取失败，请重试', icon: 'none' })
    } finally {
      this.setData({ changingPeriod: false })
    }
  },

  async loadTimeDistribution(logs: OutdoorLog[], year: number, month: number) {
    const buckets = new Array(17).fill(0)
    const monthStr = String(month).padStart(2, '0')
    const startDate = `${year}-${monthStr}-01`
    const endDate = `${year}-${monthStr}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`

    logs.forEach((log) => {
      if (log.date < startDate || log.date > endDate) return
      if (!log.start_time || !log.end_time) return

      const [startH, startM] = log.start_time.split(':').map(Number)
      const [endH, endM] = log.end_time.split(':').map(Number)
      const startMinutes = startH * 60 + startM
      const endMinutes = endH * 60 + endM
      if (endMinutes <= startMinutes) return
      const total = log.duration_minutes || (endMinutes - startMinutes)
      const span = endMinutes - startMinutes

      // 按真实起止时刻与每个整点小时(06:00–23:00)的重叠比例分摊时长,
      // 旧实现把整段时长均匀摊到 17 个抽象槽位, 与实际时段几乎无关, 柱状图基本为空
      for (let i = 0; i < 17; i++) {
        const slotStart = 6 * 60 + i * 60
        const slotEnd = slotStart + 60
        const overlap = Math.max(0, Math.min(endMinutes, slotEnd) - Math.max(startMinutes, slotStart))
        if (overlap > 0) buckets[i] += (overlap / span) * total
      }
    })

    const totalMinutes = buckets.reduce((sum, value) => sum + value, 0)
    // 当月所有记录都没有起止时间时, 不渲染空柱状图, 避免一排 4rpx 矮条误导
    if (totalMinutes <= 0) {
      this.setData({ timeDistribution: [] })
      return
    }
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
    const points: { date: string; minutes: number; future?: boolean }[] = this.data.weeklyTrendPoints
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

    // 只画到今天为止的点, 未来日期不连线下坠到 0, 避免周中误读为"后面几天没出门"
    const visible = points.map((p, i) => ({ p, i })).filter((item) => !item.p.future)
    if (visible.length >= 2) {
      ctx.beginPath()
      visible.forEach((item, idx) => { idx === 0 ? ctx.moveTo(x(item.i), y(item.p.minutes)) : ctx.lineTo(x(item.i), y(item.p.minutes)) })
      ctx.lineTo(x(visible[visible.length - 1].i), y(0))
      ctx.lineTo(x(visible[0].i), y(0))
      ctx.closePath()
      ctx.setFillStyle('rgba(143,191,159,0.15)')
      ctx.fill()

      ctx.beginPath()
      ctx.setStrokeStyle('#8FBF9F')
      ctx.setLineWidth(2)
      visible.forEach((item, idx) => { idx === 0 ? ctx.moveTo(x(item.i), y(item.p.minutes)) : ctx.lineTo(x(item.i), y(item.p.minutes)) })
      ctx.stroke()
    }

    points.forEach((p, i) => {
      if (!p.future && p.minutes > 0) {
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
    const points: { date: string; minutes: number; future?: boolean }[] = this.data.trendPoints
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

    // 只画到今天为止的点, 未来日期不连线下坠到 0
    const visible = points.map((p, i) => ({ p, i })).filter((item) => !item.p.future)
    if (visible.length >= 2) {
      ctx.beginPath()
      visible.forEach((item, idx) => { idx === 0 ? ctx.moveTo(x(item.i), y(item.p.minutes)) : ctx.lineTo(x(item.i), y(item.p.minutes)) })
      ctx.lineTo(x(visible[visible.length - 1].i), y(0))
      ctx.lineTo(x(visible[0].i), y(0))
      ctx.closePath()
      ctx.setFillStyle('rgba(143,191,159,0.15)')
      ctx.fill()

      ctx.beginPath()
      ctx.setStrokeStyle('#8FBF9F')
      ctx.setLineWidth(2)
      visible.forEach((item, idx) => { idx === 0 ? ctx.moveTo(x(item.i), y(item.p.minutes)) : ctx.lineTo(x(item.i), y(item.p.minutes)) })
      ctx.stroke()
    }

    points.forEach((p, i) => {
      if (!p.future && p.minutes > 0) {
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
      const targetDate = tab === 'week' ? this.data.weekTargetDate : this.data.monthTargetDate
      const filePath = await downloadReportAudio(profile.id, tab, targetDate)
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
