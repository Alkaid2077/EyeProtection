const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname)
const ts = fs.readFileSync(path.join(root, 'index.ts'), 'utf8')
const wxml = fs.readFileSync(path.join(root, 'index.wxml'), 'utf8')

assert.match(wxml, /class="start-btn"[^>]*bindtap="start"/)
assert.doesNotMatch(wxml, /disabled|重试初始化|准备中/)
assert.doesNotMatch(ts, /if \(!this\.data\.ready\)/)
assert.match(ts, /await ensureAuth\(\)/)
assert.match(ts, /console\.error\('onboarding prepare failed'/)

console.log('onboarding network gate tests passed')
