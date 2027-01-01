// Count decoded payload bytes in the proxy that actually talks to the provider.
// No stream clone, extra fetch, timer, request log, endpoint or device identifier.
function loopback(url) {
  const host = new URL(url).hostname.replace(/\.$/, '')
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '0.0.0.0' ||
    /^127\.\d+\.\d+\.\d+$/.test(host) ||
    host === '[::1]' ||
    host === '[::]' ||
    /^\[::ffff:7f[\da-f]{2}:[\da-f]{1,4}\]$/.test(host)
  )
}

// The counting closure retains only two numbers. Uninstalling the monitor
// detaches even a long-running stream from the next installation's totals.
function countBytes(entry) {
  return new TransformStream({
    transform(chunk, output) {
      entry.received += chunk.byteLength
      output.enqueue(chunk)
    },
  })
}

export function componentTraffic(store) {
  let totals
  function current() {
    if (!store.version('resources')) {
      totals = undefined
      return
    }
    return (totals ??= Object.fromEntries(
      ['weather', 'market', 'explain', 'translation'].map((id) => [id, { sent: 0, received: 0 }]),
    ))
  }
  return {
    current,
    reset() {
      totals = undefined
    },
    // Call after a successful provider response only. HTTP headers, transport
    // framing, failed requests and all local bridge traffic are out of scope.
    body(id, url, stream, payload = '') {
      const entry = current()?.[id]
      if (!entry || !stream || loopback(url)) return stream
      entry.sent += Buffer.byteLength(payload)
      return stream.pipeThrough(countBytes(entry))
    },
  }
}
