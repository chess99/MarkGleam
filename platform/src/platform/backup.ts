import { validTimelineContext } from '../contracts/timeline.ts'
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { open, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { connectLibsql, readLibsql } from './turso.ts'
import { localStore } from './local.ts'
import { DatabaseSync } from 'node:sqlite'
import { existsSync, statSync } from 'node:fs'
import { Pool } from 'pg'
import { drizzle } from 'drizzle-orm/node-postgres'
import { getTableName, sql } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { tableOwners } from '../contracts/modules.ts'
import * as schema from './db/schema.sqlite.ts'
import { validOrigin } from './acquisition.ts'
import { previewModules, reconcileModules } from './db/select.ts'
import { bootstrapSQLite } from './db/bootstrap.node.ts'
import { inspectMigrations } from './db/migrations.ts'
import { createDDL, ensureEnvMode, type EnvMode } from './db/bootstrap.ts'
import { access, columns, insert, Repo, type Table } from './db/repo.ts'
import { sqliteQuery, type Reader, type RelationalDb, type Row } from './db/runtime.ts'

const signature = Buffer.from('TENONDB2')
type Scope = 'all' | 'installed'
type Data = Record<string, Row[]>
type Archive = { createdAt: number; version: number; mode: EnvMode; tables: Data; scope?: Scope; retained?: Data }
const keys = new Map(Object.entries(schema).map(([key, t]) => [getTableName(t) as string, key as Table]))
const tables = createDDL(Object.values(schema).map(getTableConfig))
  .flatMap(ddl => /^CREATE TABLE IF NOT EXISTS "([^"]+)"/.exec(ddl)?.slice(1) ?? [])

class ArchiveError extends Error {}
function ensure(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ArchiveError(message)
}

async function discover(rows: Reader, pg: boolean) {
  const found = await rows(pg
    ? sql`SELECT table_name AS name FROM information_schema.tables
        WHERE table_schema=current_schema() AND table_type='BASE TABLE' ORDER BY table_name`
    : sql`SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name`)
  const names = found.map(row => String(row.name))
  const extras = names.filter(name => !keys.has(name))
  return { names, retained: extras.filter(name => tableOwners.has(name)), unmanaged: extras.filter(name => !tableOwners.has(name)) }
}

export function inspectDbTables(store: RelationalDb) {
  return access(store, repo => tableReport(repo.rows, repo.pg, store.mode, store.kind))
}

async function tableReport(rows: Reader, pg: boolean, mode: EnvMode, kind: RelationalDb['kind']) {
  const { names } = await discover(rows, pg)
  const [meta] = names.includes('tenon_meta') ? await rows(sql`SELECT env_mode, schema_version FROM tenon_meta WHERE id=1`) : []
  const installedTables: Record<string, number> = Object.create(null)
  const retainedTables: Record<string, { module: string; rows: number }> = Object.create(null)
  const unmanagedTables: Record<string, number> = Object.create(null)
  for (const name of names) {
    // 自定义表名来自数据库目录，双引号也须作为标识符的一部分处理。
    const identifier = sql.raw('"' + name.replaceAll('"', '""') + '"')
    const [row] = await rows(sql`SELECT COUNT(*) AS n FROM ${identifier}`)
    const count = Number(row.n)
    if (keys.has(name)) installedTables[name] = count
    else if (tableOwners.has(name)) retainedTables[name] = { module: tableOwners.get(name)!, rows: count }
    else unmanagedTables[name] = count
  }
  return { mode, kind, envMode: meta?.env_mode ?? null, schemaVersion: meta?.schema_version ?? null,
    installedTables, retainedTables, unmanagedTables }
}

// SQLite 的布尔列和 PostgreSQL 的 bigint 在原始查询中分别返回整数和字符串。
function normalize(table: string, rows: Row[]) {
  const fields = columns(keys.get(table)!)
  for (const row of rows) for (const c of fields) {
    const value = row[c.name]
    if (c.dataType === 'boolean' && (value === 0 || value === 1)) row[c.name] = Boolean(value)
    if (c.dataType === 'date' && value instanceof Date) row[c.name] = value.getTime()
    // node-postgres via Drizzle may expose a PostgreSQL timestamptz as an offset-qualified string.
    if (c.dataType === 'date' && typeof value === 'string' && /(?:Z|[+-]\d\d(?::?\d\d)?)$/i.test(value))
      row[c.name] = Date.parse(value)
    if (c.dataType === 'number' && typeof value === 'string' && /^-?\d+$/.test(value)) row[c.name] = Number(value)
  }
  return rows
}

async function readTables(rows: Reader, names: string[]) {
  const data: Data = Object.create(null)
  for (const name of names) {
    if (name === 'identity_sessions' || name === 'identity_verifications' || name === 'identity_challenges' || name === 'verification_codes') { data[name] = []; continue }
    const records = await rows(sql`SELECT * FROM ${sql.identifier(name)}`)
    data[name] = keys.has(name) ? normalize(name, name==='app_config'?records.filter(row=>row.key!=='identity:sandbox-key'):records) : records
  }
  return data
}

export function snapshot(db: RelationalDb) {
  return access(db, repo => readTables(repo.rows, tables))
}

