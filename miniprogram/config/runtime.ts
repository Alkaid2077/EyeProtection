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
// 当前 20000ms 让绝大多数冷启动在单次超时内完成; 仍超时的由 services/api.ts 的
// 网络层重试(withRetry)兜底, 命中已热实例后即恢复。
//
// 冷启动诊断(2026-10): "第二次进入也卡加载中"的根因不是超时数值本身, 而是:
// 1) 空闲缩容后容器是冷的, 20s 单次超时仍可能略短于慢冷启动, 且 DEFAULT_HTTP_RETRY
//    只有 1 次重试、退避 800ms, 第二次发出时容器可能还没就绪 → 重试也超时, 直接失败;
// 2) 页面 onShow 并行发出 getProfiles / getDailyMetrics / getAIQuota / 天气等多个请求,
//    每个请求各自撞冷启动、各自重试, 等待叠加;
// 3) app.onLaunch 的 /health/live 唤醒是 fire-and-forget, 业务请求并不等它完成,
//    等于没起到"先唤醒再放行"的作用。
// 建议(由负责 services/api.ts / app.ts 的改动方落地, 本文件不动常量以免破坏 runtime 单测):
// - 业务请求重试改用 utils/retry.ts 的 COLD_START_RETRY_POLICY(3 次尝试、1200ms 起退避封顶 4s);
// - 如仍偏紧, 可把本值放宽到 25000ms(需同步更新 config/runtime.test.cjs 里两处 20000 断言);
// - app.ts 把 /health/live 唤醒包成会话级共享 promise, ensureAuth 与首个业务请求先等唤醒完成。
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
