import { createOutdoorPlan, deleteOutdoorPlan, getOutdoorPlans, updateOutdoorPlan } from '../../services/api'
import type { OutdoorPlan, OutdoorPlanWeekdayGroup } from '../../types/models'

interface PlanForm {
  weekday_group: OutdoorPlanWeekdayGroup
  start_time: string
  end_time: string
  enabled: boolean
}

function emptyForm(group: OutdoorPlanWeekdayGroup): PlanForm {
  return { weekday_group: group, start_time: '', end_time: '', enabled: true }
}

function toMinutes(hhmm: string): number {
  const [hours, minutes] = String(hhmm || '').split(':').map(Number)
  return hours * 60 + minutes
}

function shortTime(value: string): string {
  const text = String(value || '')
  return text.length >= 5 ? text.slice(0, 5) : text
}

function displayPlan(plan: OutdoorPlan): OutdoorPlan {
  return { ...plan, start_time: shortTime(plan.start_time), end_time: shortTime(plan.end_time) }
}

Page({
  data: {
    loading: true,
    plans: [] as OutdoorPlan[],
    weekdayPlans: [] as OutdoorPlan[],
    weekendPlans: [] as OutdoorPlan[],
    showEditor: false,
    editingId: 0,
    form: emptyForm('weekday'),
    saving: false,
    error: '',
  },
  pendingEditId: 0,

  onShow() { void this.load() },

  onLoad(options: any) {
    this.pendingEditId = Number(options?.edit) || 0
  },

  async load() {
    this.setData({ loading: true, error: '' })
    try {
      const profileId = Number(wx.getStorageSync('profileId'))
      if (!profileId) {
        wx.redirectTo({ url: '/pages/profile/index' })
        return
      }
      // API/旧数据可能带 HH:mm:ss；固定时段页面和后续编辑统一只展示、提交 HH:mm。
      const plans = (await getOutdoorPlans(profileId)).map(displayPlan)
      this.setData({
        plans,
        weekdayPlans: plans.filter((p: OutdoorPlan) => p.weekday_group === 'weekday'),
        weekendPlans: plans.filter((p: OutdoorPlan) => p.weekday_group === 'weekend'),
        loading: false,
      })
      if (this.pendingEditId) {
        const pending = plans.find((plan) => plan.id === this.pendingEditId)
        this.pendingEditId = 0
        if (pending) {
          this.setData({
            showEditor: true,
            editingId: pending.id,
            form: { weekday_group: pending.weekday_group, start_time: pending.start_time, end_time: pending.end_time, enabled: pending.enabled },
          })
        }
      }
    } catch (error) {
      this.setData({ error: (error as Error).message, loading: false })
    }
  },

  openAdd(e: any) {
    const group = e.currentTarget.dataset.group as OutdoorPlanWeekdayGroup
    this.setData({ showEditor: true, editingId: 0, form: emptyForm(group), error: '' })
  },

  openEdit(e: any) {
    const plan = this.data.plans.find((p: OutdoorPlan) => p.id === Number(e.currentTarget.dataset.id))
    if (!plan) return
    this.setData({
      showEditor: true,
      editingId: plan.id,
      form: { weekday_group: plan.weekday_group, start_time: plan.start_time, end_time: plan.end_time, enabled: plan.enabled },
      error: '',
    })
  },

  groupChange(e: any) {
    this.setData({ 'form.weekday_group': e.currentTarget.dataset.group })
  },

  startTimeChange(e: any) {
    this.setData({ 'form.start_time': e.detail.value, error: '' })
  },

  endTimeChange(e: any) {
    this.setData({ 'form.end_time': e.detail.value, error: '' })
  },

  enabledChange(e: any) {
    this.setData({ 'form.enabled': e.detail.value })
  },

  cancelEditor() {
    this.setData({ showEditor: false, editingId: 0, form: emptyForm('weekday'), error: '' })
  },

  async save() {
    if (this.data.saving) return
    const form = {
      ...this.data.form,
      start_time: shortTime(this.data.form.start_time),
      end_time: shortTime(this.data.form.end_time),
    }
    if (!form.start_time || !form.end_time) {
      this.setData({ error: '请选择开始和结束时间' })
      return
    }
    if (toMinutes(form.end_time) <= toMinutes(form.start_time)) {
      this.setData({ error: '结束时间要晚于开始时间' })
      return
    }
    // 同组内不允许与另一个启用时段重叠, 否则自动补记会在同一时段重复计分钟
    if (form.enabled) {
      const start = toMinutes(form.start_time)
      const end = toMinutes(form.end_time)
      const clash = this.data.plans.find((p: OutdoorPlan) =>
        p.id !== this.data.editingId &&
        p.enabled &&
        p.weekday_group === form.weekday_group &&
        start < toMinutes(p.end_time) &&
        toMinutes(p.start_time) < end,
      )
      if (clash) {
        this.setData({ error: `与已启用的 ${clash.start_time}–${clash.end_time} 时段重叠，请调整或先停用原时段` })
        return
      }
    }
    this.setData({ saving: true, error: '' })
    try {
      const profileId = Number(wx.getStorageSync('profileId'))
      if (this.data.editingId) {
        await updateOutdoorPlan(this.data.editingId, form)
      } else {
        await createOutdoorPlan(profileId, form)
      }
      wx.showToast({ title: '已保存', icon: 'success' })
      this.cancelEditor()
      await this.load()
    } catch (error) {
      this.setData({ error: (error as Error).message })
    } finally {
      this.setData({ saving: false })
    }
  },

  toggleEnabled(e: any) {
    const plan = this.data.plans.find((p: OutdoorPlan) => p.id === Number(e.currentTarget.dataset.id))
    if (!plan) return
    if (!plan.enabled) {
      const start = toMinutes(plan.start_time)
      const end = toMinutes(plan.end_time)
      const clash = this.data.plans.find((other: OutdoorPlan) =>
        other.id !== plan.id &&
        other.enabled &&
        other.weekday_group === plan.weekday_group &&
        start < toMinutes(other.end_time) &&
        toMinutes(other.start_time) < end,
      )
      if (clash) {
        this.setData({ error: `与已启用的 ${clash.start_time}–${clash.end_time} 时段重叠，请先调整或停用原时段` })
        return
      }
    }
    this.setData({ error: '' })
    void updateOutdoorPlan(plan.id, { enabled: !plan.enabled })
      .then(() => this.load())
      .catch((error) => this.setData({ error: (error as Error).message }))
  },

  remove(e: any) {
    const plan = this.data.plans.find((p: OutdoorPlan) => p.id === Number(e.currentTarget.dataset.id))
    if (!plan) return
    wx.showModal({
      title: '删除这个时段？',
      content: '删除后不再按该时段自动补记，已有记录不受影响。',
      confirmText: '删除',
      confirmColor: '#9D3F35',
      success: async (result: any) => {
        if (!result.confirm) return
        try {
          await deleteOutdoorPlan(plan.id)
          wx.showToast({ title: '已删除', icon: 'success' })
          await this.load()
        } catch (error) {
          this.setData({ error: (error as Error).message })
        }
      },
    })
  },
})
