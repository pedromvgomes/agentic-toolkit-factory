const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

/** The time in the computer's time zone, with the date when it is not today's. */
export function shownTime(time: Date, now: Date) {
  const clock = timeFormat.format(time)
  return time.toDateString() === now.toDateString() ? clock : `${dateFormat.format(time)} ${clock}`
}
