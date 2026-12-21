import { z } from 'zod'
import type { CallRecord, Env, PublicShare } from '../shared'
import {
  allowAttempt,
  boot,
  clearAdminCookie,
  configured,
  error,
  identity,
  isDemo,
  issueCookie,
  passwordMatches,
} from './auth.ts'
import {
  addAvatar,
  budgetSeconds,
  byCode,
  createDraft,
  disableShare,
  globalUsedSeconds,
  loadShare,
  loadStudio,
  publish,
} from './store.ts'
import { periodStart } from './coordinator.ts'
export { SessionCoordinator } from './coordinator.ts'

const text = (max: number, min = 0) => z.string().trim().min(min).max(max)
const avatar = (demo: boolean) =>
  z.strictObject({
    name: text(24, 1),
    cover: z.enum(['mira', 'sunset', 'ocean', 'forest']),
    persona: text(1000),
    avatarId: text(128, demo ? 0 : 1),
    voiceId: text(128, demo ? 0 : 1),
    llmId: text(128, demo ? 0 : 1),
  })
const draft = z.strictObject({
  requestId: z.uuid(),
  avatarVersionId: z.uuid(),
  title: text(40, 1),
  recipientName: text(24),
  openingMessage: text(300, 1),
  facts: text(1500),
  goal: text(500),
  maxCalls: z.int().min(1).max(10),
  maxSecondsPerCall: z.int().min(60).max(180),
  totalSeconds: z.int().min(60).max(1800),
  validForDays: z.int().min(1).max(30),
})
const invalid = () => error(400, 'INVALID_INPUT', '请检查必填内容、文字长度和使用限制。')
const missing = () => error(404, 'NOT_FOUND', '没有找到该内容。')
const unavailable = () => error(410, 'LINK_UNAVAILABLE', '这条链接已过期或已停用。')
const expiredVisitor = () => error(403, 'VISITOR_EXPIRED', '通话凭证已失效，请重新打开链接。')
const limited = () => error(429, 'TOO_MANY_REQUESTS', '操作太频繁，请稍后再试。')
const ok = (headers?: HeadersInit) => Response.json({ ok: true }, { headers })

async function readBody(request: Request): Promise<unknown> {
  if (!request.body) return {}
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return null
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let body = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 32_768) {
        await reader.cancel()
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
    return JSON.parse(body + decoder.decode() || '{}')
  } catch {
    return null
  }
}

// Every link in the organization competes for the same concurrent session slot.
function coordinate(env: Env, operation: string, args: Record<string, unknown>) {
  const ns = env.SESSION_COORDINATOR
  return ns.get(ns.idFromName('organization')).fetch('https://coordinator/' + operation, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  })
}

async function publicShare(request: Request, env: Env, url: URL, code: string, start: boolean) {
  const demo = isDemo(env, url)
  const share = await byCode(env, code)
  if (!share || share.status === 'draft') return missing()
  if (share.status !== 'published') return unavailable()
  const visitorRef = await identity(request, env, 'visitor')
  if (start) {
    if (!visitorRef) return expiredVisitor()
    const body = z.strictObject({ requestId: z.uuid() }).safeParse(await readBody(request))
    if (!body.success) return invalid()
    if (!(await allowAttempt(request, env, 'start'))) return limited()
    return coordinate(env, 'start', { shareId: share.id, visitorRef, requestId: body.data.requestId, demo })
  }

  const globalRemaining = budgetSeconds(env) - (await globalUsedSeconds(env, periodStart(env)))
  const seconds = Math.min(
    share.maxSecondsPerCall,
    share.totalSeconds - share.secondsUsed,
    globalRemaining,
    Math.floor(((share.expiresAt ?? 0) - Date.now()) / 1000),
  )
  // Do not serialize an admin snapshot here. Session admission is rechecked by the DO.
  const info: PublicShare = {
    title: share.title,
    displayName: share.avatar.name,
    cover: share.avatar.cover,
    maxSecondsPerCall: Math.max(0, seconds),
    canCall: share.callsUsed < share.maxCalls && seconds >= 60,
    demo,
  }
  // Refresh the lifetime on page load without invalidating a call in another tab.
  const cookie = await issueCookie(env, url, 'visitor', visitorRef ?? undefined)
  return Response.json(info, { headers: { 'Set-Cookie': cookie } })
}

async function manageShare(env: Env, id: string, action: string, demo: boolean) {
  const share = await loadShare(env, id)
  if (!share) return action === 'delete' ? ok() : missing()
  if (action === 'publish') {
    if (share.status === 'published') return Response.json(share)
    if (share.status !== 'draft') return unavailable()
    const published = await publish(env, share)
    return published?.status === 'published' ? Response.json(published) : unavailable()
  }
  // Disable access before contacting the provider, even when the call takes time to stop.
  await disableShare(env, id, action === 'delete')
  const response = await coordinate(env, 'revoke', { shareId: id, demo })
  if (!response.ok) return response
  if (action === 'delete') return ok()
  const revoked = await loadShare(env, id)
  return revoked ? Response.json(revoked) : missing()
}

