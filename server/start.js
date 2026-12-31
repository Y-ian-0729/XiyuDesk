import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createWorkbench } from './http.js'

const app = createWorkbench()
const native = process.argv.includes('--desktop')
const port = Number(process.env.XIYU_PORT ?? (native ? 0 : 47185))
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid XIYU_PORT')
app.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? '端口已占用，可通过 XIYU_PORT 指定其他端口。' : err.message)
  process.exitCode = 1
})
app.listen(port, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + app.address().port + '/'
  console.log('汐屿桌面  ' + url)
  if (!native) return
  const child = spawn('dotnet', ['run', '--project', 'windows/XiyuDesk.csproj', '--', url], {
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    stdio: 'inherit',
    windowsHide: true,
  })
  child.once('error', (err) => {
    console.error(err.message)
    process.exitCode = 1
    app.close()
  })
  child.once('exit', (code) => {
    process.exitCode = code ?? 1
    app.close()
  })
  process.once('SIGINT', () => {
    child.kill()
    app.close()
  })
})
