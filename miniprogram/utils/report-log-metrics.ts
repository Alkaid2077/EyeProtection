import type { OutdoorLog } from '../types/models'

export type TimedInterval = [number, number]

/** Parse a same-day HH:mm or HH:mm:ss value without using local Date parsing. */
export function clockMinutes(value: string | null | undefined): number | null {
  if (!value) return null
  const match = value.match(/^(\d{1,2}):(\d{2})/)
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

/** Merge valid same-day intervals; touching intervals form one continuous span. */
export function mergeTimedIntervals(logs: readonly OutdoorLog[]): TimedInterval[] {
  const intervals = logs
    .map((log) => [clockMinutes(log.start_time), clockMinutes(log.end_time)] as const)
    .filter((range): range is readonly [number, number] => range[0] !== null && range[1] !== null && range[1] > range[0])
    .map(([start, end]) => [start, end] as TimedInterval)
    .sort((left, right) => left[0] - right[0] || left[1] - right[1])

  const merged: TimedInterval[] = []
  for (const [start, end] of intervals) {
    const previous = merged[merged.length - 1]
    if (!previous || start > previous[1]) merged.push([start, end])
    else previous[1] = Math.max(previous[1], end)
  }
  return merged
}

/** Match the backend metric rule: timed union plus conservative untimed total. */
export function deduplicatedOutdoorMinutes(logs: readonly OutdoorLog[]): number {
  const timedTotal = mergeTimedIntervals(logs).reduce((sum, [start, end]) => sum + end - start, 0)
  const untimedTotal = logs.reduce((sum, log) => {
    const start = clockMinutes(log.start_time)
    const end = clockMinutes(log.end_time)
    if (start !== null && end !== null && end > start) return sum
    return sum + Math.max(0, Math.trunc(Number(log.duration_minutes) || 0))
  }, 0)
  return timedTotal + untimedTotal
}

export function groupLogsByDate(logs: readonly OutdoorLog[]): Record<string, OutdoorLog[]> {
  return logs.reduce<Record<string, OutdoorLog[]>>((groups, log) => {
    ;(groups[log.date] ||= []).push(log)
    return groups
  }, {})
}
