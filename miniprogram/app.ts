import { ensureAuth, warmup } from './services/api'
import { getRuntimeConfig } from './config/runtime'
import { autoFillPlansOnce } from './utils/outdoor-plan-auto-fill'
import { restoreOutdoorSession } from './utils/outdoor-session'

App({
  onLaunch() {
    const runtime = getRuntimeConfig()
    if (runtime.transport === 'cloud') {
      // 先完成 wx.cloud.init, 再触发 ensureAuth, 避免并发撞上未初始化的云环境
      wx.cloud?.init?.({ env: runtime.cloudEnvId, traceUser: true })
    }
    // 首次启动(未看过开屏): 直接进开屏页, 由开屏页 onLoad 完成 ensureAuth + warmup
    if (!wx.getStorageSync('onboardingDone')) {
      wx.reLaunch({ url: '/pages/onboarding/index' })
      this.checkUpdate()
      return
    }
    void this.boot()
    this.checkUpdate()
  },

  async boot() {
    const runtime = getRuntimeConfig()
    try {
      await ensureAuth()
      // warmup 单例探活 /health/db: 等待容器+数据库就绪, 解决空闲缩容冷启动撞超时
      await warmup()
      if (runtime.transport === 'cloud') {
        // 令牌已缓存时 ensureAuth 不会发任何请求; 这里保留不查库的健康检查静默唤醒,
        // 失败/超时都忽略(真实请求另有 withRetry 兜底)。
        void wx.cloud?.callContainer?.({
          config: { env: runtime.cloudEnvId },
          path: '/health/live',
          method: 'GET',
          header: { 'X-WX-SERVICE': runtime.cloudServiceName },
        }).catch(() => undefined)
      }
    } catch (error) {
      console.error('app boot failed', error)
    }
  },

  onShow() {
    // 每日一次的固定时段自动补记; 外出模式后台会话低频补记
    void autoFillPlansOnce()
    void restoreOutdoorSession()
  },

  checkUpdate() {
    if (wx.getUpdateManager) {
      const updateManager = wx.getUpdateManager()
      updateManager.onUpdateReady(() => {
        wx.showModal({
          title: '更新已就绪',
          content: '新版本已下载完成，重启后生效',
          showCancel: false,
          success: () => updateManager.applyUpdate(),
        })
      })
      updateManager.onUpdateFailed(() => {
        wx.showModal({
          title: '更新失败',
          content: '新版本下载失败，请删除小程序后重新搜索打开',
          showCancel: false,
        })
      })
    }
  },
})
