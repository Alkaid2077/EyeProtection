import { ensureAuth } from './services/api'
import { getRuntimeConfig } from './config/runtime'

App({
  onLaunch() {
    const runtime = getRuntimeConfig()
    if (runtime.transport === 'cloud') {
      wx.cloud?.init?.({ env: runtime.cloudEnvId, traceUser: true })
      void ensureAuth().catch(() => undefined)
      // 令牌已缓存时 ensureAuth 不会发任何请求; 而云托管空闲缩容后容器是冷的,
      // 用户首个真实请求(如 getMe)会撞上冷启动超时。这里用不查库的健康检查接口
      // 静默唤醒容器, 失败/超时都忽略(真实请求另有 withRetry 兜底)。
      void wx.cloud?.callContainer?.({
        config: { env: runtime.cloudEnvId },
        path: '/health/live',
        method: 'GET',
        header: { 'X-WX-SERVICE': runtime.cloudServiceName },
      }).catch(() => undefined)
    } else {
      void ensureAuth().catch(() => undefined)
    }
    this.checkUpdate()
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
