import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, open, realpath, rename, unlink } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'

const endpoint = 'https://api.met.no/weatherapi/locationforecast/2.0/compact'
const minute = 60_000
const interval = 180 * minute
const maxCache = 2 * 1024 * 1024
const limit = 32
const maxForecast = 1024 * 1024
const isNumber = (number, max, min = 0) => Number.isFinite(number) && number >= min && number <= max
const time = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000
const validDate = (value) =>
  typeof value === 'string' && time(Date.parse(value)) && new Date(value).toUTCString() === value
const validCode = (code) => typeof code === 'string' && /^[a-z_]{1,55}$/.test(code)
function check(valid) {
  if (!valid) throw new Error('Invalid weather data')
}
function coordinate(value, max) {
  check(isNumber(value, max, -max) && value === Number(value.toFixed(4)))
  return String(value)
}

function simplify(data) {
  const values = data?.properties?.timeseries
  check(Array.isArray(values))
  const rows = []
  for (const item of values.slice(0, 72)) {
    const t = Date.parse(item?.time)
    const now = item?.data?.instant?.details
    const code = (item?.data?.next_1_hours ?? item?.data?.next_6_hours)?.summary?.symbol_code
    if (!time(t) || !isNumber(now?.air_temperature, 90, -110)) continue
    rows.push({
      t,
      temp: now.air_temperature,
      wind: isNumber(now.wind_speed, 200) ? now.wind_speed : null,
      humidity: isNumber(now.relative_humidity, 100) ? now.relative_humidity : null,
      code: validCode(code) ? code : '',
    })
  }
  check(rows.length && rows.every((r, i) => i === 0 || r.t > rows[i - 1].t))
  return rows
}
async function json(body) {
  const parts = []
  let size = 0
  for await (const part of body) {
    size += part.length
    check(size <= maxForecast)
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'))
}

// Reject links at each managed directory and at the fixed cache file.
// The local cache never stores coordinates, city names, or upstream raw responses.
async function directory(path, create = false) {
  if (create) {
    try {
      await mkdir(path, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  const dir = await lstat(path)
  check(dir.isDirectory() && !dir.isSymbolicLink() && relative(path, await realpath(path)) === '')
}
async function regular(path) {
  try {
    const file = await lstat(path, { bigint: true })
    check(file.isFile() && file.nlink === 1n && file.size <= maxCache && !file.isSymbolicLink())
    return file
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
    return null
  }
}

function validate(input) {
  check(time(input?.cooldown) && Array.isArray(input.items) && input.items.length <= limit)
  const items = input.items.map((item) => {
    const { key, rows, modified, saved, next, reason, deprecated } = item
    check(typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) && time(next) && time(saved))
    check(Array.isArray(rows) && rows.length <= 72 && (!modified || validDate(modified)))
    check(['', 'busy', 'unavailable'].includes(reason))
    return {
      key,
      saved,
      next,
      reason,
      modified,
      deprecated: deprecated === true,
      rows: rows.map(({ t, temp, wind, humidity, code }) => {
        check(time(t) && isNumber(temp, 90, -110) && (code === '' || validCode(code)))
        check(
          (wind === null || isNumber(wind, 200)) && (humidity === null || isNumber(humidity, 100)),
        )
        return { t, temp, wind, humidity, code }
      }),
    }
  })
  return { items, cooldown: input.cooldown }
}
async function read(root, path) {
  await directory(dirname(dirname(root)))
  await directory(dirname(root), true)
  await directory(root, true)
  const before = await regular(path)
  if (!before) return { items: [], cooldown: 0 }
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  )
  try {
    const now = await file.stat({ bigint: true })
    check(
      now.isFile() &&
        now.nlink === 1n &&
        now.dev === before.dev &&
        now.ino === before.ino &&
        now.size === before.size,
    )
    return validate(JSON.parse(await file.readFile('utf8')))
  } finally {
    await file.close()
  }
}
async function write(root, path, data) {
  const temp = join(root, randomUUID() + '.tmp')
  await directory(root)
  const file = await open(temp, 'wx', 0o600)
  try {
    try {
      await file.writeFile(JSON.stringify(data))
      await file.sync()
    } finally {
      await file.close()
    }
    await directory(root)
    await regular(path)
    await rename(temp, path)
  } catch (e) {
    await unlink(temp).catch(() => {})
    throw e
  }
}
function reply(res, status, data) {
  if (res.destroyed) return
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  })
  res.end(JSON.stringify(data))
}

