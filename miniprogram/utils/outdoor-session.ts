// 位置辅助本地会话: 坐标只存本次前台会话本地, 不上传后端。页面隐藏时
// 停止采样并推进游标，不能把离线时间静默算成户外。
export interface OutdoorSessionState {
  phase: 'outdoor' | 'returning'
  profileId: number
  startedAt: number
  startLat: number
  startLng: number
  lastLat: number | null
  lastLng: number | null
  accumulatedMinutes: number
  lastSampleAt: number
  returningSince: number | null
}

export const OUTDOOR_SESSION_KEY = 'outdoorSession'
// 仅作为位置辅助的距离阈值：离开起点范围后累计“估算分钟”，回到范围内
// 持续 3 分钟进入待确认状态；这不是室内/户外识别。
export const OUTDOOR_RADIUS_METERS = 300
export const RETURN_SETTLE_MS = 3 * 60 * 1000
export function readOutdoorSession(): OutdoorSessionState | null {
  const raw = wx.getStorageSync(OUTDOOR_SESSION_KEY)
  if (!raw || typeof raw !== 'object') return null
  const session = raw as OutdoorSessionState
  if (!Number.isInteger(session.profileId) || session.profileId <= 0) return null
  if (!Number.isFinite(session.startLat) || !Number.isFinite(session.startLng)) return null
  if (session.startLat < -90 || session.startLat > 90 || session.startLng < -180 || session.startLng > 180) return null
  if (!Number.isFinite(session.startedAt) || session.startedAt <= 0 || !Number.isFinite(session.lastSampleAt) || session.lastSampleAt < 0) return null
  if (!Number.isInteger(session.accumulatedMinutes) || session.accumulatedMinutes < 0) return null
  return session
}

export function writeOutdoorSession(session: OutdoorSessionState): void {
  wx.setStorageSync(OUTDOOR_SESSION_KEY, session)
}

export function clearOutdoorSession(): void {
  wx.removeStorageSync(OUTDOOR_SESSION_KEY)
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180
}

/** 两点球面距离(米), wgs84 粗算即可 */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const earthRadius = 6371000
  const dLat = toRadians(lat2 - lat1)
  const dLng = toRadians(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) ** 2
  return 2 * earthRadius * Math.asin(Math.sqrt(a))
}

/** 用一次采样更新会话: 超过半径累计户外分钟, 回到半径内记录返回起点时间 */
export function applySessionSample(session: OutdoorSessionState, lat: number, lng: number, now = Date.now()): OutdoorSessionState {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return applyLocationFailure(session, now)
  }
  const distance = haversineMeters(session.startLat, session.startLng, lat, lng)
  const elapsedMinutes = Math.max(0, Math.floor((now - session.lastSampleAt) / 60000))
  if (distance > OUTDOOR_RADIUS_METERS) {
    return {
      ...session,
      phase: 'outdoor',
      lastLat: lat,
      lastLng: lng,
      accumulatedMinutes: session.accumulatedMinutes + elapsedMinutes,
      lastSampleAt: now,
      returningSince: null,
    }
  }
  // 回到起点 300m 内: 仅在持续达到 3 分钟后切到 returning, 分钟数不再累计
  // returningSince 表示“第一次回到起点附近”的时刻，与 phase 解耦。
  // 在达到 3 分钟稳定窗口前 phase 仍是 outdoor；如果按 phase 判断，
  // 每次采样都会把 returningSince 重置为 now，永远无法进入 returning。
  const returningSince = session.returningSince ?? now
  const settled = now - returningSince >= RETURN_SETTLE_MS
  return {
    ...session,
    phase: settled ? 'returning' : 'outdoor',
    lastLat: lat,
    lastLng: lng,
    lastSampleAt: now,
    returningSince,
  }
}

/** 定位失败时只推进采样游标，不猜测这段时间是否真的在户外。 */
export function applyLocationFailure(session: OutdoorSessionState, now = Date.now()): OutdoorSessionState {
  return { ...session, lastSampleAt: Math.max(session.lastSampleAt, now) }
}
