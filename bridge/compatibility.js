// Version the local wire contract independently of DSH's release numbers.
// A missing optional host method disables only its dependent operations.
export const protocol = 1
export const bridgeVersion = '0.6.0'
export const actionNames = ['prompt', 'continue', 'stop', 'approval', 'resumeQueue']
const has = (object, name) => typeof object?.[name] === 'function'

export function hostFeatures(ctx) {
  const controller = ctx.sessionController
  const ordinary =
    has(controller, 'state') &&
    has(ctx.agents, 'get') &&
    Array.isArray(ctx.workspaceRegistry?.archivedSessionIds)
  const prompt = ordinary && has(controller, 'prompt')
  return {
    catalog: has(controller, 'list') && (has(controller, 'events') || has(controller, 'page')),
    prompt,
    continue: prompt && has(controller, 'projections'),
    resumeQueue: ordinary && has(controller, 'resumeQueue'),
    stop: ordinary && has(controller, 'cancel'),
    approval:
      ordinary &&
      has(controller, 'projections') &&
      has(ctx.approval, 'request') &&
      has(ctx.typertGateway, 'getPendingRemoteEvents') &&
      has(ctx.typertGateway?.wireStream, 'open') &&
      has(ctx.connection, 'createSharedFetchHandler') &&
      ctx.connection?.browserPeer?.interactions === 'answer',
  }
}

export function advertised(api) {
  const flags = api.features?.() ?? Object.fromEntries(actionNames.map((k) => [k, has(api, 'perform')]))
  return {
    version: bridgeVersion,
    protocol,
    features: {
      ...Object.fromEntries(actionNames.map((k) => [k, flags[k] === true])),
      catalog: flags.catalog !== false && has(api, 'list') && has(api, 'history'),
    },
  }
}

export function compatible(info) {
  if (info === undefined)
    return {
      version: '0.5.x',
      protocol: 1,
      legacy: true,
      features: {
        catalog: false,
        resumeQueue: false,
        prompt: true,
        continue: true,
        stop: true,
        approval: true,
      },
    }
  if (
    info?.protocol !== protocol ||
    typeof info.version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[a-z0-9.]+)?$/i.test(info.version)
  )
    return null
  return {
    version: info.version,
    protocol,
    features: Object.fromEntries(
      [...actionNames, 'catalog'].map((k) => [k, info.features?.[k] === true]),
    ),
  }
}
