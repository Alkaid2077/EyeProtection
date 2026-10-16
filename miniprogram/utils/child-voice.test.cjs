const assert = require('node:assert/strict')
const { childVoiceOutcome } = require('../../.timer-test-build/utils/child-voice.js')

const base = {
  valid: true,
  intent: 'outdoor_log',
  date: '2026-09-15',
  start_time: null,
  end_time: null,
  duration_minutes: 60,
  location: '公园',
  activity: '户外玩耍',
  needs_clarification: false,
  clarification_question: null,
}

const parsed = childVoiceOutcome({ status: 'parsed', transcript: '今天玩了一小时', result: base, remaining_quota: 4 })
assert.equal(parsed.canConfirm, true)
assert.equal(parsed.draft.duration_minutes, 60)
assert.match(parsed.childMessage, /交给家长确认/)

const clarification = childVoiceOutcome({ status: 'clarification', transcript: '今天出去玩了', result: { ...base, duration_minutes: null, needs_clarification: true, clarification_question: '大约多久？' }, remaining_quota: 4 })
assert.equal(clarification.canConfirm, false)
assert.equal(clarification.parentMessage, '大约多久？')

const unsupported = childVoiceOutcome({ status: 'unsupported', transcript: '讲个故事', result: { ...base, valid: false, intent: 'unsupported' }, remaining_quota: 4 })
assert.equal(unsupported.canConfirm, false)
assert.equal(unsupported.draft, null)

console.log('child voice outcome tests passed')
