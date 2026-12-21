import { randomUUID } from 'node:crypto'
import { expect, test, type APIRequestContext, type APIResponse } from '@playwright/test'
import type {
  Avatar,
  AvatarInput,
  Boot,
  CallState,
  CallTicket,
  PublicShare,
  Share,
  ShareInput,
  Studio,
} from '../src/shared'

const profile: AvatarInput = {
  name: '云朵',
  cover: 'ocean',
  persona: '内部人设：用自然的短句交流。',
  avatarId: '',
  voiceId: '',
  llmId: '',
}
let avatar: Avatar
let headers: { Origin: string }
const created = new Set<string>()

async function json<T>(response: APIResponse): Promise<T> {
  await expect(response).toBeOK()
  return response.json()
}

async function failure(response: APIResponse, status: number, error: string) {
  expect(response.status()).toBe(status)
  expect(await response.json()).toMatchObject({ error })
}

function input(overrides: Partial<ShareInput> = {}) {
  return {
    requestId: randomUUID(),
    avatarVersionId: avatar.id,
    title: '一份问候',
    recipientName: '小竹',
    openingMessage: '今天过得好吗？',
    facts: '在云南一起旅行的那天赶上了大雨。',
    goal: '请对方聊聊过去的趣事。',
    maxCalls: 1,
    maxSecondsPerCall: 60,
    totalSeconds: 60,
    validForDays: 1,
    ...overrides,
  }
}

async function draft(request: APIRequestContext, data = input()) {
  const share = await json<Share>(await request.post('/api/shares', { headers, data }))
  created.add(share.id)
  return share
}

async function publish(request: APIRequestContext, share: Share) {
  return json<Share>(await request.post(`/api/shares/${share.id}/publish`, { headers, data: {} }))
}

const publicPath = (share: Share) => `/api/public/shares/${share.code}`
const start = (request: APIRequestContext, share: Share, requestId = randomUUID()) =>
  request.post(publicPath(share) + '/sessions', { headers, data: { requestId } })
const session = (request: APIRequestContext, ticket: CallTicket, action: 'bind' | 'heartbeat' | 'stop') =>
  request.post(`/api/sessions/${ticket.sessionId}/${action}`, { headers, data: {} })

test.beforeAll(async ({ request, baseURL }) => {
  const url = new URL(baseURL!)
  expect(['127.0.0.1', 'localhost', '[::1]']).toContain(url.hostname)
  expect((await json<Boot>(await request.get('/api/boot'))).demo).toBe(true)
  headers = { Origin: url.origin }
  avatar = await json<Avatar>(await request.post('/api/avatars', { headers, data: profile }))
  expect(avatar).toEqual({ ...profile, id: expect.any(String) })
})

test.afterEach(async ({ request }) => {
  for (const id of created) {
    await expect(await request.delete(`/api/shares/${id}`, { headers, data: {} })).toBeOK()
  }
  created.clear()
})

test('rejects cross-origin writes, malformed IDs, and limits outside the allowed range', async ({
  request,
}) => {
  const foreign = await request.post('/api/shares', {
    headers: { Origin: 'https://unrelated.example' },
    data: input(),
  })
  await failure(foreign, 403, 'INVALID_ORIGIN')
  for (const data of [
    { ...input(), requestId: 'invalid' },
    input({ validForDays: 0 }),
    input({ validForDays: 31 }),
    input({ maxSecondsPerCall: 59 }),
    input({ maxSecondsPerCall: 181 }),
    input({ totalSeconds: 59 }),
    input({ totalSeconds: 1801 }),
    input({ maxCalls: 0 }),
    input({ openingMessage: '   ' }),
    { ...input(), callsUsed: -100 },
  ]) {
    const response = await request.post('/api/shares', { headers, data })
    expect(response.status(), JSON.stringify(data)).toBe(400)
  }
})

