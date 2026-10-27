import { completeEyeCareTask, createOutdoorLog, deleteEyeCareLog, deleteOutdoorLog, getDailyMetrics, getEyeCareLogs, getKnowledgeCards, getOutdoorLogs, getOutdoorPlans, getProfiles, getWeatherRecommendation } from '../../services/api'
import type { EyeCareTaskKey, KnowledgeCard, Profile, RecommendationSlot, WeatherRecommendation } from '../../types/models'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { localDate } from '../../utils/date'
import { getWeatherLocation } from '../../utils/location'
import { readWeatherRecommendationCache, writeWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'
import { applySessionSample, clearOutdoorSession, readOutdoorSession, writeOutdoorSession } from '../../utils/outdoor-session'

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

interface EyeCareTaskView {
  task_key: EyeCareTaskKey
  title: string
  desc: string
  icon: string
  checked: boolean
  logId: number
}

interface TodayPlanView {
  id: number
  label: string
  done: boolean
  logId: number
}

const AUTO_OUTDOOR_CONFIRMED_KEY = 'autoOutdoorConfirmed'

const EYE_CARE_TASKS: Array<{ task_key: EyeCareTaskKey; title: string; desc: string; icon: string }> = [
  { task_key: 'outdoor_checkin', title: '户外打卡', desc: '累计户外 30 分钟', icon: '🌳' },
  { task_key: 'look_far', title: '远眺休息', desc: '用眼 20 分钟，望远 20 秒', icon: '👀' },
  { task_key: 'eye_exercise', title: '眼保健操', desc: '认真做一遍眼保健操', icon: '✋' },
  { task_key: 'reading_posture', title: '读写姿势', desc: '读写姿势端端正正', icon: '📏' },
  { task_key: 'early_sleep', title: '早睡', desc: '晚上 9 点前上床睡觉', icon: '😴' },
]

const SAMPLE_INTERVAL_MS = 5 * 60 * 1000

function shortTime(value: string): string {
  return value && value.length >= 5 ? value.slice(0, 5) : value
}

/** 计算起止时间差(分钟), 结束早于开始按跨天处理 */
function diffMinutes(start: string, end: string): number {
  const [sh, sm] = start.split(':').map(Number)
  const [eh, em] = end.split(':').map(Number)
  if ([sh, sm, eh, em].some((n) => !Number.isFinite(n))) return 0
  let diff = (eh * 60 + em) - (sh * 60 + sm)
  if (diff < 0) diff += 24 * 60
  return diff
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
    todayPlans: [] as TodayPlanView[],
    // 外出模式
    outdoorActive: false,
    outdoorMinutes: 0,
    outdoorStatus: '',
    // 今日护眼轨迹
    eyeCareTasks: [] as EyeCareTaskView[],
    eyeCareDone: 0,
    eyeCareScore: 0,
    // 今日知识小卡片
    knowledgeCard: null as KnowledgeCard | null,
  },
  sampleTimer: null as any,

  onShow() {
    this.restoreOutdoorSession()
    void this.load()
    void this.autoResumeOutdoor()
  },
  onHide() { this.stopSampleTimer() },
  onUnload() { this.stopSampleTimer() },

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
      void this.loadTodayPlans(profile.id)
      void this.loadEyeCare(profile.id)
      void this.loadKnowledge()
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

  // ===== 今日计划（固定户外时段联动） =====
  async loadTodayPlans(profileId: number) {
    try {
      const plans = await getOutdoorPlans(profileId)
      const enabled = plans.filter((plan) => plan.enabled)
      if (!enabled.length) {
        this.setData({ todayPlans: [] })
        return
      }
      const day = new Date().getDay() // 0=周日
      const group = day === 0 || day === 6 ? 'weekend' : 'weekday'
      const todayPlans = enabled.filter((plan) => plan.weekday_group === group)
      if (!todayPlans.length) {
        this.setData({ todayPlans: [] })
        return
      }
      const today = localDate()
      const logs = await getOutdoorLogs(profileId)
      const todayLogs = logs.filter((log) => log.date === today)
      const views: TodayPlanView[] = todayPlans.map((plan) => {
        const overlap = todayLogs.find((log) => log.start_time && log.start_time.slice(0, 5) === plan.start_time.slice(0, 5))
        return {
          id: plan.id,
          label: `${plan.start_time.slice(0, 5)} – ${plan.end_time.slice(0, 5)}`,
          done: !!overlap,
          logId: overlap?.id || 0,
        }
      })
      this.setData({ todayPlans: views })
    } catch (e) {
      console.error('today_plans_load_failed', e)
    }
  },

  async togglePlan(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    const plan = this.data.todayPlans.find((p: TodayPlanView) => p.id === id)
    if (!plan) return
    const profileId = Number(wx.getStorageSync('profileId'))
    try {
      if (plan.done && plan.logId) {
        await deleteOutdoorLog(plan.logId)
      } else if (!plan.done) {
        const [start, end] = plan.label.split(' – ')
        const minutes = diffMinutes(start, end)
        if (minutes <= 0) {
          wx.showToast({ title: '时段无效，请到设置中检查', icon: 'none' })
          return
        }
        await createOutdoorLog({
          profile_id: profileId,
          date: localDate(),
          start_time: start,
          end_time: end,
          duration_minutes: minutes,
          location_text: '固定时段',
          activity_type: null,
          source: 'auto_plan',
        })
      }
      await this.loadTodayPlans(profileId)
      await this.loadTodayLogs(profileId)
      void this.load()
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '操作失败，请重试', icon: 'none' })
    }
  },

  // ===== 今日护眼轨迹 =====
  async loadEyeCare(profileId: number) {
    try {
      const logs = await getEyeCareLogs(profileId, localDate())
      const done = new Set(logs.map((log) => log.task_key))
      const eyeCareTasks: EyeCareTaskView[] = EYE_CARE_TASKS.map((task: typeof EYE_CARE_TASKS[number]) => ({
        ...task,
        checked: done.has(task.task_key),
        logId: logs.find((log) => log.task_key === task.task_key)?.id || 0,
      }))
      const eyeCareDone = eyeCareTasks.filter((task) => task.checked).length
      this.setData({ eyeCareTasks, eyeCareDone, eyeCareScore: Math.round((eyeCareDone / EYE_CARE_TASKS.length) * 100) })
    } catch (e) {
      console.error('eye_care_load_failed', e)
    }
  },

  async toggleEyeCare(e: any) {
    const taskKey = e.currentTarget.dataset.key as EyeCareTaskKey
    const current = this.data.eyeCareTasks.find((task: EyeCareTaskView) => task.task_key === taskKey)
    if (!current) return
    const profileId = Number(wx.getStorageSync('profileId'))
    try {
      if (current.checked) {
        await deleteEyeCareLog(current.logId)
      } else {
        await completeEyeCareTask(profileId, localDate(), taskKey)
      }
      await this.loadEyeCare(profileId)
    } catch (error) {
      wx.showToast({ title: (error as Error).message || '操作失败，请重试', icon: 'none' })
    }
  },

  // ===== 今日知识小卡片 =====
  async loadKnowledge() {
    try {
      const cards = await getKnowledgeCards()
      const readyCards = cards.filter((card) => card.ready && card.audio_url)
      // 未有审核文本/音频时只在知识页显示“待审核”状态，不把占位卡片伪装成今日知识。
      if (!readyCards.length) {
        this.setData({ knowledgeCard: null })
        return
      }
      const now = new Date()
      const yearStart = new Date(now.getFullYear(), 0, 1)
      const dayOfYear = Math.floor((now.getTime() - yearStart.getTime()) / 86400000)
      this.setData({ knowledgeCard: readyCards[dayOfYear % readyCards.length] })
    } catch (e) {
      console.error('knowledge_load_failed', e)
    }
  },
  openKnowledge() { wx.navigateTo({ url: '/pages/knowledge/index' }) },

  // ===== 外出模式 =====
  restoreOutdoorSession() {
    const session = readOutdoorSession()
    if (!session) {
      this.setData({ outdoorActive: false, outdoorMinutes: 0, outdoorStatus: '' })
      return
    }
    this.setData({ outdoorActive: true, outdoorMinutes: session.accumulatedMinutes, outdoorStatus: session.phase === 'returning' ? '已回到起点附近' : '户外进行中' })
    this.startSampleTimer()
  },

  // 自动户外记录: 有返回状态的会话 → 自动结算; 无会话 → 已授权时自动开始
  async autoResumeOutdoor() {
    const session = readOutdoorSession()
    if (session && session.phase === 'returning') {
      await this.settleSession(session, false, true)
      return
    }
    await this.tryAutoStartOutdoor()
  },

  async tryAutoStartOutdoor() {
    if (readOutdoorSession()) return
    const profileId = Number(wx.getStorageSync('profileId'))
    if (!Number.isInteger(profileId) || profileId <= 0) return
    if (!wx.getStorageSync(AUTO_OUTDOOR_CONFIRMED_KEY)) {
      const ok = await new Promise<boolean>((resolve) => {
        wx.showModal({
          title: '开启自动户外记录？',
          content: '授权后，进入小程序将根据位置变化自动累计户外时间，回到起点附近自动保存；坐标只存本机不上传。可随时手动结束。',
          confirmText: '开启',
          cancelText: '暂不',
          success: (r: any) => resolve(!!r.confirm),
          fail: () => resolve(false),
        })
      })
      if (!ok) return
      wx.setStorageSync(AUTO_OUTDOOR_CONFIRMED_KEY, '1')
    }
    wx.getLocation({
      type: 'wgs84',
      success: (loc: any) => {
        if (readOutdoorSession()) return
        writeOutdoorSession({
          phase: 'outdoor',
          profileId,
          startedAt: Date.now(),
          startLat: Number(loc.latitude),
          startLng: Number(loc.longitude),
          lastLat: Number(loc.latitude),
          lastLng: Number(loc.longitude),
          accumulatedMinutes: 0,
          lastSampleAt: Date.now(),
          returningSince: null,
        })
        this.setData({ outdoorActive: true, outdoorMinutes: 0, outdoorStatus: '户外进行中' })
        this.startSampleTimer()
      },
      fail: () => undefined,
    })
  },

  startOutdoor() {
    wx.getLocation({
      type: 'wgs84',
      success: (loc: any) => {
        const profileId = Number(wx.getStorageSync('profileId'))
        if (!Number.isInteger(profileId) || profileId <= 0) {
          wx.showToast({ title: '请先创建或选择儿童档案', icon: 'none' })
          return
        }
        writeOutdoorSession({
          phase: 'outdoor',
          profileId,
          startedAt: Date.now(),
          startLat: Number(loc.latitude),
          startLng: Number(loc.longitude),
          lastLat: Number(loc.latitude),
          lastLng: Number(loc.longitude),
          accumulatedMinutes: 0,
          lastSampleAt: Date.now(),
          returningSince: null,
        })
        this.bindLocationStream()
        this.setData({ outdoorActive: true, outdoorMinutes: 0, outdoorStatus: '户外进行中' })
        wx.showToast({ title: '外出模式已开启', icon: 'success' })
      },
      fail: (err: any) => {
        const msg = String(err?.errMsg || '')
        if (msg.includes('auth deny') || msg.includes('authorize')) {
          wx.showModal({
            title: '需要定位权限',
            content: '外出计时需要定位权限。请先在设置中打开位置权限，回到本页后重新点击“开启外出”；计时不会在未点击前自动开始。',
            confirmText: '去设置',
            success: (r: any) => { if (r.confirm) wx.openSetting() },
          })
        } else {
          wx.showToast({ title: '定位不可用，仍可手动记录', icon: 'none' })
        }
      },
    })
  },

  bindLocationStream() {
    // 后台持续定位接口(wx.startLocationUpdate / wx.onLocationChange)需微信后台申请权限,
    // 个人主体小程序无法开通, 统一使用 wx.getLocation 每 5 分钟采样一次轮询,
    // 功能不变且可正常提交审核。
    this.startSampleTimer()
  },

  startSampleTimer() {
    this.stopSampleTimer()
    this.sampleTimer = setInterval(() => {
      wx.getLocation({
        type: 'wgs84',
        success: (loc: any) => this.onLocationSample(loc),
        fail: () => undefined,
      })
    }, SAMPLE_INTERVAL_MS)
  },

  stopSampleTimer() {
    if (this.sampleTimer) { clearInterval(this.sampleTimer); this.sampleTimer = null }
  },

  onLocationSample(loc: any) {
    const session = readOutdoorSession()
    if (!session) return
    const next = applySessionSample(session, Number(loc.latitude), Number(loc.longitude))
    writeOutdoorSession(next)
    this.setData({
      outdoorMinutes: next.accumulatedMinutes,
      outdoorStatus: next.phase === 'returning' ? '已回到起点附近' : '户外进行中',
    })
  },

  endOutdoor() {
    const session = readOutdoorSession()
    if (!session) return
    wx.showModal({
      title: '结束外出并记录？',
      content: `本次户外约 ${session.accumulatedMinutes} 分钟，结束后写入今日记录。`,
      confirmText: '结束并记录',
      success: async (r: any) => {
        if (!r.confirm) return
        await this.settleSession(session, false)
      },
    })
  },

  cancelOutdoor() {
    const session = readOutdoorSession()
    if (!session) return
    wx.showModal({
      title: '取消外出模式？',
      content: '本次计时不写入记录。',
      confirmText: '取消计时',
      success: async (r: any) => {
        if (!r.confirm) return
        await this.settleSession(session, true)
      },
    })
  },

  async settleSession(session: any, cancel: boolean, silent = false) {
    this.stopLocationStream()
    if (!cancel && session.accumulatedMinutes > 0) {
      try {
        // 采样累计分钟与墙钟起止时间不一定相等, 后端要求"起止时间差=时长",
        // 因此外出模式只上报累计分钟、不带起止时间, 避免 422 校验失败。
        await createOutdoorLog({
          profile_id: session.profileId,
          date: localDate(),
          start_time: null,
          end_time: null,
          duration_minutes: session.accumulatedMinutes,
          location_text: '外出模式',
          activity_type: null,
          source: 'location',
        })
        clearOutdoorSession()
        this.setData({ outdoorActive: false, outdoorMinutes: 0, outdoorStatus: '' })
        wx.showToast({ title: '已记录户外时间', icon: 'success' })
        await this.load()
      } catch (error) {
        // 失败时保留本地会话与进行态, 用户可再次"结束并记录", 不丢分钟数
        wx.showToast({ title: (error as Error).message || '记录失败，请重试', icon: 'none' })
      }
      return
    }
    if (!cancel && !silent) {
      // 修复: 累计 0 分钟时不再静默清空, 明确提示用户
      wx.showToast({ title: '本次计时不足 1 分钟，未写入记录', icon: 'none' })
    }
    clearOutdoorSession()
    this.setData({ outdoorActive: false, outdoorMinutes: 0, outdoorStatus: '' })
  },

  stopLocationStream() {
    this.stopSampleTimer()
    try { if (typeof wx.stopLocationUpdate === 'function') wx.stopLocationUpdate() } catch (_) { /* 忽略 */ }
    try { if (typeof wx.offLocationChange === 'function') wx.offLocationChange() } catch (_) { /* 忽略 */ }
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
