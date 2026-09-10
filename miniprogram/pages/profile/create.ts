import { createProfile } from '../../services/api'
Page({
  data: { nickname: '', birthYear: String(new Date().getFullYear() - 8), goal: '120', saving: false, error: '' },
  field(e: any) { this.setData({ [e.currentTarget.dataset.field]: e.detail.value }) },
  async save() {
    const nickname = this.data.nickname.trim(), year = Number(this.data.birthYear), goal = Number(this.data.goal), current = new Date().getFullYear()
    if (!nickname) { this.setData({ error: '请填写昵称' }); return }
    if (!Number.isInteger(year) || year < current - 18 || year > current) { this.setData({ error: '请填写合理的出生年份' }); return }
    if (!Number.isInteger(goal) || goal <= 0 || goal > 1440) { this.setData({ error: '每日目标需为 1–1440 分钟' }); return }
    this.setData({ saving: true, error: '' })
    try { const profile = await createProfile({ nickname, birth_year: year, daily_outdoor_goal_minutes: goal }); wx.setStorageSync('profileId', profile.id); wx.switchTab({ url: '/pages/record/index' }) }
    catch (e) { this.setData({ error: (e as Error).message, saving: false }) }
  },
})

