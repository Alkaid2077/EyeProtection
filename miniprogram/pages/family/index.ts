import { bindFamily, createFamilyBindCode, getFamilyChildDailyMetrics, getFamilyChildOutdoorLogs, getFamilyMembers } from '../../services/api'
import type { DailyMetrics, FamilyMember, OutdoorLog } from '../../types/models'
import { localDate } from '../../utils/date'

interface ChildLogView {
  id: number
  timeText: string
  metaText: string
  duration: number
}

function shortTime(value: string | null): string {
  return value && value.length >= 5 ? value.slice(0, 5) : ''
}

function formatExpiry(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

Page({
  data: {
    mode: 'parent' as 'parent' | 'child',
    loading: false,
    members: [] as FamilyMember[],
    selectedChildId: 0,
    childMetrics: null as DailyMetrics | null,
    childLogs: [] as ChildLogView[],
    bindCode: '',
    bindExpires: '',
    codeInput: '',
    binding: false,
    generating: false,
    detailLoading: false,
    error: '',
    notice: '',
  },
  detailRequestSeq: 0,

  onShow() {
    if (this.data.mode === 'parent') void this.loadMembers()
    else void this.generateCode()
  },

  switchMode(e: any) {
    const mode = e.currentTarget.dataset.mode
    this.detailRequestSeq += 1
    this.setData({ mode, selectedChildId: 0, childMetrics: null, childLogs: [], detailLoading: false, error: '', notice: '' })
    if (mode === 'parent') void this.loadMembers()
    else void this.generateCode()
  },

  async loadMembers() {
    this.setData({ loading: true, error: '' })
    try {
      const members = await getFamilyMembers()
      this.setData({ members, loading: false })
    } catch (error) {
      this.setData({ error: (error as Error).message, loading: false })
    }
  },

  async openChild(e: any) {
    const childId = Number(e.currentTarget.dataset.id)
    if (this.data.selectedChildId === childId) {
      this.detailRequestSeq += 1
      this.setData({ selectedChildId: 0, childMetrics: null, childLogs: [], detailLoading: false })
      return
    }
    const seq = ++this.detailRequestSeq
    this.setData({ selectedChildId: childId, childMetrics: null, childLogs: [], detailLoading: true, error: '' })
    try {
      const [logs, metrics] = await Promise.all([
        getFamilyChildOutdoorLogs(childId),
        getFamilyChildDailyMetrics(childId, localDate()),
      ])
      // 用户在请求途中又点开了另一个孩子或收起了卡片, 丢弃过期响应, 避免串数据
      if (seq !== this.detailRequestSeq || this.data.selectedChildId !== childId) return
      const today = localDate()
      const childLogs: ChildLogView[] = logs
        .filter((log: OutdoorLog) => log.date === today)
        .map((log: OutdoorLog) => ({
          id: log.id,
          timeText: log.start_time && log.end_time ? `${shortTime(log.start_time)}–${shortTime(log.end_time)}` : '未填时间段',
          metaText: [log.activity_type, log.location_text].filter(Boolean).join(' · '),
          duration: log.duration_minutes || 0,
        }))
      this.setData({ childMetrics: metrics, childLogs, detailLoading: false })
    } catch (error) {
      if (seq !== this.detailRequestSeq) return
      this.setData({ error: (error as Error).message, detailLoading: false })
    }
  },

  onCodeInput(e: any) {
    this.setData({ codeInput: String(e.detail.value).trim() })
  },

  async addChild() {
    if (this.data.binding) return
    const code = this.data.codeInput
    if (!/^\d{6}$/.test(code)) {
      this.setData({ error: '请输入 6 位数字绑定码' })
      return
    }
    this.setData({ binding: true, error: '', notice: '' })
    try {
      await bindFamily(code)
      this.setData({ codeInput: '', binding: false, notice: '绑定成功' })
      await this.loadMembers()
    } catch (error) {
      this.setData({ error: (error as Error).message, binding: false })
    }
  },

  async generateCode() {
    if (this.data.generating) return
    const profileId = Number(wx.getStorageSync('profileId'))
    if (!profileId) {
      this.setData({ error: '请先选择孩子档案' })
      return
    }
    this.setData({ generating: true, error: '' })
    try {
      const result = await createFamilyBindCode(profileId)
      this.setData({ bindCode: result.code, bindExpires: formatExpiry(result.expires_at), generating: false })
    } catch (error) {
      this.setData({ error: (error as Error).message, generating: false })
    }
  },
})
