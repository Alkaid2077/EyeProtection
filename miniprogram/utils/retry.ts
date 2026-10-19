// 网络层重试的纯函数封装。
// 设计原则:
// - 不依赖任何 wx.* API, 可直接在 Node 下单测 (参照 timer/exercise 等既有 utils 的测试模式)。
// - 只负责"失败后要不要再试一次、等多久"; 重试哪些错误由调用方通过 shouldRetry 判断。
// - 云托管(CloudBase Run)空闲缩容后, 首个请求会撞上容器冷启动, 经常超过前端超时;
//   此时实例其实正在拉起, 短退避后重试一次往往直接命中已热实例, 用户感知从"打不开/时好时坏"变成"稍等一下就好"。

export interface RetryPolicy {
  /** 总尝试次数(含首次), 默认 2 = 首次 + 1 次重试 */
  maxAttempts: number
  /** 首次重试前等待毫秒数, 默认 800ms */
  baseDelayMs: number
  /** 退避等待上限毫秒数, 默认 2000ms */
  maxDelayMs: number
}

const DEFAULT_POLICY: RetryPolicy = { maxAttempts: 2, baseDelayMs: 800, maxDelayMs: 2000 }

/** 真实环境用的 sleep; 单测可注入 fake sleep 把等待缩到 0 */
export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 指数退避: 第 0 次重试等 baseDelay, 之后翻倍, 封顶 maxDelay */
export function backoffMs(retryIndex: number, policy: Partial<RetryPolicy> = {}): number {
  const merged = { ...DEFAULT_POLICY, ...policy }
  const factor = 2 ** Math.max(0, retryIndex)
  return Math.min(merged.baseDelayMs * factor, merged.maxDelayMs)
}

/**
 * 自动重试执行器。
 * @param operation 发起一次请求; 抛错即视为本次失败
 * @param shouldRetry 是否值得为这个错误重试(网络层错误/5xx 传 true, 4xx 业务错误传 false)
 * @param policy    总尝试次数与退避参数
 * @param sleep     可注入的等待函数, 便于单测
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  shouldRetry: (error: any, retryIndex: number) => boolean,
  policy: Partial<RetryPolicy> = {},
  sleep: (ms: number) => Promise<void> = sleepMs,
): Promise<T> {
  const merged = { ...DEFAULT_POLICY, ...policy }
  let lastError: any
  for (let attempt = 1; attempt <= merged.maxAttempts; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      lastError = error
      const retryIndex = attempt - 1
      if (attempt >= merged.maxAttempts || !shouldRetry(error, retryIndex)) break
      await sleep(backoffMs(retryIndex, merged))
    }
  }
  throw lastError
}
