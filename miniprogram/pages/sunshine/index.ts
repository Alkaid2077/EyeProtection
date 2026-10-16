import { getDailyMetrics, getProfiles, getWeatherRecommendation } from '../../services/api'
import type { Profile, RecommendationSlot, WeatherRecommendation } from '../../types/models'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { localDate } from '../../utils/date'
import { getWeatherLocation } from '../../utils/location'

interface DisplaySlot extends RecommendationSlot {
  startLabel: string
  endLabel: string
}

Page({
  data: {
    loading: false,
    bootstrapping: true,
    error: '',
    profile: null as Profile | null,
    recommendation: null as WeatherRecommendation | null,
    progressPercent: 0,
    displaySlots: [] as DisplaySlot[],
  },
  onShow() { void this.load() },
  async load() {
    this.setData({ error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) {
        wx.redirectTo({ url: '/pages/profile/create?first=1' })
        return
      }
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selectedId) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      this.setData({ profile, bootstrapping: false })
      const location = await getWeatherLocation().catch(() => null)
      let recommendation: WeatherRecommendation
      try {
        recommendation = await getWeatherRecommendation(profile.id, location)
      } catch (_) {
        const metrics = await getDailyMetrics(profile.id, localDate())
        recommendation = {
          profile_id: profile.id,
          date: localDate(),
          current_time: new Date().toISOString(),
          outdoor_minutes: metrics.outdoor_minutes,
          daily_goal_minutes: metrics.daily_goal_minutes,
          remaining_minutes: metrics.remaining_minutes,
          checkin_earned: metrics.outdoor_minutes >= 30,
          location_available: !!location,
          weather_available: false,
          current_weather: null,
          recommended_slots: [],
          message: metrics.goal_met ? '今日户外目标已完成。天气建议暂时不可用，户外记录仍可正常使用。' : '天气建议暂时不可用，户外记录仍可正常使用。',
        }
      }
      const progressPercent = recommendation.daily_goal_minutes > 0 ? Math.min(recommendation.outdoor_minutes / recommendation.daily_goal_minutes * 100, 100) : 0
      const displaySlots: DisplaySlot[] = recommendation.recommended_slots.map((slot) => ({ ...slot, startLabel: this.formatTime(slot.start), endLabel: this.formatTime(slot.end) }))
      this.setData({ recommendation, progressPercent, displaySlots })
    } catch (error) {
      this.setData({ error: (error as Error).message, bootstrapping: false })
    }
  },
  switchProfile() { openProfileSwitcher('/pages/sunshine/index') },
  openRecord() { wx.switchTab({ url: '/pages/record/index' }) },
  openLeaderboard() { wx.navigateTo({ url: '/pages/leaderboard/index' }) },
  openVision() { wx.navigateTo({ url: '/pages/vision/index' }) },
  formatTime(e: any) {
    const value = String(e || '')
    return value.length >= 16 ? value.slice(11, 16) : value
  },
  onShareAppMessage() {
    return { title: '户眼侠 - 遛娃必备！每天户外2小时，孩子眼睛更健康', path: '/pages/record/index' }
  },
  onShareTimeline() {
    return { title: '户眼侠 - 遛娃必备！每天户外2小时，孩子眼睛更健康', query: '' }
  },
})
