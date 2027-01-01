const pad = (n) => String(n).padStart(2, '0')
export function localDay(now = new Date()) {
  return (
    String(now.getFullYear()).padStart(4, '0') +
    '-' +
    pad(now.getMonth() + 1) +
    '-' +
    pad(now.getDate())
  )
}
export function validDay(day) {
  if (typeof day !== 'string' || day.length > 10 || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(day))
    return false
  const date = new Date(day + 'T00:00:00Z')
  return !isNaN(date) && date.toISOString().startsWith(day)
}
