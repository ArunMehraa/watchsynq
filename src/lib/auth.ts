import type { User } from '@supabase/supabase-js'

function metadataText(user: User, key: string) {
  const value: unknown = user.user_metadata[key]
  return typeof value === 'string' ? value.trim() : ''
}

export function userProfile(user: User) {
  if (user.is_anonymous) {
    return { name: 'Guest ' + user.id.slice(0, 4).toUpperCase(), avatar: '' }
  }
  const name = metadataText(user, 'full_name') || metadataText(user, 'name') || 'Viewer'
  const picture = metadataText(user, 'avatar_url') || metadataText(user, 'picture')
  let avatar = ''
  try {
    if (new URL(picture).protocol === 'https:') avatar = picture
  } catch {
    // Missing or malformed avatars fall back to initials.
  }
  return { name, avatar }
}

export function readAuthError() {
  const params = new URLSearchParams(window.location.search)
  const fragment = new URLSearchParams(window.location.hash.slice(1))
  return [params, fragment].some(source => source.has('error') || source.has('error_code'))
    ? 'Google sign-in did not finish. Please try again.'
    : ''
}

export function cleanAuthError() {
  const url = new URL(window.location.href)
  for (const key of ['error', 'error_code', 'error_description', 'code']) url.searchParams.delete(key)
  url.hash = ''
  window.history.replaceState(window.history.state, '', url)
}
