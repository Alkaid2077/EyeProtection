const assert = require('node:assert/strict')
const { networkFailureMessage, resolveRuntimeConfig } = require('../../.timer-test-build/runtime.js')

const local = resolveRuntimeConfig('develop')
assert.equal(local.apiBaseUrl, 'http://127.0.0.1:8000')
assert.equal(local.allowDevelopmentAuth, true)

const deployedRelease = resolveRuntimeConfig('release')
assert.equal(deployedRelease.apiBaseUrl, 'https://eye-protection-api-315623-12-1490535490.sh.run.tcloudbase.com')
assert.throws(() => resolveRuntimeConfig('release', ''), /HTTPS/)
assert.throws(() => resolveRuntimeConfig('trial', 'http://api.example.test'), /HTTPS/)
const release = resolveRuntimeConfig('release', 'https://api.example.test/')
assert.equal(release.apiBaseUrl, 'https://api.example.test')
assert.equal(release.allowDevelopmentAuth, false)

assert.match(networkFailureMessage({ errMsg: 'request:fail timeout' }), /超时/)
assert.match(networkFailureMessage({ errMsg: 'request:fail network' }), /暂时无法连接/)

console.log('runtime config tests passed')
