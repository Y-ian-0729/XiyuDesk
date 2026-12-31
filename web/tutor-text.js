// Both sides screen the complete input before any trimming or truncation.
// This is a guard for common accidental pastes, not a guarantee of anonymity.
const credentials =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[\w-]{8,}|gh[pousr]_\w{12,}|github_pat_\w+|AKIA[A-Z0-9]{16}|eyJ[\w-]+\.[\w-]+\.[\w-]+)|\bBearer\s+\S+|(?:api[_-]?key|password|passwd|secret|token|authorization|cookie|密码|密钥|令牌)["']?\s*[:=：]\s*\S/i

export function unsafeText(text) {
  return typeof text !== 'string' || text.includes('\0') || credentials.test(text)
}

// Never split out apparently safe lines from code, a URL, or a transcript.
// Only plain, short, English-dominant public assistant prose qualifies.
const technical =
  /[\x60{}<>\\]|:\/\/|www\.|@|\b[\w.-]+\.(?:com|org|net|cn|io)\b|(?:^|\s)[/$~]|\/[\w.-]+\/|(?:^|\n)\s*(?:PS |[+>|%-] )|[\w-]{26,}|\d{7}|(?:\d{1,3}\.){3}\d{1,3}|<\|/i

export function translatable(text) {
  if (unsafeText(text) || text.length > 3000 || technical.test(text)) return false
  const words = text.match(/[a-z]{2,}/gi)
  const han = text.match(/\p{Script=Han}/gu)
  return (words?.length ?? 0) >= Math.max(2, (han?.length ?? 0) + 1)
}

export const official = 'https://api.deepseek.com'
export const isLocal = (url) => ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)

// The same strict validation runs before submitting the wizard and before
// accepting its result in the local service. No discovery request is needed.
export function tutorSettings({ baseURL, apiKey = '', model }) {
  if (
    typeof baseURL !== 'string' ||
    baseURL.length > 1024 ||
    unsafeText(baseURL) ||
    typeof model !== 'string' ||
    !/^[a-z0-9_.:/-]{1,160}$/i.test(model) ||
    unsafeText(model) ||
    typeof apiKey !== 'string' ||
    !/^[!-~]{0,4096}$/.test(apiKey) ||
    (apiKey.length >= 8 && (baseURL.includes(apiKey) || model.includes(apiKey)))
  )
    return null
  let url
  try {
    url = new URL(baseURL)
  } catch {
    return null
  }
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocal(url))) ||
    url.username ||
    url.password ||
    /[?#\\]/.test(baseURL) ||
    /\/chat\/completions\/*$/i.test(url.pathname) ||
    (!apiKey && !isLocal(url))
  )
    return null
  return { baseURL: url.href.replace(/\/+$/, ''), apiKey, model }
}
