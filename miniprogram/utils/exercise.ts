import type { ExerciseContent } from '../types/models'

export interface ExerciseRunState {
  elapsedSeconds: number
  paused: boolean
  completed: boolean
  audioUnavailable: boolean
}

const sectionDuration = (item: ExerciseContent) => Math.max(1, item.duration_seconds || 30)

export function canStartExercise(content: ExerciseContent[]): boolean {
  if (!content.length) return false
  const version = content[0].content_version
  return Boolean(version) && content.every((item) => (
    item.ready
    && item.content_version === version
    && Boolean(item.instruction.trim())
    && Boolean(item.safety_note.trim())
    && Boolean(item.illustration_url)
    && Boolean(item.audio_url)
  ))
}

export function totalExerciseDuration(content: ExerciseContent[]): number {
  return content.reduce((total, item) => total + sectionDuration(item), 0)
}

export function exerciseIndexAtElapsed(content: ExerciseContent[], elapsedSeconds: number): number {
  let offset = 0
  for (let index = 0; index < content.length; index += 1) {
    offset += sectionDuration(content[index])
    if (elapsedSeconds < offset) return index
  }
  return Math.max(0, content.length - 1)
}

export function createExerciseRun(content: ExerciseContent[]): ExerciseRunState {
  if (!canStartExercise(content)) throw new Error('固定审核内容尚未配置')
  return { elapsedSeconds: 0, paused: false, completed: false, audioUnavailable: false }
}

export function pauseExerciseRun(state: ExerciseRunState): ExerciseRunState {
  return state.completed ? state : { ...state, paused: true }
}

export function resumeExerciseRun(state: ExerciseRunState): ExerciseRunState {
  return state.completed ? state : { ...state, paused: false }
}

export function markExerciseAudioUnavailable(state: ExerciseRunState): ExerciseRunState {
  return { ...state, audioUnavailable: true }
}

export function advanceExerciseRun(
  state: ExerciseRunState,
  content: ExerciseContent[],
  seconds = 1,
): ExerciseRunState {
  if (state.paused || state.completed) return state
  const total = totalExerciseDuration(content)
  const elapsedSeconds = Math.min(total, state.elapsedSeconds + Math.max(0, seconds))
  return { ...state, elapsedSeconds, completed: elapsedSeconds >= total }
}
