export const uuidPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export function clubhouseSlug(value: string) {
  const slug = value.trim().toLowerCase()
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
    && slug.length >= 3 && slug.length <= 48 && !uuidPattern.test(slug) ? slug : null
}

export function parseRoomAddress(path: string) {
  const match = /^\/?room\/([^/]+)\/?$/.exec(path)
  return match?.[1] ? normalizeRoomAddress(match[1]) : null
}

export function normalizeRoomAddress(value: string) {
  const candidate = value.trim()
  if (/^(?:#[a-f0-9]{4}-?[a-f0-9]{4}|~[a-f0-9]{8})$/i.test(candidate)) {
    return `~${candidate.slice(1).replace('-', '').toUpperCase()}`
  }
  return uuidPattern.test(candidate) ? candidate.toLowerCase() : clubhouseSlug(candidate)
}
