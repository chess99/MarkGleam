import { createRouter, type AnyRouter } from '@tanstack/react-router'
import { createIsomorphicFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { routeTree } from './routeTree.gen'
import { isChinese, localized, unprefixed } from './locale'

const pagePath = createIsomorphicFn().server(() => new URL(getRequest().url).pathname).client(() => window.location.pathname)
export function getRouter(): AnyRouter {
  return createRouter({ routeTree, rewrite: {
    input: ({url}) => { url.pathname = unprefixed(url.pathname); return url },
    output: ({url}) => { url.pathname = localized(url.pathname, isChinese(pagePath())); return url },
  } })
}
