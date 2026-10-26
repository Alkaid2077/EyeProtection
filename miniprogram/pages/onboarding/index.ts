import { ensureAuth, getProfiles, warmup } from '../../services/api'

Page({
  data: {
    ready: false,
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
    try {
      // 后台初始化: 鉴权 + 数据库探活, 保证点"开始使用"时已加载完毕
      await ensureAuth()
      await warmup()
      try {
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
      } catch (_) {
        // 档案读取失败不阻塞进入, 主页面会自行重试
      }
      this.setData({ ready: true })
    } catch (error) {
      console.error('onboarding prepare failed', error)
      // 仍加载不完也允许进入, 业务请求另有重试兜底
      this.setData({ ready: true })
    } finally {
      this.preparing = false
    }
  },

  start() {
    wx.setStorageSync('onboardingDone', true)
    wx.switchTab({ url: '/pages/record/index' })
  },
})
