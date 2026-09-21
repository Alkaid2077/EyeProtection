import { ensureAuth } from './services/api'
import { getRuntimeConfig } from './config/runtime'

App({
  onLaunch() {
    const runtime = getRuntimeConfig()
    if (runtime.transport === 'cloud') {
      wx.cloud?.init?.({ env: runtime.cloudEnvId, traceUser: true })
    }
    void ensureAuth().catch(() => undefined)
  },
})
