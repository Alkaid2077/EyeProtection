export type MiniProgramEnvironment = 'develop' | 'trial' | 'release'
export type RuntimeTransport = 'local' | 'cloud'

export interface RuntimeConfig {
  apiBaseUrl: string
  allowDevelopmentAuth: boolean
  authRequestTimeoutMs: number
  requestTimeoutMs: number
  voiceRequestTimeoutMs: number
  transport: RuntimeTransport
  cloudEnvId?: string
  cloudServiceName?: string
}

const LOCAL_API_BASE_URL = 'http://127.0.0.1:8000'
// Cloud Run private calls do not use the public URL, but still need the exact
// CloudBase environment and service identifiers. Keep these in one place so a
// service rename does not require editing the API layer.
export const CLOUD_ENV_ID = 'prod-d8gjvi3go3d38f398'
export const CLOUD_SERVICE_NAME = 'eye-protection-api'
const VOICE_REQUEST_PATHS = new Set(['/ai/voice/parse', '/ai/voice/parse-base64', '/reports/weekly/audio-base64', '/reports/monthly/audio-base64'])
const AUTH_REQUEST_PATHS = new Set(['/auth/dev', '/auth/wechat'])

export function requestTimeoutFor(path: string, runtime: RuntimeConfig): number {
  if (AUTH_REQUEST_PATHS.has(path)) return runtime.authRequestTimeoutMs
  return VOICE_REQUEST_PATHS.has(path) ? runtime.voiceRequestTimeoutMs : runtime.requestTimeoutMs
}

// 普通请求超时: 云托管(CloudBase Run)免费方案默认最小实例数为 0, 空闲后实例缩容;
// 下一个请求要冷启动(拉镜像 + Python 进程 + 数据库连接池), 实测常落在 10~18s。
// 原 15000ms 恰好卡在冷启动时长的临界点, 导致"第一次打开网络失败、过一会自愈"。
// 放宽到 20000ms 让绝大多数冷启动在单次超时内完成; 仍超时的由 services/api.ts 的
// 网络层重试(withRetry)兜底一次, 命中已热实例后即恢复。
const NORMAL_REQUEST_TIMEOUT_MS = 20000

export function resolveRuntimeConfig(environment: MiniProgramEnvironment): RuntimeConfig {
  if (environment === 'develop') {
    return { apiBaseUrl: LOCAL_API_BASE_URL, allowDevelopmentAuth: true, authRequestTimeoutMs: 30000, requestTimeoutMs: NORMAL_REQUEST_TIMEOUT_MS, voiceRequestTimeoutMs: 100000, transport: 'local' }
  }
  return {
    apiBaseUrl: '',
    allowDevelopmentAuth: false,
    authRequestTimeoutMs: 30000,
    requestTimeoutMs: NORMAL_REQUEST_TIMEOUT_MS,
    voiceRequestTimeoutMs: 100000,
    transport: 'cloud',
    cloudEnvId: CLOUD_ENV_ID,
    cloudServiceName: CLOUD_SERVICE_NAME,
  }
}

export function currentEnvironment(): MiniProgramEnvironment {
  try {
    const value = wx.getAccountInfoSync?.().miniProgram?.envVersion
    return value === 'trial' || value === 'release' ? value : 'develop'
  } catch (_) {
    return 'develop'
  }
}

export function getRuntimeConfig(): RuntimeConfig {
  return resolveRuntimeConfig(currentEnvironment())
}

export function networkFailureMessage(error?: { errMsg?: string; message?: string; code?: string | number }): string {
  const detail = `${error?.errMsg || ''} ${error?.message || ''} ${error?.code || ''}`.toLowerCase()
  if (detail.includes('timeout') || detail.includes('timed out')) return '连接超时，请检查网络后重试'
  if (detail.includes('payload') || detail.includes('request body') || detail.includes('size limit')) return '录音文件较大，请缩短后重新录制'
  return '暂时无法连接服务，请稍后再试'
}
