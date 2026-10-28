export type LocationCapabilityFailure = 'permission' | 'interface' | 'temporary'

export function classifyLocationUpdateFailure(error: any): LocationCapabilityFailure {
  const message = String(error?.errMsg || error?.message || '').toLowerCase()
  if (
    message.includes('api scope') ||
    message.includes('not declared') ||
    message.includes('requiredprivateinfos') ||
    message.includes('not authorized for this api') ||
    message.includes('api is not allowed') ||
    message.includes('no permission to invoke')
  ) return 'interface'
  if (
    message.includes('auth deny') ||
    message.includes('authorize') ||
    message.includes('user deny') ||
    message.includes('scope.userlocation') ||
    message.includes('permission denied')
  ) return 'permission'
  return 'temporary'
}
