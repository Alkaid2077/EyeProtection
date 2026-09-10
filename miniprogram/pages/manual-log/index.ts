import { createOutdoorLog } from '../../services/api'
import { localDate } from '../../utils/date'
Page({
  data: { date: localDate(), startTime: '', endTime: '', duration: '', location: '', saving: false, error: '' },
  field(e: any) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }) },
  async save() {
    const duration = Number(this.data.duration)
    if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) { this.setData({ error: '时长需为 1–1440 分钟的整数' }); return }
    if (!!this.data.startTime !== !!this.data.endTime) { this.setData({ error: '开始和结束时间需同时填写或同时留空' }); return }
    if (this.data.startTime && this.data.endTime <= this.data.startTime) { this.setData({ error: '结束时间必须晚于开始时间' }); return }
    this.setData({ saving: true, error: '' })
    try { await createOutdoorLog({ profile_id: Number(wx.getStorageSync('profileId')), date: this.data.date, start_time: this.data.startTime || null, end_time: this.data.endTime || null, duration_minutes: duration, location_text: this.data.location.trim() || null }); wx.showToast({ title: '已记录', icon: 'success' }); setTimeout(() => wx.switchTab({ url: '/pages/record/index' }), 400) }
    catch (e) { this.setData({ error: (e as Error).message, saving: false }) }
  },
})

