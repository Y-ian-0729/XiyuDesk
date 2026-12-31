// Shared validation for the two trust boundaries, WebView -> service and service -> DSH.
export const uuid = (value) =>
  typeof value === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
export const fields = (value, keys) =>
  value !== null &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((k) => Object.hasOwn(value, k))
export function validCommand(c) {
  switch (c?.kind) {
    case 'prompt':
      return (
        fields(c, ['kind', 'requestId', 'text']) &&
        uuid(c.requestId) &&
        typeof c.text === 'string' &&
        c.text.trim().length > 0 &&
        c.text.length <= 4200 &&
        !c.text.includes('\0')
      )
    case 'continue':
      return fields(c, ['kind', 'requestId']) && uuid(c.requestId)
    case 'resumeQueue':
      return fields(c, ['kind', 'queueId']) && uuid(c.queueId)
    case 'stop':
      return fields(c, ['kind', 'runId']) && uuid(c.runId)
    case 'approval':
      return (
        fields(c, ['kind', 'approvalId', 'decision']) &&
        uuid(c.approvalId) &&
        ['allow-once', 'reject'].includes(c.decision)
      )
    default:
      return false
  }
}
export const problem = (code) => Object.assign(new Error(code), { code })
export const safeCode = (error, fallback = 'UNKNOWN') =>
  [
    'NOT_FOUND',
    'STALE',
    'UNSUPPORTED',
    'BUSY',
    'INVALID',
    'DENIED',
    'OFFLINE',
    'INCOMPATIBLE',
    'MISMATCH',
  ].includes(error?.code)
    ? error.code
    : fallback
export function stateOf(value) {
  if (
    !value ||
    typeof value.running !== 'boolean' ||
    !Number.isSafeInteger(value.queued) ||
    value.queued < 0 ||
    typeof value.canContinue !== 'boolean' ||
    (value.runId !== null && !uuid(value.runId)) ||
    !Array.isArray(value.approvals) ||
    value.approvals.length > 32
  )
    throw problem('UNSUPPORTED')
  const approvals = value.approvals.map(({ id, title, detail }) => {
    if (
      !uuid(id) ||
      typeof title !== 'string' ||
      title.length > 512 ||
      typeof detail !== 'string' ||
      detail.length > 8192 ||
      !detail.trim()
    )
      throw problem('UNSUPPORTED')
    return { id, title, detail }
  })
  return {
    running: value.running,
    runId: value.runId,
    queued: value.queued,
    queueId: uuid(value.queueId) ? value.queueId : null,
    canContinue: value.canContinue,
    pendingInput: value.pendingInput === true,
    approvals,
  }
}