const invalid = '备份数据不完整或引用无效'
function plain(value: unknown): value is Row {
  return !!value && typeof value === 'object' && [null, Object.prototype].includes(Object.getPrototypeOf(value))
}

// 只有已安装的表可进入恢复 SQL。先并入重新安装的历史表，再统一执行结构和关系校验。
function inspect(archive: Archive) {
  ensure(archive && Number.isSafeInteger(archive.createdAt) && archive.createdAt > 0 && archive.version === 2, invalid)
  const { mode, scope, retained } = archive
  ensure((mode === 'sandbox' || mode === 'production') && plain(archive.tables), invalid)
  ensure(scope === undefined || scope === 'all' || scope === 'installed', invalid)
  ensure(retained === undefined || (scope !== 'installed' && plain(retained)), invalid)
  // 早期 TENONDB2 快照没有迁移记录，恢复时沿用目标库的记录。
  const data: Data = { schema_migrations: [], ...archive.tables }
  if (!Object.hasOwn(data,'signup_origins') && Array.isArray(data.schema_migrations) &&
      !data.schema_migrations.some(m=>m?.id==='0020_signup_origins')) data.signup_origins=[]
  // @module billing
  if (!Object.hasOwn(data, 'trial_invitations') && !Object.hasOwn(retained ?? {}, 'trial_invitations') &&
      Array.isArray(data.schema_migrations) && !data.schema_migrations.some(m => m?.id === '0006_trial_invitations')) data.trial_invitations = []
  const legacyRedeem = !Object.hasOwn(data, 'redeem_campaigns') && !Object.hasOwn(data, 'redeem_campaign_claims') &&
      !Object.hasOwn(retained ?? {}, 'redeem_campaigns') && !Object.hasOwn(retained ?? {}, 'redeem_campaign_claims')
  if (legacyRedeem) {
    data.redeem_campaigns = []
    data.redeem_campaign_claims = []
    if (Array.isArray(data.redeem_codes))
      data.redeem_codes = data.redeem_codes.map(row => plain(row) ? { campaign_id: null, ...row } : row)
  }
  // @end
  // @module affiliate
  // 旧快照的推广模块只有 referrals 和 withdrawals。仅整组缺失时补空表。
  const partnerTables = ['affiliate_partners','affiliate_channels','affiliate_sources','affiliate_payments','affiliate_allocations']
  if (partnerTables.every(name => !Object.hasOwn(data, name) && !Object.hasOwn(retained ?? {}, name)))
    for (const name of partnerTables) data[name] = []
  // @end
  // Only archives preceding the introduction of each complete group may omit it.
  const mediaGroups: [string,string[]][] = [
    ['0034a_service_principal',['service_accounts']], // @only agents
    ['0081_identity_controls', ['identity_invitations','identity_challenges']],
    ['0010a_editorial', ['post_works','post_revisions','post_images']], // @only content
    ['0100_post_categories',['post_categories']], // @only content
    ['0010b_ticket_files',['ticket_files']], // @only support
  ]
  for (const [marker, group] of mediaGroups) {
    if (Array.isArray(data.schema_migrations) && !data.schema_migrations.some(row => row?.id === marker) &&
      group.every(name => !Object.hasOwn(data,name) && !Object.hasOwn(retained ?? {},name)))
      for (const name of group) data[name] = []
  }
  const identityTables=['identity_users','identity_sessions','identity_accounts','identity_verifications']
  if (identityTables.every(name=>!Object.hasOwn(data,name) && !Object.hasOwn(retained??{},name)) &&
      Array.isArray(data.schema_migrations) && !data.schema_migrations.some(m=>m?.id==='0080_identity')) {
    ensure(Array.isArray(data.users) && Array.isArray(data.sessions),invalid)
    for (const name of identityTables) data[name]=[]
    for (const u of data.users) {
      ensure(plain(u) && Object.hasOwn(u,'password_hash'),invalid)
      data.identity_users.push({id:u.id,email:u.email,name:u.name,email_verified:u.verified,image:null,created_at:u.created_at,updated_at:u.created_at})
      if (u.password_hash!==null) data.identity_accounts.push({id:u.id,user_id:u.id,account_id:u.id,provider_id:'credential',password:u.password_hash,
        access_token:null,refresh_token:null,id_token:null,access_token_expires_at:null,refresh_token_expires_at:null,scope:null,created_at:u.created_at,updated_at:u.created_at})
    }
    data.users=data.users.map(({password_hash,...u})=>u)
    delete data.sessions
  }
  const skippedRetainedTables: string[] = []
  for (const [name, rows] of Object.entries(retained ?? {})) {
    ensure(tableOwners.has(name) && Array.isArray(rows) && rows.every(row => plain(row) &&
      Object.values(row).every(v => v === null || typeof v === 'string' || typeof v === 'boolean' || Number.isSafeInteger(v))), invalid)
    if (!keys.has(name)) {
      if (rows.length) skippedRetainedTables.push(name)
      continue
    }
    if (Object.hasOwn(data, name)) {
      ensure(Array.isArray(data[name]) && (!rows.length || !data[name].length), invalid)
      if (!rows.length) continue
    }
    const copy = rows.map(row => ({ ...row }))
    if (legacyRedeem && name === 'redeem_codes') for (const row of copy) { if (!Object.hasOwn(row, 'campaign_id')) row.campaign_id = null } // @only billing
    data[name] = normalize(name, copy)
  }
  // @module billing
  if (!Object.hasOwn(data,'promotions') && !Object.hasOwn(retained ?? {},'promotions') && Array.isArray(data.schema_migrations) &&
      !data.schema_migrations.some(row=>row?.id==='0061_promotions')) data.promotions=[]
  if (Array.isArray(data.orders) && !data.schema_migrations?.some(row=>row?.id==='0062_order_promotion'))
    data.orders=data.orders.map(row=>plain(row)?{promotion_json:null,...row}:row)
  if (Array.isArray(data.subscriptions) && !data.schema_migrations?.some(row => row.id === '0060_subscription_binding'))
    data.subscriptions = data.subscriptions.map(row => plain(row) ? {provider_binding_json:null,...row} : row)
  // 仅允许该迁移之前的历史备份缺少退款凭据列。
  if (Array.isArray(data.schema_migrations) && !data.schema_migrations.some(row => row?.id === '0005_stripe_refund') && Array.isArray(data.orders))
    data.orders = data.orders.map(row => plain(row) ? { stripe_refund_json: null, ...row } : row)
  // @end
  // @module ai
  if (Array.isArray(data.tasks) && !data.schema_migrations?.some(m => m.id === '0030_chat_stream'))
    data.tasks = data.tasks.map(row => plain(row) && !Object.hasOwn(row, 'chat_model') && !Object.hasOwn(row, 'chat_draft')
      ? { ...row, chat_model: null, chat_draft: null } : row)
  // 旧版快照的两列均不存在；部分缺列属于损坏，不做推测。
  if (Array.isArray(data.tasks) && !data.schema_migrations?.some(m => m.id === '0007_ai_progress'))
    data.tasks = data.tasks.map(row => plain(row) && !Object.hasOwn(row, 'progress') && !Object.hasOwn(row, 'next_poll_at')
      ? { ...row, progress: row.status === 'pending' && row.prediction_id && row.polling_at != null ? 'legacy_inflight' : null, next_poll_at: null } : row)
  // @end
  ensure(Object.keys(data).length === tables.length && tables.every(t => Array.isArray(data[t])), invalid)
  ensure(data.tenon_meta.length === 1 && data.tenon_meta[0]?.id === 1, invalid)
  ensureEnvMode(mode, data.tenon_meta[0])
  const db = new DatabaseSync(':memory:')
  try {
    bootstrapSQLite(db, mode)
    db.exec('DELETE FROM tenon_meta; DELETE FROM schema_migrations')
    for (const table of tables) {
      const key = keys.get(table)!
      const fields = columns(key)
      for (const row of data[table]) {
        if (table==='audit_logs' && !data.schema_migrations.some(m=>m.id==='0034b_audit_outcome')) {
          for (const field of ['status','target_id','duration_ms']) if (!Object.hasOwn(row,field)) row[field]=null
        }
        // 早期关系快照没有工作区版本。仅补缺列，显式空值或非法版本仍须拒绝。
        // @module agents
        if (table === 'agent_tokens' && plain(row)) {
          if (!data.schema_migrations.some(m=>m.id==='0034a_service_principal')) {
            for (const field of ['service_account_id','key_prefix','last_used_at']) if (!Object.hasOwn(row,field)) row[field]=null
          }
          if (!Object.hasOwn(row, 'credential_version') && !data.schema_migrations?.some(m => m.id === '0040_service_credentials')) row.credential_version = null
          ensure(row.credential_version === null || (Number.isSafeInteger(row.credential_version) && Number(row.credential_version) >= 1), invalid)
        }
        // @end
        if (row && table === 'workspaces') {
          if (!Object.hasOwn(row, 'version')) row.version = 0
          ensure(Number.isSafeInteger(row.version) && Number(row.version) >= 0, invalid)
        }
        // 旧投稿行（也可能来自重装模块的 retained 数据）三列全无。部分缺失的新行仍须拒绝。
        // @module showcase
        if (table === 'submissions' && plain(row) && !data.schema_migrations.some(m => String(m.id).startsWith('0009')) &&
          ['unpaid', 'pending', 'approved', 'rejected'].includes(String(row.status)) &&
          ['cover', 'review_note', 'review_version'].every(k => !Object.hasOwn(row, k))) {
          row.cover = null; row.review_note = null; row.review_version = null
        }
        if (table === 'submissions' && plain(row)) {
          ensure(row.cover === null || ['none', 'weave', 'hills', 'orbit'].includes(String(row.cover)), invalid)
          ensure(row.review_version === null || Number.isSafeInteger(row.review_version) && Number(row.review_version) >= 0, invalid)
          ensure(row.review_note === null || typeof row.review_note === 'string' && row.review_note.length <= 500, invalid)
          const destination = URL.canParse(String(row.url)) ? new URL(String(row.url)) : undefined
          ensure(destination?.protocol === 'https:' && !destination.username && !destination.password, invalid)
        }
        // @end
        if (table === 'timeline_events' && plain(row)) {
          if (!Object.hasOwn(row,'context_json') && !data.schema_migrations.some(m=>m.id==='0050_timeline_context')) row.context_json=null
          if (row.context_json!==null) {
            let context:unknown
            try {context=JSON.parse(String(row.context_json))} catch {throw Error(invalid)}
            ensure(validTimelineContext(context),invalid)
          }
        }
        // @module billing
        if (plain(row)) {
          const oldColumns = [
            ['redeem_codes','disabled_at','0070_code_pause'], ['redeem_codes','credit_days','0071_claim_expiry'],
            ['redeem_claims','rights_json','0072_claim_rights'], ['memberships','starts_at','0073_member_segments'],
          ]
          for (const [owner,column,stamp] of oldColumns) {
            if (table === owner && !Object.hasOwn(row,column) && !data.schema_migrations.some(m=>m.id===stamp)) row[column]=null
          }
          if (table === 'redeem_codes' && row.credit_days !== null)
            ensure(Number.isSafeInteger(row.credit_days) && Number(row.credit_days)>=1 && Number(row.credit_days)<=3650, invalid)
        }
        // @end
        if(table==='users' && plain(row) && !data.schema_migrations.some(m=>m.id==='0090_avatar'))
          for(const field of ['avatar_id','avatar_size','avatar_digest'])if(!Object.hasOwn(row,field))row[field]=null
        if (table === 'identity_invitations' && plain(row)) {
          if (!data.schema_migrations.some(m => m.id === '0082_invitation_uses') &&
              ['disabled_at','max_uses','used_count'].every(column => !Object.hasOwn(row,column))) {
            row.disabled_at = null; row.max_uses = 1; row.used_count = row.used_at === null ? 0 : 1
          }
          ensure(Number.isSafeInteger(row.max_uses) && Number(row.max_uses) >= 1 && Number(row.max_uses) <= 100 &&
              Number.isSafeInteger(row.used_count) && Number(row.used_count) >= 0 && Number(row.used_count) <= Number(row.max_uses) &&
              (Number(row.used_count) === 0) === (row.used_at === null), invalid)
        }
        if (table === 'signup_origins' && plain(row)) {
          for (const [field,migration] of [['term','0032a_utm_term'],['content','0032b_utm_content']]) {
            if (!Object.hasOwn(row,field) && !data.schema_migrations.some(m=>m.id===migration)) row[field]='unknown'
          }
          const {id,created_at,...origin}=row
          ensure(validOrigin(origin), invalid)
        }
        ensure(plain(row) && Object.keys(row).length === fields.length, invalid)
        for (const c of fields) {
          const value = row[c.name]
          ensure(value === null ? !c.notNull : typeof value === (c.dataType === 'date' ? 'number' : c.dataType), invalid)
          if (c.dataType === 'date' && value !== null) ensure(Number.isSafeInteger(value) && !Number.isNaN(new Date(Number(value)).valueOf()), invalid)
          if (typeof value === 'number') ensure(Number.isSafeInteger(value), invalid)
          if (typeof value === 'string' && c.name.endsWith('_json')) JSON.parse(value)
          if (value != null && c.enumValues) ensure(c.enumValues.includes(String(value)), invalid)
        }
        const stmt = sqliteQuery(insert(key, row))
        db.prepare(stmt.sql).run(...stmt.params)
      }
    }
    for (const table of tables) {
      const fields = columns(keys.get(table)!)
      if (fields.some(c => c.name === 'workspace_id') && fields.some(c => c.name === 'user_id') && table !== 'audit_logs')
        ensure(!db.prepare(`SELECT 1 FROM "${table}" t WHERE NOT EXISTS
          (SELECT 1 FROM workspace_members m WHERE m.user_id=t.user_id AND m.workspace_id=t.workspace_id) LIMIT 1`).get(), invalid)
    }
    for (const query of [
      "SELECT 1 FROM users u WHERE (SELECT COUNT(*) FROM workspaces w WHERE w.kind='personal' AND w.owner_user_id=u.id)<>1",
      "SELECT 1 FROM workspaces w WHERE NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.workspace_id=w.id AND m.user_id=w.owner_user_id AND m.role='owner')",
      'SELECT 1 FROM task_holds h JOIN tasks t ON h.task_id=t.id JOIN credit_batches b ON h.batch_id=b.id WHERE t.workspace_id<>b.workspace_id', // @only ai
      'SELECT 1 FROM tasks t WHERE cost<>(SELECT COALESCE(SUM(amount),0) FROM task_holds h WHERE h.task_id=t.id)', // @only ai
      'SELECT 1 FROM redeem_codes c WHERE used_count<>(SELECT COUNT(*) FROM redeem_claims r WHERE r.code=c.code)', // @only billing
      // @module billing
      `SELECT 1 FROM trial_invitations t WHERE t.member_days NOT BETWEEN 1 AND 30 OR t.credits<1
        OR (t.status='invited' AND (t.accepted_at IS NOT NULL OR t.revoked_at IS NOT NULL))
        OR (t.status='active' AND (t.accepted_at IS NULL OR t.expires_at IS NULL OR t.revoked_at IS NOT NULL))
        OR (t.status='revoked' AND (t.revoked_at IS NULL OR t.revoked_by IS NULL OR t.recovered IS NULL OR t.recovered<0))
        OR (t.accepted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM credit_batches b
          WHERE b.id=t.id AND b.workspace_id=t.workspace_id AND b.user_id=t.user_id AND b.order_id IS NULL))`,
      `SELECT 1 FROM redeem_claims r JOIN redeem_codes c ON c.code=r.code
        WHERE r.rights_json IS NOT NULL AND (
          NOT EXISTS(SELECT 1 FROM credit_batches b WHERE b.id=json_extract(r.rights_json,'$.grantId')
            AND r.user_id=b.user_id AND r.workspace_id=b.workspace_id AND b.order_id IS NULL)
          OR (c.plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM memberships m
            WHERE m.id=json_extract(r.rights_json,'$.grantId') AND m.user_id=r.user_id AND m.workspace_id=r.workspace_id
            AND m.plan_id=c.plan_id AND m.source='code' AND m.starts_at IS NOT NULL))
          OR (json_extract(r.rights_json,'$.revokedAt') IS NOT NULL AND
            (json_type(r.rights_json,'$.recovered') IS NOT 'integer' OR json_extract(r.rights_json,'$.recovered')<0
            OR json_type(r.rights_json,'$.removedMs') IS NOT 'integer' OR json_extract(r.rights_json,'$.removedMs')<0)))`,
      `SELECT 1 FROM redeem_campaign_claims g JOIN redeem_codes c ON c.code=g.code
        JOIN redeem_campaigns campaign ON campaign.id=g.campaign_id
        WHERE c.campaign_id IS NULL OR c.campaign_id<>g.campaign_id OR campaign.policy<>'once'
        OR NOT EXISTS (SELECT 1 FROM redeem_claims r WHERE r.code=g.code AND r.user_id=g.user_id)`,
      `SELECT 1 FROM redeem_claims r JOIN redeem_codes c ON c.code=r.code
        JOIN redeem_campaigns campaign ON campaign.id=c.campaign_id
        WHERE campaign.policy='once' AND NOT EXISTS (SELECT 1 FROM redeem_campaign_claims g
          WHERE g.campaign_id=campaign.id AND g.code=r.code AND g.user_id=r.user_id)`,
      // @end
      // @module affiliate
      `SELECT 1 FROM affiliate_channels c WHERE NOT EXISTS(SELECT 1 FROM affiliate_partners p WHERE p.user_id=c.user_id AND p.status='approved')`,
      `SELECT 1 FROM orders o WHERE json_extract(o.commission_json,'$.channelId') IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM affiliate_sources s JOIN affiliate_channels c ON c.id=s.channel_id
        WHERE s.user_id=o.user_id AND c.id=json_extract(o.commission_json,'$.channelId') AND c.user_id=json_extract(o.commission_json,'$.userId'))`,
      `SELECT 1 FROM affiliate_sources src JOIN affiliate_channels c ON c.id=src.channel_id
       WHERE NOT EXISTS(SELECT 1 FROM referrals r WHERE r.user_id=src.user_id AND r.invited_by=c.user_id)`,
      `SELECT 1 FROM affiliate_payments p JOIN withdrawals w ON w.id=p.id WHERE w.user_id<>p.user_id OR w.status<>'paid'
       OR w.amount<>(SELECT COALESCE(SUM(l.amount),0) FROM affiliate_allocations l WHERE l.payout_id=p.id)`,
      `SELECT 1 FROM affiliate_allocations l JOIN affiliate_payments p ON p.id=l.payout_id JOIN orders o ON o.id=l.order_id
       WHERE o.currency<>'USD' OR json_extract(o.commission_json,'$.userId') IS NOT p.user_id
       OR (SELECT SUM(z.amount) FROM affiliate_allocations z WHERE z.order_id=o.id)>json_extract(o.commission_json,'$.amount')`,
      // @end
      'SELECT 1 FROM agent_tokens t JOIN service_accounts p ON p.id=t.service_account_id WHERE t.user_id<>p.sponsor_id OR t.credential_version IS NULL', // @only agents
      'SELECT 1 FROM approvals a JOIN agent_tokens t ON a.agent_id=t.id WHERE a.user_id<>t.user_id OR a.workspace_id<>t.workspace_id', // @only agents
      'SELECT 1 FROM credit_batches b JOIN orders o ON b.order_id=o.id WHERE b.workspace_id<>o.workspace_id', // @only billing
      'SELECT 1 FROM submissions s JOIN orders o ON s.order_id=o.id WHERE s.workspace_id<>o.workspace_id', // @only showcase
      'SELECT 1 FROM orders o JOIN subscriptions s ON o.subscription_id=s.id WHERE s.workspace_id<>o.workspace_id', // @only billing
      "SELECT 1 FROM orders o WHERE commission_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id=json_extract(o.commission_json,'$.userId'))", // @only billing
    ]) ensure(!db.prepare(query + ' LIMIT 1').get(), invalid)
  } catch { throw new ArchiveError(invalid) }
  finally { db.close() }
  return { mode, data, skippedRetainedTables }
}

