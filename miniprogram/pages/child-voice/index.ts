import { createOutdoorLog, getProfiles, parseVoiceAudio, parseVoiceText } from '../../services/api'
import type { Profile, VoiceParseResult } from '../../types/models'
import { childVoiceOutcome } from '../../utils/child-voice'
import { clearWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'
import { createSpeechRecorder } from '../../utils/speech-plugin'

type Stage = 'child' | 'handoff' | 'parent' | 'done'

Page({
  data: {
    loading: true,
    processing: false,
    recording: false,
    recorderStarting: false,
    saving: false,
    error: '',
    profile: null as Profile | null,
    stage: 'child' as Stage,
    childMessage: '今天出去玩了吗？',
    parentMessage: '',
    canConfirm: false,
    draft: null as VoiceParseResult | null,
  },
  recorder: null as any,
  pressTimer: null as any,
  recordingStartedAt: 0,
  pageVisible: false,
  touchHeld: false,
  permissionGuideOpen: false,
  recorderState: 'idle' as 'idle' | 'starting' | 'recording' | 'stopping' | 'discarding',

  onLoad() {
    this.recorder = createSpeechRecorder()
    this.recorder.onStart(() => {
      if (this.recorderState !== 'starting') return
      this.recordingStartedAt = Date.now()
      if (!this.touchHeld || !this.pageVisible) {
        this.recorderState = 'discarding'
        try { this.recorder.stop() } catch (_) { this.recorderState = 'idle' }
        return
      }
      this.recorderState = 'recording'
      this.setData({ recorderStarting: false, recording: true, childMessage: '正在听你说' })
    })
    this.recorder.onStop((result: any) => { void this.handleRecording(result) })
    this.recorder.onError(() => {
      this.recorderState = 'idle'
      this.setData({ recorderStarting: false, recording: false, processing: false })
      if (this.pageVisible) this.guideRecordPermission()
    })
  },
  onShow() { this.pageVisible = true; if (!this.data.profile) void this.load() },
  onHide() {
    this.pageVisible = false
    this.touchHeld = false
    if (this.pressTimer) { clearTimeout(this.pressTimer); this.pressTimer = null }
    if (this.recorderState === 'recording' || this.recorderState === 'starting') {
      this.recorderState = 'discarding'
      try { this.recorder.stop() } catch (_) { this.recorderState = 'idle' }
    }
    this.setData({ recorderStarting: false, recording: false })
  },
  onUnload() {
    this.pageVisible = false
    this.touchHeld = false
    if (this.pressTimer) { clearTimeout(this.pressTimer); this.pressTimer = null }
    if (this.recorderState === 'recording' || this.recorderState === 'starting' || this.recorderState === 'stopping') {
      const shouldStop = this.recorderState !== 'stopping'
      this.recorderState = 'discarding'
      if (shouldStop) { try { this.recorder.stop() } catch (_) { this.recorderState = 'idle' } }
    }
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) { wx.redirectTo({ url: '/pages/profile/create?first=1' }); return }
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selectedId) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      this.setData({ profile })
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ loading: false }) }
  },
  startVoice() {
    if (!this.pageVisible || this.recorderState !== 'idle' || this.data.processing || this.data.stage !== 'child') return
    this.setData({ error: '' })
    this.touchHeld = true
    this.recorderState = 'starting'
    this.setData({ recorderStarting: true })
    try {
      // Start immediately so a short numeric utterance is not clipped by a
      // fixed delay before the recorder receives the touch.
      this.recorder.start({ duration: 120000, format: 'mp3', sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000 })
    } catch (_) {
      this.recorderState = 'idle'
      this.setData({ recorderStarting: false, recording: false })
      this.guideRecordPermission()
    }
  },

  guideRecordPermission() {
    if (this.permissionGuideOpen) return
    wx.getSetting({
      success: (setting: any) => {
        const authorized = setting?.authSetting?.['scope.record']
        if (authorized === false) {
          this.permissionGuideOpen = true
          wx.showModal({
            title: '需要麦克风权限',
            content: '语音记录需要用到麦克风。请在设置中打开权限：微信「我」→ 设置 → 个人信息与权限 → 权限管理 → 麦克风。开启后回到这里，重新按住说话。',
            confirmText: '去开启',
            cancelText: '暂不',
            success: (modal: any) => {
              this.permissionGuideOpen = false
              if (!modal.confirm) return
              wx.openSetting({
                withSubscriptions: true,
                success: (result: any) => {
                  if (result?.authSetting?.['scope.record']) wx.showToast({ title: '权限已开启，可以重新按住说话', icon: 'none' })
                },
              })
            },
            fail: () => { this.permissionGuideOpen = false },
          })
        } else if (authorized === undefined) {
          this.permissionGuideOpen = true
          wx.authorize({
            scope: 'scope.record',
            success: () => {
              this.permissionGuideOpen = false
              wx.showToast({ title: '权限已开启，可以重新按住说话', icon: 'none' })
            },
            fail: () => {
              this.permissionGuideOpen = false
              this.guideRecordPermission()
            },
          })
        } else {
          this.setData({ error: '语音不清晰，请重新说话' })
        }
      },
      fail: () => this.setData({ error: '语音不清晰，请重新说话' }),
    })
  },

  mapVoiceError(error: any): string {
    const raw = String(error?.data?.detail || error?.data?.message || error?.message || '')
    return /次数|用完|配额|额度|达到上限|限制/.test(raw)
      ? '今天的语音次数用完啦，可以交给家长手动记录或开始计时'
      : '语音不清晰，请重新说话'
  },
  stopVoice() {
    this.touchHeld = false
    if (this.pressTimer) { clearTimeout(this.pressTimer); this.pressTimer = null }
    if (this.recorderState === 'starting') {
      // 标记丢弃并主动 stop: onStart 会因状态非 starting 直接返回, onStop 走丢弃分支复位;
      // 避免 onStart 迟迟不回调时状态卡在 starting, 导致后续录音永久被拦
      this.recorderState = 'discarding'
      this.setData({ recorderStarting: false, recording: false })
      try { this.recorder.stop() } catch (_) { this.recorderState = 'idle' }
      return
    }
    if (this.recorderState === 'recording') {
      this.recorderState = 'stopping'
      this.recorder.stop()
    }
  },
  async handleRecording(result: any) {
    if (this.recorderState === 'discarding') { this.recorderState = 'idle'; return }
    if (this.recorderState !== 'recording' && this.recorderState !== 'stopping') return
    this.recorderState = 'idle'
    if (!this.pageVisible) return
    const profileId = this.data.profile?.id
    if (!profileId || (!result?.tempFilePath && !result?.transcript)) { this.setData({ recording: false, childMessage: '今天出去玩了吗？', error: '没有获得录音内容，请再试一次。' }); return }
    const duration = Number(result.duration) > 0 ? Number(result.duration) / 1000 : (Date.now() - this.recordingStartedAt) / 1000
    if (duration < 0.6) {
      this.setData({ recorderStarting: false, recording: false, childMessage: '今天出去玩了吗？', error: '刚才说得太短啦，请按住说完“60分钟”再松开。' })
      return
    }
    this.setData({ recording: false, processing: true, childMessage: '正在整理你说的话', error: '' })
    try {
      const response = result.transcript
        ? await parseVoiceText(profileId, result.transcript)
        : await parseVoiceAudio(result.tempFilePath, profileId, duration)
      const outcome = childVoiceOutcome(response)
      if (!this.pageVisible) return
      this.setData({ stage: 'handoff', ...outcome })
    } catch (error) {
      if (this.pageVisible) this.setData({ childMessage: '今天出去玩了吗？', error: this.mapVoiceError(error) })
    } finally { if (this.pageVisible) this.setData({ processing: false }) }
  },
  handToParent() { this.setData({ stage: 'parent', error: '' }) },
  tryAgain() { this.setData({ stage: 'child', childMessage: '今天出去玩了吗？', parentMessage: '', canConfirm: false, draft: null, error: '' }) },
  async save() {
    const profile = this.data.profile
    const draft = this.data.draft
    if (!profile || !draft || !this.data.canConfirm || !draft.date || !draft.duration_minutes || this.data.saving) return
    this.setData({ saving: true, error: '' })
    try {
      await createOutdoorLog({
        profile_id: profile.id,
        date: draft.date,
        start_time: draft.start_time,
        end_time: draft.end_time,
        duration_minutes: Number(draft.duration_minutes),
        location_text: null,
        activity_type: null,
        source: 'voice',
      })
      clearWeatherRecommendationCache()
      this.setData({ stage: 'done', childMessage: '记录好啦，可以把手机放下了。' })
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ saving: false }) }
  },
  cancel() { wx.navigateBack() },
  openParentRecord() { wx.switchTab({ url: '/pages/record/index' }) },
})
