import { routes } from './assets.js'
import { componentApi } from './component-api.js'
import { released, releaseStore, storeFor } from './component-host.js'

// Cordis registration pattern adapted from wellorbetter/dsh-desktop-mode (MIT).
// An embedded desk uses its own installation directory and never reads host conversations.
export default {
  name: 'xiyudesk',
  apply(root) {
    root.inject(['webServer'], (ctx) => {
      const components = released ? componentApi(storeFor(releaseStore('plugin'))) : null
      const assets = routes(
        '/xiyudesk/',
        null,
        null,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        null,
        false,
        false,
        false,
        false,
        'web',
        components,
      )
      if (components)
        assets.set('/xiyudesk/api/components', (req, res) =>
          components.handle(req, res).catch(() => res.destroy()),
        )
      ctx.effect(() => {
        const disposers = []
        function cleanup() {
          for (const dispose of disposers.splice(0).reverse()) dispose()
        }
        try {
          for (const [path, handler] of assets) {
            disposers.push(ctx.webServer.register({ kind: 'exact', path, handler }))
          }
        } catch (error) {
          cleanup()
          throw error
        }
        return cleanup
      })
    })
  },
}
