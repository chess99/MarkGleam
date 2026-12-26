import { mine, type DomainState } from '../../../domain/model.ts'
import type { FirstPage } from '../../../domain/query.ts'
import { affiliate } from './affiliate.ts'

export function affiliateView(s: DomainState, uid: string, now: number, page: FirstPage) {
  return {
    referralCode: s.referrals.find(row => row.userId === uid)?.code ?? '',
    affiliate: affiliate(s, uid, now),
    withdrawals: page('withdrawals',mine(s.withdrawals, uid)),
  }
}
