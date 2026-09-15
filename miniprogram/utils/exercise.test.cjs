const assert = require('node:assert/strict')

const {
  advanceExerciseRun,
  canStartExercise,
  createExerciseRun,
  exerciseIndexAtElapsed,
  markExerciseAudioUnavailable,
  pauseExerciseRun,
  resumeExerciseRun,
  totalExerciseDuration,
} = require('../../.timer-test-build/utils/exercise.js')

const section = (id, duration = 2, ready = true) => ({
  content_version: 'approved-test-v1',
  section_id: id,
  title: id,
  illustration_url: `https://static.example.test/exercise/${id}.png`,
  instruction: 'fixed test copy',
  safety_note: 'fixed test safety note',
  audio_url: `https://static.example.test/exercise/${id}.mp3`,
  audio_status: 'available',
  ready,
  duration_seconds: duration,
})

assert.equal(canStartExercise([]), false)
assert.equal(canStartExercise([section('pending', 2, false)]), false)
assert.throws(() => createExerciseRun([section('pending', 2, false)]), /尚未配置/)
assert.equal(canStartExercise([{ ...section('no-audio'), audio_url: null, audio_status: 'unavailable' }]), false)
assert.equal(canStartExercise([section('v1'), { ...section('v2'), content_version: 'approved-test-v2' }]), false)

const content = [section('one'), section('two', 3)]
assert.equal(totalExerciseDuration(content), 5)
assert.equal(exerciseIndexAtElapsed(content, 0), 0)
assert.equal(exerciseIndexAtElapsed(content, 2), 1)

let run = createExerciseRun(content)
run = advanceExerciseRun(run, content)
assert.equal(run.elapsedSeconds, 1)

run = pauseExerciseRun(run)
run = advanceExerciseRun(run, content, 2)
assert.equal(run.elapsedSeconds, 1)

run = resumeExerciseRun(run)
run = markExerciseAudioUnavailable(run)
run = advanceExerciseRun(run, content, 4)
assert.equal(run.audioUnavailable, true)
assert.equal(run.completed, true)
assert.equal(run.elapsedSeconds, 5)

console.log('exercise run logic tests passed')
