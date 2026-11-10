import { ensureAuth, warmup } from '../../services/api'
import { localDate } from '../../utils/date'

const ONBOARDING_LAST_SHOWN_DATE_KEY = 'onboardingLastShownDate'

type WindowInfo = {
  windowWidth?: number
  screenWidth?: number
  statusBarHeight?: number
  safeArea?: { top?: number; bottom?: number; left?: number; right?: number }
}

type MenuRect = { top: number; left: number; right: number; bottom: number; width: number; height: number }

// 胶囊下方与屏幕左右的最小真实像素间距，避免与微信胶囊/状态栏重叠。
const GAP_BELOW_CAPSULE = 12
const MIN_SIDE_MARGIN = 10
// 兜底：拿不到胶囊信息时，按状态栏 + 一条胶囊高度带估算，绝不落在状态栏内。
const FALLBACK_CAPSULE_BAND = 44

function readWindowInfo(): WindowInfo {
  const api = wx as any
  if (typeof api.getWindowInfo === 'function') return api.getWindowInfo() as WindowInfo
  return api.getSystemInfoSync() as WindowInfo
}

Page({
  data: {
    ready: false,
    initFailed: false,
    initError: '',
    replayMode: false,
    // 按钮真实像素定位（不能用 rpx 猜状态栏/胶囊），初始化即算好，保证首屏可点。
    actionTop: 0,
    actionRight: 0,
    actionReady: false,
    btnStyle: 'top: 88px; right: 10px;',
  },
  preparing: false,
  replayMode: false,

  onLoad(options: any) {
    this.computeLayout()
    this.replayMode = options?.replay === '1'
    // replay 是纯展示动作：立即放行按钮，不依赖网络初始化。
    this.setData({ replayMode: this.replayMode, ready: this.replayMode })
    if (!this.replayMode) void this.prepare()
  },
  onReady() {
    // 某些机型 onLoad 阶段胶囊 rect 尚未就绪，这里再兜底计算一次。
    if (!this.data.actionReady) this.computeLayout()
    if (!this.data.ready) void this.prepare()
  },

  computeLayout() {
    let top = 88
    let right = MIN_SIDE_MARGIN
    try {
      const menu = (wx as any).getMenuButtonBoundingClientRect?.() as MenuRect | undefined
      const win = readWindowInfo()
      const screenW = win.windowWidth || win.screenWidth || 375
      const safeTop = (win.safeArea && win.safeArea.top) || win.statusBarHeight || 0
      if (menu && menu.bottom && menu.height) {
        top = menu.bottom + GAP_BELOW_CAPSULE
        // 与胶囊右边缘对齐；不超出屏幕安全边距。
        right = Math.max(screenW - menu.right, MIN_SIDE_MARGIN)
      } else {
        const statusH = win.statusBarHeight || 20
        top = statusH + FALLBACK_CAPSULE_BAND + GAP_BELOW_CAPSULE
      }
      // 兜底：无论如何都落在顶部安全区以下，而不是状态栏内。
      top = Math.max(top, safeTop + GAP_BELOW_CAPSULE)
    } catch (error) {
      console.error('onboarding layout failed', error)
      let statusH = 20
      try {
        statusH = readWindowInfo().statusBarHeight || statusH
      } catch (fallbackError) {
        console.error('onboarding fallback layout failed', fallbackError)
      }
      top = statusH + FALLBACK_CAPSULE_BAND + GAP_BELOW_CAPSULE
    }
    this.setData({ actionTop: Math.round(top), actionRight: Math.round(right), actionReady: true, btnStyle: `top: ${Math.round(top)}px; right: ${Math.round(right)}px;` })
  },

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
    // replay 模式无需等待初始化即可返回记录页。
    if (this.replayMode) {
      wx.navigateBack({ delta: 1, fail: () => wx.switchTab({ url: '/pages/record/index' }) })
      return
    }
    if (!this.data.ready) {
      wx.showToast({ title: this.data.initError || '正在准备，请稍等', icon: 'none' })
      return
    }
    // Keep the first-entry gate one-time per day.
    wx.setStorageSync('onboardingDone', true)
    wx.setStorageSync(ONBOARDING_LAST_SHOWN_DATE_KEY, localDate())
    wx.switchTab({ url: '/pages/record/index' })
  },
})
