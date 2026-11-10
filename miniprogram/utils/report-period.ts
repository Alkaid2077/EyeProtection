import type { ReportPeriod } from '../types/models'

function parseDate(value: string): Date {
  const [year, month, day] = value.split('-').map(Number)
  return new Date(year, month - 1, day)
}

function formatDate(value: Date): string {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
}

function weekStart(value: Date): Date {
  const result = new Date(value)
  result.setDate(result.getDate() - ((result.getDay() + 6) % 7))
  result.setHours(0, 0, 0, 0)
  return result
}

export function isCurrentReportPeriod(period: ReportPeriod, targetDate: string, today: string): boolean {
  const target = parseDate(targetDate)
  const current = parseDate(today)
  if (period === 'month') {
    return target.getFullYear() === current.getFullYear() && target.getMonth() === current.getMonth()
  }
  return formatDate(weekStart(target)) === formatDate(weekStart(current))
}

/** Move one complete calendar period. Moving into the current period returns today. */
export function shiftReportTarget(period: ReportPeriod, targetDate: string, direction: -1 | 1, today: string): string {
  const target = parseDate(targetDate)
  const current = parseDate(today)
  if (period === 'week') {
    const candidate = weekStart(target)
    candidate.setDate(candidate.getDate() + direction * 7)
    if (candidate.getTime() >= weekStart(current).getTime()) return today
    return formatDate(candidate)
  }
  const candidate = new Date(target.getFullYear(), target.getMonth() + direction, 1)
  const currentMonth = new Date(current.getFullYear(), current.getMonth(), 1)
  if (candidate.getTime() >= currentMonth.getTime()) return today
  return formatDate(candidate)
}

export function formatReportPeriodLabel(period: ReportPeriod, startDate: string, endDate: string, current: boolean): string {
  if (period === 'month') {
    const [year, month] = startDate.split('-').map(Number)
    return `${current ? '本月 · ' : ''}${year}年${month}月`
  }
  const compact = (value: string) => {
    const [, month, day] = value.split('-').map(Number)
    return `${month}月${day}日`
  }
  return `${current ? '本周 · ' : ''}${compact(startDate)}—${compact(endDate)}`
}
