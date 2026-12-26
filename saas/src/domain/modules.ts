import { validateDomainModules, type TenonModule } from './module.ts'
import { projectDomain } from './project.ts'
import redeem from '../modules/redeem/domain.ts'
import billing from '../modules/billing/domain.ts'
import affiliate from '../modules/affiliate/domain.ts'
import agents from '../modules/agents/domain.ts'
import ai from '../modules/ai/domain.ts'
import content from '../modules/content/domain.ts'
import showcase from '../modules/showcase/domain.ts'
import support from '../modules/support/domain.ts'

export const domainModules: readonly TenonModule[] = [billing, redeem, affiliate, agents, ai, content, showcase, support, ...projectDomain]
validateDomainModules(domainModules)
