const assert = require('node:assert/strict')
const { withRetry, backoffMs } = require('../../.timer-test-build/retry.js')

// 用注入的 fake sleep 把退避等待缩到 0, 同时记录每次等待了多久
function makeFakeSleep() {
  const waited = []
  const sleep = (ms) => { waited.push(ms); return Promise.resolve() }
  return { waited, sleep }
}

async function main() {
  // 1) 首次网络失败 -> 退避后重试 -> 成功, 共调用 2 次
  {
    let calls = 0
    const { waited, sleep } = makeFakeSleep()
    const result = await withRetry(
      async () => {
        calls += 1
        if (calls === 1) { const err = new Error('timeout'); err.retryable = true; throw err }
        return 'ok'
      },
      (error) => Boolean(error && error.retryable),
      { maxAttempts: 2, baseDelayMs: 800, maxDelayMs: 2000 },
      sleep,
    )
    assert.equal(result, 'ok')
    assert.equal(calls, 2, '首次失败后应重试一次')
    assert.deepEqual(waited, [800], '重试前应等待一次退避')
  }

  // 2) 首次即成功 -> 不重试, 只调用 1 次, 不等待
  {
    let calls = 0
    const { waited, sleep } = makeFakeSleep()
    const result = await withRetry(async () => { calls += 1; return 'first' }, () => true, undefined, sleep)
    assert.equal(result, 'first')
    assert.equal(calls, 1, '成功时不得重试')
    assert.equal(waited.length, 0, '成功时不得等待')
  }

  // 3) 连续失败且达到上限 -> 放弃, 抛出最后一次错误
  {
    let calls = 0
    const { waited, sleep } = makeFakeSleep()
    const boom = new Error('server down')
    boom.retryable = true
    await assert.rejects(
      withRetry(async () => { calls += 1; throw boom }, () => true, { maxAttempts: 3, baseDelayMs: 100 }, sleep),
      (err) => err === boom,
    )
    assert.equal(calls, 3, 'maxAttempts=3 应共尝试 3 次')
    assert.equal(waited.length, 2, '3 次尝试之间应有 2 次退避等待')
  }

  // 4) 不可重试错误(如 4xx) -> 立即放弃, 不重试不等待
  {
    let calls = 0
    const { waited, sleep } = makeFakeSleep()
    const business = new Error('avatar_url 超长')
    await assert.rejects(
      withRetry(async () => { calls += 1; throw business }, () => false, undefined, sleep),
      (err) => err === business,
    )
    assert.equal(calls, 1, '业务错误不得重试')
    assert.equal(waited.length, 0, '业务错误不得等待')
  }

  // 5) 退避序列: 800 -> 1600 -> 封顶 2000
  assert.equal(backoffMs(0), 800)
  assert.equal(backoffMs(1), 1600)
  assert.equal(backoffMs(2), 2000)
  assert.equal(backoffMs(5), 2000)
  // 可覆盖参数
  assert.equal(backoffMs(1, { baseDelayMs: 500, maxDelayMs: 1500 }), 1000)

  console.log('retry tests passed')
}

main().catch((err) => { console.error(err); process.exit(1) })
