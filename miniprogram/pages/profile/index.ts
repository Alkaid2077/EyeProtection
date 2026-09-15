import { deleteProfile, getProfiles } from '../../services/api'
import type { Profile } from '../../types/models'
Page({
  data: { profiles: [] as any[], selectedId: 0, error: '' },
  onShow() { void this.load() },
  async load() { try { this.setData({ profiles: await getProfiles(), selectedId: Number(wx.getStorageSync('profileId')) }) } catch (e) { this.setData({ error: (e as Error).message }) } },
  select(e: any) { const id = Number(e.currentTarget.dataset.id); wx.setStorageSync('profileId', id); this.setData({ selectedId: id }); wx.switchTab({ url: '/pages/record/index' }) },
  edit(e: any) { wx.navigateTo({ url: `/pages/profile/create?id=${e.currentTarget.dataset.id}` }) },
  remove(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    const profile = this.data.profiles.find((item: Profile) => item.id === id)
    wx.showModal({
      title: `删除${profile?.nickname || '这个档案'}？`,
      content: '该档案及其户外、视力、眼保健操和榜单设置会一并删除，此操作无法撤销。',
      confirmText: '删除',
      confirmColor: '#9D3F35',
      success: async (result: any) => {
        if (!result.confirm) return
        try {
          await deleteProfile(id)
          if (this.data.selectedId === id) wx.removeStorageSync('profileId')
          await this.load()
          const profiles = this.data.profiles
          if (profiles.length && !wx.getStorageSync('profileId')) {
            wx.setStorageSync('profileId', profiles[0].id)
            this.setData({ selectedId: profiles[0].id })
          }
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (error) { this.setData({ error: (error as Error).message }) }
      },
    })
  },
  create() { wx.navigateTo({ url: '/pages/profile/create' }) },
  openPrivacy() { wx.navigateTo({ url: '/pages/privacy/index' }) },
})
