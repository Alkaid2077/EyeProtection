import { createOutdoorLog, getAIQuota, getDailyMetrics, getProfiles, getWeatherRecommendation, parseVoiceAudio, parseVoiceText } from '../../services/api'
import type { AIQuota, VoiceParseResponse, VoiceParseResult } from '../../types/models'
import { localDate } from '../../utils/date'
import { readTimerState } from '../../utils/timer'
import { openProfileSwitcher } from '../../utils/profile-navigation'
import { getWeatherLocation } from '../../utils/location'
import { clearWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'
import { createSpeechRecorder } from '../../utils/speech-plugin'
import { applyLocationFailure, applySessionSample, clearOutdoorSession, readOutdoorSession, writeOutdoorSession } from '../../utils/outdoor-session'
import { classifyLocationUpdateFailure, type LocationCapabilityFailure } from '../../utils/location-capability'
import { maybeShowServiceNotice } from '../../utils/service-notice'

type WeatherIcon = '' | 'sunny' | 'cloudy' | 'rainy' | 'snowy' | 'stormy' | 'foggy'

const AUTO_OUTDOOR_ENABLED_KEY = 'autoOutdoorEnabled'
const LOCATION_INTERFACE_PENDING_KEY = 'locationInterfacePending'
type LocationAssistCapability = 'ready' | 'checking' | 'unavailable'
type LocationUpdateResult = { ok: true } | { ok: false; reason: LocationCapabilityFailure }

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
  data: { loading: false, bootstrapping: true, weatherLoading: false, profile: null as any, metrics: null as any, goalLabel: '', goalSubLabel: '', goalMinutes: 0, goalCompleted: false, weatherTrend: '', weatherTemperature: '', weatherLocationLabel: '', weatherIcon: '' as WeatherIcon, error: '', timerState: null as any, recording: false, recorderStarting: false, processing: false, voiceError: '', quota: null as AIQuota | null, voiceResult: null as VoiceParseResponse | null, draft: null as VoiceParseResult | null, useVoiceTimes: false, clarificationInput: '', savingVoice: false, autoOutdoorEnabled: false, locationAssistActive: false, locationAssistMinutes: 0, locationAssistStatus: '', locationAssistError: '', locationAssistStarting: false, locationAssistSaving: false, locationAssistCapability: 'ready' as LocationAssistCapability },
  recorder: null as any,
  pressTimer: null as any,
  stopTimer: null as any,
  recorderState: 'idle' as 'idle' | 'starting' | 'recording' | 'stopping' | 'discarding',
  // 权限引导弹窗防重复: 同一时刻只弹一次, 避免 onError 连触发时叠多个 modal
  permissionGuideOpen: false,
  touchHeld: false,
  pageVisible: true,
  recordingStartedAt: 0,
  locationListenerBound: false,
  locationChangeHandler: null as any,
  locationStarting: false,
  locationResuming: false,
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
  onShow() { this.pageVisible = true; maybeShowServiceNotice(); this.loadAutoOutdoorState(); void this.load() },
  onHide() { this.pageVisible = false; this.stopLocationStream(); this.cancelRecording() },
  onUnload() { this.pageVisible = false; this.stopLocationStream(); this.cancelRecording() },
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
  openProfiles() {
    if (readOutdoorSession()) {
      wx.showModal({ title: '还有一段待确认记录', content: '请先结束并确认或取消位置辅助记录，再切换儿童档案。', showCancel: false, confirmText: '知道了' })
      return
    }
    openProfileSwitcher('/pages/record/index')
  },
  replayOnboarding() {
    if (this.data.bootstrapping) return
    wx.navigateTo({ url: '/pages/onboarding/index?replay=1' })
  },
  openManual() { wx.navigateTo({ url: '/pages/manual-log/index' }) },
  openTimer() { wx.navigateTo({ url: '/pages/timer/index' }) },

  // ===== 前台位置辅助记录 =====
  // This is an explicit opt-in.  The switch only grants permission/enables
  // the helper; it never starts a session or writes a log by itself.
  loadAutoOutdoorState() {
    const enabled = !!wx.getStorageSync(AUTO_OUTDOOR_ENABLED_KEY)
    const session = readOutdoorSession()
    const apiPresent = typeof wx.startLocationUpdate === 'function' && typeof wx.onLocationChange === 'function'
    const pending = !!wx.getStorageSync(LOCATION_INTERFACE_PENDING_KEY)
    if (!apiPresent) {
      wx.removeStorageSync(AUTO_OUTDOOR_ENABLED_KEY)
      this.setData({ autoOutdoorEnabled: false, locationAssistCapability: 'unavailable', locationAssistError: '当前微信版本不支持自动记录，请使用手动记录或开始计时。' })
    } else if (pending && !session) {
      this.setData({ autoOutdoorEnabled: false, locationAssistCapability: 'unavailable', locationAssistError: '自动记录服务正在开通中，请先使用手动记录或开始计时。' })
      void this.recheckLocationCapability(true)
    } else {
      this.setData({ locationAssistCapability: 'ready' })
    }
    if (session) {
      // onHide stops sampling.  Advance the cursor before resuming so time
      // spent off this page cannot be silently counted as outdoor time.
      const paused = applyLocationFailure(session)
      writeOutdoorSession(paused)
      this.setData({
        autoOutdoorEnabled: apiPresent ? enabled : false,
        locationAssistActive: true,
        locationAssistMinutes: paused.accumulatedMinutes,
        locationAssistStatus: paused.phase === 'returning' ? '已回到起点范围，等待你确认' : '位置变化估算中（不判断室内/户外）',
        locationAssistError: '',
        locationAssistStarting: false,
        locationAssistSaving: false,
      })
      if (enabled) void this.resumeLocationStream(enabled)
      return
    }
    if (!pending && apiPresent) this.setData({ autoOutdoorEnabled: enabled, locationAssistActive: false, locationAssistMinutes: 0, locationAssistStatus: '', locationAssistError: '', locationAssistStarting: false, locationAssistSaving: false, locationAssistCapability: 'ready' })
  },

  switchAutoOutdoor(e: any) {
    if (e.detail.value) {
      void this.enableAutoOutdoor()
    } else {
      void this.disableAutoOutdoor()
    }
  },

  async enableAutoOutdoor() {
    if (this.data.autoOutdoorEnabled) return
    const allowed = await this.requestLocationPermission()
    if (!allowed) {
      this.setData({ autoOutdoorEnabled: false })
      return
    }
    wx.setStorageSync(AUTO_OUTDOOR_ENABLED_KEY, true)
    this.setData({ autoOutdoorEnabled: true, locationAssistError: '', locationAssistStatus: '正在启动前台位置辅助…' })
    if (readOutdoorSession()) {
      void this.resumeLocationStream(true)
      return
    }
    await this.startLocationAssist()
  },

  markLocationInterfacePending() {
    wx.setStorageSync(LOCATION_INTERFACE_PENDING_KEY, true)
    wx.removeStorageSync(AUTO_OUTDOOR_ENABLED_KEY)
    this.setData({
      autoOutdoorEnabled: false,
      locationAssistCapability: 'unavailable',
      locationAssistStatus: '',
      locationAssistError: '自动记录服务正在开通中，请先使用手动记录或开始计时。',
    })
  },

  async recheckLocationCapability(silent = false) {
    if (this.data.locationAssistActive || this.locationStarting || this.locationResuming) return
    if (typeof wx.startLocationUpdate !== 'function' || typeof wx.onLocationChange !== 'function') {
      this.markLocationInterfacePending()
      return
    }
    if (silent) {
      const settings = await new Promise<any>((resolve) => wx.getSetting({ success: resolve, fail: () => resolve(null) }))
      if (settings?.authSetting?.['scope.userLocation'] !== true) return
    } else {
      const allowed = await this.requestLocationPermission()
      if (!allowed) return
    }
    this.setData({ locationAssistCapability: 'checking', locationAssistError: '正在检测自动记录服务…' })
    const result = await this.beginLocationUpdates()
    if (result.ok) {
      const listenerReady = this.bindLocationListener()
      this.stopLocationStream()
      if (!listenerReady) {
        this.markLocationInterfacePending()
        return
      }
      wx.removeStorageSync(LOCATION_INTERFACE_PENDING_KEY)
      this.setData({ locationAssistCapability: 'ready', locationAssistError: '' })
      if (!silent) wx.showToast({ title: '自动记录服务已可用', icon: 'success' })
      return
    }
    if (result.reason === 'interface') this.markLocationInterfacePending()
    else this.setData({ locationAssistCapability: 'unavailable', locationAssistError: result.reason === 'permission' ? '定位权限尚未开启，请授权后重试，或使用手动记录。' : '自动记录暂时不可用，请稍后重试或使用手动记录。' })
  },

  retryLocationCapability() {
    void this.recheckLocationCapability(false)
  },

  async disableAutoOutdoor() {
    if (this.data.locationAssistActive || readOutdoorSession()) {
      this.setData({ autoOutdoorEnabled: true })
      wx.showModal({
        title: '还有一段待确认记录',
        content: '请先结束并确认，或取消这段位置辅助记录，再关闭入口。未确认的估算不会自动写入。',
        confirmText: '去处理',
        showCancel: false,
      })
      return
    }
    wx.removeStorageSync(AUTO_OUTDOOR_ENABLED_KEY)
    this.setData({ autoOutdoorEnabled: false, locationAssistStatus: '', locationAssistError: '' })
  },

  requestLocationPermission(): Promise<boolean> {
    return new Promise((resolve) => {
      wx.getSetting({
        success: (setting: any) => {
          const authorized = setting?.authSetting?.['scope.userLocation']
          if (authorized === true) {
            resolve(true)
            return
          }
          if (authorized === false) {
            this.showLocationSettings(resolve)
            return
          }
          wx.authorize({
            scope: 'scope.userLocation',
            success: () => resolve(true),
            fail: () => this.showLocationSettings(resolve),
          })
        },
        fail: () => resolve(false),
      })
    })
  },

  showLocationSettings(resolve: (allowed: boolean) => void) {
    wx.showModal({
      title: '需要定位权限',
      content: '位置辅助只在你主动开始且停留在记录页时接收前台位置变化；它不能判断室内或户外，也不会自动写入。请在设置中开启位置权限，或使用手动记录/开始计时。',
      confirmText: '去设置',
      cancelText: '使用手动记录',
      success: (modal: any) => {
        if (!modal.confirm) {
          resolve(false)
          return
        }
        wx.openSetting({
          success: (result: any) => {
            const allowed = !!result?.authSetting?.['scope.userLocation']
            if (allowed) wx.showToast({ title: '权限已开启，可重新打开位置辅助', icon: 'none' })
            resolve(allowed)
          },
          fail: () => resolve(false),
        })
      },
      fail: () => resolve(false),
    })
  },

  async startLocationAssist() {
    if (this.locationStarting || this.data.locationAssistActive) return
    if (!this.data.autoOutdoorEnabled) {
      wx.showToast({ title: '请先打开位置辅助开关', icon: 'none' })
      return
    }
    const profileId = Number(this.data.profile?.id || wx.getStorageSync('profileId'))
    if (!Number.isInteger(profileId) || profileId <= 0) {
      wx.showToast({ title: '请先创建或选择儿童档案', icon: 'none' })
      return
    }
    if (typeof wx.startLocationUpdate !== 'function' || typeof wx.onLocationChange !== 'function') {
      this.setData({ locationAssistError: '当前微信版本不支持连续定位，已降级为手动记录或开始计时。' })
      return
    }
    this.locationStarting = true
    this.setData({ locationAssistStarting: true, locationAssistError: '', locationAssistStatus: '正在申请前台位置变化…' })
    try {
      const initial = await this.getCurrentLocation()
      if (!this.pageVisible) return
      if (!initial) {
        this.setData({ locationAssistError: '暂时无法获取位置，已降级为手动记录或开始计时。', locationAssistStatus: '' })
        return
      }
      const updateResult = await this.beginLocationUpdates()
      if (!this.pageVisible || !updateResult.ok) {
        if (!this.pageVisible && updateResult.ok) {
          try { if (typeof wx.stopLocationUpdate === 'function') wx.stopLocationUpdate() } catch (_) { /* ignore */ }
        }
        if (!this.pageVisible) return
        if (updateResult.reason === 'interface') this.markLocationInterfacePending()
        else {
          wx.removeStorageSync(AUTO_OUTDOOR_ENABLED_KEY)
          this.setData({ autoOutdoorEnabled: false, locationAssistCapability: 'unavailable', locationAssistError: updateResult.reason === 'permission' ? '定位权限尚未开启，请授权后重试，或使用手动记录。' : '自动记录暂时不可用，请稍后重试或使用手动记录。', locationAssistStatus: '' })
        }
        return
      }
      const now = Date.now()
      writeOutdoorSession({
        phase: 'outdoor',
        profileId,
        startedAt: now,
        startLat: initial.latitude,
        startLng: initial.longitude,
        lastLat: initial.latitude,
        lastLng: initial.longitude,
        accumulatedMinutes: 0,
        lastSampleAt: now,
        returningSince: null,
      })
      if (!this.pageVisible) {
        this.stopLocationStream()
        clearOutdoorSession()
        return
      }
      if (!this.bindLocationListener()) {
        this.stopLocationStream()
        clearOutdoorSession()
        this.setData({ locationAssistError: '连续定位暂不可用，已降级为手动记录或开始计时。', locationAssistStatus: '' })
        return
      }
      this.setData({ locationAssistActive: true, locationAssistMinutes: 0, locationAssistStatus: '位置辅助已开始；仅根据位置变化估算，不能判断室内/户外' })
      wx.showToast({ title: '位置辅助已开始', icon: 'success' })
    } finally {
      this.locationStarting = false
      if (this.pageVisible) this.setData({ locationAssistStarting: false })
    }
  },

  getCurrentLocation(): Promise<{ latitude: number; longitude: number } | null> {
    return new Promise((resolve) => {
      wx.getLocation({
        type: 'wgs84',
        success: (loc: any) => {
          const latitude = Number(loc?.latitude)
          const longitude = Number(loc?.longitude)
          resolve(Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude, longitude } : null)
        },
        fail: (error: any) => {
          const message = String(error?.errMsg || '').toLowerCase()
          if (message.includes('auth deny') || message.includes('authorize')) void this.requestLocationPermission()
          resolve(null)
        },
      })
    })
  },

  beginLocationUpdates(): Promise<LocationUpdateResult> {
    return new Promise((resolve) => {
      try {
        wx.startLocationUpdate({
          type: 'wgs84',
          success: () => resolve({ ok: true }),
          fail: (error: any) => {
            resolve({ ok: false, reason: classifyLocationUpdateFailure(error) })
          },
        })
      } catch (_) {
        resolve({ ok: false, reason: 'temporary' })
      }
    })
  },

  async resumeLocationStream(enabledOverride?: boolean) {
    const enabled = enabledOverride ?? this.data.autoOutdoorEnabled
    if (!this.pageVisible || !enabled || !readOutdoorSession()) return
    if (this.locationListenerBound || this.locationResuming || this.locationStarting) return
    if (typeof wx.startLocationUpdate !== 'function' || typeof wx.onLocationChange !== 'function') {
      this.setData({ locationAssistError: '当前微信版本不支持连续定位，请使用手动记录或开始计时。' })
      return
    }
    this.locationResuming = true
    try {
      const updateResult = await this.beginLocationUpdates()
      if (!this.pageVisible || !updateResult.ok) {
        if (!this.pageVisible && updateResult.ok) {
          try { if (typeof wx.stopLocationUpdate === 'function') wx.stopLocationUpdate() } catch (_) { /* ignore */ }
        }
        if (!this.pageVisible) return
        if (updateResult.reason === 'interface') this.markLocationInterfacePending()
        else this.setData({ locationAssistCapability: 'unavailable', locationAssistError: updateResult.reason === 'permission' ? '定位权限尚未开启，请授权后重试，或使用手动记录。' : '自动记录暂时不可用，请稍后重试或使用手动记录。' })
        return
      }
      if (!this.bindLocationListener()) this.setData({ locationAssistError: '连续定位暂不可用，请使用手动记录或开始计时。' })
    } finally {
      this.locationResuming = false
    }
  },

  bindLocationListener(): boolean {
    if (this.locationListenerBound) return true
    if (typeof wx.onLocationChange !== 'function') return false
    try {
      this.locationChangeHandler = (loc: any) => this.onLocationSample(loc)
      wx.onLocationChange(this.locationChangeHandler)
      this.locationListenerBound = true
      return true
    } catch (_) {
      this.locationChangeHandler = null
      this.locationListenerBound = false
      return false
    }
  },

  onLocationSample(loc: any) {
    if (!this.pageVisible) return
    const latitude = Number(loc?.latitude)
    const longitude = Number(loc?.longitude)
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return
    const session = readOutdoorSession()
    if (!session) return
    const next = applySessionSample(session, latitude, longitude)
    writeOutdoorSession(next)
    this.setData({
      locationAssistMinutes: next.accumulatedMinutes,
      locationAssistStatus: next.phase === 'returning' ? '已回到起点范围，等待你确认' : '位置变化估算中（不判断室内/户外）',
    })
  },

  endLocationAssist() {
    if (this.data.locationAssistSaving) return
    const session = readOutdoorSession()
    if (!session) return
    const today = localDate()
    if (localDate(session.startedAt) !== today) {
      wx.showModal({
        title: '这段记录跨过日期',
        content: '位置辅助不能安全地把跨日时长合并到一天。请取消这段辅助记录，再按日期使用手动记录或开始计时。',
        confirmText: '取消并丢弃',
        cancelText: '暂不处理',
        success: async (result: any) => {
          if (result.confirm) await this.settleLocationSession(session, true)
        },
      })
      return
    }
    wx.showModal({
      title: '确认这段位置辅助记录？',
      content: `根据位置变化估算约 ${session.accumulatedMinutes} 分钟；位置不能判断室内或户外。确认后才写入，之后可在户外记录中编辑。`,
      confirmText: '确认记录',
      cancelText: '继续辅助',
      success: async (result: any) => {
        if (result.confirm) await this.settleLocationSession(session, false)
      },
    })
  },

  async cancelLocationAssist() {
    if (this.data.locationAssistSaving) return
    const session = readOutdoorSession()
    if (!session) {
      this.setData({ locationAssistActive: false, locationAssistMinutes: 0, locationAssistStatus: '', locationAssistError: '' })
      return
    }
    await this.settleLocationSession(session, true)
    wx.showToast({ title: '已取消，未写入记录', icon: 'none' })
  },

  async settleLocationSession(session: any, cancel: boolean) {
    if (this.data.locationAssistSaving) return
    this.stopLocationStream()
    if (cancel) {
      clearOutdoorSession()
      this.setData({ locationAssistActive: false, locationAssistMinutes: 0, locationAssistStatus: '', locationAssistError: '', locationAssistSaving: false })
      return
    }
    if (!Number.isInteger(session.accumulatedMinutes) || session.accumulatedMinutes <= 0) {
      clearOutdoorSession()
      this.setData({ locationAssistActive: false, locationAssistMinutes: 0, locationAssistStatus: '', locationAssistError: '', locationAssistSaving: false })
      wx.showToast({ title: '本次位置辅助不足 1 分钟，未写入记录', icon: 'none' })
      return
    }
    this.setData({ locationAssistSaving: true })
    try {
      await createOutdoorLog({
        profile_id: session.profileId,
        date: localDate(session.startedAt),
        start_time: null,
        end_time: null,
        duration_minutes: session.accumulatedMinutes,
        location_text: '位置辅助估算（已确认）',
        activity_type: null,
        source: 'location',
      })
      clearOutdoorSession()
      this.setData({ locationAssistActive: false, locationAssistMinutes: 0, locationAssistStatus: '', locationAssistError: '', locationAssistSaving: false })
      wx.showToast({ title: '已记录，可在户外记录中编辑', icon: 'success' })
      void this.load()
    } catch (error) {
      this.setData({ locationAssistError: '记录请求未确认，请先检查户外记录，避免重复保存。' })
    } finally {
      this.setData({ locationAssistSaving: false })
    }
  },

  stopLocationStream() {
    const session = readOutdoorSession()
    if (session) writeOutdoorSession(applyLocationFailure(session))
    if (this.locationListenerBound && this.locationChangeHandler && typeof wx.offLocationChange === 'function') {
      try { wx.offLocationChange(this.locationChangeHandler) } catch (_) { /* ignore */ }
    }
    this.locationListenerBound = false
    this.locationChangeHandler = null
    try { if (typeof wx.stopLocationUpdate === 'function') wx.stopLocationUpdate() } catch (_) { /* ignore */ }
  },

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
