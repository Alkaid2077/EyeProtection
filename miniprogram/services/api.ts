import type { AIQuota, DailyMetrics, DailyReport, ExerciseContent, ExerciseLog, ExercisePlan, KnowledgeCard, MonthlyLeaderboard, OutdoorLog, PeriodReport, Profile, ReportPeriod, VisionRecord, VisionTrend, VoiceParseResponse, WeatherRecommendation } from '../types/models'
import { getRuntimeConfig, networkFailureMessage } from '../config/runtime'

let authInFlight: Promise<void> | null = null

function request<T>(options: any, retryUnauthorized = true): Promise<T> {
  const runtime = getRuntimeConfig()
  return new Promise((resolve, reject) => wx.request({
    ...options,
    url: `${runtime.apiBaseUrl}${options.url}`,
    timeout: runtime.requestTimeoutMs,
    header: { 'content-type': 'application/json', Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}`, ...options.header },
    success: (response: any) => {
      if (response.statusCode >= 200 && response.statusCode < 300) { resolve(response.data as T); return }
      if (response.statusCode === 401 && retryUnauthorized && !String(options.url || '').startsWith('/auth/')) {
        wx.removeStorageSync('accessToken')
        void ensureAuth().then(() => request<T>(options, false)).then(resolve, reject)
        return
      }
      reject(new Error(response.data?.detail || '请求失败'))
    },
    fail: (error: any) => reject(new Error(networkFailureMessage(error))),
  }))
}

export function ensureAuth(): Promise<void> {
  let runtime
  try {
    runtime = getRuntimeConfig()
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error('小程序服务配置无效'))
  }
  if (!runtime.allowDevelopmentAuth) {
    if (String(wx.getStorageSync('accessToken') || '').startsWith('dev:')) wx.removeStorageSync('accessToken')
    if (wx.getStorageSync('accessToken')) return Promise.resolve()
    if (!authInFlight) {
      authInFlight = new Promise<string>((resolve, reject) => {
        wx.login({
          success: (loginResult: any) => loginResult.code
            ? resolve(loginResult.code)
            : reject(new Error('微信登录未取得临时凭证，请重试')),
          fail: () => reject(new Error('微信登录失败，请检查网络后重试')),
        })
      })
        .then((code) => request<{ access_token: string }>({
          url: '/auth/wechat',
          method: 'POST',
          data: { code },
          header: { Authorization: '' },
        }))
        .then((result) => { wx.setStorageSync('accessToken', result.access_token) })
        .finally(() => { authInFlight = null })
    }
    return authInFlight
  }
  if (wx.getStorageSync('accessToken')) return Promise.resolve()
  if (!authInFlight) {
    authInFlight = request<{ access_token: string }>({ url: '/auth/dev', method: 'POST', data: { dev_subject: 'miniprogram-local-parent' }, header: { Authorization: '' } })
      .then((result) => { wx.setStorageSync('accessToken', result.access_token) })
      .finally(() => { authInFlight = null })
  }
  return authInFlight
}

async function ready(): Promise<void> { await ensureAuth() }
export async function getProfiles(): Promise<Profile[]> { await ready(); return request({ url: '/profiles' }) }
type ProfileInput = Pick<Profile, 'nickname' | 'daily_outdoor_goal_minutes'> & { birth_date?: string; birth_year?: number; leaderboard_enabled?: boolean; leaderboard_display_nickname?: string }
export async function createProfile(data: ProfileInput): Promise<Profile> { await ready(); return request({ url: '/profiles', method: 'POST', data }) }
export async function updateProfile(profileId: number, data: Partial<ProfileInput>): Promise<Profile> { await ready(); return request({ url: `/profiles/${profileId}`, method: 'PATCH', data }) }
export async function deleteProfile(profileId: number): Promise<void> { await ready(); await request({ url: `/profiles/${profileId}`, method: 'DELETE' }) }
export async function getDailyMetrics(profileId: number, date: string): Promise<DailyMetrics> { await ready(); return request({ url: `/metrics/daily?profile_id=${profileId}&date=${date}` }) }
export async function createOutdoorLog(data: { profile_id: number; date: string; start_time: string | null; end_time: string | null; duration_minutes: number; location_text: string | null; activity_type?: string | null; source?: 'manual' | 'timer' | 'voice' }): Promise<OutdoorLog> { await ready(); return request({ url: '/outdoor-logs', method: 'POST', data }) }
export async function getAIQuota(): Promise<AIQuota> { await ready(); return request({ url: '/ai/quota' }) }
export async function parseVoiceText(profileId: number, text: string): Promise<VoiceParseResponse> { await ready(); return request({ url: '/ai/voice/parse-text', method: 'POST', data: { profile_id: profileId, text } }) }
export function parseVoiceAudio(filePath: string, profileId: number, durationSeconds: number): Promise<VoiceParseResponse> {
  return new Promise((resolve, reject) => {
    void ensureAuth().then(() => {
      const runtime = getRuntimeConfig()
      return wx.uploadFile({ url: `${runtime.apiBaseUrl}/ai/voice/parse`, timeout: runtime.requestTimeoutMs, filePath, name: 'audio', formData: { profile_id: String(profileId), duration_seconds: String(Math.max(1, Math.round(durationSeconds))) }, header: { Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}` }, success: (response: any) => { try { const data = JSON.parse(response.data); response.statusCode >= 200 && response.statusCode < 300 ? resolve(data) : reject(new Error(data?.detail || '语音解析失败')) } catch (_) { reject(new Error('语音解析返回格式错误')) } }, fail: (error: any) => reject(new Error(networkFailureMessage(error))) })
    }).catch((error) => reject(error instanceof Error ? error : new Error('语音上传失败')))
  })
}

