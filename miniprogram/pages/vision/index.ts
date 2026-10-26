import { createVisionRecord, deleteVisionRecord, getProfiles, getVisionRecords, getVisionTrend, updateVisionRecord } from '../../services/api'
import type { Profile, VisionRecord, VisionTrendPoint } from '../../types/models'
import { localDate } from '../../utils/date'
import { openProfileSwitcher } from '../../utils/profile-navigation'

type VisionForm = {
  exam_date: string
  left_visual_acuity: string
  right_visual_acuity: string
  left_sphere: string
  right_sphere: string
  left_cylinder: string
  right_cylinder: string
  left_axis: string
  right_axis: string
  left_axial_length: string
  right_axial_length: string
  notes: string
}

type VisionDetail = { label: string; value: string }
type VisionRecordView = VisionRecord & { expanded: boolean; detailRows: VisionDetail[]; leftAcuity: string; rightAcuity: string }

function emptyForm(): VisionForm {
  return { exam_date: localDate(), left_visual_acuity: '', right_visual_acuity: '', left_sphere: '', right_sphere: '', left_cylinder: '', right_cylinder: '', left_axis: '', right_axis: '', left_axial_length: '', right_axial_length: '', notes: '' }
}

function formFromRecord(record: VisionRecord): VisionForm {
  const value = (item: number | null) => item === null ? '' : String(item)
  return { exam_date: record.exam_date, left_visual_acuity: formatAcuity(record.left_visual_acuity), right_visual_acuity: formatAcuity(record.right_visual_acuity), left_sphere: value(record.left_sphere), right_sphere: value(record.right_sphere), left_cylinder: value(record.left_cylinder), right_cylinder: value(record.right_cylinder), left_axis: value(record.left_axis), right_axis: value(record.right_axis), left_axial_length: value(record.left_axial_length), right_axial_length: value(record.right_axial_length), notes: record.notes || '' }
}

function formatAcuity(value: number): string {
  return Number(value).toFixed(1)
}

function detailRows(record: VisionRecord): VisionDetail[] {
  const rows: VisionDetail[] = [
    { label: '检查日期', value: record.exam_date },
    { label: '左眼裸眼视力', value: formatAcuity(record.left_visual_acuity) },
    { label: '右眼裸眼视力', value: formatAcuity(record.right_visual_acuity) },
  ]
  const optional = [
    ['左眼球镜 S', record.left_sphere], ['右眼球镜 S', record.right_sphere],
    ['左眼柱镜 C', record.left_cylinder], ['右眼柱镜 C', record.right_cylinder],
    ['左眼轴位 A', record.left_axis], ['右眼轴位 A', record.right_axis],
    ['左眼眼轴（mm）', record.left_axial_length], ['右眼眼轴（mm）', record.right_axial_length],
  ] as Array<[string, number | null]>
  optional.forEach(([label, value]) => {
    if (value !== null) rows.push({ label, value: String(value) })
  })
  if (record.notes) rows.push({ label: '备注', value: record.notes })
  return rows
}

function trendSummary(points: VisionTrendPoint[]): string {
  if (!points.length) return '还没有趋势数据'
  return points.map((point) => `${point.exam_date} 左眼 ${formatAcuity(point.left_visual_acuity)}，右眼 ${formatAcuity(point.right_visual_acuity)}`).join('；')
}

function hasAdvanced(record: VisionRecord): boolean {
  return [
    record.left_sphere, record.right_sphere, record.left_cylinder, record.right_cylinder,
    record.left_axis, record.right_axis, record.left_axial_length, record.right_axial_length,
  ].some((value) => value !== null)
}

