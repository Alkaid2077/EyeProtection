import { createOutdoorLog } from '../../services/api'
import type { TimerState } from '../../types/models'
import { clearWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'
import {
  TIMER_WARNING_MINUTES,
  buildTimerState,
  clearTimerState,
  formatElapsed,
  localDateAt,
  localTimeAt,
  readTimerState,
  saveTimerState,
} from '../../utils/timer'

type PagePhase = 'idle' | 'running' | 'confirm'
let ticker: ReturnType<typeof setInterval> | null = null

function elapsedSeconds(startedAt: number): number {
  return Math.max(Math.floor((Date.now() - startedAt) / 1000), 0)
}

function clockMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

function clockTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

Page({
  data: {
    phase: 'idle' as PagePhase,
    elapsed: '00:00:00',
    date: '',
    startTime: '',
    endTime: '',
    duration: '0',
    location: '',
    useTimes: true,
    warning: '',
    error: '',
    saving: false,
  },
  onLoad() { this.restore() },
  onShow() { if (this.data.phase === 'running') this.startTicker() },
  onHide() { this.stopTicker() },
  onUnload() { this.stopTicker() },
  restore() {
    const state = readTimerState()
    if (!state) {
      this.setData({ phase: 'idle', error: '' })
      return
    }
    if (state.phase === 'running') {
      this.setData({
        phase: 'running',
        elapsed: formatElapsed(elapsedSeconds(state.startedAt)),
        date: localDateAt(state.startedAt),
        startTime: localTimeAt(state.startedAt),
        error: '',
      })
      this.startTicker()
      return
    }
    const useTimes = !state.crossedMidnight && !!state.startTime && !!state.endTime
    this.setData({
      phase: 'confirm',
      date: state.date,
      startTime: useTimes ? state.startTime : '',
      endTime: useTimes ? state.endTime : '',
      duration: String(state.durationMinutes),
      location: state.locationText || '',
      useTimes,
      warning: this.warningFor(state),
      error: '',
    })
  },
  warningFor(state: TimerState): string {
    const messages: string[] = []
    if (state.crossedMidnight) messages.push('计时跨过了午夜，起止时间已省略。请确认日期和时长。')
    if (state.durationMinutes >= TIMER_WARNING_MINUTES) messages.push('这段计时超过 12 小时，可能忘记结束，请确认或修改时长。')
    return messages.join(' ')
  },
  startTicker() {
    if (ticker !== null) return
    ticker = setInterval(() => {
      const state = readTimerState()
      if (!state || state.phase !== 'running') {
        this.stopTicker()
        return
      }
      this.setData({ elapsed: formatElapsed(elapsedSeconds(state.startedAt)) })
    }, 1000)
  },
  stopTicker() {
    if (ticker !== null) {
      clearInterval(ticker)
      ticker = null
    }
  },
  start() {
    if (readTimerState()) {
      this.setData({ error: '已有一段户外计时，请先结束、确认或取消。' })
      return
    }
    const profileId = Number(wx.getStorageSync('profileId'))
    if (!Number.isInteger(profileId) || profileId <= 0) {
      this.setData({ error: '请先创建或选择一个儿童档案。' })
      return
    }
    const startedAt = Date.now()
    const state: TimerState = {
      phase: 'running',
      profileId,
      startedAt,
      date: localDateAt(startedAt),
      startTime: localTimeAt(startedAt),
      endTime: null,
      durationMinutes: 0,
      locationText: '',
    }
    saveTimerState(state)
    this.setData({ phase: 'running', elapsed: '00:00:00', date: state.date, startTime: state.startTime, error: '' })
    this.startTicker()
  },
  stop() {
    const current = readTimerState()
    if (!current || current.phase !== 'running') {
      this.setData({ error: '当前没有正在进行的户外计时。' })
      return
    }
    const state = buildTimerState(current.profileId, current.startedAt, Date.now())
    saveTimerState(state)
    this.stopTicker()
    const useTimes = !state.crossedMidnight
    this.setData({
      phase: 'confirm',
      date: state.date,
      startTime: useTimes ? state.startTime : '',
      endTime: useTimes ? state.endTime : '',
      duration: String(state.durationMinutes),
      location: '',
      useTimes,
      warning: this.warningFor(state),
      error: state.durationMinutes <= 0 ? '计时不足 1 分钟，请修改时长后再保存。' : '',
    })
  },
  cancel() {
    if (this.data.phase === 'idle') return
    clearTimerState()
    this.stopTicker()
    this.setData({
      phase: 'idle',
      elapsed: '00:00:00',
      date: '',
      startTime: '',
      endTime: '',
      duration: '0',
      location: '',
      useTimes: true,
      warning: '',
      error: '',
      saving: false,
    })
  },
  dateChange(e: any) { this.updateDraft({ date: e.detail.value }) },
  timeChange(e: any) { this.updateDraft({ [e.currentTarget.dataset.field]: e.detail.value }) },
  durationChange(e: any) {
    const raw = e.detail.value
    const duration = Number(raw)
    if (!this.data.useTimes || !this.data.startTime || !Number.isInteger(duration) || duration <= 0) {
      this.updateDraft({ duration: raw })
      return
    }
    const endMinutes = clockMinutes(this.data.startTime) + duration
    if (endMinutes >= 24 * 60) {
      this.updateDraft({ duration: raw, startTime: '', endTime: '', useTimes: false })
      this.setData({ warning: '修改后的时长会跨过午夜，已省略具体起止时间。' })
      return
    }
    this.updateDraft({ duration: raw, endTime: clockTime(endMinutes) })
  },
  locationChange(e: any) { this.updateDraft({ location: e.detail.value }) },
  omitTimes() { this.updateDraft({ startTime: '', endTime: '', useTimes: false }) },
  restoreTimes() {
    const state = readTimerState()
    if (!state || state.phase !== 'confirm') return
    const startTime = localTimeAt(state.startedAt)
    const endMinutes = clockMinutes(startTime) + (Number(this.data.duration) || 0)
    if (endMinutes >= 24 * 60) {
      this.setData({ error: '当前时长跨过午夜，无法恢复同日的起止时间。' })
      return
    }
    this.updateDraft({ startTime, endTime: clockTime(endMinutes), useTimes: true })
  },
  updateDraft(changes: Record<string, string | boolean>) {
    const next: any = {
      date: this.data.date,
      startTime: this.data.startTime,
      endTime: this.data.endTime,
      duration: this.data.duration,
      location: this.data.location,
      useTimes: this.data.useTimes,
      ...changes,
      error: '',
    }
    if (next.useTimes && next.startTime && next.endTime) {
      const start = clockMinutes(next.startTime)
      const end = clockMinutes(next.endTime)
      if (end <= start) next.error = '本阶段不支持跨日时间，请调整结束时间或省略起止时间。'
      else if (!Object.prototype.hasOwnProperty.call(changes, 'duration')) next.duration = String(end - start)
    }
    this.setData(next)
    const state = readTimerState()
    if (state && state.phase === 'confirm') {
      saveTimerState({
        ...state,
        date: next.date,
        startTime: next.useTimes ? next.startTime : '',
        endTime: next.useTimes ? next.endTime || null : null,
        durationMinutes: Number(next.duration) || 0,
        locationText: next.location.trim(),
        crossedMidnight: !next.useTimes ? state.crossedMidnight : false,
      })
    }
  },
  async save() {
    if (this.data.saving) return
    const state = readTimerState()
    if (!state || state.phase !== 'confirm') {
      this.setData({ error: '请先结束一段户外计时。' })
      return
    }
    const duration = Number(this.data.duration)
    if (!Number.isInteger(duration) || duration <= 0 || duration > 1440) {
      this.setData({ error: '时长需为 1–1440 分钟的整数' })
      return
    }
    const startTime = this.data.useTimes ? this.data.startTime : ''
    const endTime = this.data.useTimes ? this.data.endTime : ''
    if (!!startTime !== !!endTime) {
      this.setData({ error: '开始和结束时间需同时填写或同时留空' })
      return
    }
    if (startTime && endTime) {
      const difference = clockMinutes(endTime) - clockMinutes(startTime)
      if (difference <= 0) {
        this.setData({ error: '本阶段不支持跨日时间，请调整结束时间或省略起止时间。' })
        return
      }
      if (difference !== duration) {
        this.setData({ error: '时长必须与开始和结束时间一致' })
        return
      }
    }
    this.setData({ saving: true, error: '' })
    try {
      await createOutdoorLog({
        profile_id: state.profileId,
        date: this.data.date,
        start_time: startTime || null,
        end_time: endTime || null,
        duration_minutes: duration,
        location_text: this.data.location.trim() || null,
        source: 'timer',
      })
      clearWeatherRecommendationCache()
      clearTimerState()
      wx.showToast({ title: '户外时间已保存', icon: 'success' })
      setTimeout(() => wx.switchTab({ url: '/pages/record/index' }), 400)
    } catch (error) {
      this.setData({ saving: false, error: (error as Error).message })
    }
  },
})