export async function getWeatherRecommendation(profileId: number, location?: { latitude: number; longitude: number }): Promise<WeatherRecommendation> {
  await ready()
  return request({ url: '/weather/recommendation', method: 'POST', data: { profile_id: profileId, ...location } })
}

export async function getDailyReport(profileId: number, date: string): Promise<DailyReport> {
  await ready()
  return request({ url: `/reports/daily?profile_id=${profileId}&date=${date}` })
}

export async function getPeriodReport(profileId: number, period: ReportPeriod, date: string): Promise<PeriodReport> {
  await ready()
  return request({ url: `/reports/${period === 'week' ? 'weekly' : 'monthly'}?profile_id=${profileId}&date=${date}` })
}

export type VisionRecordInput = Omit<VisionRecord, 'id' | 'profile_id' | 'created_at' | 'updated_at'>

export async function getVisionRecords(profileId: number): Promise<VisionRecord[]> {
  await ready()
  return request({ url: `/vision-records?profile_id=${profileId}` })
}

export async function createVisionRecord(profileId: number, data: VisionRecordInput): Promise<VisionRecord> {
  await ready()
  return request({ url: '/vision-records', method: 'POST', data: { profile_id: profileId, ...data } })
}

export async function updateVisionRecord(recordId: number, data: VisionRecordInput): Promise<VisionRecord> {
  await ready()
  return request({ url: `/vision-records/${recordId}`, method: 'PATCH', data })
}

export async function deleteVisionRecord(recordId: number): Promise<void> {
  await ready()
  await request({ url: `/vision-records/${recordId}`, method: 'DELETE' })
}

export async function getVisionTrend(profileId: number): Promise<VisionTrend> {
  await ready()
  return request({ url: `/vision-trend?profile_id=${profileId}` })
}

export async function getExerciseContent(): Promise<ExerciseContent[]> {
  await ready()
  return request({ url: '/exercise-content' })
}

export async function getExercisePlans(profileId: number): Promise<ExercisePlan[]> {
  await ready()
  return request({ url: `/exercise-plans?profile_id=${profileId}` })
}

export async function createExercisePlan(profileId: number, data: { weekday: number; planned_time: string; enabled: boolean }): Promise<ExercisePlan> {
  await ready()
  return request({ url: '/exercise-plans', method: 'POST', data: { profile_id: profileId, ...data } })
}

export async function updateExercisePlan(planId: number, data: Partial<{ weekday: number; planned_time: string; enabled: boolean }>): Promise<ExercisePlan> {
  await ready()
  return request({ url: `/exercise-plans/${planId}`, method: 'PATCH', data })
}

export async function deleteExercisePlan(planId: number): Promise<void> {
  await ready()
  await request({ url: `/exercise-plans/${planId}`, method: 'DELETE' })
}

export async function getExerciseLogs(profileId: number, date?: string): Promise<ExerciseLog[]> {
  await ready()
  const dateQuery = date ? `&date=${date}` : ''
  return request({ url: `/exercise-logs?profile_id=${profileId}${dateQuery}` })
}

export async function completeExercise(data: { profile_id: number; date: string; planned_time: string | null; content_version: string }): Promise<ExerciseLog> {
  await ready()
  return request({ url: '/exercise-logs', method: 'POST', data: { ...data, completed: true } })
}

export async function getMonthlyLeaderboard(profileId: number, boardType: 'friend' | 'national', date?: string): Promise<MonthlyLeaderboard> {
  await ready()
  const dateQuery = date ? '&date=' + date : ''
  return request({ url: '/leaderboards/monthly?profile_id=' + profileId + '&board_type=' + boardType + dateQuery })
}

export async function getKnowledgeCards(): Promise<KnowledgeCard[]> {
  await ready()
  return request({ url: '/knowledge-cards' })
}

export function downloadReportAudio(profileId: number, period: ReportPeriod, date: string): Promise<string> {
  return new Promise((resolve, reject) => {
    void ensureAuth().then(() => {
      const runtime = getRuntimeConfig()
      return wx.downloadFile({
      url: `${runtime.apiBaseUrl}/reports/${period === 'week' ? 'weekly' : 'monthly'}/audio?profile_id=${profileId}&date=${date}`,
      timeout: runtime.requestTimeoutMs,
      header: { Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}` },
      success: (response: any) => response.statusCode >= 200 && response.statusCode < 300
        ? resolve(response.tempFilePath)
        : reject(new Error('报告语音暂不可用，文字报告仍可正常查看')),
      fail: () => reject(new Error('报告语音暂不可用，文字报告仍可正常查看')),
    })}).catch(() => reject(new Error('报告语音暂不可用，文字报告仍可正常查看')))
  })
}
