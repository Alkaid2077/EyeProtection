import { downloadReportAudio, getDailyReport, getPeriodReport, getProfiles } from '../../services/api'
import type { DailyReport, PeriodReport, Profile, ReportPeriod } from '../../types/models'
import { localDate } from '../../utils/date'
import { openProfileSwitcher } from '../../utils/profile-navigation'

type ReportTab = 'day' | ReportPeriod

function comparisonText(report: PeriodReport, tab: ReportPeriod): string {
  const change = tab === 'week' ? report.change_vs_last_week : report.change_vs_last_month
  const previousLabel = tab === 'week' ? '上周' : '上月'
  if (change === null) return `暂无${previousLabel}数据可对比`
  if (change > 0) return `比${previousLabel}增加 ${Math.round(change * 100)}%`
  if (change < 0) return `比${previousLabel}减少 ${Math.abs(Math.round(change * 100))}%`
  return `与${previousLabel}基本持平`
}

Page({
  data: {
    loading: true,
    error: '',
    profile: null as Profile | null,
    activeTab: 'week' as ReportTab,
    daily: null as DailyReport | null,
    weekly: null as PeriodReport | null,
    monthly: null as PeriodReport | null,
    activeReport: null as DailyReport | PeriodReport | null,
    comparisonText: '',
    audioState: 'idle' as 'idle' | 'loading' | 'playing' | 'paused' | 'unavailable',
  },
  audio: null as any,

  onShow() { this.destroyAudio(); void this.load() },
  onHide() { if (this.audio && this.data.audioState === 'playing') { this.audio.pause(); this.setData({ audioState: 'paused' }) } },
  onUnload() { this.destroyAudio() },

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
      this.setData({ profile, daily: null, weekly: null, monthly: null, activeReport: null, comparisonText: '' })
      await this.fetchReport(this.data.activeTab, profile.id, localDate())
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  async selectTab(event: any) {
    const tab = event.currentTarget.dataset.tab as ReportTab
    this.destroyAudio()
    const cached = this.data[tab === 'day' ? 'daily' : tab === 'week' ? 'weekly' : 'monthly']
    if (cached) {
      this.setData({
        activeTab: tab,
        activeReport: cached,
        comparisonText: tab === 'day' ? '' : comparisonText(cached as PeriodReport, tab),
      })
      return
    }
    const profile = this.data.profile as Profile | null
    if (!profile) return
    this.setData({ activeTab: tab, loading: true, error: '' })
    try {
      await this.fetchReport(tab, profile.id, localDate())
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  async fetchReport(tab: ReportTab, profileId: number, targetDate: string) {
    if (tab === 'day') {
      const report = await getDailyReport(profileId, targetDate)
      this.setData({ daily: report, activeReport: report, comparisonText: '' })
      return
    }
    const report = await getPeriodReport(profileId, tab, targetDate)
    const key = tab === 'week' ? 'weekly' : 'monthly'
    this.setData({ [key]: report, activeReport: report, comparisonText: comparisonText(report, tab) })
  },

  openKnowledge() { wx.navigateTo({ url: '/pages/knowledge/index' }) },
  openShareCard() { wx.navigateTo({ url: '/pages/share-card/index' }) },
  destroyAudio() {
    if (this.audio) { this.audio.destroy(); this.audio = null }
    this.setData({ audioState: 'idle' })
  },
  async toggleReportAudio() {
    const profile = this.data.profile
    const tab = this.data.activeTab
    if (!profile || tab === 'day' || this.data.audioState === 'loading') return
    if (this.audio && this.data.audioState === 'playing') { this.audio.pause(); this.setData({ audioState: 'paused' }); return }
    if (this.audio && this.data.audioState === 'paused') { this.audio.play(); this.setData({ audioState: 'playing' }); return }
    this.setData({ audioState: 'loading' })
    try {
      const filePath = await downloadReportAudio(profile.id, tab, localDate())
      this.destroyAudio()
      this.audio = wx.createInnerAudioContext()
      this.audio.onPlay(() => this.setData({ audioState: 'playing' }))
      this.audio.onPause(() => this.setData({ audioState: 'paused' }))
      this.audio.onEnded(() => this.setData({ audioState: 'idle' }))
      this.audio.onError(() => { this.setData({ audioState: 'unavailable' }); wx.showToast({ title: '报告语音暂不可用', icon: 'none' }) })
      this.audio.src = filePath
      this.audio.play()
    } catch (error) {
      this.setData({ audioState: 'unavailable' })
      wx.showToast({ title: (error as Error).message, icon: 'none' })
    }
  },
  switchProfile() { openProfileSwitcher('/pages/reports/index') },
})
