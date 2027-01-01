/** How long ago `since` was, in whole minutes, hours or days by `now`. */
export function timeSince(since: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000))
  if (minutes < 60) return `${minutes} min`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`
  const days = Math.floor(minutes / (24 * 60))
  return `${days} ${days === 1 ? 'day' : 'days'}`
}
