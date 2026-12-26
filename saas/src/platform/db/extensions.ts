import type { Extension } from './migrations.ts'
import { projectModules } from '../../contracts/project.ts'
import affiliate from '../../modules/affiliate/migrations.ts'
import agents from '../../modules/agents/migrations.ts'
import ai from '../../modules/ai/migrations.ts'
import redeem from '../../modules/redeem/migrations.ts'
import billing from '../../modules/billing/migrations.ts'
import content from '../../modules/content/migrations.ts'
import showcase from '../../modules/showcase/migrations.ts'
import support from '../../modules/support/migrations.ts'

export const extensions: Extension[] = [
  affiliate,
  agents,
  ai,
  billing,
  redeem,
  content,
  showcase,
  support,
  ...Object.entries(projectModules).map(([module, { version }]) => ({module, version, name:module})),
]
