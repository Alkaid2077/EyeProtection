import { deleteProfile, getMe, getProfiles, updateMe } from '../../services/api'
import type { Me, Profile } from '../../types/models'
import { approximateAgeLabel, calendarAgeLabel } from '../../utils/age'
import { localDate } from '../../utils/date'
import { returnAfterProfileSelection } from '../../utils/profile-navigation'
import { readOutdoorSession } from '../../utils/outdoor-session'

function isDefaultName(name: string): boolean {
  return !name || name === '开发家长'
}

function readFileAsDataUrl(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath,
      encoding: 'base64',
      success: (res: any) => {
        const ext = (filePath.match(/\.(\w+)(?:\?|$)/)?.[1] || 'jpg').toLowerCase()
        const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg'
        resolve(`data:${mime};base64,${res.data}`)
      },
      fail: (err: any) => reject(new Error(err?.errMsg || '图片读取失败')),
    })
  })
}

// 头像在库里就是 base64 dataURL, 原图(即便微信 compressed)常见 300KB+, 直接
// 超过后端 avatar_url 长度上限导致 422 "传不了头像"。这里用 canvas 把头像缩到
// 最大边 144px、JPEG 0.8, 实测 base64 仅数 KB, 远低于 80KB 目标余量。
function compressAvatarDataUrl(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src: filePath,
      success: (info: any) => {
        const maxEdge = 144
        const scale = Math.min(1, maxEdge / Math.max(info.width, info.height))
        const width = Math.max(1, Math.round(info.width * scale))
        const height = Math.max(1, Math.round(info.height * scale))
        wx.createSelectorQuery()
          .select('#avatar-compress-canvas')
          .fields({ node: true, size: true })
          .exec((res: any) => {
            const canvas = res && res[0] && res[0].node
            if (!canvas) { reject(new Error('图片压缩组件不可用')); return }
            const ctx = canvas.getContext('2d')
            canvas.width = width
            canvas.height = height
            const image = canvas.createImage()
            image.onload = () => {
              ctx.drawImage(image, 0, 0, width, height)
              try {
                resolve(canvas.toDataURL('image/jpeg', 0.8))
              } catch (err) {
                reject(err instanceof Error ? err : new Error('图片压缩失败'))
              }
            }
            image.onerror = () => reject(new Error('图片压缩失败'))
            image.src = filePath
          })
      },
      fail: () => reject(new Error('图片读取失败')),
    })
  })
}

