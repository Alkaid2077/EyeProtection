const assert = require('node:assert/strict')
const { shouldMarkAutoPlanDay } = require('../../.timer-test-build/utils/outdoor-plan-auto-fill.js')

assert.equal(shouldMarkAutoPlanDay(false, false, false), true, '所有已结束计划成功后才标记当天')
assert.equal(shouldMarkAutoPlanDay(true, false, false), false, '还有未来计划时下次打开仍需检查')
assert.equal(shouldMarkAutoPlanDay(false, true, false), false, '单条失败不得标记整天完成')
assert.equal(shouldMarkAutoPlanDay(false, false, true), false, '无法判断重叠时应延期而不是标记完成')

console.log('outdoor plan auto-fill tests passed')