async function api(request: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname
  const { method } = request
  if (env.APP_ORIGIN && new URL(env.APP_ORIGIN).origin !== url.origin) {
    return error(403, 'INVALID_ORIGIN', '请从本站访问。')
  }
  if (method !== 'GET' && request.headers.get('Origin') !== url.origin) {
    return error(403, 'INVALID_ORIGIN', '请从本站提交请求。')
  }
  if (method === 'GET' && path === '/api/boot') return Response.json(await boot(request, env))
  if (method === 'POST' && path === '/api/logout') return ok({ 'Set-Cookie': clearAdminCookie(url) })
  if (!configured(env, url)) return error(503, 'NOT_CONFIGURED', '服务尚未配置完成。')
  const demo = isDemo(env, url)
  if (method === 'POST' && path === '/api/login') {
    if (demo) return ok()
    const body = z.strictObject({ password: z.string().min(1).max(1024) }).safeParse(await readBody(request))
    if (!body.success) return invalid()
    if (!(await allowAttempt(request, env, 'login'))) return limited()
    if (!(await passwordMatches(env, body.data.password))) return error(401, 'BAD_PASSWORD', '密码不正确。')
    return ok({ 'Set-Cookie': await issueCookie(env, url, 'admin') })
  }

  const link = path.match(/^\/api\/public\/shares\/([A-Za-z0-9_-]{22})(\/sessions)?$/)
  if (link && method === (link[2] ? 'POST' : 'GET')) return publicShare(request, env, url, link[1], !!link[2])
  const session = path.match(/^\/api\/sessions\/([a-f0-9-]{36})\/(bind|heartbeat|stop)$/)
  if (session && method === 'POST') {
    const visitorRef = await identity(request, env, 'visitor')
    if (!visitorRef) return expiredVisitor()
    const shape =
      session[2] === 'bind'
        ? z.strictObject({ anamSessionId: demo ? text(128).optional() : text(128, 1) })
        : z.strictObject({})
    const body = shape.safeParse(await readBody(request))
    if (!body.success) return invalid()
    return coordinate(env, session[2], { sessionId: session[1], visitorRef, demo, ...body.data })
  }

  if (!demo && !(await identity(request, env, 'admin'))) return error(401, 'UNAUTHORIZED', '请先登录工作室。')
  if (method === 'GET' && path === '/api/studio')
    return Response.json(await loadStudio(env, periodStart(env)))
  if (method === 'POST' && path === '/api/avatars') {
    const input = avatar(demo).safeParse(await readBody(request))
    return input.success ? Response.json(await addAvatar(env, input.data), { status: 201 }) : invalid()
  }
  if (method === 'POST' && path === '/api/shares') {
    const input = draft.safeParse(await readBody(request))
    if (!input.success) return invalid()
    const { requestId, ...data } = input.data
    const share = await createDraft(env, requestId, data)
    if (share === 'conflict') return error(409, 'REQUEST_CONFLICT', '请重新保存本次修改。')
    return share ? Response.json(share, { status: 201 }) : missing()
  }
  const calls = path.match(/^\/api\/shares\/([a-f0-9-]{36})\/calls$/)
  if (calls && method === 'GET') {
    const history = await env.DB.prepare(
      `
      SELECT c.started_at AS startedAt, c.used_seconds AS usedSeconds
      FROM sessions c JOIN shares s ON c.share_id=s.id
      WHERE s.id=? AND s.status!='deleted' AND c.status='settled'
      ORDER BY c.started_at DESC LIMIT 10
    `,
    )
      .bind(calls[1])
      .all<CallRecord>()
    return Response.json(history.results)
  }
  const edit = path.match(/^\/api\/shares\/([a-f0-9-]{36})(?:\/(publish|revoke))?$/)
  if (edit && method === (edit[2] ? 'POST' : 'DELETE')) {
    return manageShare(env, edit[1], edit[2] || 'delete', demo)
  }
  return missing()
}

export default {
  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)
    const isApi = url.pathname === '/api' || url.pathname.startsWith('/api/')
    let result: Response
    try {
      if (isApi) result = await api(request, env, url)
      else if (url.pathname.startsWith('/s/') && ['GET', 'HEAD'].includes(request.method)) {
        // Resolve the app shell explicitly even for message previews with Accept: */*.
        // The private share code is never sent to the asset service.
        result = await env.ASSETS.fetch(new URL('/', url), {
          method: request.method,
          headers: { Accept: 'text/html' },
        })
      } else result = await env.ASSETS.fetch(request)
    } catch {
      // Never forward provider errors, request parameters or D1 internals to visitors.
      result = error(503, 'SERVICE_UNAVAILABLE', '服务暂时不可用，请稍后再试。')
    }
    const response = new Response(result.body, result)
    response.headers.set('Referrer-Policy', 'no-referrer')
    response.headers.set('X-Content-Type-Options', 'nosniff')
    response.headers.set('X-Frame-Options', 'DENY')
    if (isApi || url.pathname.startsWith('/s/')) {
      response.headers.set('Cache-Control', 'private, no-store')
      response.headers.set('X-Robots-Tag', 'noindex, nofollow')
    }
    return response
  },
} satisfies ExportedHandler<Env>
