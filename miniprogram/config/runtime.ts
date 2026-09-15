export type MiniProgramEnvironment = 'develop' | 'trial' | 'release'

export interface RuntimeConfig {
  apiBaseUrl: string
  allowDevelopmentAuth: boolean
  requestTimeoutMs: number
}

// This is deliberately empty until the operator supplies an audited HTTPS API
// domain and enables WeChat login on the server. Never place an API key here.
const DEPLOYED_API_BASE_URL = ''
const LOCAL_API_BASE_URL = 'http://127.0.0.1:8000'

export function resolveRuntimeConfig(
  environment: MiniProgramEnvironment,
  deployedApiBaseUrl = DEPLOYED_API_BASE_URL,
): RuntimeConfig {
  if (environment === 'develop') {
    return { apiBaseUrl: LOCAL_API_BASE_URL, allowDevelopmentAuth: true, requestTimeoutMs: 15000 }
  }
  const apiBaseUrl = deployedApiBaseUrl.trim().replace(/\/$/, '')
  if (!apiBaseUrl.startsWith('https://')) {
    throw new Error('小程序服务尚未完成 HTTPS 上线配置')
  }
  return { apiBaseUrl, allowDevelopmentAuth: false, requestTimeoutMs: 15000 }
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

export function networkFailureMessage(error?: { errMsg?: string }): string {
  return error?.errMsg?.toLowerCase().includes('timeout')
    ? '连接超时，请检查网络后重试'
    : '暂时无法连接服务，请稍后再试'
}
