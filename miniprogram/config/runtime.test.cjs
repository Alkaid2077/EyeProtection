const assert = require('node:assert/strict')
const { networkFailureMessage, resolveRuntimeConfig } = require('../../.timer-test-build/runtime.js')

const local = resolveRuntimeConfig('develop')
assert.equal(local.apiBaseUrl, 'http://127.0.0.1:8000')
assert.equal(local.allowDevelopmentAuth, true)
assert.equal(local.transport, 'local')

const deployedRelease = resolveRuntimeConfig('release')
assert.equal(deployedRelease.apiBaseUrl, '')
assert.equal(deployedRelease.transport, 'cloud')
assert.equal(deployedRelease.cloudEnvId, 'prod-d8gjv3go3d38f398')
assert.equal(deployedRelease.cloudServiceName, 'eye-protection-api-002')
assert.equal(deployedRelease.allowDevelopmentAuth, false)

const trial = resolveRuntimeConfig('trial')
assert.equal(trial.transport, 'cloud')
assert.equal(trial.cloudEnvId, 'prod-d8gjv3go3d38f398')

assert.match(networkFailureMessage({ errMsg: 'request:fail timeout' }), /超时/)
assert.match(networkFailureMessage({ errMsg: 'request:fail network' }), /暂时无法连接/)

console.log('runtime config tests passed')
