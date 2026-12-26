import { delegations } from '../contracts/capabilities.ts'
import { failure } from '../contracts/messages.ts'
import { check } from "./model.ts"
import type { Context, DomainState, User } from "./model.ts"

type Field =
  | { type: "string"; minLength: number; maxLength: number; enum?: string[] }
  | { type: "integer"; minimum: number; maximum: number }
  | { type: "boolean" }
type Shape = Record<string, Field>
type Value<F extends Field> = F extends { type: "string" } ? string : F extends { type: "integer" } ? number : boolean
type Values<P extends Shape> = { [K in keyof P]: Value<P[K]> }

export const str = (maxLength = 128, choices?: string[]) => ({
  type: "string" as const, minLength: 1, maxLength, ...(choices && { enum: choices }),
})
export const int = (maximum = 1_000_000, minimum = 1) => ({ type: "integer" as const, minimum, maximum })
export const bool = { type: "boolean" as const }

// 仅允许明确列出的管理操作被委托。新增管理功能默认保持超级管理员专用。
export const delegable = new Set(delegations.keys())
type Role = "user" | "admin" | "system"
export type Operation = {
  name: string
  description: string
  role: Role
  write: boolean
  approval?: boolean
  browserOnly?: boolean
  schema: Record<string, unknown>
  outputSchema?: Record<string, unknown>
}

function normalize(key: string, field: Field, raw: unknown) {
  const message = failure('input.invalid', { name: key })
  if (field.type === "string") {
    check(typeof raw === "string" && raw.length <= field.maxLength, message)
    const value = raw.trim()
    check(value.length >= field.minLength && (!field.enum || field.enum.includes(value)), message)
    return value
  }
  if (field.type === "integer") {
    check(typeof raw === "number" && Number.isSafeInteger(raw) && raw >= field.minimum && raw <= field.maximum, message)
    return raw
  }
  check(typeof raw === "boolean", message)
  return raw
}

// 仅供执行器使用。公开的操作清单不携带处理器或事务策略。
type Rules = {
  checkApproval?(state: DomainState, quote: Record<string, unknown> | undefined): void
  auditSuffix?(result: unknown): string | undefined
  hidePreviewResult?: boolean
  workspaceRead?: boolean
}

// 同一份字段定义同时约束运行时输入、处理器类型、OpenAPI 和 MCP。
export function operation<R extends Role, P extends Shape, O extends Shape = Record<never, never>>(
  role: R, name: string, description: string, required: P, optional: O,
  handle: (s: DomainState, ctx: R extends "system" ? Context : Context & { user: User },
           args: Values<P> & Partial<Values<O>>) => unknown,
  options: Rules & { approval?: boolean; read?: boolean; browserOnly?: boolean; outputSchema?: Record<string, unknown> } = {},
) {
  const properties = { ...required, ...optional }
  const meta: Operation = {
    ...(options.browserOnly && { browserOnly: true }),
    ...(options.outputSchema && { outputSchema: options.outputSchema }),
    role, name, description, write: !options.read, approval: !!options.approval || (role === "admin" && !options.read),
    schema: { type: "object", properties, required: Object.keys(required), additionalProperties: false },
  }
  return {
    meta, rules: options,
    run(s: DomainState, ctx: Context, input: Record<string, unknown>) {
      if (meta.browserOnly) check(!ctx.machine, failure('error.auth.browserRequired'), 403)
      if (role !== "system") {
        check(ctx.user, failure('error.auth.signIn'), 401)
        check(role !== "admin" || ctx.user.role === "admin" ||
          (delegable.has(name) && ctx.permissions?.includes(name)), failure('error.auth.admin'), 403)
      } else if (name !== "system.signup") {
        check(ctx.user === null, failure('error.auth.serverOnly'), 403)
      }
      check(input && typeof input === "object" && !Array.isArray(input), failure('error.input.object'))
      check(Object.keys(input).every(k => Object.hasOwn(properties, k)), failure('error.input.undeclared'))
      const parsed: Record<string, unknown> = {}
      for (const [key, field] of Object.entries(properties)) {
        const raw = Object.hasOwn(input, key) ? input[key] : undefined
        if (Object.hasOwn(optional, key) && raw === undefined) continue
        parsed[key] = normalize(key, field, raw)
      }
      return handle(s, ctx as Parameters<typeof handle>[1], parsed as Values<P> & Partial<Values<O>>) ?? {}
    },
  }
}

export function sandbox(ctx: Context) {
  check(ctx.sandbox, failure('error.payment.requiresCallback'), 403)
}

export function webUrl(url: string) {
  check(URL.canParse(url), failure('error.url.invalid'))
  const parsed = new URL(url)
  check(parsed.protocol === "https:" && !parsed.username && !parsed.password, failure('error.url.httpsRequired'))
  return parsed.href
}
