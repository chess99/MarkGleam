import { createFileRoute } from '@tanstack/react-router'
import { Article } from '../modules/content/ui/Journal.tsx'
import { MissingPage } from '../ui/Content.tsx'
import { pageLoader, routeHead } from '../ssr.ts'

export const Route = createFileRoute('/{-$locale}/blog/$slug')({
  loader: pageLoader,
  head: ({ loaderData }) => routeHead(loaderData),
  component: PostPage,
})

function PostPage() {
  const { info } = Route.useLoaderData()
  return info.article ? <Article post={info.article} /> : <MissingPage />
}
