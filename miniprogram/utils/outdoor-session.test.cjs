const assert = require('node:assert/strict')
const {
  OUTDOOR_RADIUS_METERS,
  RETURN_SETTLE_MS,
  applyLocationFailure,
  applySessionSample,
} = require('../../.timer-test-build/outdoor-session.js')

const base = {
  phase: 'outdoor',
  profileId: 1,
  startedAt: 0,
  startLat: 31.2304,
  startLng: 121.4737,
  lastLat: 31.2304,
  lastLng: 121.4737,
  accumulatedMinutes: 12,
  lastSampleAt: 0,
  returningSince: null,
}

// 1) 回到起点附近后，稳定窗口内的多次采样必须沿用第一次回到附近的时刻。
{
  const first = applySessionSample(base, base.startLat, base.startLng, 60_000)
  assert.equal(first.phase, 'outdoor')
  assert.equal(first.returningSince, 60_000)

  const second = applySessionSample(first, base.startLat, base.startLng, 60_000 + RETURN_SETTLE_MS - 1)
  assert.equal(second.phase, 'outdoor')
  assert.equal(second.returningSince, 60_000)

  const settled = applySessionSample(second, base.startLat, base.startLng, 60_000 + RETURN_SETTLE_MS)
  assert.equal(settled.phase, 'returning')
  assert.equal(settled.returningSince, 60_000)
}

// 2) 重新离开起点后，返回计时应清零并恢复户外状态。
{
  const settled = { ...base, phase: 'returning', returningSince: 60_000 }
  const outside = applySessionSample(settled, base.startLat + 0.01, base.startLng, 600_000)
  assert.equal(outside.phase, 'outdoor')
  assert.equal(outside.returningSince, null)
  assert.ok(outside.accumulatedMinutes >= base.accumulatedMinutes)
  assert.ok(OUTDOOR_RADIUS_METERS > 0)
}

// 3) 定位失败不能把整段离线时间臆计为户外，只推进下次采样游标。
{
  const failed = applyLocationFailure(base, 60 * 60_000)
  assert.equal(failed.accumulatedMinutes, base.accumulatedMinutes)
  assert.equal(failed.lastSampleAt, 60 * 60_000)
  assert.equal(failed.phase, base.phase)
}

// 4) 坏坐标不能把会话推进成 returning 或写入 NaN。
{
  const invalid = applySessionSample(base, Number.NaN, 120, 60 * 60_000)
  assert.equal(invalid.accumulatedMinutes, base.accumulatedMinutes)
  assert.equal(invalid.lastSampleAt, 60 * 60_000)
}

console.log('outdoor session tests passed')
