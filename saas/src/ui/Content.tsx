import { useLocation } from '@tanstack/react-router'
import { DocumentPage } from '../components/blocks/document-page'
import { missingPage } from '../site/missing'

export function MissingPage() {
  const {title, action, home} = useLocation({ select: location => missingPage(location.pathname) })
  return <DocumentPage title={title}><a href={home}>{action}</a></DocumentPage>
}
