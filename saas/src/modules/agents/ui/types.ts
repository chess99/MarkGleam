import type { Entry, State } from '../../../ui/common'

export type Agent = NonNullable<State['agents']>[number] & { email?: string }
export type Approval = Entry & { agentId: string; agentName: string; operation: string; input: unknown; quote?: object }
