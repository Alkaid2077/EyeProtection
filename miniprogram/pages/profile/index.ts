import { getProfiles } from '../../services/api'
Page({
  data: { profiles: [] as any[], selectedId: 0, error: '' },
  onShow() { void this.load() },
  async load() { try { this.setData({ profiles: await getProfiles(), selectedId: Number(wx.getStorageSync('profileId')) }) } catch (e) { this.setData({ error: (e as Error).message }) } },
  select(e: any) { const id = Number(e.currentTarget.dataset.id); wx.setStorageSync('profileId', id); this.setData({ selectedId: id }); wx.showToast({ title: '已切换', icon: 'success' }) },
  create() { wx.navigateTo({ url: '/pages/profile/create' }) },
})

