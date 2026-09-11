import { getDailyMetrics, getProfiles } from '../../services/api'
import { localDate } from '../../utils/date'
import { readTimerState } from '../../utils/timer'

Page({
  data: { loading: true, profile: null as any, metrics: null as any, status: '', error: '', timerState: null as any },
  onShow() { void this.load() },
  async load() {
    this.setData({ loading: true, error: '', timerState: readTimerState() })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) { wx.redirectTo({ url: '/pages/profile/create?first=1' }); return }
      const selected = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selected) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      const metrics = await getDailyMetrics(profile.id, localDate())
      const status = metrics.goal_met ? `今天已完成 ${metrics.outdoor_minutes} 分钟户外活动时间` : `今天还差 ${metrics.remaining_minutes} 分钟户外活动时间`
      this.setData({ profile, metrics, status })
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ loading: false }) }
  },
  openProfiles() { wx.switchTab({ url: '/pages/profile/index' }) },
  openManual() { wx.navigateTo({ url: '/pages/manual-log/index' }) },
  openTimer() { wx.navigateTo({ url: '/pages/timer/index' }) },
})
