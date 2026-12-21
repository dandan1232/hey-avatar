import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { SessionCoordinator, periodStart } from '../src/worker/coordinator.ts'
import type { CallTicket, Env } from '../src/shared.ts'
import type { AnamSession } from '../src/worker/anam.ts'

// Exercise real migration SQL and coordinator logic without a Cloudflare
// account, long-lived credentials, a browser or any outgoing HTTP requests.
function fixture(t: TestContext) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  for (const file of ['0001_init.sql', '0002_sessions.sql']) {
    db.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'))
  }
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const avatar = { name: '云朵', avatarId: 'av1', voiceId: 'voice1', llmId: 'llm1', persona: '轻松自然' }
  const snapshot = {
    maxCalls: 2,
    totalSeconds: 150,
    maxSecondsPerCall: 90,
    recipientName: '小竹',
    facts: '曾去云南旅行',
    goal: '聊聊旅途',
    openingMessage: '小竹，生日快乐！',
  }
  db.prepare('INSERT INTO avatar_versions VALUES (?, ?, ?)').run('av', JSON.stringify(avatar), now)
  for (const id of ['a', 'b']) {
    db.prepare(
      `INSERT INTO shares(id, request_id, avatar_version_id, code, snapshot, status, created_at, expires_at)
      VALUES (?, ?, ?, ?, ?, 'published', ?, ?)`,
    ).run(id, id, 'av', id, JSON.stringify(snapshot), now, now + 86400000)
  }
  let alarmTime: number | null = null
  const ctx = {
    storage: {
      async setAlarm(at: number) {
        alarmTime = at
      },
      async deleteAlarm() {
        alarmTime = null
      },
    },
  } as DurableObjectState
  const env = {
    DB: {
      prepare(sql: string) {
        const statement = db.prepare(sql)
        return {
          bind(...args: (string | number | null)[]) {
            return {
              first: async () => statement.get(...args) ?? null,
              run: async () => ({ meta: statement.run(...args) }),
            }
          },
          first: async () => statement.get() ?? null,
        }
      },
    },
    ANAM_API_KEY: 'unit-test-only',
    BUDGET_SECONDS: '500',
  } as unknown as Env
  const last = () => db.prepare('SELECT * FROM sessions ORDER BY rowid DESC LIMIT 1').get()!
  const api = {
    session: null as AnamSession | null,
    issued: 0,
    stopCalls: 0,
    canStart: true,
    failSearch: false,
    failStop: false,
    failIssue: false,
  }
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const { origin, pathname, searchParams } = new URL(url)
    assert.equal(origin, 'https://api.anam.ai')
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer unit-test-only')
    if (pathname === '/v1/sessions/concurrency') return Response.json({ canStartSession: api.canStart })
    if (pathname === '/v1/auth/session-token') {
      const body = JSON.parse(String(options.body))
      assert.equal(body.clientLabel, last().client_label)
      assert.equal(body.personaConfig.initialMessage, snapshot.openingMessage)
      assert.equal(body.personaConfig.maxSessionLengthSeconds, last().reserved_seconds)
      assert.equal(body.personaConfig.uninterruptibleGreeting, true)
      assert.ok(body.personaConfig.systemPrompt.includes(snapshot.facts))
      assert.deepEqual(body.sessionOptions.dataRetention, { recording: false, transcripts: false })
      assert.equal(body.maxSessions, 1)
      assert.equal(body.expiresInSeconds, 120)
      if (api.failIssue) return new Response('private upstream error', { status: 403 })
      api.issued++
      return Response.json({ sessionToken: 'opaque-token' })
    }
    if (pathname === '/v1/sessions') {
      assert.equal(searchParams.get('search'), last().client_label)
      if (api.failSearch) return new Response(null, { status: 503 })
      return Response.json({
        data: [{ clientLabel: 'not_our_session', id: 'wrong' }, ...(api.session ? [api.session] : [])],
      })
    }
    if (pathname.endsWith('/wrong'))
      return Response.json({ ...api.session, id: 'wrong', clientLabel: 'wrong' })
    if (pathname.endsWith('/stop')) {
      assert.equal(pathname, '/v1/sessions/' + api.session?.id + '/stop')
      assert.equal(options.method, 'POST')
      api.stopCalls++
      return new Response(null, { status: api.failStop ? 502 : 200 })
    }
    if (pathname === '/v1/sessions/' + api.session?.id) return Response.json(api.session)
    throw new Error('Unexpected API route ' + pathname)
  })
  const coordinator = new SessionCoordinator(ctx, env)
  const post = async <T = unknown>(path: string, args: object, status = 200) => {
    const response = await coordinator.fetch(
      new Request('https://do/' + path, {
        method: 'POST',
        body: JSON.stringify({ visitorRef: 'V', demo: false, ...args }),
      }),
    )
    const result = (await response.json()) as T
    assert.equal(response.status, status, JSON.stringify(result))
    return result
  }
  return {
    api,
    env,
    last,
    post,
    advance(ms: number) {
      now += ms
    },
    start: (shareId: string, status = 200, requestId: string = crypto.randomUUID()) =>
      post<CallTicket>('start', { shareId, requestId }, status),
    connect() {
      api.session = {
        id: crypto.randomUUID(),
        clientLabel: String(last().client_label),
        startTime: new Date(now).toISOString(),
        endTime: null,
        sessionLengthMs: null,
      }
      return api.session
    },
    async alarm(elapsed: number) {
      now += elapsed
      assert.ok(alarmTime != null)
      // Simulate a cold instance with no in-memory state between each alarm.
      await new SessionCoordinator(ctx, env).alarm()
    },
  }
}