function derive(password: string, salt: Buffer) {
  ensure(password.length >= 16, '请通过 TENON_BACKUP_PASSWORD 提供至少 16 个字符的独立备份口令')
  return scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })
}

async function backupWithReport(store: RelationalDb, password: string, scope: Scope) {
  const { archive, skippedRetainedTables, unmanagedTables } = await access(store, async repo => {
    const { retained, unmanaged } = await discover(repo.rows, repo.pg)
    const data = await readTables(repo.rows, tables)
    const archive: Archive = { tables: data, version: 2, mode: store.mode, createdAt: Date.now(), scope }
    if (scope === 'all') archive.retained = await readTables(repo.rows, retained)
    return { archive, skippedRetainedTables: scope === 'installed' ? retained : [], unmanagedTables: unmanaged }
  })
  ensure(tables.some(t => t !== 'tenon_meta' && t !== 'tenon_limits' && t !== 'schema_migrations' && archive.tables[t].length) ||
    Object.values(archive.retained ?? {}).some(rows => rows.length), '数据库为空，没有可备份的应用数据')
  inspect(archive)
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', derive(password, salt), iv)
  const header = Buffer.concat([signature, salt, iv])
  cipher.setAAD(header)
  const body = Buffer.concat([cipher.update(JSON.stringify(archive)), cipher.final()])
  const bytes = Buffer.concat([header, cipher.getAuthTag(), body])
  return { bytes, skippedRetainedTables, unmanagedTables }
}

