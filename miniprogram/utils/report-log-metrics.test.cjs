const assert = require('node:assert/strict')
const { clockMinutes, deduplicatedOutdoorMinutes, mergeTimedIntervals, groupLogsByDate } = require('../../.timer-test-build/utils/report-log-metrics.js')

const log = (date, start_time, end_time, duration_minutes, source = 'manual') => ({ id: Math.random(), profile_id: 1, date, start_time, end_time, duration_minutes, location_text: null, activity_type: null, source, created_at: '' })

assert.equal(clockMinutes('09:05:00'), 545)
assert.equal(clockMinutes('bad'), null)
assert.deepEqual(mergeTimedIntervals([
  log('2026-11-10', '10:00', '11:00', 60),
  log('2026-11-10', '10:30', '11:30', 60),
]), [[600, 690]])
assert.equal(deduplicatedOutdoorMinutes([
  log('2026-11-10', '10:00', '11:00', 60),
  log('2026-11-10', '10:30', '11:30', 60),
  log('2026-11-10', null, null, 15),
]), 105, '报告图表应与后端按时段并集 + 未定时记录一致')
const grouped = groupLogsByDate([
  log('2026-11-09', null, null, 10),
  log('2026-11-10', null, null, 20),
])
assert.equal(grouped['2026-11-09'].length, 1)
assert.equal(grouped['2026-11-10'].length, 1)

console.log('report log metric tests passed')
