const assert = require('node:assert/strict')
const { resolveProfileReturnPath } = require('../../.timer-test-build/profile-navigation.js')

const now = 1_000_000
assert.equal(resolveProfileReturnPath({ path: '/pages/vision/index', createdAt: now - 1000 }, now), '/pages/vision/index')
assert.equal(resolveProfileReturnPath({ path: '/pages/sunshine/index', createdAt: now - 1000 }, now), '/pages/sunshine/index')
assert.equal(resolveProfileReturnPath({ path: '/pages/vision/index', createdAt: now - 10 * 60 * 1000 }, now), '/pages/record/index')
assert.equal(resolveProfileReturnPath({ path: 'https://example.com', createdAt: now }, now), '/pages/record/index')
assert.equal(resolveProfileReturnPath(null, now), '/pages/record/index')

console.log('profile navigation tests passed')
