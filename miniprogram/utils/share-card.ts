export type ShareCardKind = 'weekly' | 'monthly'

export interface ShareCardData {
  kind: ShareCardKind
  eyebrow: string
  headline: string
  detail: string
  badge: string
  footer: string
}

export function weeklyShareCard(input: {
  outdoorTotalMinutes: number
  checkinDays: number
  longestStreak: number
}): ShareCardData {
  return {
    kind: 'weekly',
    eyebrow: '户眼侠 · 本周回顾',
    headline: `户外 ${Math.max(0, Math.round(input.outdoorTotalMinutes))} 分钟`,
    detail: `有效打卡 ${Math.max(0, Math.round(input.checkinDays))} 天 · 最长连续 ${Math.max(0, Math.round(input.longestStreak))} 天`,
    badge: '',
    footer: '少看、少点、少填；多说、多听、多出去',
  }
}

export function monthlyShareCard(input: {
  checkinDays: number
  earnedBadgeTitles: string[]
}): ShareCardData {
  const badges = input.earnedBadgeTitles.map((item) => item.trim()).filter(Boolean)
  return {
    kind: 'monthly',
    eyebrow: '户眼侠 · 本月打卡',
    headline: `有效打卡 ${Math.max(0, Math.round(input.checkinDays))} 天`,
    detail: '每天累计户外 30 分钟记为一次有效打卡',
    badge: badges.length ? `已获得：${badges[badges.length - 1]}` : '下一枚阳光徽章正在路上',
    footer: '持续出去，比追求单日时长更重要',
  }
}
