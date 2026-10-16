export interface SpeechStopResult {
  tempFilePath: string
  transcript: string
  duration: number
}

export interface SpeechRecorder {
  usingPlugin: boolean
  start(options: any): void
  stop(): void
  onStart(cb: () => void): void
  onStop(cb: (result: SpeechStopResult) => void): void
  onError(cb: (message: string) => void): void
}

function getPlugin(): any {
  try {
    if (typeof requirePlugin !== 'function') return null
    return requirePlugin('WechatSI')
  } catch (_) {
    return null
  }
}

// 微信同声传译插件提供免费的录音识别与语音合成，
// 不依赖服务端 TTS/ASR 配额；插件不可用时回退到普通录音上传。
export function createSpeechRecorder(): SpeechRecorder {
  const plugin = getPlugin()
  const manager = plugin && typeof plugin.getRecordRecognitionManager === 'function' ? plugin.getRecordRecognitionManager() : null
  let startedAt = 0
  if (manager) {
    return {
      usingPlugin: true,
      start(options: any) {
        startedAt = Date.now()
        manager.start({ lang: 'zh_CN', duration: Math.min(Number(options && options.duration) || 60000, 60000) })
      },
      stop() { manager.stop() },
      onStart(cb: () => void) { manager.onStart = () => cb() },
      onStop(cb: (result: SpeechStopResult) => void) {
        manager.onStop = (res: any) => cb({
          tempFilePath: (res && res.tempFilePath) || '',
          transcript: String((res && res.result) || '').trim(),
          duration: Number(res && res.duration) > 0 ? Number(res.duration) : Date.now() - startedAt,
        })
      },
      onError(cb: (message: string) => void) {
        manager.onError = (res: any) => cb((res && res.msg) ? `语音识别失败(${res.msg})，请重试` : '语音识别失败，请重试')
      },
    }
  }
  const recorder = wx.getRecorderManager()
  return {
    usingPlugin: false,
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

export function synthesizeSpeechWithPlugin(text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const plugin = getPlugin()
    if (!plugin || typeof plugin.textToSpeech !== 'function') {
      reject(new Error('语音合成插件不可用'))
      return
    }
    try {
      plugin.textToSpeech({
        lang: 'zh_CN',
        content: text,
        success: (res: any) => {
          if (res && res.filename) resolve(res.filename)
          else reject(new Error('语音合成返回为空'))
        },
        fail: (err: any) => reject(new Error((err && err.errMsg) || '语音合成失败')),
      })
    } catch (error) {
      reject(error as Error)
    }
  })
}
