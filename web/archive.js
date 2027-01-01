import * as activity from './modules.js'
activity.registerCalls?.('archive')
// Read only the one root session export, never extract attachments or materialize paths.
const MAX_EXPORT = 64 * 1024 * 1024
export const MAX_LOG = 8 * 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true })
function check(ok) {
  if (!ok) throw new Error('压缩包损坏或格式不支持。请解压后选择根目录中的 session.v4.jsonl。')
}

function crc32(...args) {
  return activity.measuring ? activity.measure('archive', crc32Now, args) : crc32Now(...args)
}
function crc32Now(bytes) {
  let c = 0xffffffff
  for (const byte of bytes) {
    c ^= byte
    for (let bit = 0; bit < 8; bit++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
  }
  return (c ^ 0xffffffff) >>> 0
}
async function inflate(data, size) {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const out = new Uint8Array(size)
  let used = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) break
      check(used + chunk.value.byteLength <= size)
      out.set(chunk.value, used)
      used += chunk.value.byteLength
    }
    check(used === size)
    return out
  } finally {
    await reader.cancel().catch(() => {})
  }
}
async function fromZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (pos) => view.getUint16(pos, true),
    u32 = (pos) => view.getUint32(pos, true)
  let e = bytes.length - 22
  const min = Math.max(0, e - 65535)
  while (e >= min && (u32(e) !== 0x06054b50 || e + 22 + u16(e + 20) !== bytes.length)) e--
  check(e >= min && u32(e + 4) === 0 && u16(e + 8) === u16(e + 10))
  const count = u16(e + 10),
    dir = u32(e + 16)
  check(count <= 8192 && dir + u32(e + 12) === e)
  let found,
    at = dir
  for (let i = 0; i < count; i++) {
    check(at + 46 <= e && u32(at) === 0x02014b50)
    const n = u16(at + 28),
      next = at + 46 + n + u16(at + 30) + u16(at + 32)
    check(next <= e)
    if (n <= 40) {
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + n))
      if (/^session(?:\.v[0-9]+)?\.jsonl$/.test(name)) {
        check(!found)
        found = {
          name,
          flag: u16(at + 8),
          method: u16(at + 10),
          crc: u32(at + 16),
          length: u32(at + 20),
          size: u32(at + 24),
          offset: u32(at + 42),
        }
      }
    }
    at = next
  }
  check(at === e)
  if (!found) throw new Error('未找到 DSH 会话。请选择 /export 导出的 ZIP 或会话 JSONL 文件。')
  const { name, flag, method, crc, length, size, offset } = found
  if (size > MAX_LOG) throw new Error('会话记录超过 8 MiB。请导出较短的会话。')
  check(
    !(flag & 1) &&
      [0, 8].includes(method) &&
      offset + 30 <= dir &&
      u32(offset) === 0x04034b50 &&
      u16(offset + 8) === method,
  )
  const nameStart = offset + 30,
    nameEnd = nameStart + u16(offset + 26),
    start = nameEnd + u16(offset + 28)
  check(start + length <= dir && decoder.decode(bytes.subarray(nameStart, nameEnd)) === name)
  const body = bytes.subarray(start, start + length)
  const data = method === 0 ? body : await inflate(body, size)
  check(data.byteLength === size && crc32(data) === crc)
  return data
}

export async function readExport(file) {
  const zip = /\.zip$/i.test(file.name)
  if (!zip && !/\.jsonl$/i.test(file.name)) throw new Error('请选择 .zip 或 .jsonl 文件。')
  if (file.size > (zip ? MAX_EXPORT : MAX_LOG))
    throw new Error('ZIP 上限为 64 MiB，会话记录上限为 8 MiB。')
  const bytes = new Uint8Array(await file.arrayBuffer())
  try {
    return decoder.decode(zip ? await fromZip(bytes) : bytes)
  } catch (e) {
    throw new Error(
      e.message.includes('。') ? e.message : '无法读取文件。请检查压缩包和 UTF-8 编码。',
    )
  }
}
