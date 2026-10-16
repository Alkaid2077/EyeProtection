export interface Profile { id: number; nickname: string; birth_year: number; birth_date: string | null; daily_outdoor_goal_minutes: number; leaderboard_enabled: boolean; leaderboard_display_nickname: string | null }
export interface Me { id: number; nickname: string; avatar_url: string | null; has_wechat: boolean }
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
export interface WeatherHour { time: string; temperature_c: number; precipitation_mm: number; precipitation_probability: number; uv_index: number; condition: string }
export interface RecommendationSlot { start: string; end: string; duration_minutes: number; weather: WeatherHour }
export interface WeatherRecommendation {
  profile_id: number
  date: string
  current_time: string
  outdoor_minutes: number
  daily_goal_minutes: number
  remaining_minutes: number
  checkin_earned: boolean
  location_available: boolean
  weather_available: boolean
  location_label?: string | null
  daily_low_temperature_c?: number | null
  daily_high_temperature_c?: number | null
  current_weather: WeatherHour | null
  recommended_slots: RecommendationSlot[]
  message: string
}

export interface DailyReport {
  profile_id: number
  date: string
  outdoor_minutes: number
  daily_goal_minutes: number
  goal_met: boolean
  checkin_earned: boolean
  suggestion: string
}

export type ReportPeriod = 'week' | 'month'

export interface PeriodReport {
  profile_id: number
  period_type: ReportPeriod
  start_date: string
  end_date: string
  days_in_period: number
  outdoor_total_minutes: number
  daily_average_minutes: number
  goal_days: number
  checkin_days: number
  longest_streak: number
  weekday_average_minutes: number
  weekend_average_minutes: number
  period_over_period_change: number | null
  change_vs_last_week: number | null
  change_vs_last_month: number | null
  interpretation: string
  interpretation_source: 'template' | 'llm'
}

export interface VisionRecord {
  id: number
  profile_id: number
  exam_date: string
  left_visual_acuity: number
  right_visual_acuity: number
  left_sphere: number | null
  right_sphere: number | null
  left_cylinder: number | null
  right_cylinder: number | null
  left_axis: number | null
  right_axis: number | null
  left_axial_length: number | null
  right_axial_length: number | null
  notes: string | null
  created_at: string
  updated_at: string
}

export interface VisionTrendPoint {
  exam_date: string
  left_visual_acuity: number
  right_visual_acuity: number
}

export interface VisionTrend {
  profile_id: number
  points: VisionTrendPoint[]
}

export interface ExerciseContent {
  content_version: string
  section_id: string
  title: string
  illustration_url: string | null
  instruction: string
  safety_note: string
  audio_url: string | null
  audio_status: 'unavailable' | 'available'
  ready: boolean
  duration_seconds: number
}

export interface ExercisePlan {
  id: number
  profile_id: number
  weekday: number
  planned_time: string
  enabled: boolean
  created_at: string
  updated_at: string
}

export interface ExerciseLog {
  id: number
  profile_id: number
  date: string
  planned_time: string | null
  completed_at: string
  content_version: string
  created_at: string
  updated_at: string
}

export type LeaderboardType = 'friend' | 'national'
export interface LeaderboardEntry { display_nickname: string; checkin_days: number; rank: number }
export interface MonthlyBadge { code: '5-days' | '10-days' | '20-days' | '28-days'; title: string; days_required: number; earned: boolean }
export interface MonthlyLeaderboard {
  profile_id: number
  month: string
  board_type: LeaderboardType
  scope_note: string
  opted_in: boolean
  entries: LeaderboardEntry[]
  current_checkin_days: number
  current_rank: number | null
  badges: MonthlyBadge[]
}

export interface KnowledgeCard {
  card_id: string
  title: string
  duration_seconds: number
  summary: string
  audio_url: string | null
  audio_status: 'available' | 'unavailable'
  content_version: string
  ready: boolean
}
