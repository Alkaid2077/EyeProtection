// 固定户外时段自动补记: app.ts onShow 触发, 成功完成后每日每档案只跑一次;
// 当前时间已过计划 end_time、当天没有与该区间重叠的有时段记录、本地无补记标记时,
// 补一条 source='auto_plan' 的户外记录。用户可到今日页/往期记录删改。
import { createOutdoorLog, getOutdoorLogs, getOutdoorPlans } from '../services/api'
import { localDate } from './date'
import { readOutdoorSession } from './outdoor-session'
import { readTimerState } from './timer'

let inflight = false

/** 只有本次检查完整结束且没有失败/延期时，才允许阻止当天再次补记。 */
export function shouldMarkAutoPlanDay(pendingFuture: boolean, failed: boolean, deferred: boolean): boolean {
  return !pendingFuture && !failed && !deferred
}

export function toMinutes(hhmm: string): number {
  const [hours, minutes] = String(hhmm || '').split(':').map(Number)
  return hours * 60 + minutes
}

/**
 * Compare two same-day half-open time ranges.  A boundary touch (10:00–11:00
 * and 11:00–12:00) is not an overlap; an untimed or malformed range is never
 * treated as covering a plan.
 */
export function timeIntervalsOverlap(startA: number, endA: number, startB: number, endB: number): boolean {
  if (![startA, endA, startB, endB].every(Number.isFinite)) return false
  if (endA <= startA || endB <= startB) return false
  return startA < endB && startB < endA
}

export type TimeIntervalCoverage = 'none' | 'partial' | 'full'

/** Classify whether a timed log fully satisfies or only intersects a plan. */
export function classifyTimeIntervalCoverage(startA: number, endA: number, startB: number, endB: number): TimeIntervalCoverage {
  if (!timeIntervalsOverlap(startA, endA, startB, endB)) return 'none'
  return startA <= startB && endA >= endB ? 'full' : 'partial'
}

/** Return true when the union of valid intervals covers the whole target. */
export function timeIntervalsCoverRange(intervals: Array<[number, number]>, targetStart: number, targetEnd: number): boolean {
  if (![targetStart, targetEnd].every(Number.isFinite) || targetEnd <= targetStart) return false
  let cursor = targetStart
  const ranges = intervals
    .filter(([start, end]) => Number.isFinite(start) && Number.isFinite(end) && end > start && end > targetStart && start < targetEnd)
    .map(([start, end]) => [Math.max(start, targetStart), Math.min(end, targetEnd)] as [number, number])
    .sort((a, b) => a[0] - b[0])
  for (const [start, end] of ranges) {
    if (start > cursor) return false
    cursor = Math.max(cursor, end)
    if (cursor >= targetEnd) return true
  }
  return false
}

/** Only an auto-filled row is safe to remove from the plan checkbox action. */
export function isAutoPlanLogSource(source: unknown): boolean {
  return source === 'auto_plan'
}

function nowHhmm(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

export async function autoFillPlansOnce(): Promise<void> {
  if (inflight) return
  const profileId = Number(wx.getStorageSync('profileId'))
  if (!profileId) return
  // A foreground location session or timer may later create a real row for
  // the same period.  Defer plan filling until that session is confirmed or
  // cancelled so the estimate cannot race the real record.
  const outdoorSession = readOutdoorSession()
  const timerState = readTimerState()
  if (outdoorSession?.profileId === profileId || timerState?.profileId === profileId) return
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
    // Keep successful fills in the in-memory set so two overlapping plans do
    // not create duplicate minutes during the same open.
    const consideredLogs = todayLogs.slice() as typeof todayLogs
    // 无起止时间的记录(手动/计时/语音只填了总时长)无法做时段重叠判断,
    // 后端按 duration_minutes 直接累加, 保守起见当天存在这类记录时不再自动补记, 避免重复计分钟。
    const hasUntimedLog = todayLogs.some((log) => !log.start_time || !log.end_time)
    // 仍有"未到结束时间"的启用时段时不打当日标记, 晚些 onShow 还会再试一次。
    let pendingFuture = false
    let failed = false
    // 有无起止时间的记录时无法安全判断时段重叠，先延期到用户修改/删除后
    // 再由下一次打开重试，不能把当天标记成“已完成”。
    let deferred = hasUntimedLog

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
        // Only a log that fully contains the planned range satisfies it. A
        // partial intersection is deferred for user review; creating another
        // row would double-count the shared minutes.
        let hasPartialConflict = false
        const ranges: Array<[number, number]> = []
        consideredLogs.forEach((log) => {
          const ls = log.start_time ? toMinutes(log.start_time) : null
          const le = log.end_time ? toMinutes(log.end_time) : null
          if (ls === null || le === null) return
          const coverage = classifyTimeIntervalCoverage(ls, le, start, end)
          if (coverage === 'partial') hasPartialConflict = true
          if (coverage !== 'none') ranges.push([ls, le])
        })
        const coveredByUnion = timeIntervalsCoverRange(ranges, start, end)
        if (coveredByUnion || hasPartialConflict) {
          if (!coveredByUnion) deferred = true
          continue
        }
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
        consideredLogs.push({
          id: -plan.id,
          profile_id: profileId,
          date,
          start_time: plan.start_time,
          end_time: plan.end_time,
          duration_minutes: end - start,
          location_text: null,
          activity_type: null,
          source: 'auto_plan',
          created_at: new Date().toISOString(),
        })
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
