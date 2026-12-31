import { createController, inject } from './controller.js'
import { startChannel } from './channel.js'

export { inject }
export const name = 'xiyudesk-bridge'
export function apply(ctx) {
  ctx.effect(() => {
    const controller = createController(ctx)
    const channel = startChannel(controller).catch(() => {
      console.warn('[XiyuDesk] 无法启动本机会话控制通道。请检查当前用户的应用数据目录。')
      return null
    })
    return async () => {
      await (await channel)?.close()
      await controller.dispose()
    }
  })
}
