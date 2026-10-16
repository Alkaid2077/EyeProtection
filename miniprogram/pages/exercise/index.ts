import { completeExercise, createExercisePlan, deleteExercisePlan, getExerciseContent, getExerciseLogs, getExercisePlans, getProfiles, updateExercisePlan } from '../../services/api'
import type { ExerciseContent, ExerciseLog, ExercisePlan, Profile } from '../../types/models'
import { localDate } from '../../utils/date'
import { canStartExercise, exerciseIndexAtElapsed, totalExerciseDuration } from '../../utils/exercise'
import { openProfileSwitcher } from '../../utils/profile-navigation'

type Mode = 'learn' | 'practice'
type AudioState = 'ready' | 'playing' | 'paused' | 'unavailable'
interface DisplayPlan extends ExercisePlan { dayLabel: string; timeLabel: string }

const WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日']
Page({
  data: {
    loading: true,
    saving: false,
    error: '',
    profile: null as Profile | null,
    mode: 'learn' as Mode,
    content: [] as ExerciseContent[],
    contentReady: false,
    currentIndex: 0,
    current: null as ExerciseContent | null,
    audioState: 'unavailable' as AudioState,
    paused: false,
    elapsedSeconds: 0,
    timerLabel: '00:00',
    practiceCompleted: false,
    logs: [] as ExerciseLog[],
    plans: [] as DisplayPlan[],
    weekdayLabels: WEEKDAYS,
    planWeekday: 0,
    planTime: '17:00',
  },
  timer: null as any,
  audio: null as any,
  pageVisible: false,

  onShow() { this.pageVisible = true; if (!this.data.profile) void this.load() },
  onHide() {
    this.pageVisible = false
    if (this.data.mode === 'practice' && !this.data.practiceCompleted) {
      this.stopTimer()
      if (this.audio) this.audio.pause()
      this.setData({ paused: true, audioState: this.data.audioState === 'playing' ? 'paused' : this.data.audioState })
    }
  },
  onUnload() { this.pageVisible = false; this.stopTimer(); if (this.audio) this.audio.destroy() },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) { wx.redirectTo({ url: '/pages/profile/create?first=1' }); return }
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selectedId) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      const [content, plans, logs] = await Promise.all([getExerciseContent(), getExercisePlans(profile.id), getExerciseLogs(profile.id, localDate())])
      const contentReady = canStartExercise(content)
      this.setData({ profile, content, contentReady, plans: this.displayPlans(plans), logs, currentIndex: 0, current: content[0] || null, audioState: content[0]?.audio_url ? 'ready' : 'unavailable' })
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ loading: false }) }
  },

  displayPlans(plans: ExercisePlan[]): DisplayPlan[] {
    return plans.map((plan) => ({ ...plan, dayLabel: WEEKDAYS[plan.weekday] || '未设置', timeLabel: String(plan.planned_time).slice(0, 5) }))
  },
  switchProfile() { openProfileSwitcher('/pages/exercise/index') },
  setMode(event: any) {
    const mode = event.currentTarget.dataset.mode as Mode
    if (mode === 'learn') { this.stopTimer(); if (this.audio) this.audio.stop() }
    this.setData({ mode, error: '', paused: false, practiceCompleted: false })
  },
  showSection(index: number) {
    const content = this.data.content
    if (!content.length) return
    const safeIndex = Math.max(0, Math.min(index, content.length - 1))
    const current = content[safeIndex]
    if (this.audio) this.audio.stop()
    this.setData({ currentIndex: safeIndex, current, audioState: current.audio_url ? 'ready' : 'unavailable' })
  },
  previous() { this.showSection(this.data.currentIndex - 1) },
  next() { this.showSection(this.data.currentIndex + 1) },

  playAudio() {
    const current = this.data.current
    if (!current?.audio_url) {
      this.setData({ audioState: 'unavailable' })
      wx.showToast({ title: '审核音频尚未配置', icon: 'none' })
      return
    }
    if (!this.audio) {
      this.audio = wx.createInnerAudioContext()
      this.audio.onEnded(() => this.setData({ audioState: 'ready' }))
      this.audio.onError(() => { this.setData({ audioState: 'unavailable' }); wx.showToast({ title: '音频暂时不可用', icon: 'none' }) })
    }
    this.audio.src = current.audio_url
    this.audio.play()
    this.setData({ audioState: 'playing' })
  },
  pauseReplay() {
    if (this.data.mode === 'practice') { this.togglePause(); return }
    if (!this.audio || this.data.audioState !== 'playing') { this.playAudio(); return }
    this.audio.pause()
    this.setData({ audioState: 'paused' })
  },

  startPractice() {
    if (!this.data.content.length) return
    if (!this.data.contentReady) { this.setData({ error: '固定审核内容尚未配置，暂不能开始跟练。' }); return }
    this.stopTimer()
    const total = this.totalDuration()
    this.setData({ mode: 'practice', paused: false, practiceCompleted: false, elapsedSeconds: 0, timerLabel: this.formatSeconds(total), currentIndex: 0, current: this.data.content[0], audioState: this.data.content[0].audio_url ? 'ready' : 'unavailable', error: '' }, () => {
      if (!this.pageVisible) { this.setData({ paused: true }); return }
      this.playPracticeAudio(this.data.content[0])
      this.startTimer()
    })
  },
  totalDuration() { return totalExerciseDuration(this.data.content) },
  indexAtElapsed(elapsed: number) { return exerciseIndexAtElapsed(this.data.content, elapsed) },
  startTimer() { if (this.pageVisible && !this.timer) this.timer = setInterval(() => this.tick(), 1000) },
  stopTimer() { if (this.timer) { clearInterval(this.timer); this.timer = null } },
  togglePause() {
    if (this.data.practiceCompleted) return
    if (this.data.paused) { this.setData({ paused: false }); this.playPracticeAudio(this.data.current); this.startTimer() }
    else { this.stopTimer(); if (this.audio) this.audio.pause(); this.setData({ paused: true, audioState: this.data.audioState === 'playing' ? 'paused' : this.data.audioState }) }
  },
  tick() {
    const nextElapsed = this.data.elapsedSeconds + 1
    const content = this.data.content
    const total = this.totalDuration()
    if (nextElapsed >= total) { this.stopTimer(); if (this.audio) this.audio.stop(); this.setData({ elapsedSeconds: total, timerLabel: '00:00', currentIndex: content.length - 1, current: content[content.length - 1], practiceCompleted: true, paused: false, audioState: content[content.length - 1].audio_url ? 'ready' : 'unavailable' }); void this.saveCompletion(); return }
    const index = this.indexAtElapsed(nextElapsed)
    if (index !== this.data.currentIndex) this.playPracticeAudio(content[index])
    this.setData({ elapsedSeconds: nextElapsed, timerLabel: this.formatSeconds(total - nextElapsed), currentIndex: index, current: content[index] })
  },
  formatSeconds(value: number) { const minutes = Math.floor(value / 60).toString().padStart(2, '0'); const seconds = (value % 60).toString().padStart(2, '0'); return `${minutes}:${seconds}` },
  playPracticeAudio(item: ExerciseContent | null) {
    if (!item?.ready || !item.audio_url) { this.setData({ audioState: 'unavailable' }); return }
    if (!this.audio) {
      this.audio = wx.createInnerAudioContext()
      this.audio.onError(() => { this.setData({ audioState: 'unavailable' }); wx.showToast({ title: '音频暂时不可用，按固定节拍继续', icon: 'none' }) })
      this.audio.onEnded(() => this.setData({ audioState: 'ready' }))
    }
    this.audio.stop()
    this.audio.src = item.audio_url
    this.audio.play()
    this.setData({ audioState: 'playing' })
  },
  replayAudio() {
    if (this.data.mode === 'practice') { this.playPracticeAudio(this.data.current); return }
    this.playAudio()
  },
  async saveCompletion() {
    if (!this.data.practiceCompleted || !this.data.profile) return
    try {
      const version = this.data.content[0]?.content_version || 'review-required-v1'
      const log = await completeExercise({ profile_id: this.data.profile.id, date: localDate(), planned_time: null, content_version: version })
      this.setData({ logs: [log, ...this.data.logs] })
      wx.showToast({ title: '跟练完成，已记录', icon: 'success' })
    } catch (error) { this.setData({ error: (error as Error).message }) }
  },

  planWeekdayChange(event: any) { this.setData({ planWeekday: Number(event.detail.value) }) },
  planTimeChange(event: any) { this.setData({ planTime: event.detail.value }) },
  async addPlan() {
    const profileId = this.data.profile?.id
    if (!profileId || this.data.saving) return
    this.setData({ saving: true, error: '' })
    try {
      const plan = await createExercisePlan(profileId, { weekday: this.data.planWeekday, planned_time: this.data.planTime, enabled: true })
      this.setData({ plans: this.displayPlans([...this.data.plans, plan]) })
      wx.showToast({ title: '计划已保存', icon: 'success' })
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ saving: false }) }
  },
  async togglePlan(event: any) {
    const id = Number(event.currentTarget.dataset.id)
    const plan = this.data.plans.find((item: DisplayPlan) => item.id === id)
    if (!plan) return
    try { const updated = await updateExercisePlan(id, { enabled: !plan.enabled }); this.setData({ plans: this.displayPlans(this.data.plans.map((item: DisplayPlan) => item.id === id ? updated : item)) }) }
    catch (error) { this.setData({ error: (error as Error).message }) }
  },
  removePlan(event: any) {
    const id = Number(event.currentTarget.dataset.id)
    wx.showModal({ title: '删除这个计划？', content: '删除后不会影响已经完成的记录。', confirmText: '删除', confirmColor: '#9D3F35', success: async (result: any) => {
      if (!result.confirm) return
      try { await deleteExercisePlan(id); this.setData({ plans: this.data.plans.filter((item: DisplayPlan) => item.id !== id) }); wx.showToast({ title: '已删除', icon: 'success' }) }
      catch (error) { this.setData({ error: (error as Error).message }) }
    } })
  },
})
