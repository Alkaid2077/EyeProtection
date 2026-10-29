import { completeEyeCareTask, createOutdoorLog, deleteEyeCareLog, deleteOutdoorLog, getDailyMetrics, getEyeCareLogs, getKnowledgeCards, getOutdoorLogs, getOutdoorPlans, getProfiles, getWeatherRecommendation } from '../../services/api'
import type { EyeCareTaskKey, KnowledgeCard, Profile, RecommendationSlot, WeatherRecommendation } from '../../types/models'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { localDate } from '../../utils/date'
import { getWeatherLocation } from '../../utils/location'
import { readWeatherRecommendationCache, writeWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'
import { classifyTimeIntervalCoverage, isAutoPlanLogSource, timeIntervalsCoverRange, toMinutes } from '../../utils/outdoor-plan-auto-fill'
import { readOutdoorSession } from '../../utils/outdoor-session'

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

type TodayPlanCoverage = 'none' | 'auto_plan' | 'existing' | 'partial' | 'unknown' | 'invalid'

interface TodayPlanView {
  id: number
  label: string
  start_time: string
  end_time: string
  done: boolean
  logId: number
  logCount: number
  canToggle: boolean
  coverage: TodayPlanCoverage
  stateText: string
  actionText: string
}

const EYE_CARE_TASKS: Array<{ task_key: EyeCareTaskKey; title: string; desc: string; icon: string }> = [
  { task_key: 'outdoor_checkin', title: '户外打卡', desc: '累计户外 30 分钟', icon: '🌳' },
  { task_key: 'look_far', title: '远眺休息', desc: '用眼 20 分钟，望远 20 秒', icon: '👀' },
  { task_key: 'eye_exercise', title: '眼保健操', desc: '认真做一遍眼保健操', icon: '✋' },
  { task_key: 'reading_posture', title: '读写姿势', desc: '读写姿势端端正正', icon: '📏' },
  { task_key: 'early_sleep', title: '早睡', desc: '晚上 9 点前上床睡觉', icon: '😴' },
]

function shortTime(value: string): string {
  return value && value.length >= 5 ? value.slice(0, 5) : value
}

/** 计算固定时段的同日分钟差；跨日计划在设置页被拒绝。 */
function diffMinutes(start: string, end: string): number {
  const startMinutes = toMinutes(start)
  const endMinutes = toMinutes(end)
  return Number.isFinite(startMinutes) && Number.isFinite(endMinutes) && endMinutes > startMinutes
    ? endMinutes - startMinutes
    : 0
}

Page({
  data: {
    loading: false,
    bootstrapping: true,
    error: '',
    planError: '',
    profile: null as Profile | null,
    recommendation: null as WeatherRecommendation | null,
    progressPercent: 0,
    displaySlots: [] as DisplaySlot[],
    todayLogs: [] as TodayLog[],
    todayPlans: [] as TodayPlanView[],
    // 今日护眼轨迹
    eyeCareTasks: [] as EyeCareTaskView[],
    eyeCareDone: 0,
    eyeCareScore: 0,
    // 今日知识小卡片
    knowledgeCard: null as KnowledgeCard | null,
    savingPlanId: 0,
  },
  onShow() {
    void this.load()
  },

  async load() {
    this.setData({ error: '', planError: '' })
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
      const hasUntimedTodayLog = todayLogs.some((log) => !log.start_time || !log.end_time)
      const views: TodayPlanView[] = todayPlans.map((plan) => {
        const startTime = shortTime(plan.start_time)
        const endTime = shortTime(plan.end_time)
        const planStart = toMinutes(startTime)
        const planEnd = toMinutes(endTime)
        const validRange = Number.isFinite(planStart) && Number.isFinite(planEnd) && planEnd > planStart
        const now = new Date()
        const nowMinutes = now.getHours() * 60 + now.getMinutes()
        const matchItems = validRange ? todayLogs
          .map((log) => {
            if (!log.start_time || !log.end_time) return false
            const coverage = classifyTimeIntervalCoverage(toMinutes(log.start_time), toMinutes(log.end_time), planStart, planEnd)
            return coverage === 'none' ? false : { log, coverage }
          })
          .filter((item): item is { log: typeof todayLogs[number]; coverage: 'partial' | 'full' } => !!item)
          // Prefer a full user-created record, then a full auto-plan record,
          // and only then expose a partial conflict for manual correction.
          .sort((a, b) => {
            const rank = (item: { log: typeof todayLogs[number]; coverage: 'partial' | 'full' }) => item.coverage === 'full' ? (isAutoPlanLogSource(item.log.source) ? 1 : 0) : 2
            return rank(a) - rank(b)
          }) : []
        const overlap = matchItems[0]?.log
        const coveredByUnion = validRange && timeIntervalsCoverRange(
          matchItems.map((item) => [toMinutes(item.log.start_time as string), toMinutes(item.log.end_time as string)]),
          planStart,
          planEnd,
        )
        const canToggle = !hasUntimedTodayLog && validRange && (coveredByUnion || nowMinutes >= planEnd)
        const coverage: TodayPlanCoverage = !validRange
          ? 'invalid'
          : hasUntimedTodayLog
            ? 'unknown'
            : !matchItems.length
              ? 'none'
              : !coveredByUnion
                ? 'partial'
                : matchItems.length === 1 && isAutoPlanLogSource(matchItems[0].log.source) && matchItems[0].coverage === 'full'
                  ? 'auto_plan'
                  : 'existing'
        const done = !hasUntimedTodayLog && coveredByUnion
        const stateText = coverage === 'invalid'
          ? '时间无效 · 请编辑这个计划'
          : coverage === 'unknown'
            ? '已有未填时段记录 · 先补时间或确认'
            : coverage === 'existing'
              ? '已有记录覆盖 · 保留原记录'
              : coverage === 'partial'
                ? '已有记录部分覆盖 · 请编辑记录确认'
                : coverage === 'auto_plan'
                  ? '已按计划记录 · 可编辑'
                  : canToggle ? '计划时段 · 点击勾选保存' : '计划时段 · 结束后可勾选保存'
        return {
          id: plan.id,
          label: `${startTime} – ${endTime}`,
          start_time: startTime,
          end_time: endTime,
          done,
          logId: matchItems.length === 1 ? matchItems[0].log.id : 0,
          // Untimed records are not in matchItems, but still make a one-tap
          // auto-plan unsafe. Count a synthetic row so “查看记录” opens the
          // history page instead of falling through to plan editing.
          logCount: hasUntimedTodayLog ? matchItems.length + 1 : matchItems.length,
          canToggle,
          coverage,
          stateText,
          actionText: hasUntimedTodayLog || matchItems.length > 1 ? '查看记录' : overlap ? '改记录' : '改计划',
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
    if (!plan || this.data.savingPlanId === id || !plan.canToggle || plan.coverage === 'existing' || plan.coverage === 'partial' || plan.coverage === 'unknown' || plan.coverage === 'invalid') return
    const profileId = Number(wx.getStorageSync('profileId'))
    this.setData({ savingPlanId: id, planError: '' })
    try {
      if (plan.done && plan.logId) {
        const logs = await getOutdoorLogs(profileId)
        const covered = logs.find((log) => log.id === plan.logId)
        // A manual/timer/voice record may cover a plan, but the plan checkbox
        // must never delete that user-created record. The row is visibly
        // disabled for this state, so this is only a race-condition guard.
        if (!covered || !isAutoPlanLogSource(covered.source)) return
        await deleteOutdoorLog(plan.logId)
      } else if (!plan.done) {
        const minutes = diffMinutes(plan.start_time, plan.end_time)
        if (minutes <= 0) {
          return
        }
        await createOutdoorLog({
          profile_id: profileId,
          date: localDate(),
          start_time: plan.start_time,
          end_time: plan.end_time,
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
      this.setData({ planError: (error as Error).message || '计划保存失败，请稍后重试' })
    } finally {
      this.setData({ savingPlanId: 0 })
    }
  },

  editPlan(e: any) {
    const planId = Number(e.currentTarget.dataset.id)
    const logId = Number(e.currentTarget.dataset.logId)
    const plan = this.data.todayPlans.find((item: TodayPlanView) => item.id === planId)
    if (plan?.coverage === 'unknown' || (plan?.logCount && plan.logCount > 1)) {
      wx.navigateTo({ url: '/pages/outdoor-history/index' })
      return
    }
    if (logId && plan?.coverage !== 'invalid') {
      wx.navigateTo({ url: `/pages/outdoor-history/index?edit=${logId}` })
      return
    }
    if (planId) wx.navigateTo({ url: `/pages/outdoor-plan/index?edit=${planId}` })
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

  switchProfile() {
    if (readOutdoorSession()) {
      wx.showModal({ title: '还有一段待确认记录', content: '请先在记录页结束并确认或取消位置辅助记录，再切换儿童档案。', showCancel: false, confirmText: '知道了' })
      return
    }
    openProfileSwitcher('/pages/sunshine/index')
  },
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
