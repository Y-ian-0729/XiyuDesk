// One-way in-process notifications. Session controllers and message bodies are
// never passed to the rule engine. Dispatch only after the source has committed.
let target
export function subscribeWorkEvents(listener) {
  target = listener
  return () => {
    if (target === listener) target = undefined
  }
}
export function publish(trigger, detail = {}) {
  const listener = target
  if (listener)
    queueMicrotask(() => {
      if (target === listener)
        Promise.resolve()
          .then(() => target === listener && listener(trigger, detail))
          .catch(() => {})
    })
}
