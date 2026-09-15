const RETURN_KEY = 'profileReturnTarget'
const MAX_RETURN_AGE_MS = 5 * 60 * 1000
const TAB_PATHS = new Set(['/pages/record/index', '/pages/sunshine/index', '/pages/reports/index', '/pages/profile/index'])
const DETAIL_PATHS = new Set(['/pages/vision/index', '/pages/exercise/index', '/pages/leaderboard/index'])
const DEFAULT_PATH = '/pages/record/index'

export function resolveProfileReturnPath(stored: any, now: number): string {
  const valid = stored && typeof stored.path === 'string' && Number.isFinite(stored.createdAt) && now - stored.createdAt >= 0 && now - stored.createdAt <= MAX_RETURN_AGE_MS
  return valid && (TAB_PATHS.has(stored.path) || DETAIL_PATHS.has(stored.path)) ? stored.path : DEFAULT_PATH
}

export function openProfileSwitcher(returnPath: string): void {
  wx.setStorageSync(RETURN_KEY, { path: returnPath, createdAt: Date.now() })
  wx.switchTab({ url: '/pages/profile/index' })
}

export function returnAfterProfileSelection(): void {
  const stored = wx.getStorageSync(RETURN_KEY) || null
  wx.removeStorageSync(RETURN_KEY)
  const path = resolveProfileReturnPath(stored, Date.now())
  if (TAB_PATHS.has(path)) wx.switchTab({ url: path })
  else wx.navigateTo({ url: path })
}
