import { createRouter, type AnyRouter } from '@tanstack/react-router'
import { routeTree } from './routeTree.gen'

export function getRouter(): AnyRouter {
  return createRouter({
    routeTree,
    caseSensitive: true,
    trailingSlash: 'preserve',
    // Keep only the active view. Back navigation must re-check the current session.
    defaultGcTime: 0,
    defaultStaleReloadMode: 'blocking',
    parseSearch: search => Object.fromEntries(new URLSearchParams(search)),
    stringifySearch: params => {
      const query = new URLSearchParams()
      for (const [key, value] of Object.entries(params)) if (value != null) query.set(key, String(value))
      return query.size ? '?' + query : ''
    },
  })
}
