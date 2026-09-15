const assert = require('node:assert/strict')
const { approximateAgeLabel, calendarAgeLabel } = require('../../.timer-test-build/age.js')

assert.equal(calendarAgeLabel('2026-09-01', '2026-09-15'), '未满1个月')
assert.equal(calendarAgeLabel('2026-02-15', '2026-09-15'), '7个月')
assert.equal(calendarAgeLabel('2025-08-20', '2026-09-15'), '1岁')
assert.equal(calendarAgeLabel('2025-08-15', '2026-09-15'), '1岁1个月')
assert.equal(calendarAgeLabel('2018-09-16', '2026-09-15'), '7岁')
assert.equal(calendarAgeLabel('2018-09-15', '2026-09-15'), '8岁')
assert.equal(calendarAgeLabel('2027-01-01', '2026-09-15'), '')
assert.equal(approximateAgeLabel(2018, 2026), '约8岁')

console.log('age display tests passed')
