import type { TenonModule } from './module.ts'

export type ProjectState = Record<never, never>
export const projectDomain: TenonModule[] = [
  { name: 'presets', actions: [], queries: [] },
]
