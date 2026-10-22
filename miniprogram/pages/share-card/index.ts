import { getMonthlyLeaderboard, getPeriodReport, getProfiles } from '../../services/api'
import type { ShareCardData, ShareCardKind } from '../../utils/share-card'
import { monthlyShareCard, weeklyShareCard } from '../../utils/share-card'
import { localDate } from '../../utils/date'

Page({
  data: {
    loading: true,
    exporting: false,
    error: '',
    kind: 'weekly' as ShareCardKind,
    weekly: null as ShareCardData | null,
    monthly: null as ShareCardData | null,
    active: null as ShareCardData | null,
    imagePath: '',
    canvasReady: false,
  },

  onShow() { void this.load() },

  async load() {
    this.setData({ loading: true, error: '', imagePath: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) {
        wx.redirectTo({ url: '/pages/profile/create?first=1' })
        return
      }
      const selectedId = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selectedId) || profiles[0]
      const [report, leaderboard] = await Promise.all([
        getPeriodReport(profile.id, 'week', localDate()),
        getMonthlyLeaderboard(profile.id, 'friend', localDate()),
      ])
      const weekly = weeklyShareCard({
        outdoorTotalMinutes: report.outdoor_total_minutes,
        checkinDays: report.checkin_days,
        longestStreak: report.longest_streak,
      })
      const monthly = monthlyShareCard({
        checkinDays: leaderboard.current_checkin_days,
        earnedBadgeTitles: leaderboard.badges.filter((item) => item.earned).map((item) => item.title),
      })
      const active = this.data.kind === 'weekly' ? weekly : monthly
      this.setData({ weekly, monthly, active, loading: false })
      wx.nextTick(() => this.draw())
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      if (this.data.loading) this.setData({ loading: false })
    }
  },

  selectKind(event: any) {
    const kind = event.currentTarget.dataset.kind as ShareCardKind
    const active = kind === 'weekly' ? this.data.weekly : this.data.monthly
    this.setData({ kind, active, imagePath: '', canvasReady: false })
    wx.nextTick(() => this.draw())
  },

  draw() {
    const card = this.data.active
    if (!card) return
    this.setData({ canvasReady: false })
    const context = wx.createCanvasContext('shareCanvas', this)
    context.setFillStyle('#FFFDF8')
    context.fillRect(0, 0, 300, 380)
    context.setFillStyle('#F4B942')
    context.beginPath()
    context.arc(250, 52, 29, 0, Math.PI * 2)
    context.fill()
    context.setFillStyle('#52745C')
    context.setFontSize(14)
    context.fillText(card.eyebrow, 27, 46)
    context.setFillStyle('#252522')
    context.setFontSize(25)
    context.fillText(card.headline, 27, 103)
    context.setFillStyle('#5F5F58')
    context.setFontSize(12)
    context.fillText(card.detail, 27, 138)
    context.setStrokeStyle('#E9E3D5')
    context.moveTo(27, 165)
    context.lineTo(273, 165)
    context.stroke()
    context.setFillStyle('#6B501D')
    context.setFontSize(15)
    context.fillText(card.badge || '本周继续积累阳光', 27, 210)
    context.setFillStyle('#6F6F68')
    context.setFontSize(12)
    context.fillText(card.footer, 27, 313)
    context.setFillStyle('#344B3B')
    context.setFontSize(14)
    context.fillText('户眼侠', 27, 348)
    context.draw(false, () => this.setData({ canvasReady: true }))
  },

  exportImage() {
    if (!this.data.active || !this.data.canvasReady || this.data.exporting) return
    this.setData({ exporting: true, error: '' })
    wx.canvasToTempFilePath({
      canvasId: 'shareCanvas',
      width: 300,
      height: 380,
      destWidth: 1200,
      destHeight: 1520,
      success: (result: any) => {
        this.setData({ imagePath: result.tempFilePath })
        if (wx.showShareImageMenu) {
          wx.showShareImageMenu({
            path: result.tempFilePath,
            fail: () => this.setData({ error: '图片已生成，但微信分享菜单暂时不可用。请点击“预览并保存图片”，再从微信发送。' }),
          })
        } else {
          this.setData({ error: '当前微信版本不支持直接分享图片。请点击“预览并保存图片”，再从微信发送。' })
        }
      },
      fail: () => this.setData({ error: '分享图生成失败，请检查权限后重试；如果仍失败，请返回报告页重新打开分享卡片。' }),
      complete: () => this.setData({ exporting: false }),
    }, this)
  },

  previewImage() {
    if (!this.data.imagePath) {
      this.setData({ error: '请先生成分享图片。' })
      return
    }
    wx.previewImage({
      urls: [this.data.imagePath],
      fail: () => this.setData({ error: '图片预览失败，请重新生成分享图片后再试。' }),
    })
  },

  onShareAppMessage() {
    return { title: this.data.active?.headline || '一起积累户外阳光', path: '/pages/record/index', imageUrl: this.data.imagePath || '/images/share-card.jpg' }
  },
})
