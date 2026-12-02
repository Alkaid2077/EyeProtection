import { localDate } from './date'

const SERVICE_NOTICE_SHOWN_DATE_KEY = 'serviceNoticeShownDate'

// 服务停止日与云端免费额度到期日一致: 2026-12-17 23:59:59 后开始按量计费,
// 因此当天停服, 提前告知用户留出保存记录的时间。
export const SERVICE_NOTICE = {
  title: '服务调整公告',
  content:
    '户眼侠的云端服务将于 2026年12月17日 停止运行。服务器费用已超出我们能够承担的范围，届时天气建议、报告、家庭同步等功能将无法使用。请在此之前截图保存重要的护眼记录。感谢一路同行。',
  confirmText: '我知道了',
}

// 每天只弹一次: 给出心理准备, 又不在同一天内反复打扰。
export function maybeShowServiceNotice(): void {
  try {
    const today = localDate()
    if (wx.getStorageSync(SERVICE_NOTICE_SHOWN_DATE_KEY) === today) return
    wx.setStorageSync(SERVICE_NOTICE_SHOWN_DATE_KEY, today)
    wx.showModal({
      title: SERVICE_NOTICE.title,
      content: SERVICE_NOTICE.content,
      showCancel: false,
      confirmText: SERVICE_NOTICE.confirmText,
    })
  } catch (_) {
    // 公告展示失败不得影响首页主流程
  }
}
