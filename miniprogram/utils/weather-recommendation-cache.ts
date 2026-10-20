/**
 * Short-lived client cache for the weather recommendation shown on the
 * sunshine page. The recommendation depends on profile, date and (coarse)
 * location; reusing it for 30 minutes avoids a network round trip on every
 * visit, while clearing it after an outdoor-log save keeps the daily
 * progress fresh. The key is shared with the record page so both pages stay
 * in sync.
 */
import { localDate } from './date'

const KEY_PREFIX = 'sunshineRec'

export const WEATHER_RECOMMENDATION_TTL_MS = 30 * 60 * 1000

interface CachedRecommendation<T> {
  data: T
  expiresAt: number
}

function storageKey(profileId: number): string {
  return `${KEY_PREFIX}:${profileId}:${localDate()}`
}

export function readWeatherRecommendationCache<T>(profileId: number, now = Date.now()): T | null {
  try {
    const raw = wx.getStorageSync(storageKey(profileId)) as CachedRecommendation<T> | undefined
    if (!raw || !raw.data || !Number.isFinite(raw.expiresAt) || raw.expiresAt <= now) return null
    return raw.data
  } catch (_) {
    return null
  }
}

export function writeWeatherRecommendationCache<T>(profileId: number, data: T, now = Date.now()): void {
  try {
    wx.setStorageSync(storageKey(profileId), {
      data,
      expiresAt: now + WEATHER_RECOMMENDATION_TTL_MS,
    } satisfies CachedRecommendation<T>)
  } catch (_) {
    // A full storage must not break the sunshine page.
  }
}

export function clearWeatherRecommendationCache(): void {
  try {
    const keys = (wx.getStorageInfoSync().keys || []) as string[]
    for (const key of keys) {
      if (key.startsWith(KEY_PREFIX)) wx.removeStorageSync(key)
    }
  } catch (_) {
    // Best-effort invalidation only.
  }
}
