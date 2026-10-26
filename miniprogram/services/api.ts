import type { AIQuota, DailyMetrics, DailyReport, ExerciseContent, ExerciseLog, ExercisePlan, EyeCareLog, FamilyBindCode, FamilyMember, KnowledgeCard, Me, MonthlyLeaderboard, OutdoorLog, OutdoorPlan, OutdoorPlanWeekdayGroup, PeriodReport, Profile, ReportPeriod, VisionRecord, VisionTrend, VoiceParseResponse, WeatherRecommendation } from '../types/models'
import { getRuntimeConfig, networkFailureMessage, requestTimeoutFor } from '../config/runtime'
import { COLD_START_RETRY_POLICY, WARMUP_RETRY_POLICY, withRetry } from '../utils/retry'

let authInFlight: Promise<void> | null = null

// 普通业务请求的重试策略: 选用冷启动专用策略(首次 + 2 次重试, 1200ms 起退避封顶 4s)。
// 云托管空闲缩容后, 慢冷启动(10~18s)在单次 20s 超时 + 1 次重试下容易耗尽; 多给两次机会
// 命中已热实例, 429/5xx 才会进入重试, 4xx 业务错误直接抛出。
const DEFAULT_HTTP_RETRY = COLD_START_RETRY_POLICY
// wx.login 偶发失败(弱网/微信侧抖动)时也值得快速重试一次。
const LOGIN_RETRY = { maxAttempts: 2, baseDelayMs: 500, maxDelayMs: 1000 }

/** 服务端瞬时错误: 网关/容器冷启动返回的 5xx 与频控 429, 重试有机会成功 */
class RetryableHttpError extends Error {
  statusCode: number
  data: any
  constructor(statusCode: number, data: any) {
    super(`服务暂时不可用(${statusCode})`)
    this.statusCode = statusCode
    this.data = data
  }
}

function isRetryableStatus(statusCode: number): boolean {
  return statusCode === 429 || statusCode === 500 || statusCode === 502 || statusCode === 503 || statusCode === 504
}

