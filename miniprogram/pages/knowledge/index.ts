import { getKnowledgeCards } from '../../services/api'
import type { KnowledgeCard } from '../../types/models'

Page({
  data: {
    loading: true,
    error: '',
    cards: [] as KnowledgeCard[],
    playingId: '',
  },
  audio: null as any,

  onShow() { if (!this.data.cards.length) void this.load() },
  onHide() { if (this.audio) { this.audio.pause(); this.setData({ playingId: '' }) } },
  onUnload() { if (this.audio) this.audio.destroy() },
  async load() {
    this.setData({ loading: true, error: '' })
    try { this.setData({ cards: await getKnowledgeCards() }) }
    catch (error) { this.setData({ error: (error as Error).message }) }
    finally { this.setData({ loading: false }) }
  },
  play(event: any) {
    const card = this.data.cards.find((item: KnowledgeCard) => item.card_id === event.currentTarget.dataset.id)
    if (!card?.ready || !card.audio_url) {
      wx.showToast({ title: '审核音频尚未配置', icon: 'none' })
      return
    }
    if (!this.audio) {
      this.audio = wx.createInnerAudioContext()
      this.audio.onEnded(() => this.setData({ playingId: '' }))
      this.audio.onError(() => { this.setData({ playingId: '' }); wx.showToast({ title: '知识卡音频暂不可用', icon: 'none' }) })
    }
    if (this.data.playingId === card.card_id) { this.audio.pause(); this.setData({ playingId: '' }); return }
    this.audio.stop()
    this.audio.src = card.audio_url
    this.audio.play()
    this.setData({ playingId: card.card_id })
  },
})