export async function backup(store: RelationalDb, password: string, options: { scope?: Scope } = {}) {
  return (await backupWithReport(store, password, options.scope ?? 'all')).bytes
}

export function verify(bytes: Buffer, password: string): Archive {
  ensure(bytes.length > 52 && bytes.subarray(0, 8).equals(signature), '快照格式不受支持')
  const key = derive(password, bytes.subarray(8, 24))
  const decoder = createDecipheriv('aes-256-gcm', key, bytes.subarray(24, 36))
  decoder.setAAD(bytes.subarray(0, 36))
  decoder.setAuthTag(bytes.subarray(36, 52))
  let archive: Archive
  try {
    const plain = Buffer.concat([decoder.update(bytes.subarray(52)), decoder.final()])
    archive = JSON.parse(plain.toString('utf8'))
  } catch { throw new ArchiveError('快照损坏或备份口令不正确') }
  inspect(archive)
  return archive
}

export async function restore(store: RelationalDb, archive: Archive, sandbox: boolean, preserveAgents = false,
                              options: { skipRetained?: boolean } = {}) {
  const { mode, data, skippedRetainedTables } = inspect(archive)
  if (skippedRetainedTables.length && !options.skipRetained) {
    const names = skippedRetainedTables.map(name => tableOwners.get(name) + ': ' + name)
    throw new ArchiveError('备份包含未安装模块的历史表（' + names.join('，') + '），请先安装对应模块或使用 --skip-retained')
  }
  ensure(mode === (sandbox ? 'sandbox' : 'production') && mode === store.mode, '恢复环境与快照不一致')
  ensure(store.kind !== 'd1', '恢复命令需要SQLite、Turso 或 PostgreSQL 连接')
  await store.unit(async tx => {
    const { retained } = await discover(tx.rows, store.kind === 'postgres')
    const managed = [...tables, ...retained]
    if (store.kind === 'postgres')
      await tx.rows(sql`LOCK TABLE ${sql.join(managed.map(t => sql.identifier(t)), sql`, `)} IN ACCESS EXCLUSIVE MODE`)
    ensureEnvMode(mode, (await tx.rows(sql`SELECT * FROM tenon_meta WHERE id=1`))[0])
    for (const table of managed) {
      if (table === 'tenon_meta' || table === 'schema_migrations') continue
      ensure(!(await tx.rows(sql`SELECT 1 FROM ${sql.identifier(table)} LIMIT 1`)).length, '目标库已有数据，已取消恢复')
    }
    const now = Date.now()
    for (const table of tables) {
      if (['verification_codes', 'identity_sessions', 'identity_verifications', 'identity_challenges', 'tenon_meta', 'schema_migrations'].includes(table)) continue
      for (const original of data[table]) {
        // 未恢复商品时不能留下已初始化标记，否则以后安装计费模块会得到空目录。
        if (table === 'app_config' && original.key === 'module:billing:seeded' &&
            !keys.has('plans') && archive.retained?.plans?.length !== 0) continue
        if (table === 'app_config' && original.key === 'module:affiliate:cursor' && !keys.has('referrals')) continue
        const row = { ...original }
        if (store.kind === 'postgres') for (const c of columns(keys.get(table)!))
          if (c.dataType === 'date' && row[c.name] !== null) row[c.name] = new Date(Number(row[c.name]))
        // A snapshot must not reactivate an invitation already circulated or spent since the backup.
        if (table === 'identity_invitations' && Number(row.used_count) < Number(row.max_uses)) row.revoked_at ??= now
        if (table === 'agent_tokens' && !preserveAgents) row.revoked_at ??= now
        await tx.apply([{ query: insert(keys.get(table)!, row), expected: 1 }])
      }
    }
    await tx.apply([{ query: sql`UPDATE tenon_meta SET updated_at=${now} WHERE id=1`, expected: 1 }])
  })
  return { skippedRetainedTables }
}

