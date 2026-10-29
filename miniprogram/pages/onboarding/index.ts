import { ensureAuth, warmup } from '../../services/api'
import { localDate } from '../../utils/date'

const ONBOARDING_LAST_SHOWN_DATE_KEY = 'onboardingLastShownDate'

Page({
  data: {
    ready: false,
    initFailed: false,
    initError: '',
    replayMode: false,
  },
  preparing: false,
  replayMode: false,

  onLoad(options: any) {
    this.replayMode = options?.replay === '1'
    this.setData({ replayMode: this.replayMode, ready: this.replayMode })
    if (!this.replayMode) void this.prepare()
  },
  onReady() { if (!this.data.ready) void this.prepare() },

  async prepare() {
    if (this.preparing || this.data.ready) return
    this.preparing = true
    this.setData({ initFailed: false, initError: '' })
    try {
      // 后台初始化: 鉴权 + 数据库探活，完成前不放行主按钮。
      await ensureAuth()
      await warmup()
      this.setData({ ready: true })
    } catch (error) {
      console.error('onboarding prepare failed', error)
      this.setData({ ready: false, initFailed: true, initError: '首次准备没有完成，请检查网络后重试。' })
    } finally {
      this.preparing = false
    }
  },

  start() {
    if (!this.data.ready) {
      wx.showToast({ title: this.data.initError || '正在准备，请稍等', icon: 'none' })
      return
    }
    // Keep the first-entry gate one-time per day. Replay is a presentation
    // action only and must not advance the daily gate or require the API.
    if (this.replayMode) {
      wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/record/index' }) })
      return
    }
    wx.setStorageSync('onboardingDone', true)
    wx.setStorageSync(ONBOARDING_LAST_SHOWN_DATE_KEY, localDate())
    wx.switchTab({ url: '/pages/record/index' })
  },
})