Page({
  data: {
    loading: true,
    saving: false,
    error: '',
    profile: null as Profile | null,
    records: [] as VisionRecordView[],
    form: emptyForm(),
    showAdvanced: false,
    editingId: 0,
    trendPoints: [] as VisionTrendPoint[],
    trendSummary: '还没有趋势数据',
  },

  onShow() { void this.load() },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profiles = await getProfiles()
      if (!profiles.length) { wx.redirectTo({ url: '/pages/profile/create?first=1' }); return }
      const selected = Number(wx.getStorageSync('profileId'))
      const profile = profiles.find((item) => item.id === selected) || profiles[0]
      wx.setStorageSync('profileId', profile.id)
      const [records, trend] = await Promise.all([getVisionRecords(profile.id), getVisionTrend(profile.id)])
      const recordViews: VisionRecordView[] = records.map((record) => ({ ...record, expanded: false, detailRows: detailRows(record), leftAcuity: formatAcuity(record.left_visual_acuity), rightAcuity: formatAcuity(record.right_visual_acuity) }))
      const trendPoints = trend.points.slice(-7)
      this.setData(
        { profile, records: recordViews, trendPoints, trendSummary: trendSummary(trendPoints), form: emptyForm(), editingId: 0, showAdvanced: false },
        () => this.drawTrend(trendPoints),
      )
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ loading: false }) }
  },

  input(e: any) { this.setData({ [`form.${e.currentTarget.dataset.field}`]: e.detail.value }) },
  dateChange(e: any) { this.setData({ 'form.exam_date': e.detail.value }) },
  toggleAdvanced() { this.setData({ showAdvanced: !this.data.showAdvanced }) },
  startNew() { this.setData({ form: emptyForm(), editingId: 0, showAdvanced: false, error: '' }) },
  toggleDetails(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    const records = (this.data.records as VisionRecordView[]).map((record) => record.id === id ? { ...record, expanded: !record.expanded } : record)
    this.setData({ records })
  },
  edit(e: any) {
    const record = this.data.records.find((item: VisionRecordView) => item.id === Number(e.currentTarget.dataset.id))
    if (record) {
      this.setData({ form: formFromRecord(record), editingId: record.id, showAdvanced: hasAdvanced(record), error: '' })
      wx.pageScrollTo({ selector: '#vision-form', duration: 300 })
      wx.showToast({ title: '已载入编辑，可在顶部修改', icon: 'none', duration: 1500 })
    }
  },

  toNumber(value: string, label: string, required = false): number | null {
    const trimmed = String(value || '').trim()
    if (!trimmed) {
      if (required) throw new Error(`请填写${label}`)
      return null
    }
    const number = Number(trimmed)
    if (!Number.isFinite(number)) throw new Error(`${label}需要填写数字`)
    return number
  },

  buildPayload(): any {
    const form = this.data.form
    const payload: any = {
      exam_date: form.exam_date,
      left_visual_acuity: this.toNumber(form.left_visual_acuity, '左眼裸眼视力', true),
      right_visual_acuity: this.toNumber(form.right_visual_acuity, '右眼裸眼视力', true),
      notes: form.notes.trim() || null,
    }
    const pairs = [
      ['left_sphere', 'right_sphere', '球镜'],
      ['left_cylinder', 'right_cylinder', '柱镜'],
      ['left_axis', 'right_axis', '轴位'],
      ['left_axial_length', 'right_axial_length', '眼轴长度'],
    ] as const
    for (const [left, right, label] of pairs) {
      const leftValue = this.toNumber(form[left], `左眼${label}`)
      const rightValue = this.toNumber(form[right], `右眼${label}`)
      payload[left] = leftValue
      payload[right] = rightValue
    }
    return payload
  },

  async save() {
    if (this.data.saving) return
    try {
      const raw = this.buildPayload()
      const profileId = this.data.profile?.id
      if (!profileId) return
      this.setData({ saving: true, error: '' })
      if (this.data.editingId) {
        // 后端 PATCH 拒绝显式 null: 未填写的可选项直接省略(保持原值), 备注清空传空串而不是 null
        const optionalKeys = ['left_sphere', 'right_sphere', 'left_cylinder', 'right_cylinder', 'left_axis', 'right_axis', 'left_axial_length', 'right_axial_length']
        const payload: any = {
          exam_date: raw.exam_date,
          left_visual_acuity: raw.left_visual_acuity,
          right_visual_acuity: raw.right_visual_acuity,
          notes: raw.notes || '',
        }
        for (const key of optionalKeys) {
          if (raw[key] !== null) payload[key] = raw[key]
        }
        await updateVisionRecord(this.data.editingId, payload)
      } else {
        await createVisionRecord(profileId, raw)
      }
      wx.showToast({ title: this.data.editingId ? '已更新' : '已保存', icon: 'success' })
      await this.load()
    } catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ saving: false }) }
  },

  remove(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    wx.showModal({ title: '删除这条视力记录？', content: '删除后无法恢复，请确认。', confirmText: '删除', confirmColor: '#9D3F35', success: async (result: any) => {
      if (!result.confirm) return
      try { await deleteVisionRecord(id); wx.showToast({ title: '已删除', icon: 'success' }); await this.load() }
      catch (error) { this.setData({ error: (error as Error).message }) }
    } })
  },

  drawTrend(points: VisionTrendPoint[]) {
    const context = wx.createCanvasContext('vision-trend', this)
    const W = 300
    const H = 150
    context.clearRect(0, 0, W, H)
    const n = points.length
    if (!n) { context.draw(); return }
    const left = 24
    const right = 14
    const plotW = W - left - right
    const axisY = 108
    const x = (index: number) => n === 1 ? left + plotW / 2 : left + (index * plotW) / (n - 1)
    const values = points.flatMap((point) => [point.left_visual_acuity, point.right_visual_acuity])
    const min = Math.min(...values) - 0.1
    const max = Math.max(...values) + 0.1
    const plotTop = 14
    const plotH = axisY - plotTop
    const y = (value: number) => axisY - ((value - min) / Math.max(max - min, 0.1)) * plotH
    context.setStrokeStyle('#ece9e0'); context.setLineWidth(1); context.beginPath()
    context.moveTo(left - 8, axisY); context.lineTo(W - right + 8, axisY); context.stroke()
    if (n >= 2) {
      const drawSeries = (key: 'left_visual_acuity' | 'right_visual_acuity', color: string) => {
        context.beginPath(); context.setStrokeStyle(color); context.setLineWidth(2)
        points.forEach((point, index) => { const px = x(index); const py = y(point[key]); index === 0 ? context.moveTo(px, py) : context.lineTo(px, py) })
        context.stroke()
        points.forEach((point, index) => { context.beginPath(); context.setFillStyle(color); context.arc(x(index), y(point[key]), 3, 0, Math.PI * 2); context.fill() })
      }
      drawSeries('left_visual_acuity', '#8FBF9F')
      drawSeries('right_visual_acuity', '#E0A458')
    } else {
      const point = points[0]
      context.beginPath(); context.setFillStyle('#8FBF9F'); context.arc(x(0), y(point.left_visual_acuity), 3, 0, Math.PI * 2); context.fill()
      context.beginPath(); context.setFillStyle('#E0A458'); context.arc(x(0), y(point.right_visual_acuity), 3, 0, Math.PI * 2); context.fill()
    }
    context.setFillStyle('#999999'); context.setFontSize(10); context.setTextAlign('center')
    points.forEach((_point, index) => { context.fillText(`${index + 1}`, x(index), axisY + 18) })
    context.draw()
  },

  switchProfile() { openProfileSwitcher('/pages/vision/index') },
  onShareAppMessage() {
    return { title: '孩子的视力变化，一眼看清', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
  onShareTimeline() {
    return { title: '孩子的视力变化，一眼看清', query: '', imageUrl: '/images/share-card.jpg' }
  },
})