test('one token across retries, verified ownership, stop retry and one settlement', async (t) => {
  const { start, post, last, api, connect, alarm } = fixture(t)
  const { sessionId, sessionToken } = await start('a', 200, 'r')
  assert.equal(sessionToken, 'opaque-token')
  assert.ok(!JSON.stringify(last()).includes(sessionToken))
  await start('a', 409, 'r')
  await start('b', 409)
  assert.equal(api.issued, 1)
  const remote = connect()
  await post('bind', { sessionId, anamSessionId: 'wrong' }, 403)
  assert.equal(last().anam_session_id, null)
  await post('bind', { sessionId, anamSessionId: remote.id })
  await post('stop', { sessionId, visitorRef: 'stranger' }, 403)
  api.failStop = true
  await post('stop', { sessionId })
  api.failStop = false
  await alarm(5000)
  assert.equal(api.stopCalls, 2)
  assert.equal(last().status, 'stopping')
  await start('b', 409)
  remote.endTime = new Date().toISOString()
  remote.sessionLengthMs = 70111
  await alarm(10000)
  await post('stop', { sessionId })
  assert.equal(last().status, 'settled')
  assert.equal(last().used_seconds, 71)
  assert.equal((await start('a')).maxSeconds, 79)
})

test('revocation stops a late session and ignores a different search match', async (t) => {
  const { start, post, connect, alarm, api, last } = fixture(t)
  await start('a')
  await post('revoke', { shareId: 'a' })
  assert.equal(api.stopCalls, 0)
  const remote = connect()
  await alarm(15000)
  assert.equal(api.stopCalls, 1)
  assert.equal(last().anam_session_id, remote.id)
  remote.endTime = new Date().toISOString()
  remote.sessionLengthMs = 430
  await alarm(10000)
  assert.equal(last().used_seconds, 1)
})

test('lost startup stays reserved until two successful searches after token expiry', async (t) => {
  const { start, alarm, api, last } = fixture(t)
  await start('a')
  await alarm(31000)
  api.failSearch = true
  await alarm(91000)
  api.failSearch = false
  await alarm(20000)
  await start('b', 409)
  await alarm(10000)
  assert.equal(last().status, 'failed')
  assert.equal(last().used_seconds, 0)
  await start('b')
})

test('external occupancy, rejected issuance and a depleted local budget', async (t) => {
  const { start, last, api, env } = fixture(t)
  api.canStart = false
  await start('a', 409)
  api.canStart = true
  api.failIssue = true
  const result = await start('a', 503)
  assert.ok(!JSON.stringify(result).includes('private upstream error'))
  assert.equal(last().status, 'failed')
  env.BUDGET_SECONDS = '59'
  await start('b', 403)
  assert.equal(api.issued, 0)
  assert.equal(
    periodStart({ ...env, PERIOD_START_DAY: '28' }, new Date('2026-01-27T23:59:59Z')),
    Date.parse('2025-12-28T00:00:00Z'),
  )
})

test('the coordinator releases offline demos on heartbeat loss and never contacts Anam', async (t) => {
  const { post, alarm, last, api } = fixture(t)
  const body = { demo: true, shareId: 'a', requestId: 'same-request' }
  const [ticket, duplicate] = await Promise.all([
    post<CallTicket>('start', body),
    post<CallTicket>('start', body),
  ])
  assert.equal(duplicate.sessionId, ticket.sessionId)
  assert.equal(ticket.sessionToken, undefined)
  assert.equal(ticket.demo?.opening, '小竹，生日快乐！')
  assert.doesNotMatch(ticket.demo!.reply, /曾去云南旅行|轻松自然|聊聊旅途/)
  assert.match(ticket.demo!.reply, /云南/)
  await alarm(35000)
  assert.equal(last().status, 'settled')
  assert.equal(last().used_seconds, 30)
  await post('start', { ...body, requestId: 'second-request' })
  assert.equal(api.issued, 0)
})

test('a link near expiry cannot open a new session even if it was loaded earlier', async (t) => {
  const { start, advance, api } = fixture(t)
  advance(86400000 - 59000)
  await start('a', 410)
  advance(60000)
  await start('a', 410)
  assert.equal(api.issued, 0)
})

test('the provider deadline is enforced even when heartbeats keep arriving', async (t) => {
  const { start, connect, post, alarm, api, last } = fixture(t)
  const { sessionId } = await start('a')
  const remote = connect()
  await post('bind', { sessionId, anamSessionId: remote.id })
  for (let i = 0; i < 4; i++) {
    await alarm(20000)
    await post('heartbeat', { sessionId })
  }
  assert.equal(api.stopCalls, 0)
  await alarm(10000)
  assert.equal(api.stopCalls, 1)
  remote.endTime = new Date(Date.now()).toISOString()
  remote.sessionLengthMs = 90000
  await alarm(5000)
  assert.equal(last().used_seconds, 90)
  assert.equal((await start('a')).maxSeconds, 60)
})
