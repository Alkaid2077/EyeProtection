const assert = require('node:assert/strict')
const { isAutoPlanLogSource, shouldMarkAutoPlanDay, timeIntervalsOverlap } = require('../../.timer-test-build/utils/outdoor-plan-auto-fill.js')

assert.equal(shouldMarkAutoPlanDay(false, false, false), true, '所有已结束计划成功后才标记当天')
assert.equal(shouldMarkAutoPlanDay(true, false, false), false, '还有未来计划时下次打开仍需检查')
assert.equal(shouldMarkAutoPlanDay(false, true, false), false, '单条失败不得标记整天完成')
assert.equal(shouldMarkAutoPlanDay(false, false, true), false, '无法判断重叠时应延期而不是标记完成')

assert.equal(timeIntervalsOverlap(10 * 60, 11 * 60, 10 * 60 + 30, 12 * 60), true, '真正重叠的时间段应视为已覆盖')
assert.equal(timeIntervalsOverlap(10 * 60, 11 * 60, 11 * 60, 12 * 60), false, '仅边界相接不应误判为重叠')
assert.equal(timeIntervalsOverlap(10 * 60, 11 * 60, 9 * 60, 10 * 60), false, '前后相接不应误判为重叠')
assert.equal(timeIntervalsOverlap(10 * 60, 11 * 60, Number.NaN, 12 * 60), false, '无效时间不能覆盖计划')
assert.equal(isAutoPlanLogSource('auto_plan'), true, '只有自动补记可以由计划勾选取消')
assert.equal(isAutoPlanLogSource('manual'), false, '手动记录不能被计划勾选删除')
assert.equal(isAutoPlanLogSource('timer'), false, '计时记录不能被计划勾选删除')

console.log('outdoor plan auto-fill tests passed')
