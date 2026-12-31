import { routes } from './assets.js'

// Cordis registration pattern adapted from wellorbetter/dsh-desktop-mode (MIT).
// This entry point exposes static files only. It never reads the host's conversations.
export default {
  name: 'xiyudesk',
  apply(root) {
    root.inject(['webServer'], (ctx) => {
      const assets = routes('/xiyudesk/')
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
