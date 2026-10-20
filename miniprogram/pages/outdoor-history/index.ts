import { createOutdoorLog, deleteOutdoorLog, getOutdoorLogs, updateOutdoorLog } from '../../services/api'
import type { OutdoorLog } from '../../types/models'
import { localDate } from '../../utils/date'
import { clearWeatherRecommendationCache } from '../../utils/weather-recommendation-cache'

function toMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

function toTime(minutes: number): string | null {
  if (minutes < 0 || minutes >= 24 * 60) return null
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

type OutdoorForm = {
  date: string
  duration_minutes: string
  start_time: string
  end_time: string
  location_text: string
  activity_type: string
}

type LogGroup = {
  date: string
  totalMinutes: number
  expanded: boolean
  logs: OutdoorLog[]
}

function emptyForm(): OutdoorForm {
  return { date: localDate(), duration_minutes: '', start_time: '', end_time: '', location_text: '', activity_type: '' }
}

function formFromLog(log: OutdoorLog): OutdoorForm {
  return {
    date: log.date,
    duration_minutes: String(log.duration_minutes),
    start_time: log.start_time || '',
    end_time: log.end_time || '',
    location_text: log.location_text || '',
    activity_type: log.activity_type || '',
  }
}

function groupLogs(logs: OutdoorLog[], expandedDate: string): LogGroup[] {
  const byDate: Record<string, OutdoorLog[]> = {}
  logs.forEach((log) => {
    const key = String(log.date || '')
    if (!byDate[key]) byDate[key] = []
    byDate[key].push(log)
  })
  return Object.keys(byDate)
    .sort((a, b) => (a < b ? 1 : -1))
    .map((date) => ({
      date,
      totalMinutes: byDate[date].reduce((sum, log) => sum + (log.duration_minutes || 0), 0),
      expanded: date === expandedDate,
      logs: byDate[date],
    }))
}

Page({
  data: {
    loading: true,
    groups: [] as LogGroup[],
    showEditor: false,
    editingId: 0,
    form: emptyForm(),
    saving: false,
    error: '',
    filterStart: '',
    filterEnd: '',
    filterActive: false,
  },
  pendingEditId: 0,

  onLoad(options: any) {
    this.pendingEditId = Number(options && options.edit) || 0
  },

  onShow() { void this.load() },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profileId = Number(wx.getStorageSync('profileId'))
      if (!profileId) {
        wx.redirectTo({ url: '/pages/profile/index' })
        return
      }
      const allLogs = await getOutdoorLogs(profileId)
      // 按筛选条件过滤
      const filterStart = this.data.filterStart
      const filterEnd = this.data.filterEnd
      const filtered = filterStart || filterEnd
        ? allLogs.filter((log) => {
            const d = String(log.date || '')
            return (!filterStart || d >= filterStart) && (!filterEnd || d <= filterEnd)
          })
        : allLogs
      // 处理待展开的编辑目标
      let expandedDate = ''
      const pendingId = this.pendingEditId
      if (pendingId) {
        this.pendingEditId = 0
        const pendingLog = filtered.find((item) => item.id === pendingId)
        if (pendingLog) {
          expandedDate = String(pendingLog.date || '')
          this.setData({ form: formFromLog(pendingLog), editingId: pendingId, showEditor: true })
        }
      }
      this.setData({ groups: groupLogs(filtered, expandedDate) })
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ loading: false })
    }
  },

  toggleGroup(e: any) {
    const date = e.currentTarget.dataset.date as string
    const groups = this.data.groups.map((group: LogGroup) =>
      group.date === date ? { ...group, expanded: !group.expanded } : group,
    )
    this.setData({ groups })
  },

  startDateChange(e: any) {
    const filterStart = e.detail.value as string
    this.setData({ filterStart, filterActive: !!(filterStart || this.data.filterEnd) }, () => void this.load())
  },

  endDateChange(e: any) {
    const filterEnd = e.detail.value as string
    this.setData({ filterEnd, filterActive: !!(this.data.filterStart || filterEnd) }, () => void this.load())
  },

  clearFilter() {
    this.setData({ filterStart: '', filterEnd: '', filterActive: false }, () => void this.load())
  },

  input(e: any) {
    const field = e.currentTarget.dataset.field as string
    const value = e.detail.value as string
    if (field !== 'duration_minutes') {
      this.setData({ [`form.${field}`]: value })
      return
    }
    // 时长输入：与 manual-log 一致的即时联动
    const update: any = { 'form.duration_minutes': value, error: '' }
    const duration = Number(value)
    if (!value || !Number.isInteger(duration) || duration <= 0) {
      this.setData(update)
      return
    }
    const form = this.data.form
    if (form.start_time) {
      const endTime = toTime(toMinutes(form.start_time) + duration)
      if (!endTime) {
        update.error = '按当前开始时间计算，结束时间会超过当天'
        this.setData(update)
        return
      }
      update['form.end_time'] = endTime
    } else if (form.end_time) {
      const startTime = toTime(toMinutes(form.end_time) - duration)
      if (!startTime) {
        update.error = '按当前结束时间计算，开始时间会早于当天'
        this.setData(update)
        return
      }
      update['form.start_time'] = startTime
    }
    this.setData(update)
  },

  dateChange(e: any) {
    this.setData({ 'form.date': e.detail.value })
  },

  startTimeChange(e: any) {
    const form = { ...this.data.form, start_time: e.detail.value as string }
    if (form.start_time && form.end_time) {
      const start = toMinutes(form.start_time)
      const end = toMinutes(form.end_time)
      if (end <= start) {
        this.setData({ form: { ...form, duration_minutes: '' }, error: '结束时间必须晚于开始时间' })
        return
      }
      this.setData({ form: { ...form, duration_minutes: String(end - start) }, error: '' })
      return
    }
    this.setData({ form })
  },

  endTimeChange(e: any) {
    const form = { ...this.data.form, end_time: e.detail.value as string }
    if (form.start_time && form.end_time) {
      const start = toMinutes(form.start_time)
      const end = toMinutes(form.end_time)
      if (end <= start) {
        this.setData({ form: { ...form, duration_minutes: '' }, error: '结束时间必须晚于开始时间' })
        return
      }
      this.setData({ form: { ...form, duration_minutes: String(end - start) }, error: '' })
      return
    }
    this.setData({ form })
  },

  edit(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    const log = this.data.groups.flatMap((group: LogGroup) => group.logs).find((item: OutdoorLog) => item.id === id)
    if (log) {
      this.setData({ form: formFromLog(log), editingId: id, showEditor: true, error: '' })
    }
  },

  remove(e: any) {
    const id = Number(e.currentTarget.dataset.id)
    wx.showModal({
      title: '删除这条户外记录？',
      content: '删除后无法恢复，请确认。',
      confirmText: '删除',
      confirmColor: '#9D3F35',
      success: async (result: any) => {
        if (!result.confirm) return
        try {
          await deleteOutdoorLog(id)
          clearWeatherRecommendationCache()
          wx.showToast({ title: '已删除', icon: 'success' })
          await this.load()
        } catch (error) {
          this.setData({ error: (error as Error).message })
        }
      },
    })
  },

  cancelEdit() {
    this.setData({ showEditor: false, editingId: 0, form: emptyForm(), error: '' })
  },

  async save() {
    if (this.data.saving) return
    const form = this.data.form
    const duration = Number(form.duration_minutes)
    if (!form.duration_minutes || !Number.isInteger(duration) || duration <= 0) {
      this.setData({ error: '请填写有效时长' })
      return
    }
    if (!form.date) {
      this.setData({ error: '请选择日期' })
      return
    }
    // 兜底校验：开始/结束时间需同时填写或同时留空；都填写时结束需晚于开始
    // （时长与起止时间的一致性已由编辑时的即时联动保证，保存阶段不再硬校验差值）
    if (!!form.start_time !== !!form.end_time) {
      this.setData({ error: '开始和结束时间需同时填写或同时留空' })
      return
    }
    if (form.start_time && form.end_time && toMinutes(form.end_time) <= toMinutes(form.start_time)) {
      this.setData({ error: '结束时间必须晚于开始时间' })
      return
    }

    this.setData({ saving: true, error: '' })
    try {
      const profileId = Number(wx.getStorageSync('profileId'))
      const payload = {
        profile_id: profileId,
        date: form.date,
        duration_minutes: duration,
        start_time: form.start_time || null,
        end_time: form.end_time || null,
        location_text: form.location_text || null,
        activity_type: form.activity_type || null,
        source: 'manual' as const,
      }

      if (this.data.editingId) {
        await updateOutdoorLog(this.data.editingId, {
          date: form.date,
          duration_minutes: duration,
          start_time: form.start_time || null,
          end_time: form.end_time || null,
          location_text: form.location_text || null,
          activity_type: form.activity_type || null,
        })
      } else {
        await createOutdoorLog(payload)
      }

      clearWeatherRecommendationCache()
      wx.showToast({ title: this.data.editingId ? '已更新' : '已保存', icon: 'success' })
      this.setData({ showEditor: false, editingId: 0, form: emptyForm() })
      await this.load()
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ saving: false })
    }
  },
})
