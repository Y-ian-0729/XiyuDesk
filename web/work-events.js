// One-way in-process notifications. Session controllers and message bodies are
// never passed to the rule engine. Dispatch only after the source has committed.
let target
export function subscribeWorkEvents(listener) {
  target = listener
}
export function publish(trigger, detail = {}) {
  const listener = target
  if (listener)
    queueMicrotask(() => {
      if (target === listener)
        Promise.resolve()
          .then(() => listener(trigger, detail))
          .catch(() => {})
    })
}
