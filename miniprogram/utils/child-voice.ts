import type { VoiceParseResponse, VoiceParseResult } from '../types/models'

export interface ChildVoiceOutcome {
  canConfirm: boolean
  childMessage: string
  parentMessage: string
  draft: VoiceParseResult | null
}

export function childVoiceOutcome(response: VoiceParseResponse): ChildVoiceOutcome {
  if (
    response.status === 'parsed'
    && response.result.intent === 'outdoor_log'
    && !response.result.needs_clarification
    && Boolean(response.result.date)
    && Number(response.result.duration_minutes) > 0
  ) {
    return {
      canConfirm: true,
      childMessage: '听到啦，请把手机交给家长确认。',
      parentMessage: '请核对日期和户外时长，确认后才会保存。',
      draft: { ...response.result },
    }
  }
  if (response.status === 'clarification') {
    return {
      canConfirm: false,
      childMessage: '还差一点信息，请把手机交给家长补充。',
      parentMessage: response.result.clarification_question || '请返回记录页补充户外时长。',
      draft: null,
    }
  }
  return {
    canConfirm: false,
    childMessage: '这次没有听清户外记录，可以再说一次。',
    parentMessage: '没有识别到可保存的户外记录。',
    draft: null,
  }
}
