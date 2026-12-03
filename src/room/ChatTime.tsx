const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const fullTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' })

export function ChatTime({ value }: { value: string }) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  return <time className="chat-time" dateTime={value} title={fullTime.format(date)}>{time.format(date)}</time>
}
