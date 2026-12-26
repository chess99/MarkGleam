import { mine } from '../../../domain/model.ts'
import type { FirstPage } from '../../../domain/query.ts'
import { submissionFee, type ShowcaseState } from './model.ts'

export function showcaseView(s: ShowcaseState, uid: string, page: FirstPage) {
  return {
    submissionPrice: submissionFee(s),
    showcase: s.submissions.filter(e => e.status === 'approved').map(({id,title,body,url,cover,createdAt}) =>
      ({id,title,body,url,cover,createdAt})),
    submissions: page('submissions', mine(s.ownSubmissions ?? s.submissions, uid)),
  }
}
