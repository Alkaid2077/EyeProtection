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
assert.equal(formatElapsed(89), '00:01:29')
assert.equal(formatElapsed(90), '00:01:30')
assert.equal(formatElapsed(3661), '01:01:01')
const secondsOffset = new Date(2026, 8, 10, 15, 50, 30).getTime()
const eightyNineSeconds = buildTimerState(7, secondsOffset, secondsOffset + 89 * 1000)
assert.equal(eightyNineSeconds.durationMinutes, 1)
assert.equal(eightyNineSeconds.startTime, '15:50')
assert.equal(eightyNineSeconds.endTime, '15:51')

const ninetySeconds = buildTimerState(7, secondsOffset, secondsOffset + 90 * 1000)
assert.equal(ninetySeconds.durationMinutes, 2)
assert.equal(ninetySeconds.startTime, '15:50')
assert.equal(ninetySeconds.endTime, '15:52')

const exactTwoMinutes = buildTimerState(7, secondsOffset, secondsOffset + 2 * 60 * 1000)
assert.equal(exactTwoMinutes.durationMinutes, 2)

const start = new Date(2026, 8, 10, 16, 0, 0).getTime()
const normal = buildTimerState(7, start, start + 90 * 60 * 1000)
assert.equal(normal.phase, 'confirm')
assert.equal(normal.durationMinutes, 90)
assert.equal(normal.startTime, '16:00')
assert.equal(normal.endTime, '17:30')
assert.equal(normal.crossedMidnight, false)

const crossedHour = new Date(2026, 8, 10, 15, 50, 30).getTime()
const hourState = buildTimerState(7, crossedHour, new Date(2026, 8, 10, 16, 2, 0).getTime())
assert.equal(hourState.durationMinutes, 12)
assert.equal(hourState.startTime, '15:50')
assert.equal(hourState.endTime, '16:02')

saveTimerState(normal)
assert.deepEqual(readTimerState(), normal)
clearTimerState()
assert.equal(readTimerState(), null)

const beforeMidnight = new Date(2026, 8, 10, 23, 59, 30).getTime()
const crossed = buildTimerState(7, beforeMidnight, beforeMidnight + 90 * 1000)
assert.equal(crossed.durationMinutes, 1)
assert.equal(crossed.endTime, null)
assert.equal(crossed.crossedMidnight, true)

storage.set(TIMER_STORAGE_KEY, { phase: 'broken', profileId: 7, startedAt: start })
assert.equal(readTimerState(), null)
assert.equal(storage.has(TIMER_STORAGE_KEY), false)

console.log('timer logic tests passed')
