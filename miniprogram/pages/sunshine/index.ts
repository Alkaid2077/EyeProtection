import { getDailyMetrics, getOutdoorLogs, getProfiles, getWeatherRecommendation } from '../../services/api'
import type { Profile, RecommendationSlot, WeatherRecommendation } from '../../types/models'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { localDate } from '../../utils/date'
import { getWeatherLocation } from '../../utils/location'
import { readWeatherRecommendationCache, writeWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'

interface DisplaySlot extends RecommendationSlot {
  startLabel: string
  endLabel: string
}

interface TodayLog {
  id: number
  duration_minutes: number
  timeText: string
  metaText: string
}

function shortTime(value: string): string {
  return value && value.length >= 5 ? value.slice(0, 5) : value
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
    todayLogs: [] as TodayLog[],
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
      void this.loadTodayLogs(profile.id)
      const cached = readWeatherRecommendationCache<WeatherRecommendation>(profile.id)
      if (cached) {
        this.applyRecommendation(cached)
        return
      }
      const location = await getWeatherLocation().catch(() => null)
      let recommendation: WeatherRecommendation
      try {
        recommendation = await getWeatherRecommendation(profile.id, location || undefined)
        writeWeatherRecommendationCache(profile.id, recommendation)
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
      this.applyRecommendation(recommendation)
    } catch (error) {
      this.setData({ error: (error as Error).message, bootstrapping: false })
    }
  },
  applyRecommendation(recommendation: WeatherRecommendation) {
    const progressPercent = recommendation.daily_goal_minutes > 0 ? Math.min(recommendation.outdoor_minutes / recommendation.daily_goal_minutes * 100, 100) : 0
    const displaySlots: DisplaySlot[] = recommendation.recommended_slots.map((slot) => ({ ...slot, startLabel: this.formatTime(slot.start), endLabel: this.formatTime(slot.end) }))
    this.setData({ recommendation, progressPercent, displaySlots })
  },
  async loadTodayLogs(profileId: number) {
    try {
      const logs = await getOutdoorLogs(profileId)
      const today = localDate()
      const todayLogs: TodayLog[] = logs
        .filter((log) => log.date === today)
        .map((log) => ({
          id: log.id,
          duration_minutes: log.duration_minutes || 0,
          timeText: log.start_time && log.end_time ? `${shortTime(log.start_time)}–${shortTime(log.end_time)}` : '未填时间段',
          metaText: [log.activity_type, log.location_text].filter(Boolean).join(' · '),
        }))
      this.setData({ todayLogs })
    } catch (e) {
      console.error('today_logs_load_failed', e)
    }
  },
  switchProfile() { openProfileSwitcher('/pages/sunshine/index') },
  openRecord() { wx.switchTab({ url: '/pages/record/index' }) },
  openLeaderboard() { wx.navigateTo({ url: '/pages/leaderboard/index' }) },
  openHistory() { wx.navigateTo({ url: '/pages/outdoor-history/index' }) },
  openShareCard() { wx.navigateTo({ url: '/pages/share-card/index' }) },
  editTodayLog(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    if (id) wx.navigateTo({ url: `/pages/outdoor-history/index?edit=${id}` })
  },
  formatTime(e: any) {
    const value = String(e || '')
    return value.length >= 16 ? value.slice(11, 16) : value
  },
  onShareAppMessage() {
    return { title: '每天户外2小时，孩子眼睛更健康', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
  onShareTimeline() {
    return { title: '每天户外2小时，孩子眼睛更健康', query: '', imageUrl: '/images/share-card.jpg' }
  },
})
