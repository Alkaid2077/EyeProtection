import { createProfile, getProfiles, updateProfile } from '../../services/api'
import { PROFILE_NICKNAME_MAX_LENGTH } from '../../utils/profile'
import { approximateAgeLabel, calendarAgeLabel } from '../../utils/age'
import { localDate } from '../../utils/date'

function earliestChildDate(): string {
  const now = new Date()
  return `${now.getFullYear() - 18}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

Page({
  data: { profileId: 0, editing: false, nickname: '', nicknameMaxLength: PROFILE_NICKNAME_MAX_LENGTH, nicknameOverLimit: false, birthDate: '', birthPickerValue: localDate(), minBirthDate: earliestChildDate(), maxBirthDate: localDate(), agePreview: '', legacyBirthYear: 0, goal: '120', saving: false, error: '' },
  async onLoad(options: any) {
    const profileId = Number(options.id || 0)
    if (!profileId) return
    wx.setNavigationBarTitle({ title: '编辑儿童档案' })
    try {
      const profile = (await getProfiles()).find((item) => item.id === profileId)
      if (!profile) throw new Error('儿童档案不存在')
      this.setData({ profileId, editing: true, nickname: profile.nickname, nicknameOverLimit: profile.nickname.length > PROFILE_NICKNAME_MAX_LENGTH, birthDate: profile.birth_date || '', birthPickerValue: profile.birth_date || localDate(), agePreview: profile.birth_date ? calendarAgeLabel(profile.birth_date, localDate()) : approximateAgeLabel(profile.birth_year, new Date().getFullYear()), legacyBirthYear: profile.birth_date ? 0 : profile.birth_year, goal: String(profile.daily_outdoor_goal_minutes) })
    } catch (error) { this.setData({ error: (error as Error).message }) }
  },
  field(e: any) { const field = e.currentTarget.dataset.field; this.setData({ [field]: e.detail.value, ...(field === 'nickname' ? { nicknameOverLimit: String(e.detail.value).length > PROFILE_NICKNAME_MAX_LENGTH } : {}) }) },
  birthDateChange(e: any) { const birthDate = String(e.detail.value); this.setData({ birthDate, birthPickerValue: birthDate, agePreview: calendarAgeLabel(birthDate, localDate()), legacyBirthYear: 0, error: '' }) },
  async save() {
    const nickname = this.data.nickname.trim(), birthDate = this.data.birthDate, goal = Number(this.data.goal)
    if (!nickname) { this.setData({ error: '请填写昵称' }); return }
    if (nickname.length > PROFILE_NICKNAME_MAX_LENGTH) { this.setData({ error: `昵称最多 ${PROFILE_NICKNAME_MAX_LENGTH} 个字，请缩短后再保存`, nicknameOverLimit: true }); return }
    if (!birthDate || !calendarAgeLabel(birthDate, localDate())) { this.setData({ error: '请选择正确的出生日期' }); return }
    if (!Number.isInteger(goal) || goal <= 0 || goal > 1440) { this.setData({ error: '每日目标需为 1–1440 分钟' }); return }
    this.setData({ saving: true, error: '' })
    try {
      const data = { nickname, birth_date: birthDate, daily_outdoor_goal_minutes: goal }
      if (this.data.editing) {
        await updateProfile(this.data.profileId, data)
        wx.showToast({ title: '已更新', icon: 'success' })
        wx.navigateBack()
      } else {
        const profile = await createProfile(data)
        wx.setStorageSync('profileId', profile.id)
        wx.switchTab({ url: '/pages/record/index' })
      }
    }
    catch (e) { this.setData({ error: (e as Error).message, saving: false }) }
  },
})