Page({
  data: {
    me: { id: 0, nickname: '', avatar_url: null, has_wechat: false } as Me,
    displayName: '点击设置头像昵称',
    profiles: [] as any[],
    selectedId: 0,
    error: '',
    editingUser: false,
    tempAvatar: '',
    tempNickname: '',
    focusNickname: false,
    saving: false,
    showPrivacy: false,
  },
  privacyResolve: null as any,

  onLoad() {
    if (typeof (wx as any).onNeedPrivacyAuthorization === 'function') {
      (wx as any).onNeedPrivacyAuthorization((resolve: any) => {
        this.privacyResolve = resolve
        this.setData({ showPrivacy: true })
      })
    }
  },

  onAgreePrivacy() {
    const resolve = this.privacyResolve
    this.privacyResolve = null
    this.setData({ showPrivacy: false })
    if (typeof resolve === 'function') resolve()
  },

  onDismissPrivacy() {
    this.privacyResolve = null
    this.setData({ showPrivacy: false })
    wx.showToast({ title: '未同意隐私授权，头像昵称功能不可用', icon: 'none' })
  },

  chooseFromAlbum() {
    const doChoose = () => {
      wx.chooseMedia({
        count: 1,
        mediaType: ['image'],
        sizeType: ['compressed'],
        sourceType: ['album'],
        success: async (res: any) => {
          const path = res.tempFiles && res.tempFiles[0] && res.tempFiles[0].tempFilePath
          if (!path) return
          try {
            let dataUrl: string
            try {
              // 先走 canvas 压缩到 ≤144px
              dataUrl = await compressAvatarDataUrl(path)
            } catch (_) {
              // canvas 不可用时: wx.compressImage 再兜一道(quality 40), 仍不行才回原图 base64
              let fallbackPath = path
              try {
                const compressed: any = await new Promise((resolve, reject) => {
                  wx.compressImage({ src: path, quality: 40, compressedWidth: 200, success: resolve, fail: reject })
                })
                if (compressed && compressed.tempFilePath) fallbackPath = compressed.tempFilePath
              } catch (_) { /* 压缩失败用原图 */ }
              dataUrl = await readFileAsDataUrl(fallbackPath)
            }
            // 三道压缩都失败时, 原图仍可能超后端 400KB 上限: 提前拦截给友好提示, 而不是裸 422
            if (dataUrl.length > 400000) {
              wx.showToast({ title: '这张图太大啦，请换一张试试', icon: 'none', duration: 2500 })
              return
            }
            this.setData({ tempAvatar: dataUrl })
            wx.showToast({ title: '头像已选，点下方昵称框', icon: 'none', duration: 1500 })
          } catch (err: any) {
            wx.showToast({ title: err?.message || '图片读取失败', icon: 'none' })
          }
        },
        fail: (err: any) => {
          const msg: string = err?.errMsg || ''
          if (msg.includes('api scope is not declared')) {
            wx.showToast({
              title: '相册权限未生效：请确认小程序已发布包含隐私声明的新版本',
              icon: 'none',
              duration: 4000,
            })
          } else if (msg.includes('cancel')) {
            /* 用户主动取消，静默 */
          } else {
            wx.showToast({ title: msg || '相册选择失败', icon: 'none', duration: 2500 })
          }
        },
      })
    }
    // 主动隐私预授权：若已声明照片权限且用户尚未同意，先弹授权再选图
    if (typeof (wx as any).getPrivacySetting === 'function') {
      ;(wx as any).getPrivacySetting({
        success: (res: any) => {
          if (res && res.needAuthorization) {
            if (typeof (wx as any).requirePrivacyAuthorize === 'function') {
              ;(wx as any).requirePrivacyAuthorize({
                success: () => doChoose(),
                fail: () => {
                  wx.showToast({ title: '未同意隐私授权，无法使用相册选图', icon: 'none', duration: 2500 })
                },
              })
            } else {
              doChoose()
            }
          } else {
            doChoose()
          }
        },
        fail: () => doChoose(),
      })
    } else {
      doChoose()
    }
  },

  onShow() {
    void this.load()
  },

  async load() {
    try {
      const [me, profiles] = await Promise.all([
        getMe(),
        getProfiles().then((list) => list.map((item) => ({
          ...item,
          ageLabel: item.birth_date
            ? calendarAgeLabel(item.birth_date, localDate())
            : approximateAgeLabel(item.birth_year, new Date().getFullYear()),
        }))),
      ])
      const needSetup = !me.avatar_url && isDefaultName(me.nickname)
      this.setData({
        me,
        displayName: isDefaultName(me.nickname) ? '点击设置头像昵称' : me.nickname,
        profiles,
        selectedId: Number(wx.getStorageSync('profileId')),
      })
      if (needSetup && !wx.getStorageSync('userSetupPrompted')) {
        wx.setStorageSync('userSetupPrompted', true)
        setTimeout(() => this.editUser(), 300)
      }
    } catch (e) {
      this.setData({ error: (e as Error).message })
    }
  },

  editUser() {
    this.setData({
      editingUser: true,
      tempAvatar: this.data.me.avatar_url || '',
      tempNickname: isDefaultName(this.data.me.nickname) ? '' : this.data.me.nickname,
      focusNickname: false,
    })
  },

  cancelEdit() {
    this.setData({ editingUser: false, tempAvatar: '', tempNickname: '', focusNickname: false })
  },

  async onChooseAvatar(e: any) {
    const tempPath = e.detail.avatarUrl as string
    if (!tempPath) return
    try {
      let targetPath = tempPath
      try {
        const compressed: any = await new Promise((resolve, reject) => {
          wx.compressImage({
            src: tempPath,
            quality: 50,
            compressedWidth: 160,
            success: resolve,
            fail: reject,
          })
        })
        if (compressed && compressed.tempFilePath) targetPath = compressed.tempFilePath
      } catch (_) { /* 压缩失败用原图 */ }
      const dataUrl = await readFileAsDataUrl(targetPath)
      // 与相册入口一致: 超过后端 avatar_url 上限(40万字符)提前拦截, 避免裸 422
      if (dataUrl.length > 400000) {
        wx.showToast({ title: '这张图太大啦，请换一张试试', icon: 'none', duration: 2500 })
        return
      }
      this.setData({ tempAvatar: dataUrl })
      wx.showToast({ title: '头像已选，点下方昵称框', icon: 'none', duration: 1500 })
      setTimeout(() => this.setData({ focusNickname: true }), 600)
    } catch (err: any) {
      wx.showToast({ title: err?.message || '头像处理失败', icon: 'none' })
    }
  },

  onNicknameInput(e: any) {
    this.setData({ tempNickname: e.detail.value })
  },

  onAvatarError() {
    wx.showToast({ title: '头像选择不可用：请在微信公众平台“用户隐私保护指引”中声明微信头像后重试', icon: 'none', duration: 4000 })
  },

  async saveUser() {
    if (this.data.saving) return
    const nickname = (this.data.tempNickname || '').trim()
    if (!nickname && !this.data.tempAvatar) {
      wx.showToast({ title: '请选头像或填昵称', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      const me = await updateMe({
        nickname: nickname || undefined,
        avatar_url: this.data.tempAvatar || null,
      })
      this.setData({
        me,
        displayName: isDefaultName(me.nickname) ? '点击设置头像昵称' : me.nickname,
        editingUser: false,
        tempAvatar: '',
        tempNickname: '',
        focusNickname: false,
      })
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (e: any) {
      wx.showToast({ title: e?.message || '保存失败，请重试', icon: 'none' })
    } finally {
      this.setData({ saving: false })
    }
  },

  select(e: any) {
    if (readOutdoorSession()) {
      wx.showModal({ title: '还有一段待确认记录', content: '请先在记录页结束并确认或取消位置辅助记录，再切换儿童档案。', showCancel: false, confirmText: '知道了' })
      return
    }
    const id = Number(e.currentTarget.dataset.id)
    wx.setStorageSync('profileId', id)
    this.setData({ selectedId: id })
    // 仅在"从业务页切档案"带来返回目标时才回跳; 直接从底部Tab进入我的页时, 选完停留在本页
    if (wx.getStorageSync('profileReturnTarget')) returnAfterProfileSelection()
  },

  edit(e: any) {
    wx.navigateTo({ url: `/pages/profile/create?id=${e.currentTarget.dataset.id}` })
  },

  remove(e: any) {
    if (readOutdoorSession()) {
      wx.showModal({ title: '还有一段待确认记录', content: '请先在记录页结束并确认或取消位置辅助记录，再删除儿童档案。', showCancel: false, confirmText: '知道了' })
      return
    }
    const id = Number(e.currentTarget.dataset.id)
    const profile = this.data.profiles.find((item: Profile) => item.id === id)
    wx.showModal({
      title: `删除${profile?.nickname || '这个档案'}？`,
      content: '该档案及其户外、视力、眼保健操和榜单设置会一并删除，此操作无法撤销。',
      confirmText: '删除',
      confirmColor: '#9D3F35',
      success: async (result: any) => {
        if (!result.confirm) return
        try {
          await deleteProfile(id)
          if (this.data.selectedId === id) wx.removeStorageSync('profileId')
          await this.load()
          const profiles = this.data.profiles
          if (profiles.length && !wx.getStorageSync('profileId')) {
            wx.setStorageSync('profileId', profiles[0].id)
            this.setData({ selectedId: profiles[0].id })
          }
          wx.showToast({ title: '已删除', icon: 'success' })
        } catch (error) { this.setData({ error: (error as Error).message }) }
      },
    })
  },

  create() { wx.navigateTo({ url: '/pages/profile/create' }) },
  openFamily() { wx.navigateTo({ url: '/pages/family/index' }) },
  openPlan() { wx.navigateTo({ url: '/pages/outdoor-plan/index' }) },
  openPrivacy() { wx.navigateTo({ url: '/pages/privacy/index' }) },

  onShareAppMessage() {
    return { title: '免费儿童户外护眼打卡小程序', path: '/pages/record/index', imageUrl: '/images/share-card.jpg' }
  },
  onShareTimeline() {
    return { title: '免费儿童户外护眼打卡小程序', query: '', imageUrl: '/images/share-card.jpg' }
  },
})
