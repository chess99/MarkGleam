import { createFileRoute, redirect } from '@tanstack/react-router'
import { pageLoader, routeHead } from '../ssr.ts'
import { isChinese } from '../locale.ts'
import product from '../product.json'

export const Route = createFileRoute('/{-$locale}/pricing')({
  head: ({loaderData}) => routeHead(loaderData),
  loader(context) {
    const {location, params} = context
    if (params.locale && params.locale !== 'zh') return pageLoader(context)
    throw redirect({href:product.externalApp.pricing[isChinese(location.pathname) ? 0 : 1]})
  },
})
