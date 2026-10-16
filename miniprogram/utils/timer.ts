import type { TimerState } from '../types/models'

export const TIMER_STORAGE_KEY = 'outdoorTimer'
export const TIMER_WARNING_MINUTES = 12 * 60

function pad(value: number): string { return String(value).padStart(2, '0') }
export function localDateAt(timestamp: number): string {
  const value = new Date(timestamp)
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`
}
export function localTimeAt(timestamp: number): string {
  const value = new Date(timestamp)
  return `${pad(value.getHours())}:${pad(value.getMinutes())}`
}
export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(totalSeconds, 0)
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`
}

function clockMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number)
  return hours * 60 + minutes
}

export function buildTimerState(profileId: number, startedAt: number, stoppedAt: number, phase: 'confirm' = 'confirm'): TimerState {
  const crossedMidnight = localDateAt(startedAt) !== localDateAt(stoppedAt)
  return {
    phase,
    profileId,
    startedAt,
    stoppedAt,
    date: localDateAt(startedAt),
    startTime: localTimeAt(startedAt),
    endTime: crossedMidnight ? null : localTimeAt(stoppedAt),
    durationMinutes: crossedMidnight
      ? Math.floor(Math.max(stoppedAt - startedAt, 0) / 60000)
      : Math.max(clockMinutes(localTimeAt(stoppedAt)) - clockMinutes(localTimeAt(startedAt)), 0),
    locationText: '',
    crossedMidnight,
  }
}
export function readTimerState(): TimerState | null {
  const value = wx.getStorageSync(TIMER_STORAGE_KEY) as Partial<TimerState> | null
  if (!value) return null
  const validBase =
    (value.phase === 'running' || value.phase === 'confirm') &&
    Number.isInteger(value.profileId) &&
    Number(value.profileId) > 0 &&
    Number.isFinite(value.startedAt) &&
    Number(value.startedAt) > 0
  const validConfirmation =
    value.phase !== 'confirm' ||
    (Number.isFinite(value.stoppedAt) &&
      typeof value.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
      typeof value.startTime === 'string' &&
      (typeof value.endTime === 'string' || value.endTime === null) &&
      Number.isInteger(value.durationMinutes) &&
      Number(value.durationMinutes) >= 0 &&
      typeof value.locationText === 'string')
  if (!validBase || !validConfirmation) {
    wx.removeStorageSync(TIMER_STORAGE_KEY)
    return null
  }
  return value as TimerState
}
export function saveTimerState(state: TimerState): void { wx.setStorageSync(TIMER_STORAGE_KEY, state) }
export function clearTimerState(): void { wx.removeStorageSync(TIMER_STORAGE_KEY) }