test('saves one immutable draft per request and publishes only the public fields', async ({ request }) => {
  const data = input({ validForDays: 30 })
  const share = await draft(request, data)
  expect(share).toMatchObject({ avatar, status: 'draft', expiresAt: null, callsUsed: 0, secondsUsed: 0 })
  expect(share.code).toMatch(/^[A-Za-z0-9_-]{22}$/)
  expect(await draft(request, data)).toEqual(share)
  const conflict = await request.post('/api/shares', { headers, data: { ...data, title: '另一份问候' } })
  await failure(conflict, 409, 'REQUEST_CONFLICT')
  await failure(await request.get(publicPath(share)), 404, 'NOT_FOUND')

  const before = Date.now()
  const live = await publish(request, share)
  const lifetime = 30 * 86_400_000
  expect(live.status).toBe('published')
  expect(live.expiresAt).toBeGreaterThanOrEqual(before + lifetime - 1000)
  expect(live.expiresAt).toBeLessThanOrEqual(Date.now() + lifetime + 1000)
  expect(await publish(request, share)).toEqual(live)

  await failure(await start(request, share), 403, 'VISITOR_EXPIRED')
  const response = await request.get(publicPath(share))
  expect(await json<PublicShare>(response)).toEqual({
    title: data.title,
    displayName: avatar.name,
    cover: avatar.cover,
    maxSecondsPerCall: 60,
    canCall: true,
    demo: true,
  })
  expect(response.headers()['cache-control']).toContain('no-store')
  const erased = await request.delete(`/api/shares/${share.id}`, { headers, data: {} })
  expect(await json(erased)).toEqual({ ok: true })
  created.delete(share.id)
  expect((await request.get(publicPath(share))).status()).toBe(404)
})

test('one organization slot across two links, scoped retries, hangup, and revocation', async ({
  request,
  playwright,
  baseURL,
}) => {
  const a = await publish(request, await draft(request))
  const b = await publish(
    request,
    await draft(
      request,
      input({
        title: '作品介绍',
        openingMessage: '想看看我的设计吗？',
        facts: '第二份资料与设计作品有关。',
      }),
    ),
  )
  expect(a.code).not.toBe(b.code)
  const visitor = await playwright.request.newContext({ baseURL })
  try {
    // Independent visitors each obtain a cookie before trying to connect.
    for (const [client, share] of [
      [request, a],
      [visitor, b],
    ] as const) {
      const view = await json<PublicShare>(await client.get(publicPath(share)))
      expect(view).toMatchObject({ canCall: true, demo: true })
    }
    const requestId = randomUUID()
    const [first, retried] = await Promise.all([start(request, a, requestId), start(request, a, requestId)])
    const ticket = await json<CallTicket>(first)
    expect(ticket).toEqual({
      sessionId: expect.any(String),
      maxSeconds: 60,
      demo: { opening: a.openingMessage, reply: expect.any(String) },
    })
    for (const value of [a.facts, a.goal, avatar.persona, a.recipientName]) {
      expect(ticket.demo!.reply).not.toContain(value)
    }
    expect((await json<CallTicket>(retried)).sessionId).toBe(ticket.sessionId)
    await failure(await start(visitor, b), 409, 'CALL_BUSY')
    await failure(await session(visitor, ticket, 'stop'), 403, 'SESSION_INVALID')
    expect((await json<CallState>(await session(request, ticket, 'bind'))).active).toBe(true)
    const heartbeat = await json<CallState>(await session(request, ticket, 'heartbeat'))
    expect(heartbeat.active).toBe(true)
    expect(heartbeat.remainingSeconds).toBeGreaterThan(0)
    expect(heartbeat.remainingSeconds).toBeLessThanOrEqual(60)

    await expect(await session(request, ticket, 'stop')).toBeOK()
    await expect(await session(request, ticket, 'stop')).toBeOK()
    const studio = await json<Studio>(await request.get('/api/studio'))
    const settled = studio.shares.find((row) => row.id === a.id)!
    expect(settled.callsUsed).toBe(1)
    expect(settled.secondsUsed).toBeGreaterThan(0)
    expect(settled.secondsUsed).toBeLessThanOrEqual(ticket.maxSeconds)
    expect(studio.shares.find((row) => row.id === b.id)?.callsUsed).toBe(0)
    expect((await json<PublicShare>(await request.get(publicPath(a)))).canCall).toBe(false)
    await failure(await start(request, a, requestId), 409, 'SESSION_ENDED')
    await failure(await start(request, a), 403, 'SHARE_EXHAUSTED')

    const second = await json<CallTicket>(await start(visitor, b))
    expect(second.demo?.opening).toBe(b.openingMessage)
    const revoke = await request.post(`/api/shares/${b.id}/revoke`, { headers, data: {} })
    expect((await json<Share>(revoke)).status).toBe('revoked')
    await failure(await visitor.get(publicPath(b)), 410, 'LINK_UNAVAILABLE')
    await failure(await start(visitor, b), 410, 'LINK_UNAVAILABLE')
    await failure(
      await request.post(`/api/shares/${b.id}/publish`, { headers, data: {} }),
      410,
      'LINK_UNAVAILABLE',
    )
    expect((await json<CallState>(await session(visitor, second, 'heartbeat'))).active).toBe(false)
  } finally {
    await visitor.dispose()
  }
})
