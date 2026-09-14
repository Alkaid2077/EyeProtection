import { getDailyReport, getPeriodReport, getProfiles } from '../../services/api'
import type { DailyReport, PeriodReport, Profile, ReportPeriod } from '../../types/models'
import { localDate } from '../../utils/date'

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

  openVision() { wx.navigateTo({ url: '/pages/vision/index' }) },
  switchProfile() { wx.switchTab({ url: '/pages/profile/index' }) },
})
