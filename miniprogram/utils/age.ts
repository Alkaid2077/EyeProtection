function parseCalendarDate(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const parsed = new Date(year, month - 1, day)
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return null
  return { year, month, day }
}

export function calendarAgeLabel(birthDate: string, today: string): string {
  const birth = parseCalendarDate(birthDate)
  const now = parseCalendarDate(today)
  if (!birth || !now) return ''
  let months = (now.year - birth.year) * 12 + now.month - birth.month
  if (now.day < birth.day) months -= 1
  if (months < 0) return ''
  if (months === 0) return '未满1个月'
  if (months < 12) return `${months}个月`
  const years = Math.floor(months / 12)
  const remainingMonths = months % 12
  if (years < 3 && remainingMonths > 0) return `${years}岁${remainingMonths}个月`
  return `${years}岁`
}

export function approximateAgeLabel(birthYear: number, currentYear: number): string {
  const years = currentYear - birthYear
  return Number.isInteger(years) && years >= 0 ? `约${years}岁` : ''
}
