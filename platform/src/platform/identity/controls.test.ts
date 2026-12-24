import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { bootstrapSQLite } from '../db/bootstrap.node.ts'
import { fixtureDb, origin, person, other } from '../fixtures.ts'
import { sqliteStore } from '../local.ts'
import { sql } from 'drizzle-orm'
import {backup, restore, verify} from '../backup.ts'

test('邀请不可替代现账号登录；一次使用及撤销；管理员改密仅触达目标账户', async () => {
  const db=await sqliteStore(':memory:','sandbox')
  try {
    const env={TENON_SANDBOX:'true'}
    const open=fixtureDb(db,env), owner=await open.register(), actor=owner.headers
    const confirm=new URL(owner.previewUrl,origin).searchParams.get('token')
    assert.equal((await open.execute('auth/verify',{token:confirm},actor)).status,200)
    const gated=fixtureDb(db,{...env,TENON_REGISTRATION:'invite'}), request=gated.execute
    assert.equal((await request('state')).status,200)
    assert.equal((await (await request('state')).json()).registration,'invite')
    assert.equal((await request('auth/register',other)).status,403)
    assert.equal((await request('auth/login',person)).status,200)
    const issue=async()=>{
      const r=await request('auth/admin/invitations',{days:2},actor)
      assert.equal(r.status,200,await r.clone().text())
      return r.json() as Promise<{id:string;invite:string}>
    }
    const unused=await issue()
    assert.equal((await request('auth/admin/invitations/revoke',{id:unused.id},actor)).status,200)
    assert.equal((await request('auth/invitation',{invite:unused.invite})).status,403)
    const code=await issue()
    const prepared=await request('auth/invitation',{invite:code.invite})
    assert.equal(prepared.status,200,await prepared.clone().text())
    const inviteCookie=prepared.headers.getSetCookie()[0].split(';')[0]
    const a=await request('auth/register',other,{cookie:inviteCookie})
    assert.equal(a.status,200,await a.clone().text())
    const uid=(await a.json() as {user:{id:string}}).user.id
    const member=a.headers.getSetCookie().find(v=>v.includes('better-auth.session_token='))!.split(';')[0]
    assert.equal((await request('auth/register',{...other,email:'next@example.org',invite:code.invite})).status,403)
    assert.equal((await request('auth/admin/invitations',{days:1},{cookie:member})).status,403)
    const listing=await (await request('admin/invitations',undefined,actor)).json() as {items:{id:string;usedAt?:number}[],total:number}
    assert.equal(listing.total,2);assert.ok(listing.items.find(x=>x.id===code.id)?.usedAt)
    assert.ok(!JSON.stringify(listing).includes(code.invite))
    const data={userId:uid,password:person.password,newPassword:'New-local-member-password-72!'}
    assert.equal((await request('auth/admin/password',{...data,password:'wrong'},actor)).status,401)
    assert.equal((await request('auth/admin/password',data,actor)).status,200)
    assert.equal((await (await request('state',undefined,{cookie:member})).json()).user,null)
    assert.equal((await request('auth/login',other)).status,401)
    assert.equal((await request('auth/login',{...other,password:data.newPassword})).status,200)
    assert.equal((await (await request('state',undefined,actor)).json()).user.id,owner.user.id)
    assert.equal((await request('auth/admin/password',{...data,userId:owner.user.id},actor)).status,403)
    const later=await issue(), key=crypto.randomUUID()
    const snapshot=verify(await backup(db,key),key)
    assert.deepEqual(snapshot.tables.verification_codes,[])
    const copy=await sqliteStore(':memory:','sandbox')
    try {
      await restore(copy,snapshot,true)
      const [restored]=await copy.unit(tx=>tx.rows(sql`SELECT revoked_at,used_at FROM identity_invitations WHERE id=${later.id}`))
      assert(restored?.revoked_at);assert.equal(restored.used_at,null)
    } finally {await copy.close()}
    assert.equal(Number((await db.unit(tx=>tx.rows(sql`SELECT COUNT(*) AS n FROM users`)))[0].n),2)
  } finally {await db.close()}
})

test('账户改名在同一事务同步身份表，重放请求不覆盖后续改名', async t => {
  const db=await sqliteStore(':memory:','sandbox'); t.after(()=>db.close())
  const {execute,register}=fixtureDb(db,{TENON_SANDBOX:'true'}), {user,headers}=await register()
  const rename=(name:string,key:string)=>execute('actions/account.update',{name},{...headers,'idempotency-key':key})
  assert.equal((await rename('First','rename-1')).status,200)
  assert.equal((await rename('Last','rename-2')).status,200)
  assert.equal((await rename('First','rename-1')).status,200)
  assert.equal((await rename('Wrong','rename-1')).status,409)
  const rows=await db.unit(tx=>tx.rows(sql`SELECT u.name,i.name AS identity_name FROM users u JOIN identity_users i ON i.id=u.id WHERE u.id=${user.id}`))
  assert.deepEqual({...rows[0]},{name:'Last',identity_name:'Last'})
  const state=await (await execute('state',undefined,headers)).json()
  assert.equal(state.user.name,'Last');assert.deepEqual(state.account,{hasPassword:true,providers:[]})
})

