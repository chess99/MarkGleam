import type { SessionState } from '../../../ssr'

export type Task = NonNullable<SessionState['data']['tasks']>[number]