async function download(send, lat, lon, entry, now, traffic) {
  const headers = {
    'User-Agent': 'XiyuDesk/0.28.0 github.com/Y-ian-0729/XiyuDesk',
    Accept: 'application/json',
  }
  if (entry.rows.length && validDate(entry.modified) && Date.parse(entry.modified) <= now)
    headers['If-Modified-Since'] = entry.modified
  const signal = AbortSignal.timeout(9500)
  let url = endpoint + '?lat=' + lat + '&lon=' + lon
  for (let i = 0; i < 3; i++) {
    const response = await send(url, { headers, redirect: 'manual', signal })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      check(location)
      const next = new URL(location, url)
      check(
        next.origin === 'https://api.met.no' &&
          !next.username &&
          !next.password &&
          /^\/weatherapi\/locationforecast\/2\.\d+\/compact\/?$/.test(next.pathname),
      )
      url = next.origin + next.pathname + '?lat=' + lat + '&lon=' + lon
      continue
    }
    entry.next = Math.max(entry.next, Date.parse(response.headers.get('expires')) || 0)
    if (response.status === 429 || response.status === 503) {
      const retry = response.headers.get('retry-after')
      const until =
        retry && /^\d{1,8}$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry)
      entry.reason = 'busy'
      entry.next = Math.max(entry.next, now + 360 * minute, until || 0)
      await response.body?.cancel()
      return
    }
    if (response.status === 304) check(entry.rows.length)
    else if (response.status === 200 || response.status === 203) {
      const body = traffic?.body('weather', url, response.body) ?? response.body
      const rows = simplify(await json(body))
      check(rows.some((r) => r.t >= now - 3600000))
      entry.rows = rows
      const stamp = response.headers.get('last-modified')
      entry.modified = validDate(stamp) ? stamp : ''
      entry.deprecated = response.status === 203
    } else {
      await response.body?.cancel()
      throw new Error('Weather service unavailable')
    }
    entry.saved = now
    entry.reason = ''
    return
  }
  throw new Error('Too many redirects')
}

export function weatherService({ token, root, send = fetch, clock = Date.now }, traffic) {
  check(typeof token === 'string' && /^[a-f0-9]{64}$/.test(token))
  check(isAbsolute(root) && !/^[/\\]{2}/.test(root))
  root = resolve(root)
  const path = join(root, 'forecasts.json')
  let queue = Promise.resolve()
  let pending = 0
  async function lookup(body, res) {
    if (res.destroyed) return
    const data = await read(root, path)
    const now = clock()
    const key = createHash('sha256')
      .update(body.lat + ',' + body.lon)
      .digest('hex')
    let entry = data.items.find((e) => e.key === key)
    if (!entry) {
      data.items = data.items.filter((e) => e.next > now || e.saved > now - 86400000)
      if (data.items.length >= limit) {
        const victim = data.items.findIndex((e) => e.next <= now)
        if (victim < 0) return reply(res, 429, { error: 'busy' })
        data.items.splice(victim, 1)
      }
      entry = { key, rows: [], modified: '', saved: 0, next: 0, reason: '', deprecated: false }
      data.items.push(entry)
    }
    if (now >= entry.next && now >= data.cooldown && !res.destroyed) {
      // Persist the guard before the request. A restart during a fetch must
      // not cause repeated traffic. This cache is shared across desktop ports.
      entry.next = now + interval + Math.floor(Math.random() * 5 * minute)
      entry.reason = 'unavailable'
      data.cooldown = now + 1000
      await write(root, path, data)
      if (!res.destroyed) {
        try {
          await download(send, body.lat, body.lon, entry, now, traffic)
        } catch {
          entry.reason = 'unavailable'
        }
        if (entry.reason === 'busy') data.cooldown = entry.next
        await write(root, path, data)
      }
    }
    const { rows, saved, deprecated } = entry
    const reason = entry.next <= now ? 'busy' : entry.reason
    const next = Math.max(entry.next, data.cooldown)
    return reply(res, 200, { rows, saved, next, reason, deprecated })
  }

  return async (req, res) => {
    const fail = (status) => {
      req.resume()
      reply(res, status, { error: 'weather' })
    }
    if (req.method !== 'POST') return fail(405)
    if (
      req.headers.origin !== 'http://' + req.headers.host ||
      req.headers['x-xiyu-weather'] !== token
    )
      return fail(403)
    if (req.headers['content-type'] !== 'application/json') return fail(415)
    if (!isNumber(Number(req.headers['content-length']), 256, 1)) return fail(413)
    let body
    try {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      check(input?.consent === 'MET-2026-11-05' && Object.keys(input).length === 3)
      body = { lat: coordinate(input.lat, 90), lon: coordinate(input.lon, 180) }
    } catch {
      return fail(400)
    }
    if (pending >= 5) return fail(429)
    pending++
    const work = queue.then(() => lookup(body, res))
    queue = work.catch(() => {})
    try {
      await work
    } catch {
      fail(503)
    } finally {
      pending--
    }
  }
}
