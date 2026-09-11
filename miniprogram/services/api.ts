import type { DailyMetrics, OutdoorLog, Profile } from '../types/models'

const API_BASE = 'http://127.0.0.1:8000'
let authInFlight: Promise<void> | null = null

function request<T>(options: any): Promise<T> {
  return new Promise((resolve, reject) => wx.request({
    ...options,
    url: `${API_BASE}${options.url}`,
    header: { 'content-type': 'application/json', Authorization: `Bearer ${wx.getStorageSync('accessToken') || ''}`, ...options.header },
    success: (response: any) => response.statusCode >= 200 && response.statusCode < 300 ? resolve(response.data as T) : reject(new Error(response.data?.detail || '请求失败')),
    fail: () => reject(new Error('暂时无法连接服务，请稍后再试')),
  }))
}

export function ensureAuth(): Promise<void> {
  if (wx.getStorageSync('accessToken')) return Promise.resolve()
  if (!authInFlight) {
    authInFlight = request<{ access_token: string }>({ url: '/auth/dev', method: 'POST', data: { dev_subject: 'miniprogram-local-parent' }, header: { Authorization: '' } })
      .then((result) => { wx.setStorageSync('accessToken', result.access_token) })
      .finally(() => { authInFlight = null })
  }
  return authInFlight
}

async function ready(): Promise<void> { await ensureAuth() }
export async function getProfiles(): Promise<Profile[]> { await ready(); return request({ url: '/profiles' }) }
export async function createProfile(data: Omit<Profile, 'id'>): Promise<Profile> { await ready(); return request({ url: '/profiles', method: 'POST', data }) }
export async function updateProfile(profileId: number, data: Omit<Profile, 'id'>): Promise<Profile> { await ready(); return request({ url: `/profiles/${profileId}`, method: 'PATCH', data }) }
export async function deleteProfile(profileId: number): Promise<void> { await ready(); await request({ url: `/profiles/${profileId}`, method: 'DELETE' }) }
export async function getDailyMetrics(profileId: number, date: string): Promise<DailyMetrics> { await ready(); return request({ url: `/metrics/daily?profile_id=${profileId}&date=${date}` }) }
export async function createOutdoorLog(data: { profile_id: number; date: string; start_time: string | null; end_time: string | null; duration_minutes: number; location_text: string | null; source?: 'manual' | 'timer' }): Promise<OutdoorLog> { await ready(); return request({ url: '/outdoor-logs', method: 'POST', data }) }