function authHeader(extra?: Record<string, string>): Record<string, string> {
  return {
    'content-type': 'application/json',
    Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}`,
    ...extra,
  }
}

function responseData(data: any): any {
  if (typeof data !== 'string') return data
  try { return JSON.parse(data) } catch (_) { return data }
}

export function readableApiDetail(detail: unknown): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const messages = detail.map((item) => readableApiDetail(item)).filter(Boolean)
    return messages.join('；')
  }
  if (detail && typeof detail === 'object') {
    const item = detail as Record<string, unknown>
    const location = Array.isArray(item.loc)
      ? item.loc.map((part) => String(part)).filter((part) => !['body', 'query', 'path'].includes(part)).join(' / ')
      : ''
    const message = readableApiDetail(item.msg) || readableApiDetail(item.message) || readableApiDetail(item.detail)
    return location && message ? `${location}：${message}` : message
  }
  return ''
}

function responseError(data: any, fallback: string): Error {
  const payload = responseData(data)
  return new Error(readableApiDetail(payload?.detail) || readableApiDetail(payload?.message) || fallback)
}

function cloudRequestOptions(options: any, runtime: ReturnType<typeof getRuntimeConfig>): any {
  const request: any = {
    config: { env: runtime.cloudEnvId },
    path: options.url,
    method: options.method || 'GET',
    timeout: options.timeout || requestTimeoutFor(options.url, runtime),
    header: {
      ...authHeader(options.header),
      // This header selects the Cloud Run service; it is not a public URL.
      'X-WX-SERVICE': runtime.cloudServiceName,
    },
  }
  if (options.data !== undefined) request.data = options.data
  if (options.dataType) request.dataType = options.dataType
  if (options.responseType) request.responseType = options.responseType
  return request
}

/** 单次 callContainer 尝试: 网络层失败抛带 retryable 标记的错误, 5xx/429 抛 RetryableHttpError */
async function callContainerAttempt(options: any, runtime: ReturnType<typeof getRuntimeConfig>): Promise<any> {
  if (!wx.cloud?.callContainer) throw new Error('微信云托管未初始化，请重新打开小程序')
  let response: any
  try {
    response = await wx.cloud.callContainer(cloudRequestOptions(options, runtime))
  } catch (error) {
    const detail = error as { errMsg?: string; message?: string; code?: string | number }
    console.error('cloud.callContainer failed', { path: options.url, errMsg: detail?.errMsg, message: detail?.message, code: detail?.code })
    const wrapped = new Error(networkFailureMessage(detail))
    ;(wrapped as any).retryable = true
    throw wrapped
  }
  if (isRetryableStatus(response.statusCode)) throw new RetryableHttpError(response.statusCode, response.data)
  return response
}

async function callCloudContainer(options: any, runtime: ReturnType<typeof getRuntimeConfig>, retryUnauthorized = true): Promise<any> {
  const response = await withRetry(
    () => callContainerAttempt(options, runtime),
    (error) => Boolean(error?.retryable) || error instanceof RetryableHttpError,
    DEFAULT_HTTP_RETRY,
  )
  if (response.statusCode === 401 && retryUnauthorized && !String(options.url || '').startsWith('/auth/')) {
    wx.removeStorageSync('accessToken')
    await ensureAuth()
    return callCloudContainer(options, runtime, false)
  }
  return response
}

function request<T>(options: any, retryUnauthorized = true): Promise<T> {
  const runtime = getRuntimeConfig()
  if (runtime.transport === 'cloud') {
    return callCloudContainer(options, runtime, retryUnauthorized)
      .then((response) => {
        if (response.statusCode >= 200 && response.statusCode < 300) return responseData(response.data) as T
        throw responseError(response.data, '请求失败')
      })
      .catch((error: any) => {
        // 重试耗尽后的 5xx/429: 用后端返回体拼出可读错误, 而不是丢一个裸状态码
        if (error instanceof RetryableHttpError) throw responseError(error.data, '请求失败')
        throw error
      })
  }
  // 本地开发传输: 与云托管分支保持同一套网络层重试语义
  return withRetry(
    () => new Promise<any>((resolve, reject) => wx.request({
      ...options,
      url: `${runtime.apiBaseUrl}${options.url}`,
      timeout: requestTimeoutFor(options.url, runtime),
      header: authHeader(options.header),
      success: (response: any) => {
        if (isRetryableStatus(response.statusCode)) { reject(new RetryableHttpError(response.statusCode, response.data)); return }
        resolve(response)
      },
      fail: (error: any) => {
        const wrapped = new Error(networkFailureMessage(error))
        ;(wrapped as any).retryable = true
        reject(wrapped)
      },
    })),
    (error) => Boolean(error?.retryable) || error instanceof RetryableHttpError,
    DEFAULT_HTTP_RETRY,
  )
    .then((response: any) => {
      if (response.statusCode >= 200 && response.statusCode < 300) return response.data as T
      if (response.statusCode === 401 && retryUnauthorized && !String(options.url || '').startsWith('/auth/')) {
        wx.removeStorageSync('accessToken')
        return ensureAuth().then(() => request<T>(options, false))
      }
      throw responseError(response.data, '请求失败')
    })
    .catch((error: any) => {
      if (error instanceof RetryableHttpError) throw responseError(error.data, '请求失败')
      throw error
    })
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
      // wx.login 的 code 是一次性的: 若首次 /auth/wechat 实际到达了服务端但响应丢失,
      // 用同一个 code 重试必被微信拒(40029)。因此把"重新 wx.login 取新 code + 换 code 请求"
      // 整体作为重试单元, 每次重试都拿新 code; authInFlight 并发保护不变。
      authInFlight = withRetry(
        () => loginWechatOnce(),
        (error) => Boolean(error?.retryable),
        LOGIN_RETRY,
      ).finally(() => { authInFlight = null })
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

/** 单次 wx.login 取临时 code; 网络层失败打 retryable 标记供外层重试 */
function wxLoginCodeOnce(): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    wx.login({
      success: (loginResult: any) => loginResult.code
        ? resolve(loginResult.code)
        : reject(new Error('微信登录未取得临时凭证，请重试')),
      fail: () => {
        const failed = new Error('微信登录失败，请检查网络后重试')
        ;(failed as any).retryable = true
        reject(failed)
      },
    })
  })
}

/** 一次完整的微信登录: 取新 code -> 换 token -> 落库存储 */
async function loginWechatOnce(): Promise<void> {
  const code = await wxLoginCodeOnce()
  const result = await request<{ access_token: string }>({
    url: '/auth/wechat',
    method: 'POST',
    data: { code },
    header: { Authorization: '' },
  })
  wx.setStorageSync('accessToken', result.access_token)
}

// 冷启动探活: /health/db 会真正连一次数据库, 容器空闲缩容后第二个进入的请求也常撞冷启动。
// warmup 是模块级单例 Promise, 全局只执行一次, in-flight 去重; 失败仅 console.error, 不阻断业务。
let warmupPromise: Promise<void> | null = null
const WARMUP_REQUEST_TIMEOUT_MS = 12_000

async function probeHealthDbOnce(): Promise<void> {
  const runtime = getRuntimeConfig()
  if (runtime.transport === 'cloud') {
    // warmup 自己负责有限重试；这里必须用单次 callContainer，避免
    // callCloudContainer 的业务重试再套一层，最坏等待时间成倍增长。
    const response = await callContainerAttempt({ url: '/health/db', method: 'GET', timeout: WARMUP_REQUEST_TIMEOUT_MS }, runtime)
    if (response.statusCode < 200 || response.statusCode >= 300) throw new Error(`/health/db 返回 ${response.statusCode}`)
    return
  }
  await new Promise<void>((resolve, reject) => {
    wx.request({
      url: `${runtime.apiBaseUrl}/health/db`,
      method: 'GET',
      timeout: WARMUP_REQUEST_TIMEOUT_MS,
      header: authHeader(),
      success: (response: any) => (response.statusCode >= 200 && response.statusCode < 300) ? resolve() : reject(new Error(`/health/db 返回 ${response.statusCode}`)),
      fail: reject,
    })
  })
}

export function warmup(): Promise<void> {
  if (!warmupPromise) {
    // 模块级单例, in-flight 去重；探活只做两次短尝试。
    // 全部失败只记录日志, 不阻断业务；下次显式 warmup 可重新探活。
    warmupPromise = withRetry(probeHealthDbOnce, () => true, WARMUP_RETRY_POLICY)
      .catch((error) => {
        console.error('warmup gave up', error)
        // 失败不把 rejected/suppressed promise 永久缓存，后续进入仍可重试。
        warmupPromise = null
      })
  }
  return warmupPromise
}

async function ready(): Promise<void> { await ensureAuth(); await warmup() }
export async function getMe(): Promise<Me> { await ready(); return request({ url: '/me' }) }
export async function updateMe(data: { nickname?: string; avatar_url?: string | null }): Promise<Me> { await ready(); return request({ url: '/me', method: 'PATCH', data }) }
export async function getProfiles(): Promise<Profile[]> { await ready(); return request({ url: '/profiles' }) }
type ProfileInput = Pick<Profile, 'nickname' | 'daily_outdoor_goal_minutes'> & { birth_date?: string; birth_year?: number; leaderboard_enabled?: boolean; leaderboard_display_nickname?: string }
export async function createProfile(data: ProfileInput): Promise<Profile> { await ready(); return request({ url: '/profiles', method: 'POST', data }) }
export async function updateProfile(profileId: number, data: Partial<ProfileInput>): Promise<Profile> { await ready(); return request({ url: `/profiles/${profileId}`, method: 'PATCH', data }) }
export async function deleteProfile(profileId: number): Promise<void> { await ready(); await request({ url: `/profiles/${profileId}`, method: 'DELETE' }) }
export async function getDailyMetrics(profileId: number, date: string): Promise<DailyMetrics> { await ready(); return request({ url: `/metrics/daily?profile_id=${profileId}&date=${date}` }) }
export async function createOutdoorLog(data: { profile_id: number; date: string; start_time: string | null; end_time: string | null; duration_minutes: number; location_text: string | null; activity_type?: string | null; source?: 'manual' | 'timer' | 'voice' | 'location' | 'auto_plan' }): Promise<OutdoorLog> { await ready(); return request({ url: '/outdoor-logs', method: 'POST', data }) }
export async function getOutdoorLogs(profileId: number): Promise<OutdoorLog[]> { await ready(); return request({ url: `/outdoor-logs?profile_id=${profileId}` }) }
export async function updateOutdoorLog(logId: number, data: { date?: string; start_time?: string | null; end_time?: string | null; duration_minutes?: number; location_text?: string | null; activity_type?: string | null }): Promise<OutdoorLog> { await ready(); return request({ url: `/outdoor-logs/${logId}`, method: 'PATCH', data }) }
export async function deleteOutdoorLog(logId: number): Promise<void> { await ready(); await request({ url: `/outdoor-logs/${logId}`, method: 'DELETE' }) }

// ===== 家庭功能 =====
// 家长视角: 已绑定的孩子列表(含今日户外分钟)
export async function getFamilyMembers(): Promise<FamilyMember[]> { await ready(); return request({ url: '/family/members' }) }
// 孩子视角: 生成绑定码
export async function createFamilyBindCode(profileId: number): Promise<FamilyBindCode> { await ready(); return request({ url: '/family/bind-code', method: 'POST', data: { profile_id: profileId } }) }
// 家长视角: 用 6 位绑定码绑定孩子
export async function bindFamily(code: string): Promise<Profile> { await ready(); return request({ url: '/family/bind', method: 'POST', data: { code } }) }
// 只读查看某个孩子的户外记录
export async function getFamilyChildOutdoorLogs(profileId: number): Promise<OutdoorLog[]> { await ready(); return request({ url: `/family/profiles/${profileId}/outdoor-logs` }) }
// 只读查看某个孩子的今日指标
export async function getFamilyChildDailyMetrics(profileId: number, date: string): Promise<DailyMetrics> { await ready(); return request({ url: `/family/profiles/${profileId}/metrics/daily?date=${date}` }) }

// ===== 固定户外时段 =====
export async function getOutdoorPlans(profileId: number): Promise<OutdoorPlan[]> { await ready(); return request({ url: `/outdoor-plans?profile_id=${profileId}` }) }
export async function createOutdoorPlan(profileId: number, data: { weekday_group: OutdoorPlanWeekdayGroup; start_time: string; end_time: string; enabled: boolean }): Promise<OutdoorPlan> { await ready(); return request({ url: '/outdoor-plans', method: 'POST', data: { profile_id: profileId, ...data } }) }
export async function updateOutdoorPlan(planId: number, data: Partial<{ weekday_group: OutdoorPlanWeekdayGroup; start_time: string; end_time: string; enabled: boolean }>): Promise<OutdoorPlan> { await ready(); return request({ url: `/outdoor-plans/${planId}`, method: 'PATCH', data }) }
export async function deleteOutdoorPlan(planId: number): Promise<void> { await ready(); await request({ url: `/outdoor-plans/${planId}`, method: 'DELETE' }) }

// ===== 今日护眼轨迹 =====
export async function getEyeCareLogs(profileId: number, date: string): Promise<EyeCareLog[]> { await ready(); return request({ url: `/eye-care-logs?profile_id=${profileId}&date=${date}` }) }
export async function completeEyeCareTask(profileId: number, date: string, taskKey: EyeCareLog['task_key']): Promise<EyeCareLog> { await ready(); return request({ url: '/eye-care-logs', method: 'POST', data: { profile_id: profileId, date, task_key: taskKey } }) }
export async function deleteEyeCareLog(logId: number): Promise<void> { await ready(); await request({ url: `/eye-care-logs/${logId}`, method: 'DELETE' }) }
export async function getAIQuota(): Promise<AIQuota> { await ready(); return request({ url: '/ai/quota' }) }
export async function parseVoiceText(profileId: number, text: string): Promise<VoiceParseResponse> { await ready(); return request({ url: '/ai/voice/parse-text', method: 'POST', data: { profile_id: profileId, text } }) }

function readLocalFileBase64(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => wx.getFileSystemManager().readFile({
    filePath,
    encoding: 'base64',
    success: (result: any) => resolve(String(result.data || '')),
    fail: (error: any) => reject(new Error(networkFailureMessage(error))),
  }))
}

function audioMimeType(filePath: string): string {
  const extension = (filePath.match(/\.([a-z0-9]+)(?:\?|$)/i)?.[1] || '').toLowerCase()
  const types: Record<string, string> = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', amr: 'audio/amr', silk: 'audio/silk', ogg: 'audio/ogg' }
  return types[extension] || 'audio/mpeg'
}

async function parseVoiceAudioCloud(filePath: string, profileId: number, durationSeconds: number): Promise<VoiceParseResponse> {
  const runtime = getRuntimeConfig()
  const audioBase64 = await readLocalFileBase64(filePath)
  const extension = filePath.match(/\.[a-z0-9]+(?:\?|$)/i)?.[0].split('?')[0] || '.audio'
  const response = await callCloudContainer({
    url: '/ai/voice/parse-base64',
    method: 'POST',
    data: {
      profile_id: profileId,
      duration_seconds: Math.max(1, Math.round(durationSeconds)),
      audio_base64: audioBase64,
      content_type: audioMimeType(filePath),
      filename: `recording${extension}`,
    },
  }, runtime)
  if (response.statusCode < 200 || response.statusCode >= 300) throw responseError(response.data, '语音解析失败')
  return responseData(response.data) as VoiceParseResponse
}

export function parseVoiceAudio(filePath: string, profileId: number, durationSeconds: number): Promise<VoiceParseResponse> {
  return new Promise((resolve, reject) => {
    void ensureAuth().then(() => {
      const runtime = getRuntimeConfig()
      if (runtime.transport === 'cloud') return parseVoiceAudioCloud(filePath, profileId, durationSeconds).then(resolve, reject)
      return wx.uploadFile({ url: `${runtime.apiBaseUrl}/ai/voice/parse`, timeout: requestTimeoutFor('/ai/voice/parse', runtime), filePath, name: 'audio', formData: { profile_id: String(profileId), duration_seconds: String(Math.max(1, Math.round(durationSeconds))) }, header: { Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}` }, success: (response: any) => { try { const data = JSON.parse(response.data); response.statusCode >= 200 && response.statusCode < 300 ? resolve(data) : reject(responseError(data, '语音解析失败')) } catch (_) { reject(new Error('语音解析返回格式错误')) } }, fail: (error: any) => reject(new Error(networkFailureMessage(error))) })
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
      if (runtime.transport === 'cloud') {
        return callCloudContainer({
          url: `/reports/${period === 'week' ? 'weekly' : 'monthly'}/audio-base64?profile_id=${profileId}&date=${date}`,
          method: 'GET',
        }, runtime).then((response) => {
          const payload = responseData(response.data)
          if (response.statusCode < 200 || response.statusCode >= 300) {
            const detail = payload && (payload.detail || payload.message)
            if (typeof detail === 'string' && detail.length > 0) {
              throw new Error(detail)
            }
            if (response.statusCode === 503) throw new Error('语音合成服务暂不可用，请稍后再试')
            if (response.statusCode === 504 || response.statusCode === 408) throw new Error('语音服务响应超时，请稍后再试')
            throw new Error(`语音服务返回错误(${response.statusCode})`)
          }
          if (!payload?.audio_base64) throw new Error('语音服务未返回音频数据')
          const filePath = `${wx.env.USER_DATA_PATH}/huyanxia-report-audio.mp3`
          return new Promise<string>((writeResolve, writeReject) => wx.getFileSystemManager().writeFile({
            filePath,
            data: payload.audio_base64,
            encoding: 'base64',
            success: () => writeResolve(filePath),
            fail: (writeErr: any) => {
              console.error('audio_file_write_failed', writeErr)
              writeReject(new Error('音频文件写入失败，请重试'))
            },
          }))
        }).then(resolve, reject)
      }
      return wx.downloadFile({
      url: `${runtime.apiBaseUrl}/reports/${period === 'week' ? 'weekly' : 'monthly'}/audio?profile_id=${profileId}&date=${date}`,
      timeout: runtime.voiceRequestTimeoutMs,
      header: { Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}` },
      success: (response: any) => response.statusCode >= 200 && response.statusCode < 300
        ? resolve(response.tempFilePath)
        : reject(new Error(`语音服务返回 ${response.statusCode}`)),
      fail: (err: any) => {
        console.error('audio_download_failed', err)
        reject(new Error(networkFailureMessage(err)))
      },
    })}).catch((err) => reject(err instanceof Error ? err : new Error('语音服务暂时不可用')))
  })
}
