import type { Boot, Env } from '../shared'

const encoder = new TextEncoder()
const lifetime = { admin: 8 * 3600, visitor: 3600 }
type Role = keyof typeof lifetime

export function error(status: number, code: string, message: string) {
  return Response.json({ error: code, message }, { status })
}

export function loopback(url: URL) {
  return ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
}

export function isDemo(env: Env, url: URL) {
  return env.DEMO_MODE === 'true' && loopback(url)
}

export function configured(env: Env, url: URL) {
  if (isDemo(env, url)) return true
  return Boolean(
    (url.protocol === 'https:' || loopback(url)) &&
    env.ADMIN_PASSWORD?.trim() &&
    encoder.encode(env.SESSION_SECRET?.trim() || '').length >= 32 &&
    env.ANAM_API_KEY?.trim(),
  )
}

function cookieName(role: Role, url: URL) {
  return (url.protocol === 'https:' ? '__Host-' : '') + 'ha_' + role
}

function cookie(role: Role, url: URL, value: string) {
  const secure = url.protocol === 'https:' ? '; Secure' : ''
  return `${cookieName(role, url)}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? lifetime[role] : 0}${secure}`
}

async function key(env: Env) {
  // The fallback key is used only for anonymous visitor cookies on loopback.
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(env.SESSION_SECRET || 'local-demo-visitor'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  )
}

async function signature(env: Env, text: string) {
  const bytes = await crypto.subtle.sign('HMAC', await key(env), encoder.encode(text))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

export async function passwordMatches(env: Env, password: string) {
  if (!env.ADMIN_PASSWORD || !env.SESSION_SECRET) return false
  const digest = await crypto.subtle.sign('HMAC', await key(env), encoder.encode(password))
  return crypto.subtle.verify('HMAC', await key(env), digest, encoder.encode(env.ADMIN_PASSWORD))
}

function signedPayload(env: Env, role: Role, value: string) {
  // Changing either secret invalidates old administrator sessions.
  return role + ':' + value + ':' + (role === 'admin' ? env.ADMIN_PASSWORD : '')
}

export async function issueCookie(env: Env, url: URL, role: Role, id: string = crypto.randomUUID()) {
  const expiresAt = Date.now() + lifetime[role] * 1000
  const payload = id + '.' + expiresAt
  const mac = await signature(env, signedPayload(env, role, payload))
  return cookie(role, url, payload + '.' + mac)
}

export function clearAdminCookie(url: URL) {
  return cookie('admin', url, '')
}

export async function identity(request: Request, env: Env, role: Role): Promise<string | null> {
  const prefix = cookieName(role, new URL(request.url)) + '='
  const value = request.headers
    .get('Cookie')
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(prefix))
    ?.slice(prefix.length)
  if (!value || !/^[a-f0-9-]{36}\.\d{13}\.[A-Za-z0-9+/]{43}=$/.test(value)) return null
  const [id, expiresAt, mac] = value.split('.')
  if (Number(expiresAt) <= Date.now()) return null
  const bytes = Uint8Array.from(atob(mac), (c) => c.charCodeAt(0))
  const valid = await crypto.subtle.verify(
    'HMAC',
    await key(env),
    bytes,
    encoder.encode(signedPayload(env, role, id + '.' + expiresAt)),
  )
  return valid ? id : null
}

export async function boot(request: Request, env: Env): Promise<Boot> {
  const url = new URL(request.url)
  const demo = isDemo(env, url)
  const ready = configured(env, url)
  const authenticated = ready && (demo || Boolean(await identity(request, env, 'admin')))
  return { demo, configured: ready, authenticated }
}

// Fixed-window counters live in D1, so concurrent Workers enforce one limit per IP.
export async function allowAttempt(request: Request, env: Env, scope: 'login' | 'start') {
  const key = await signature(env, scope + ':' + (request.headers.get('CF-Connecting-IP') || 'local'))
  const limit = scope === 'login' ? 8 : 15
  const window = Math.floor(Date.now() / (scope === 'login' ? 300_000 : 60_000))
  const entry = await env.DB.prepare(
    `
    INSERT INTO rate_limits (bucket, window_id, hits, last_seen) VALUES (?, ?, 1, ?)
    ON CONFLICT(bucket) DO UPDATE SET
      hits = CASE WHEN window_id = excluded.window_id THEN hits + 1 ELSE 1 END,
      window_id = excluded.window_id, last_seen = excluded.last_seen
    RETURNING hits`,
  )
    .bind(key, window, Date.now())
    .first<{ hits: number }>()
  if (entry?.hits === 1) {
    await env.DB.prepare('DELETE FROM rate_limits WHERE last_seen < ?')
      .bind(Date.now() - 86400_000)
      .run()
  }
  return !!entry && entry.hits <= limit
}
