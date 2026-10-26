import { createOutdoorLog, getAIQuota, getDailyMetrics, getProfiles, getWeatherRecommendation, parseVoiceAudio, parseVoiceText } from '../../services/api'
import type { AIQuota, VoiceParseResponse, VoiceParseResult } from '../../types/models'
import { localDate } from '../../utils/date'
import { readTimerState } from '../../utils/timer'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { getWeatherLocation } from '../../utils/location'
import { clearWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'
import { createSpeechRecorder } from '../../utils/speech-plugin'

type WeatherIcon = '' | 'sunny' | 'cloudy' | 'rainy' | 'snowy' | 'stormy' | 'foggy'

function weatherIconFor(condition: string): WeatherIcon {
  if (!condition) return ''
  if (condition.includes('雷')) return 'stormy'
  if (condition.includes('雪') || condition.includes('冰雹')) return 'snowy'
  if (condition.includes('雨')) return 'rainy'
  if (condition.includes('雾') || condition.includes('霾') || condition.includes('沙') || condition.includes('尘')) return 'foggy'
  if (condition.includes('云') || condition.includes('阴')) return 'cloudy'
  if (condition.includes('晴')) return 'sunny'
  return 'cloudy'
}

Page({
  data: { loading: false, bootstrapping: true, weatherLoading: false, profile: null as any, metrics: null as any, goalLabel: '', goalSubLabel: '', goalMinutes: 0, goalCompleted: false, weatherTrend: '', weatherTemperature: '', weatherLocationLabel: '', weatherIcon: '' as WeatherIcon, error: '', timerState: null as any, recording: false, recorderStarting: false, processing: false, voiceError: '', quota: null as AIQuota | null, voiceResult: null as VoiceParseResponse | null, draft: null as VoiceParseResult | null, useVoiceTimes: false, clarificationInput: '', savingVoice: false },
  recorder: null as any,
  pressTimer: null as any,
  stopTimer: null as any,
  recorderState: 'idle' as 'idle' | 'starting' | 'recording' | 'stopping' | 'discarding',
  // 权限引导弹窗防重复: 同一时刻只弹一次, 避免 onError 连触发时叠多个 modal
  permissionGuideOpen: false,
  touchHeld: false,
  pageVisible: true,
  recordingStartedAt: 0,
  onLoad() {
    this.pageVisible = true
    this.recorder = createSpeechRecorder()
    this.recorder.onStart(() => {
      if (this.recorderState !== 'starting') return
      this.recordingStartedAt = Date.now()
      if (!this.touchHeld || !this.pageVisible) {
        this.recorderState = 'discarding'
        try { this.recorder.stop() } catch (_) { this.recorderState = 'idle' }
        this.armStopRecovery('discarding')
        return
      }
      this.recorderState = 'recording'
      this.setData({ recorderStarting: false, recording: true })
    })
    this.recorder.onStop((result: any) => { void this.handleRecording(result) })
    this.recorder.onError(() => {
      this.clearStopTimer()
      this.recorderState = 'idle'
      if (this.pageVisible) {
        // 先把录音状态机归位, 避免卡在 starting/recording; 再按权限状态决定引导或提示
        this.setData({ recorderStarting: false, recording: false, processing: false })
        this.guideRecordPermission()
      }
    })
  },
  onShow() { this.pageVisible = true; void this.load() },
  onHide() { this.pageVisible = false; this.cancelRecording() },
  onUnload() { this.pageVisible = false; this.cancelRecording() },
  clearStopTimer() {
    if (this.stopTimer) { clearTimeout(this.stopTimer); this.stopTimer = null }
  },
  // 录音失败后的权限引导: 先查系统授权状态, 再决定"直接申请 / 引导去设置 / 提示再试"
  guideRecordPermission() {
    if (this.permissionGuideOpen) return
    wx.getSetting({
      success: (setting: any) => {
        const authorized = setting?.authSetting?.['scope.record']
        if (authorized === false) {
          // 明确拒绝过: wx.authorize 不会再弹窗, 直接引导用户去设置页开启
          this.permissionGuideOpen = true
          wx.showModal({
            title: '需要麦克风权限',
            content: '语音记录需要用到麦克风。\n开启步骤：微信「我」→ 设置 → 个人信息与权限 → 权限管理 → 麦克风，找到本小程序并开启。\n开启后回到这里，重新按住说话即可。',
            confirmText: '去开启',
            cancelText: '暂不',
            success: (modal: any) => {
              this.permissionGuideOpen = false
              if (!modal.confirm) return
              wx.openSetting({
                withSubscriptions: true,
                success: (result: any) => {
                  // 从设置页返回且已授权: 提示可以重新录制, 不强行自动开始
                  if (result?.authSetting?.['scope.record']) {
                    wx.showToast({ title: '权限已开启，可以重新按住说话', icon: 'none' })
                  }
                },
              })
            },
            fail: () => { this.permissionGuideOpen = false },
          })
        } else if (authorized === undefined) {
          // 尚未请求过权限: 先主动申请一次
          this.permissionGuideOpen = true
          wx.authorize({
            scope: 'scope.record',
            success: () => {
              this.permissionGuideOpen = false
              wx.showToast({ title: '权限已开启，可以重新按住说话', icon: 'none' })
            },
            fail: () => {
              this.permissionGuideOpen = false
              // 本次申请被拒绝: 引导去设置页手动开启
              wx.showModal({
                title: '需要麦克风权限',
                content: '语音记录需要用到麦克风。\n开启步骤：微信「我」→ 设置 → 个人信息与权限 → 权限管理 → 麦克风，找到本小程序并开启。\n开启后回到这里，重新按住说话即可。',
                confirmText: '去开启',
                cancelText: '暂不',
                success: (modal: any) => {
                  if (!modal.confirm) return
                  wx.openSetting({
                    withSubscriptions: true,
                    success: (result: any) => {
                      if (result?.authSetting?.['scope.record']) {
                        wx.showToast({ title: '权限已开启，可以重新按住说话', icon: 'none' })
                      }
                    },
                  })
                },
              })
            },
          })
        } else {
          // 已授权但录音仍失败: 多为瞬时问题, 提示再试一次, 不再弹权限引导
          this.setData({ voiceError: '语音不清晰，请重新说话' })
        }
      },
      fail: () => { this.setData({ voiceError: '语音不清晰，请重新说话' }) },
    })
  },
  // 语音解析错误的人性化映射: 只给用户看得懂的话, 绝不展示原始状态码/错误原文
  mapVoiceError(error: any): string {
    const statusCode = Number(error?.statusCode)
    const rawDetail = String(error?.data?.detail || error?.data?.message || error?.message || '')
    const lower = rawDetail.toLowerCase()
    if (statusCode === 429) {
      // 配额类提示(次数用完/额度用尽)保留友好说明, 其余 429 按识别不清处理
      if (/次数|用完|配额|额度|达到上限|限制/.test(rawDetail)) {
        return '今天的语音次数用完啦，可以手动记录或开始计时'
      }
      return '语音不清晰，请重新说话'
    }
    if (statusCode === 502) return '语音不清晰，请重新说话'
    if (rawDetail.includes('超时') || lower.includes('timeout') || rawDetail.includes('连接超时')) return '语音不清晰，请重新说话'
    return '语音不清晰，请重新说话'
  },
  armStopRecovery(expectedState: 'stopping' | 'discarding') {
    this.clearStopTimer()
    this.stopTimer = setTimeout(() => {
      if (this.recorderState === expectedState) {
        this.recorderState = 'idle'
        if (expectedState === 'stopping') this.setData({ processing: false, voiceError: '录音结束失败，请再试一次。' })
      }
      this.stopTimer = null
    }, 3000)
  },
  cancelRecording() {
    this.touchHeld = false
    if (this.pressTimer) { clearTimeout(this.pressTimer); this.pressTimer = null }
    if (this.recorderState === 'recording' || this.recorderState === 'starting') {
      this.recorderState = 'discarding'
      try { this.recorder?.stop() } catch (_) { this.recorderState = 'idle' }
      this.armStopRecovery('discarding')
    }
    this.setData({ recorderStarting: false, recording: false, processing: false })
  },
  async load() {
    this.setData({ timerState: readTimerState(), error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) { wx.redirectTo({ url: '/pages/profile/create?first=1' }); return }
      const selected = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selected) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      this.setData({ profile, bootstrapping: false })

      // 先并行拉取指标和配额，天气单独显示加载态
      this.setData({ weatherLoading: true })
      const location = await getWeatherLocation().catch(() => null)
      const [metrics, quota] = await Promise.all([
        getDailyMetrics(profile.id, localDate()).catch(() => null),
        getAIQuota().catch(() => null as AIQuota | null),
      ])
      if (metrics) {
        // 主数字明确展示"今天已经户外 X 分钟"(当日实测, 取整); 副行再写还差多少或已完成
        const outdoorMinutes = Math.round(metrics.outdoor_minutes)
        const remainingMinutes = Math.max(0, Math.round(metrics.remaining_minutes))
        this.setData({
          metrics,
          goalMinutes: outdoorMinutes,
          goalLabel: '今天已经户外',
          goalSubLabel: metrics.goal_met || remainingMinutes <= 0 ? '今日户外目标已完成' : `还差 ${remainingMinutes} 分钟达到今日目标`,
          goalCompleted: !!metrics.goal_met,
        })
      } else {
        // 指标接口失败但档案/天气可用: 主区不给空白标签和误导的 0 分钟
        this.setData({
          goalMinutes: 0,
          goalLabel: '今日户外',
          goalSubLabel: '今日数据暂时未加载，稍后回到本页会自动刷新',
          goalCompleted: false,
        })
      }
      if (quota) this.setData({ quota })

      const weather = await getWeatherRecommendation(profile.id, location || undefined).catch(() => null)
      const currentWeather = weather?.current_weather || null
      const nextWeather = weather?.recommended_slots?.[0]?.weather || null
      const weatherTrend = currentWeather
        ? `${currentWeather.condition}${nextWeather && nextWeather.condition !== currentWeather.condition ? ` → ${nextWeather.condition}` : ''}`
        : (weather?.message || '天气建议暂时不可用，户外记录仍可正常使用。')
      const weatherLocationLabel = String(weather?.location_label || '').replace(/\s+/g, ' · ')
      const low = Number(weather?.daily_low_temperature_c)
      const high = Number(weather?.daily_high_temperature_c)
      const hasDailyRange = Number.isFinite(low) && Number.isFinite(high)
      const weatherTemperature = hasDailyRange
        ? (Math.round(low) === Math.round(high) ? `${Math.round(low)}℃` : `${Math.round(low)}–${Math.round(high)}℃`)
        : (currentWeather ? `${Math.round(currentWeather.temperature_c)}℃` : '')
      this.setData({ weatherTrend, weatherLocationLabel, weatherIcon: weatherIconFor(currentWeather ? `${currentWeather.condition}${nextWeather?.condition || ''}` : ''), weatherTemperature, weatherLoading: false })
    } catch (error) { this.setData({ error: (error as Error).message, bootstrapping: false, weatherLoading: false }) }
  },
  openProfiles() { openProfileSwitcher('/pages/record/index') },
  openManual() { wx.navigateTo({ url: '/pages/manual-log/index' }) },
  openTimer() { wx.navigateTo({ url: '/pages/timer/index' }) },
  startVoice() {
    if (this.recorderState !== 'idle' || this.data.processing) return
    if (this.data.voiceResult) { this.setData({ voiceError: '请先确认或取消当前语音记录。' }); return }
    if (this.data.quota && this.data.quota.remaining <= 0) { this.setData({ voiceError: '今天的语音次数用完啦。你仍可使用手动记录和户外计时。' }); return }
    this.touchHeld = true
    this.setData({ voiceError: '', recorderStarting: true })
    this.recorderState = 'starting'
    try {
      // Start on touch-down: a pre-roll timeout can consume a large part of a
      // short utterance such as “60分钟” before the microphone is active.
      this.recorder.start({ duration: 60000, format: 'mp3', sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000 })
    } catch (_) {
      this.recorderState = 'idle'
      this.setData({ recorderStarting: false, recording: false })
      this.guideRecordPermission()
    }
  },
  stopVoice() {
    this.touchHeld = false
    const waitingForHold = !!this.pressTimer
    if (this.pressTimer) { clearTimeout(this.pressTimer); this.pressTimer = null }
    if (this.recorderState === 'starting') {
      if (waitingForHold) this.recorderState = 'idle'
      this.setData({ recorderStarting: false, recording: false })
      return
    }
    if (this.recorderState !== 'recording') return
    this.recorderState = 'stopping'
    this.setData({ recording: false, processing: true, voiceError: '' })
    try {
      this.recorder.stop()
      // RecorderManager normally emits onStop promptly. Recover from an
      // interrupted touch/manager callback so the CTA never stays stuck.
      this.armStopRecovery('stopping')
    } catch (_) {
      this.clearStopTimer()
      this.recorderState = 'idle'
      this.setData({ processing: false, voiceError: '录音结束失败，请再试一次。' })
    }
  },
  async handleRecording(result: any) {
    if (this.recorderState === 'discarding') {
      this.clearStopTimer()
      this.recorderState = 'idle'
      return
    }
    if (this.recorderState !== 'recording' && this.recorderState !== 'stopping') return
    this.clearStopTimer()
    this.recorderState = 'idle'
    if (!this.pageVisible) return
    const profileId = this.data.profile?.id
    if (!profileId || (!result?.tempFilePath && !result?.transcript)) { this.setData({ recording: false, recorderStarting: false, processing: false, voiceError: '没有获得录音内容，请再试一次。' }); return }
    const duration = Number(result.duration) > 0 ? Number(result.duration) / 1000 : (Date.now() - this.recordingStartedAt) / 1000
    if (duration < 0.6) { this.setData({ recording: false, recorderStarting: false, processing: false, voiceError: '录音太短了，请按住说完“60分钟”后再松开。' }); return }
    this.setData({ recording: false, processing: true, voiceError: '' })
    try {
      const response = result.transcript
        ? await parseVoiceText(profileId, result.transcript)
        : await parseVoiceAudio(result.tempFilePath, profileId, duration)
      this.applyVoiceResult(response)
    } catch (error) { this.setData({ voiceError: this.mapVoiceError(error) }) }
    finally { this.setData({ processing: false }) }
  },
  applyVoiceResult(response: VoiceParseResponse) {
    const result = response.result
    const quota = this.data.quota ? { ...this.data.quota, used: this.data.quota.limit - response.remaining_quota, remaining: response.remaining_quota } : null
    this.setData({ voiceResult: response, draft: { ...result }, useVoiceTimes: !!result.start_time && !!result.end_time, quota, voiceError: '', clarificationInput: '' })
  },
  clarificationInput(e: any) { this.setData({ clarificationInput: e.detail.value }) },
  async submitClarification() {
    const answer = String(this.data.clarificationInput || '').trim()
    const transcript = this.data.voiceResult?.transcript || ''
    if (!answer || !transcript || this.data.processing) return
    this.setData({ processing: true, voiceError: '' })
    try { this.applyVoiceResult(await parseVoiceText(this.data.profile.id, `${transcript}，户外活动时长是${answer}`)) } catch (error) { this.setData({ voiceError: this.mapVoiceError(error) }) }
    finally { this.setData({ processing: false }) }
  },
  editVoiceField(e: any) { const field = e.currentTarget.dataset.field; this.setData({ [`draft.${field}`]: e.detail.value }) },
  voiceDateChange(e: any) { this.setData({ 'draft.date': e.detail.value, voiceError: '' }) },
  voiceTimeChange(e: any) {
    if (!this.data.draft) return
    const draft: any = { ...this.data.draft, [e.currentTarget.dataset.field]: e.detail.value }
    if (draft.start_time && draft.end_time) {
      const start = this.clockMinutes(draft.start_time)
      const end = this.clockMinutes(draft.end_time)
      if (end <= start) { this.setData({ draft, voiceError: '本阶段不支持跨日时间，请调整结束时间或省略起止时间。' }); return }
      draft.duration_minutes = end - start
    }
    this.setData({ draft, voiceError: '' })
  },
  voiceDurationChange(e: any) {
    if (!this.data.draft) return
    const raw = e.detail.value
    const duration = Number(raw)
    const draft: any = { ...this.data.draft, duration_minutes: raw }
    if (this.data.useVoiceTimes && draft.start_time && Number.isInteger(duration) && duration > 0) {
      const end = this.clockMinutes(draft.start_time) + duration
      if (end >= 24 * 60) { this.setData({ draft: { ...draft, start_time: null, end_time: null }, useVoiceTimes: false, voiceError: '修改后的时长会跨过午夜，已省略具体起止时间。' }); return }
      draft.end_time = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
    }
    this.setData({ draft, voiceError: '' })
  },
  omitVoiceTimes() {
    if (!this.data.draft) return
    this.setData({ draft: { ...this.data.draft, start_time: null, end_time: null }, useVoiceTimes: false, voiceError: '' })
  },
  clockMinutes(value: string): number { const [hours, minutes] = value.split(':').map(Number); return hours * 60 + minutes },
  async saveVoice() {
    if (this.data.savingVoice || !this.data.draft || this.data.draft.needs_clarification || this.data.draft.intent !== 'outdoor_log') return
    const draft = this.data.draft
    if (!draft.date || !draft.duration_minutes || !Number.isInteger(Number(draft.duration_minutes)) || Number(draft.duration_minutes) <= 0) { this.setData({ voiceError: '请补充有效的户外日期和时长。' }); return }
    if (!!draft.start_time !== !!draft.end_time) { this.setData({ voiceError: '开始和结束时间需同时填写或同时留空。' }); return }
    if (draft.start_time && draft.end_time) {
      if (!/^\d{2}:\d{2}$/.test(draft.start_time) || !/^\d{2}:\d{2}$/.test(draft.end_time) || this.clockMinutes(draft.end_time) <= this.clockMinutes(draft.start_time) || this.clockMinutes(draft.end_time) - this.clockMinutes(draft.start_time) !== Number(draft.duration_minutes)) { this.setData({ voiceError: '起止时间必须为同一天，且时长需与时间差一致。' }); return }
    }
    this.setData({ savingVoice: true, voiceError: '' })
    try { await createOutdoorLog({ profile_id: this.data.profile.id, date: draft.date, start_time: draft.start_time, end_time: draft.end_time, duration_minutes: Number(draft.duration_minutes), location_text: null, activity_type: null, source: 'voice' }); clearWeatherRecommendationCache(); wx.showToast({ title: '语音记录已保存', icon: 'success' }); this.setData({ voiceResult: null, draft: null }); void this.load() } catch (error) { this.setData({ voiceError: (error as Error).message }) } finally { this.setData({ savingVoice: false }) }
  },
  cancelVoice() { if (!this.data.savingVoice) this.setData({ voiceResult: null, draft: null, useVoiceTimes: false, voiceError: '' }) },
  onShareAppMessage() {
    return { title: '每天户外2小时，孩子眼睛更健康', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
  onShareTimeline() {
    return { title: '每天户外2小时，孩子眼睛更健康', query: '', imageUrl: '/images/share-card.jpg' }
  },
})
