// 固定户外时段自动补记: app.ts onShow 触发, 成功完成后每日每档案只跑一次;
// 当前时间已过计划 end_time、当天该时段(start 前后 60 分钟)无已有记录、本地无补记标记时,
// 补一条 source='auto_plan' 的户外记录。用户可到今日页/往期记录删改。
import { createOutdoorLog, getOutdoorLogs, getOutdoorPlans } from '../services/api'
import { localDate } from './date'

let inflight = false

/** 只有本次检查完整结束且没有失败/延期时，才允许阻止当天再次补记。 */
export function shouldMarkAutoPlanDay(pendingFuture: boolean, failed: boolean, deferred: boolean): boolean {
  return !pendingFuture && !failed && !deferred
}

function toMinutes(hhmm: string): number {
  const [hours, minutes] = String(hhmm || '').split(':').map(Number)
  return hours * 60 + minutes
}

function nowHhmm(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

export async function autoFillPlansOnce(): Promise<void> {
  if (inflight) return
  const profileId = Number(wx.getStorageSync('profileId'))
  if (!profileId) return
  const date = localDate()
  const dayMark = `autoPlanRun:${profileId}:${date}`
  if (wx.getStorageSync(dayMark)) return

  inflight = true
  try {
    const dayOfWeek = new Date().getDay() // 0=周日, 6=周六
    const group = dayOfWeek === 0 || dayOfWeek === 6 ? 'weekend' : 'weekday'
    const nowMinutes = toMinutes(nowHhmm())

    const [plans, logs] = await Promise.all([getOutdoorPlans(profileId), getOutdoorLogs(profileId)])
    const todayLogs = logs.filter((log) => log.date === date)
    // 无起止时间的记录(手动/计时/语音只填了总时长)无法做时段重叠判断,
    // 后端按 duration_minutes 直接累加, 保守起见当天存在这类记录时不再自动补记, 避免重复计分钟。
    const hasUntimedLog = todayLogs.some((log) => !log.start_time || !log.end_time)
    // 仍有"未到结束时间"的启用时段时不打当日标记, 晚些 onShow 还会再试一次。
    let pendingFuture = false
    let failed = false
    // 有无起止时间的记录时无法安全判断时段重叠，先延期到用户修改/删除后
    // 再由下一次打开重试，不能把当天标记成“已完成”。
    const deferred = hasUntimedLog

    for (const plan of plans) {
      try {
        if (!plan.enabled || plan.weekday_group !== group) continue
        const start = toMinutes(plan.start_time)
        const end = toMinutes(plan.end_time)
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
        if (nowMinutes <= end) { pendingFuture = true; continue }
        const markKey = `autoPlanFilled:${profileId}:${date}:${plan.id}`
        if (wx.getStorageSync(markKey)) continue
        if (hasUntimedLog) continue
        // 当天该时段(start 前后 60 分钟内)已有记录则不补
        const overlapped = todayLogs.some((log) => {
          const ls = log.start_time ? toMinutes(log.start_time) : null
          const le = log.end_time ? toMinutes(log.end_time) : null
          if (ls === null || le === null) return false
          return !(le < start - 60 || ls > start + 60)
        })
        if (overlapped) continue
        await createOutdoorLog({
          profile_id: profileId,
          date,
          start_time: plan.start_time,
          end_time: plan.end_time,
          duration_minutes: end - start,
          location_text: null,
          activity_type: null,
          source: 'auto_plan',
        })
        wx.setStorageSync(markKey, true)
      } catch (error) {
        failed = true
        console.error('auto_plan_fill_one_failed', { planId: plan.id, error })
      }
    }
    if (shouldMarkAutoPlanDay(pendingFuture, failed, deferred)) wx.setStorageSync(dayMark, true)
  } catch (error) {
    console.error('auto_plan_fill_failed', error)
  } finally {
    inflight = false
  }
}
