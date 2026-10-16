import { ensureAuth } from './services/api'
import { getRuntimeConfig } from './config/runtime'

App({
  onLaunch() {
    const runtime = getRuntimeConfig()
    if (runtime.transport === 'cloud') {
      wx.cloud?.init?.({ env: runtime.cloudEnvId, traceUser: true })
    }
    void ensureAuth().catch(() => undefined)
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
