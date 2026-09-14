const assert = require('node:assert/strict')

const storage = new Map()
global.wx = {
  getStorageSync(key) { return storage.get(key) },
  setStorageSync(key, value) { storage.set(key, value) },
  removeStorageSync(key) { storage.delete(key) },
}

const {
  TIMER_STORAGE_KEY,
  buildTimerState,
  clearTimerState,
  formatElapsed,
  readTimerState,
  saveTimerState,
} = require('../../.timer-test-build/utils/timer.js')

assert.equal(formatElapsed(0), '00:00:00')
assert.equal(formatElapsed(3661), '01:01:01')

const start = new Date(2026, 8, 10, 16, 0, 0).getTime()
const normal = buildTimerState(7, start, start + 90 * 60 * 1000)
assert.equal(normal.phase, 'confirm')
assert.equal(normal.durationMinutes, 90)
assert.equal(normal.startTime, '16:00')
assert.equal(normal.endTime, '17:30')
assert.equal(normal.crossedMidnight, false)

saveTimerState(normal)
assert.deepEqual(readTimerState(), normal)
clearTimerState()
assert.equal(readTimerState(), null)

const beforeMidnight = new Date(2026, 8, 10, 23, 50, 0).getTime()
const crossed = buildTimerState(7, beforeMidnight, beforeMidnight + 20 * 60 * 1000)
assert.equal(crossed.durationMinutes, 20)
assert.equal(crossed.endTime, null)
assert.equal(crossed.crossedMidnight, true)

storage.set(TIMER_STORAGE_KEY, { phase: 'broken', profileId: 7, startedAt: start })
assert.equal(readTimerState(), null)
assert.equal(storage.has(TIMER_STORAGE_KEY), false)

console.log('timer logic tests passed')
