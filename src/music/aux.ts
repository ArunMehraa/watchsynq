export type AuxTrack = { id: string; title: string; by: string; name: string; votes: string[] }
export type Aux = { tracks: AuxTrack[]; rotate: boolean; turns: string[]; next?: string; crossfade?: boolean; skip?: { id: string; voters: string[] } }
export const emptyAux: Aux = { tracks: [], rotate: false, turns: [] }
export type AuxAction = { action: string; id?: string; title?: string; name?: string; voted?: boolean }
export function ranked(aux: Aux) {
  return [...aux.tracks].sort((a, b) =>
    Number(b.id === aux.next) - Number(a.id === aux.next) ||
    (aux.rotate ? aux.turns.indexOf(a.by) - aux.turns.indexOf(b.by) : 0) || b.votes.length - a.votes.length)
}
export function changeAux(aux: Aux, request: AuxAction, peer: string, host: boolean): Aux {
  const { action, id } = request
  if (host && action === 'crossfade') return { ...aux, crossfade: !aux.crossfade }
  if (action === 'skip' && id && typeof request.voted === 'boolean') {
    const voters = aux.skip?.id === id ? aux.skip.voters : []
    if (voters.includes(peer) === request.voted || (request.voted && voters.length >= 80)) return aux
    return { ...aux, skip: { id, voters: request.voted ? [...voters, peer] : voters.filter(voter => voter !== peer) } }
  }
  if (host && action === 'rotate') return { ...aux, rotate: !aux.rotate }
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return aux
  const track = aux.tracks.find(item => item.id === id)
  if (host && action === 'play-next') {
    const queued = track ? aux : changeAux(aux, { ...request, action: 'add' }, peer, host)
    return (!track && queued === aux) || queued.next === id ? queued : { ...queued, next: id }
  }
  if (action === 'add' && !track && aux.tracks.length < 20 && typeof request.title === 'string') {
    return { ...aux, tracks: [...aux.tracks, { id, title: request.title.slice(0, 120), by: peer,
      name: typeof request.name === 'string' ? request.name.slice(0, 48) : 'Listener', votes: [] }] }
  }
  if (!track) return aux
  if (host && action === 'take') return { ...aux, next: aux.next === id ? undefined : aux.next, skip: undefined, tracks: aux.tracks.filter(item => item !== track),
    turns: [...aux.turns.filter(p => p !== track.by).slice(-39), track.by] }
  if (action !== 'vote' || track.votes.includes(peer) === request.voted || (request.voted && track.votes.length >= 16)) return aux
  const votes = request.voted ? [...track.votes, peer] : track.votes.filter(p => p !== peer)
  return { ...aux, tracks: aux.tracks.map(item => item === track ? { ...item, votes } : item) }
}
