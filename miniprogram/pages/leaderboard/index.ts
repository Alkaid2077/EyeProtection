import { getMonthlyLeaderboard, getProfiles, updateProfile } from '../../services/api'
import type { LeaderboardType, MonthlyLeaderboard, Profile } from '../../types/models'
import { openProfileSwitcher } from '../../utils/profile-navigation'

Page({
  data: {
    loading: true,
    saving: false,
    error: '',
    profile: null as Profile | null,
    boardType: 'friend' as LeaderboardType,
    leaderboard: null as MonthlyLeaderboard | null,
    displayNickname: '',
  },
  onShow() { void this.load() },
  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) {
        wx.redirectTo({ url: '/pages/profile/create?first=1' })
        return
      }
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selectedId) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      const leaderboard = await getMonthlyLeaderboard(profile.id, this.data.boardType)
      this.setData({ profile, leaderboard, displayNickname: profile.leaderboard_display_nickname || '' })
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },
  async switchBoard(e: any) {
    const boardType = e.currentTarget.dataset.type as LeaderboardType
    this.setData({ boardType })
    await this.load()
  },
  async toggleNational() {
    const profile = this.data.profile
    if (!profile || this.data.saving) return
    const displayNickname = this.data.displayNickname.trim()
    if (!profile.leaderboard_enabled && !displayNickname) {
      this.setData({ error: '请先填写全国榜公开昵称。' })
      return
    }
    this.setData({ saving: true, error: '' })
    try {
      const updated = await updateProfile(profile.id, {
        leaderboard_enabled: !profile.leaderboard_enabled,
        ...(profile.leaderboard_enabled ? {} : { leaderboard_display_nickname: displayNickname }),
      })
      this.setData({ profile: updated })
      if (this.data.boardType === 'national') {
        this.setData({ leaderboard: await getMonthlyLeaderboard(updated.id, 'national') })
      }
      wx.showToast({ title: updated.leaderboard_enabled ? '已开启全国匿名榜' : '已关闭全国匿名榜', icon: 'none' })
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ saving: false })
    }
  },
  displayNicknameInput(e: any) { this.setData({ displayNickname: e.detail.value, error: '' }) },
  switchProfile() { openProfileSwitcher('/pages/leaderboard/index') },
  onShareAppMessage() {
    return { title: '看看谁家娃户外打卡最勤', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
  onShareTimeline() {
    return { title: '看看谁家娃户外打卡最勤', query: '', imageUrl: '/images/share-card.jpg' }
  },
})
