import { getProfiles, getWeatherRecommendation } from '../../services/api'
import type { Profile, RecommendationSlot, WeatherRecommendation } from '../../types/models'
import { openProfileSwitcher } from '../../utils/profile-navigation'

interface DisplaySlot extends RecommendationSlot {
  startLabel: string
  endLabel: string
}

Page({
  data: {
    loading: true,
    error: '',
    profile: null as Profile | null,
    recommendation: null as WeatherRecommendation | null,
    progressPercent: 0,
    displaySlots: [] as DisplaySlot[],
  },
  onShow() { void this.load() },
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
      let location: { latitude: number; longitude: number } | undefined
      try {
        const preciseLocation = await new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
          wx.getLocation({ type: 'wgs84', success: resolve, fail: reject })
        })
        location = {
          latitude: Math.round(preciseLocation.latitude * 10) / 10,
          longitude: Math.round(preciseLocation.longitude * 10) / 10,
        }
      } catch (_) {
        location = undefined
      }
      const recommendation = await getWeatherRecommendation(profile.id, location)
      const progressPercent = recommendation.daily_goal_minutes > 0 ? Math.min(recommendation.outdoor_minutes / recommendation.daily_goal_minutes * 100, 100) : 0
      const displaySlots: DisplaySlot[] = recommendation.recommended_slots.map((slot) => ({ ...slot, startLabel: this.formatTime(slot.start), endLabel: this.formatTime(slot.end) }))
      this.setData({ profile, recommendation, progressPercent, displaySlots })
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },
  switchProfile() { openProfileSwitcher('/pages/sunshine/index') },
  openRecord() { wx.switchTab({ url: '/pages/record/index' }) },
  openExercise() { wx.navigateTo({ url: '/pages/exercise/index' }) },
  openLeaderboard() { wx.navigateTo({ url: '/pages/leaderboard/index' }) },
  openVision() { wx.navigateTo({ url: '/pages/vision/index' }) },
  formatTime(e: any) {
    const value = String(e || '')
    return value.length >= 16 ? value.slice(11, 16) : value
  },
})
