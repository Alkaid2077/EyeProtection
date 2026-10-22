import { getProfiles, getVisionTrend } from '../../services/api'
import type { Profile, VisionTrendPoint } from '../../types/models'

function formatAcuity(value: number): string {
  return Number(value).toFixed(1)
}

Page({
  data: {
    profile: null as Profile | null,
    trendPoints: [] as VisionTrendPoint[],
    trendSummary: '',
  },

  onShow() { void this.load() },

  async load() {
    try {
      const profiles = await getProfiles()
      if (!profiles.length) return
      const selected = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selected) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      const trend = await getVisionTrend(profile.id)
      const points = trend.points.slice(-12)
      const summary = points.map((p) => `${p.exam_date} 左眼${formatAcuity(p.left_visual_acuity)} 右眼${formatAcuity(p.right_visual_acuity)}`).join('；')
      this.setData({ profile, trendPoints: points, trendSummary: summary }, () => this.drawTrend(points))
    } catch (error) {
      wx.showToast({ title: (error as Error).message, icon: 'none' })
    }
  },

  drawTrend(points: VisionTrendPoint[]) {
    const context = wx.createCanvasContext('vision-trend', this)
    context.clearRect(0, 0, 320, 220)
    if (points.length < 2) { context.draw(); return }
    const values = points.flatMap((p) => [p.left_visual_acuity, p.right_visual_acuity])
    const min = Math.min(...values) - 0.1
    const max = Math.max(...values) + 0.1
    const chartW = 280
    const chartH = 150
    const padL = 30
    const padT = 20
    const x = (i: number) => padL + (i * chartW) / (points.length - 1)
    const y = (v: number) => padT + chartH - ((v - min) / Math.max(max - min, 0.1)) * chartH

    // Y轴刻度
    context.setFontSize(10)
    context.setFillStyle('#999')
    const step = (max - min) / 3
    for (let i = 0; i <= 3; i++) {
      const v = min + step * i
      const py = y(v)
      context.fillText(v.toFixed(1), 5, py + 3)
      context.setStrokeStyle('#f0ede5')
      context.setLineWidth(1)
      context.beginPath()
      context.moveTo(padL, py)
      context.lineTo(padL + chartW, py)
      context.stroke()
    }

    const drawSeries = (key: 'left_visual_acuity' | 'right_visual_acuity', color: string) => {
      context.beginPath()
      context.setStrokeStyle(color)
      context.setLineWidth(2.5)
      points.forEach((p, i) => { i === 0 ? context.moveTo(x(i), y(p[key])) : context.lineTo(x(i), y(p[key])) })
      context.stroke()
      points.forEach((p, i) => {
        context.beginPath()
        context.setFillStyle(color)
        context.arc(x(i), y(p[key]), 4, 0, Math.PI * 2)
        context.fill()
      })
    }
    drawSeries('left_visual_acuity', '#8FBF9F')
    drawSeries('right_visual_acuity', '#A9CBE8')

    // X轴日期
    context.setFontSize(9)
    context.setFillStyle('#999')
    points.forEach((p, i) => {
      if (i % Math.ceil(points.length / 5) === 0 || i === points.length - 1) {
        context.fillText(p.exam_date.slice(5), x(i) - 14, padT + chartH + 15)
      }
    })
    context.draw()
  },

  onShareAppMessage() {
    return { title: '孩子的视力趋势，一眼看清', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
})
