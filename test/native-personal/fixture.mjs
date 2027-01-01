// Loopback-only, fixture-only server. No desktop or session endpoints.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { basename, dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { linkService } from '../../server/links.js'

const root = resolve(process.argv[2])
if (
  dirname(dirname(root)) !== resolve(tmpdir()) ||
  !basename(dirname(root)).startsWith('XiyuPersonal-') ||
  basename(root) !== 'links-v1'
)
  throw new Error('Expected isolated fixture directory')
const token = randomBytes(32).toString('hex')
const server = createServer(linkService({ root, token }))
server.listen(0, '127.0.0.1')
await once(server, 'listening')
process.stdout.write(
  JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port, token }) + '\n',
)
process.stdin.resume()
process.stdin.on('end', () => server.close())
