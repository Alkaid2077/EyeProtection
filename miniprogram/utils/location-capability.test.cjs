const assert = require('node:assert/strict')
const { classifyLocationUpdateFailure } = require('../../.timer-test-build/location-capability.js')

assert.equal(classifyLocationUpdateFailure({ errMsg: 'api scope is not declared' }), 'interface')
assert.equal(classifyLocationUpdateFailure({ errMsg: 'no permission to invoke this api' }), 'interface')
assert.equal(classifyLocationUpdateFailure({ errMsg: 'startLocationUpdate:fail auth deny' }), 'permission')
assert.equal(classifyLocationUpdateFailure({ errMsg: 'startLocationUpdate:fail timeout' }), 'temporary')

console.log('location capability tests passed')
