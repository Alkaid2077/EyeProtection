export function localDate(timestamp = Date.now()): string {
  const now = new Date(timestamp)
  const offset = now.getTimezoneOffset() * 60000
  return new Date(now.getTime() - offset).toISOString().slice(0, 10)
}
