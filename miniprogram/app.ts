import { ensureAuth } from './services/api'

App({
  onLaunch() {
    void ensureAuth()
  },
})

