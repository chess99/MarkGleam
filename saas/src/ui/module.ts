import type { ComponentType } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { Order } from '../modules/billing/ui/orders'
import type { User } from './common.tsx'

type Link = [order: number, path: string, zh: string, en: string]
type Group = 'workspace' | 'commerce' | 'content' | 'system'
type Menu = [group: Group, section: string, zh: string, en: string, icon: LucideIcon]
export type PanelProps = { section: string; initial?: string }
export type UserToolProps = { target: User; tab: string; select: (key: string) => void }
export type ModuleUi = {
  navigation?: Link[]
  account?: (readonly [...Link, icon: LucideIcon])[]
  Overview?: ComponentType
  Checkout?: ComponentType<{ id: string; initial?: Order }>
  UserTools?: ComponentType<UserToolProps>
  UserActions?: ComponentType<UserToolProps>
  userTabs?: [id: string, zh: string, en: string, panel: ComponentType<{ userId: string }>][]
} & (
  | { menu: Menu[]; Panel: ComponentType<PanelProps> }
  | { menu?: never; Panel?: never }
)
export type InstalledUi = ModuleUi & { feature: string }
