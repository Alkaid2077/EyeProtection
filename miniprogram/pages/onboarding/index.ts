import { ensureAuth, getProfiles, warmup } from '../../services/api'

Page({
  data: {
    ready: false,
    initFailed: false,
    initError: '',
    profile: null as any,
    avatarText: '',
    birthYearLabel: '',
  },
  preparing: false,

  onLoad() { void this.prepare() },
  onReady() { if (!this.data.ready) void this.prepare() },

  async prepare() {
    if (this.preparing || this.data.ready) return
    this.preparing = true
    this.setData({ initFailed: false, initError: '' })
    try {
      // 后台初始化: 鉴权 + 数据库探活 + 档案读取，完成前不放行主按钮。
      await ensureAuth()
      await warmup()
      const profiles = await getProfiles()
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item: any) => item.id === selectedId) || profiles[0]
      if (profile) {
        this.setData({
          profile,
          avatarText: String(profile.nickname || '娃').slice(0, 1),
          birthYearLabel: profile.birth_year ? `${profile.birth_year}年出生` : '',
        })
      }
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
    wx.setStorageSync('onboardingDone', true)
    wx.switchTab({ url: '/pages/record/index' })
  },
})
