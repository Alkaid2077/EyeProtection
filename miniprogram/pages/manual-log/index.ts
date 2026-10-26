import { createOutdoorLog } from '../../services/api'
import { localDate } from '../../utils/date'
import { clearWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'

function currentTime(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

function toTime(minutes: number): string | null {
  if (minutes < 0 || minutes >= 24 * 60) return null
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

Page({
  data: { date: localDate(), isToday: true, startTime: currentTime(), endTime: currentTime(), duration: '0', location: '', useTimes: true, saving: false, error: '' },
  field(e: any) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }) },
  dateChange(e: any) {
    const date = e.detail.value
    this.setData({ date, isToday: date === localDate() })
  },
  timeChange(e: any) {
    const field = e.currentTarget.dataset.field
    const next = { startTime: this.data.startTime, endTime: this.data.endTime, [field]: e.detail.value }
    const start = toMinutes(next.startTime)
    const end = toMinutes(next.endTime)
    if (end <= start) {
      this.setData({ ...next, duration: '', error: '结束时间必须晚于开始时间' })
      return
    }
    this.setData({ ...next, duration: String(end - start), error: '' })
  },
  durationChange(e: any) {
    const raw = e.detail.value
    const duration = Number(raw)
    const update: any = { duration: raw, error: '' }
    if (!raw || !Number.isInteger(duration) || duration <= 0) { this.setData(update); return }
    if (this.data.useTimes && this.data.startTime) {
      const endTime = toTime(toMinutes(this.data.startTime) + duration)
      if (!endTime) { update.error = '按当前开始时间计算，结束时间会超过当天'; this.setData(update); return }
      update.endTime = endTime
    } else if (this.data.useTimes && this.data.endTime) {
      const startTime = toTime(toMinutes(this.data.endTime) - duration)
      if (!startTime) { update.error = '按当前结束时间计算，开始时间会早于当天'; this.setData(update); return }
      update.startTime = startTime
    }
    this.setData(update)
  },
  omitTimes() { this.setData({ useTimes: false, startTime: '', endTime: '', error: '' }) },
  restoreTimes() { const now = currentTime(); this.setData({ useTimes: true, startTime: now, endTime: now, duration: '0', error: '' }) },
  async save() {
    if (this.data.saving) return
    const profileId = Number(wx.getStorageSync('profileId'))
    if (!Number.isInteger(profileId) || profileId <= 0) { this.setData({ error: '请先创建或选择一个儿童档案。' }); return }
    const duration = Number(this.data.duration)
    if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) { this.setData({ error: '时长需为 1–1440 分钟的整数' }); return }
    if (!!this.data.startTime !== !!this.data.endTime) { this.setData({ error: '开始和结束时间需同时填写或同时留空' }); return }
    if (this.data.startTime && this.data.endTime <= this.data.startTime) { this.setData({ error: '结束时间必须晚于开始时间' }); return }
    this.setData({ saving: true, error: '' })
    try { await createOutdoorLog({ profile_id: profileId, date: this.data.date, start_time: this.data.startTime || null, end_time: this.data.endTime || null, duration_minutes: duration, location_text: this.data.location.trim() || null }); clearWeatherRecommendationCache(); wx.showToast({ title: '已记录', icon: 'success' }); setTimeout(() => wx.switchTab({ url: '/pages/record/index' }), 400) }
    catch (e) { this.setData({ error: (e as Error).message, saving: false }) }
  },
})
