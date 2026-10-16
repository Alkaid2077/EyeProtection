export interface SpeechStopResult {
  tempFilePath: string
  transcript: string
  duration: number
}

export interface SpeechRecorder {
  start(options: any): void
  stop(): void
  onStart(cb: () => void): void
  onStop(cb: (result: SpeechStopResult) => void): void
  onError(cb: (message: string) => void): void
}

// 录音后统一上传服务端识别（/ai/voice/parse-audio）。
// transcript 始终为空，语音转文字全部由服务端完成。
export function createSpeechRecorder(): SpeechRecorder {
  const recorder = wx.getRecorderManager()
  let startedAt = 0
  return {
    start(options: any) { startedAt = Date.now(); recorder.start(options) },
    stop() { recorder.stop() },
    onStart(cb: () => void) { recorder.onStart(() => cb()) },
    onStop(cb: (result: SpeechStopResult) => void) {
      recorder.onStop((res: any) => cb({
        tempFilePath: (res && res.tempFilePath) || '',
        transcript: '',
        duration: Number(res && res.duration) > 0 ? Number(res.duration) : Date.now() - startedAt,
      }))
    },
    onError(cb: (message: string) => void) { recorder.onError(() => cb('录音没有成功，请检查录音权限后再试。')) },
  }
}
