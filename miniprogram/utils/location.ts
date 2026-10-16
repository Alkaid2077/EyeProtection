/**
 * Coarse location used only as a transient input for weather suggestions.
 * Keep this cache client-side so the record and sunshine pages do not prompt
 * for location twice during the six-hour validity window.
 */
export interface CoarseLocation {
  latitude: number
  longitude: number
}

interface CachedLocation extends CoarseLocation {
  expiresAt: number
}

export const WEATHER_LOCATION_CACHE_KEY = 'weatherLocation'
export const WEATHER_LOCATION_TTL_MS = 6 * 60 * 60 * 1000

function isValidLocation(value: any, now = Date.now()): value is CachedLocation {
  return Boolean(
    value
      && Number.isFinite(Number(value.latitude))
      && Number.isFinite(Number(value.longitude))
      && Number(value.expiresAt) > now,
  )
}

export function readWeatherLocation(now = Date.now()): CoarseLocation | undefined {
  const cached = wx.getStorageSync(WEATHER_LOCATION_CACHE_KEY) as CachedLocation | undefined
  if (!isValidLocation(cached, now)) return undefined
  return { latitude: Number(cached.latitude), longitude: Number(cached.longitude) }
}

export async function getWeatherLocation(): Promise<CoarseLocation | undefined> {
  const cached = readWeatherLocation()
  if (cached) return cached

  try {
    const precise = await new Promise<CoarseLocation>((resolve, reject) => {
      wx.getLocation({ type: 'wgs84', success: resolve, fail: reject })
    })
    const location: CoarseLocation = {
      latitude: Math.round(precise.latitude * 1000) / 1000,
      longitude: Math.round(precise.longitude * 1000) / 1000,
    }
    wx.setStorageSync(WEATHER_LOCATION_CACHE_KEY, {
      ...location,
      expiresAt: Date.now() + WEATHER_LOCATION_TTL_MS,
    } satisfies CachedLocation)
    return location
  } catch (_) {
    return undefined
  }
}
