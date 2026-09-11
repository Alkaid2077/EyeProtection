export interface Profile { id: number; nickname: string; birth_year: number; daily_outdoor_goal_minutes: number }
export interface DailyMetrics { outdoor_minutes: number; daily_goal_minutes: number; remaining_minutes: number; goal_met: boolean }
export type TimerPhase = 'running' | 'confirm'
export interface TimerState {
  phase: TimerPhase
  profileId: number
  startedAt: number
  stoppedAt?: number
  date: string
  startTime: string
  endTime: string | null
  durationMinutes: number
  locationText: string
  crossedMidnight?: boolean
}
export interface OutdoorLog { id: number; profile_id: number; date: string; start_time: string | null; end_time: string | null; duration_minutes: number; location_text: string | null; source: 'manual' | 'timer'; created_at: string }