test('邀请码批量签发、单码暂停及并发名额；恢复保留用量但不再接受流转中的旧码', async t=>{
  const db=await sqliteStore(':memory:','sandbox');t.after(()=>db.close())
  const open=fixtureDb(db,{TENON_SANDBOX:'true'}), owner=await open.register()
  const token=new URL(owner.previewUrl,origin).searchParams.get('token')
  assert.equal((await open.execute('auth/verify',{token},owner.headers)).status,200)
  const { execute }=fixtureDb(db,{TENON_SANDBOX:'true',TENON_REGISTRATION:'invite'})
  const request=(path:string,input?:object)=>execute(path,input,owner.headers)
  assert.equal((await request('auth/admin/invitations',{days:10,count:26,maxUses:3})).status,400)
  assert.equal((await request('auth/admin/invitations',{days:10,count:1,maxUses:101})).status,400)
  assert.equal((await execute('auth/admin/invitations',{days:10,count:2,maxUses:3})).status,403)
  const issue=await request('auth/admin/invitations',{days:10,count:2,maxUses:3})
  assert.equal(issue.status,200,await issue.clone().text())
  const {items:[first,second]}=await issue.json()
  assert.notEqual(first.invite,second.invite)
  assert.match(issue.headers.get('cache-control')??'',/no-store/)
  const state=(enabled:boolean)=>request('auth/admin/invitations/state',{id:first.id,enabled})
  const enroll=(n:number,invite=first.invite)=>execute('auth/register',{...other,email:'invite'+n+'@example.org',invite})
  assert.equal((await enroll(1)).status,200)
  assert.equal((await execute('auth/login',{email:'invite1@example.org',password:other.password})).status,200)
  assert.equal((await state(false)).status,200)
  assert.equal((await state(false)).status,409)
  assert.equal((await enroll(2)).status,403)
  assert.equal((await enroll(7,second.invite)).status,200)
  assert.equal((await state(true)).status,200)
  const racing=await Promise.all([3,4,5,6].map(n=>enroll(n)))
  assert.deepEqual(racing.map(r=>r.status).sort(),[200,200,403,403])
  assert.equal((await state(false)).status,409)
  const refused=racing.findIndex(r=>r.status===403)
  assert.equal((await enroll([3,4,5,6][refused],second.invite)).status,200)
  const list=await (await request('admin/invitations')).json()
  assert.deepEqual(list.items.find((row:{id:string})=>row.id===first.id).usedCount,3)
  assert.deepEqual(list.items.find((row:{id:string})=>row.id===second.id).usedCount,2)
  for (const {invite} of [first,second]) assert(!JSON.stringify(list).includes(invite))
  assert(!JSON.stringify(list).includes('digest'))
  const password=crypto.randomUUID(), archive=verify(await backup(db,password),password)
  const clone=await sqliteStore(':memory:','sandbox')
  try {
    await restore(clone,archive,true)
    const rows=await clone.unit(tx=>tx.rows(sql`SELECT id,used_count,revoked_at FROM identity_invitations ORDER BY used_count`))
    assert.equal(rows[0].id,second.id);assert.equal(rows[0].used_count,2);assert.ok(rows[0].revoked_at)
    assert.equal(rows[1].id,first.id);assert.equal(rows[1].used_count,3);assert.equal(rows[1].revoked_at,null)
    const {execute:restored}=fixtureDb(clone,{TENON_SANDBOX:'true',TENON_REGISTRATION:'invite'})
    for (const invite of [first.invite,second.invite])
      assert.equal((await restored('auth/register',{...other,email:'another@example.org',invite})).status,403)
  } finally { await clone.close() }
})

test('从 0.2.0 旧邀请表升级：已用码保持耗尽、未用码仍只有一席',()=>{
  const db=new DatabaseSync(':memory:')
  try{
    bootstrapSQLite(db,'sandbox')
    db.exec(`DROP TABLE identity_invitations;
      DELETE FROM schema_migrations WHERE id='0082_invitation_uses';
      CREATE TABLE identity_invitations(id TEXT PRIMARY KEY NOT NULL,digest TEXT NOT NULL,created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL,used_at INTEGER,revoked_at INTEGER,
        FOREIGN KEY(created_by) REFERENCES users(id));
      INSERT INTO users (id,email,name,verified,role,created_at) VALUES('owner','invite@example.test','Owner',1,'admin',1);
      INSERT INTO identity_invitations VALUES ('used','u','owner',1,999,2,NULL),('unused','n','owner',1,999,NULL,NULL);`)
    bootstrapSQLite(db,'sandbox')
    bootstrapSQLite(db,'sandbox') // idempotent
    const rows=db.prepare('SELECT id,max_uses,used_count,disabled_at FROM identity_invitations ORDER BY id').all()
    assert.deepEqual(rows.map(row=>({...row})),[
      {id:'unused',max_uses:1,used_count:0,disabled_at:null},
      {id:'used',max_uses:1,used_count:1,disabled_at:null},
    ])
  } finally { db.close() }
})
