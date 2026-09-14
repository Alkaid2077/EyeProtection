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
export interface OutdoorLog { id: number; profile_id: number; date: string; start_time: string | null; end_time: string | null; duration_minutes: number; location_text: string | null; activity_type: string | null; source: 'manual' | 'timer' | 'voice'; created_at: string }
export interface VoiceParseResult { valid: boolean; intent: 'outdoor_log' | 'unsupported'; date: string | null; start_time: string | null; end_time: string | null; duration_minutes: number | null; location: string | null; activity: string | null; needs_clarification: boolean; clarification_question: string | null }
export interface VoiceParseResponse { status: 'parsed' | 'clarification' | 'unsupported'; transcript: string | null; result: VoiceParseResult; remaining_quota: number }
export interface AIQuota { used: number; limit: number; remaining: number; date: string }