// 常规连接会自动迁移表结构。预演只打开只读快照，允许新模块尚未建表。
async function preview(env: NodeJS.ProcessEnv) {
  return readOnly(env, async (rows, pg) => {
    const { names } = await discover(rows, pg)
    if (names.includes('tenon_meta') || names.includes('users')) {
      const [meta] = await rows(sql`SELECT env_mode, schema_version FROM tenon_meta WHERE id=1`)
      ensureEnvMode(env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production', meta)
    }
    return previewModules(new Repo(rows, pg), names)
  })
}

async function readOnly<T>(env: NodeJS.ProcessEnv, inspect: (rows: Reader, pg: boolean) => Promise<T>) {
  const connectionString = env.DATABASE_URL || env.TURSO_DATABASE_URL
  if (connectionString) {
    if (/^(?:file|libsql|https?):/i.test(connectionString)) {
      const client = await connectLibsql(connectionString, env.TURSO_AUTH_TOKEN)
      try { return await readLibsql(client, rows => inspect(rows, false)) } finally { client.close() }
    }
    ensure(/^postgres(ql)?:/i.test(connectionString), '不支持此数据库连接类型')
    const pool = new Pool({ connectionString, connectionTimeoutMillis: 8000 })
    try {
      return await drizzle(pool).transaction(tx => inspect(async q => (await tx.execute(q)).rows, true),
        { isolationLevel: 'repeatable read', accessMode: 'read only' })
    } finally { await pool.end() }
  }
  const file = resolve(env.TENON_DATA_DIR || '.data', 'tenon.sqlite')
  const exists = env.TENON_DATA_DIR !== ':memory:' && existsSync(file)
  // 静止的 WAL 库即使只读打开也可能创建 -wal 和 -shm。已有日志时必须由 SQLite
  // 读取一致快照，不能用 immutable 忽略尚未合并的提交。
  const hasJournal = () => existsSync(file + '-wal') || existsSync(file + '-journal')
  const initial = exists && !hasJournal() ? statSync(file, { bigint: true }) : null
  const database = initial ? pathToFileURL(file).href + '?immutable=1' : file
  const db = exists ? new DatabaseSync(database, { readOnly: true }) : new DatabaseSync(':memory:')
  try {
    db.exec('BEGIN')
    const result = await inspect(async query => {
      const stmt = sqliteQuery(query)
      return db.prepare(stmt.sql).all(...stmt.params)
    }, false)
    if (initial) {
      const current = statSync(file, { bigint: true })
      ensure(!hasJournal() && initial.ino === current.ino && initial.mtimeNs === current.mtimeNs,
        '检查期间数据库有变化，请重新执行')
    }
    return result
  } finally { db.close() }
}

// Read-only, stable snapshot; keep the live audit trail and never overwrite an archive.
export async function archiveAudit(env:NodeJS.ProcessEnv, path:string, before:string) {
  ensure(/^\d{4}-\d{2}-\d{2}$/.test(before) && Number.isFinite(Date.parse(before)) &&
    new Date(before).toISOString().slice(0,10)===before,'Use a UTC cutoff date (YYYY-MM-DD)')
  const parent=await realpath(dirname(resolve(path))), destination=resolve(parent,basename(path))
  for (const dir of ['public','src','dist','.output','.output-worker','.git']) {
    if (!existsSync(dir)) continue
    const fromPublic=relative(await realpath(dir),parent)
    ensure(isAbsolute(fromPublic) || fromPublic==='..' || fromPublic.startsWith('..'+sep),'Choose a private archive directory')
  }
  const mode=env.TENON_SANDBOX==='true'?'sandbox':'production'
  const output=await open(destination,'wx',0o600)
  try {
    const count=await readOnly(env,async rows=>{
      const [meta]=await rows(sql`SELECT env_mode,schema_version FROM tenon_meta WHERE id=1`); ensureEnvMode(mode,meta)
      let count=0,at=-1,id=''
      while(true){
        const page=await rows(sql`SELECT id,user_id,agent_id,operation,status,target_id,duration_ms,created_at FROM audit_logs
          WHERE created_at<${Date.parse(before)} AND (created_at>${at} OR (created_at=${at} AND id>${id}))
          ORDER BY created_at,id LIMIT 500`)
        if(!page.length)break
        for (const row of page) await output.writeFile(JSON.stringify(row)+'\n')
        const tail=page[page.length-1];at=Number(tail.created_at);id=String(tail.id);count+=page.length
      }
      return count
    })
    await output.sync();return {mode,before,count}
  }finally{await output.close()}
}

async function main([command, path, ...options]: string[]) {
  const usage = '用法 npm run db -- status | migrate [--dry-run] | inspect | reconcile [--batch-size 1..1000] [--drain] [--dry-run] | backup <文件> [--scope all|installed] | verify <文件> | restore <文件> [--preserve-agents] [--skip-retained] | audit-archive <文件.jsonl> --before YYYY-MM-DD'
  const output = (report: object) => console.log(JSON.stringify({ ok: true, command, ...report }))
  let store: RelationalDb | undefined
  try {
    if(command==='audit-archive'){
      ensure(path && options.length===2 && options[0]==='--before','audit-archive <new-private.jsonl> --before YYYY-MM-DD')
      output(await archiveAudit(process.env,path,options[1]));return
    }
    if (command === 'status' || command === 'migrate') {
      ensure(path === undefined || (command === 'migrate' && path === '--dry-run' && !options.length), usage)
      const mode = process.env.TENON_SANDBOX === 'true' ? 'sandbox' : 'production'
      const before = await readOnly(process.env, async (rows, pg) => {
        const kind = pg ? 'postgres' : /^(?:file|libsql|https?):/i.test(process.env.DATABASE_URL || process.env.TURSO_DATABASE_URL || '') ? 'turso' : 'sqlite'
        const { applied, pending } = await inspectMigrations(rows, pg)
        const tables = command === 'status' ? await tableReport(rows, pg, mode, kind) : {}
        return { mode, kind, ...tables, appliedMigrations: applied, pendingMigrations: pending }
      })
      if (command === 'status') return output(before)
      if (path === '--dry-run') return output({ dryRun: true, ...before })
      store = await localStore(process.env)
      const after = await access(store, repo => inspectMigrations(repo.rows, repo.pg))
      ensure(!after.pending.length, '数据库迁移未完成')
      const appliedNow = before.pendingMigrations.map(m => m.id)
      const alreadyApplied = before.appliedMigrations.map(m => m.id).filter(id => !appliedNow.includes(id))
      return output({ mode, kind: store.kind, appliedNow, alreadyApplied, appliedMigrations: after.applied, pendingMigrations: after.pending })
    }
    if (command === 'reconcile') {
      let batchSize: number | undefined, dryRun = false, drain = false
      const flags = path === undefined ? [] : [path, ...options]
      while (flags.length) {
        const flag = flags.shift()
        if (flag === '--dry-run' && !dryRun) dryRun = true
        else if (flag === '--drain' && !drain) drain = true
        else if (flag === '--batch-size' && batchSize === undefined) {
          const value = flags.shift()
          ensure(value && /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 1000, usage)
          batchSize = Number(value)
        } else throw new ArchiveError(usage)
      }
      if (dryRun) return output(await preview(process.env))
      store = await localStore(process.env)
      return output(await reconcileModules(store, { batchSize, drain: drain || batchSize === undefined }))
    }
    if (command === 'inspect') {
      ensure(path === undefined, usage)
      store = await localStore(process.env)
      return output(await inspectDbTables(store))
    }
    ensure(path && !path.startsWith('--'), usage)
    let scope: Scope = 'all'
    if (command === 'backup') {
      if (options.length) {
        ensure(options.length === 2 && options[0] === '--scope' && (options[1] === 'all' || options[1] === 'installed'), usage)
        scope = options[1]
      }
    } else if (command === 'restore') {
      ensure(new Set(options).size === options.length && options.every(opt => ['--preserve-agents', '--skip-retained'].includes(opt)), usage)
    } else ensure(command === 'verify' && !options.length, usage)
    const password = process.env.TENON_BACKUP_PASSWORD || ''
    ensure(password.length >= 16, '请提供至少 16 个字符的 TENON_BACKUP_PASSWORD')
    let bytes: Buffer
    let report: { skippedRetainedTables?: string[]; unmanagedTables?: string[] } = {}
    if (command === 'backup') {
      const parent = await realpath(dirname(resolve(path)))
      for (const dir of ['public', 'dist/client', 'src']) {
        const root = resolve(dir)
        ensure(parent !== root && !parent.startsWith(root + sep), '禁止将备份保存到公开资源或源代码目录')
      }
      store = await localStore(process.env)
      const result = await backupWithReport(store, password, scope)
      bytes = result.bytes
      report = { skippedRetainedTables: result.skippedRetainedTables, unmanagedTables: result.unmanagedTables }
      await writeFile(path, bytes, { mode: 0o600, flag: 'wx', flush: true })
    } else bytes = await readFile(path)
    const archive = verify(bytes, password)
    const { mode } = archive
    if (command === 'restore') {
      const sandbox = process.env.TENON_SANDBOX === 'true'
      ensure(mode === (sandbox ? 'sandbox' : 'production'), '恢复环境与快照不一致')
      store = await localStore(process.env)
      report = await restore(store, archive, sandbox, options.includes('--preserve-agents'),
        { skipRetained: options.includes('--skip-retained') })
    }
    const retainedTables = Object.fromEntries(Object.entries(archive.retained ?? {}).map(([name, rows]) => [name, rows.length]))
    output({ mode, sourceVersion: archive.version, createdAt: archive.createdAt,
      scope: archive.scope ?? 'installed', retainedTables, ...report })
  } finally { await store?.close?.() }
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    const reason = error instanceof ArchiveError ? error.message :
      error?.code === 'EEXIST' ? '目标文件已存在，未覆盖' : '操作失败，请检查文件路径、权限及数据库连接'
    console.error(JSON.stringify({ ok: false, error: reason }))
    process.exitCode = 1
  })
}
