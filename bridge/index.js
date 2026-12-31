import { createController } from './controller.js'
import { startChannel } from './channel.js'
import { createCatalog } from './catalog.js'
import { hostFeatures } from './compatibility.js'

export const name = 'xiyudesk-bridge'
// Optional services attach and detach independently of basic session access.
// Cordis only exposes a service to a fiber that declares it.
export function apply(root) {
  root.inject(['sessionController', 'agents', 'workspaceRegistry'], (ctx) => {
    const optional = Object.create(null)
    for (const key of ['typertGateway', 'connection', 'remoteAccess', 'approval']) {
      ctx.inject([key], (scope) =>
        scope.effect(() => {
          optional[key] = scope[key]
          return () => {
            delete optional[key]
          }
        }),
      )
    }
    const host = {
      get sessionController() {
        return ctx.sessionController
      },
      get agents() {
        return ctx.agents
      },
      get workspaceRegistry() {
        return ctx.workspaceRegistry
      },
      get typertGateway() {
        return optional.typertGateway
      },
      get connection() {
        return optional.connection
      },
      get approval() {
        return optional.approval
      },
      get remoteAccess() {
        return optional.remoteAccess
      },
      on: (...args) => ctx.on(...args),
    }
    ctx.effect(() => {
      const controller = createController(host)
      const catalog = createCatalog(host)
      const channel = startChannel({
        ...controller,
        list: catalog.list,
        history: catalog.history,
        features: () => hostFeatures(host),
      }).catch(() => {
        console.warn('[XiyuDesk] 无法启动本机会话控制通道。请检查当前用户的应用数据目录。')
        return null
      })
      return async () => {
        await (await channel)?.close()
        await catalog.dispose()
        await controller.dispose()
      }
    })
  })
}
