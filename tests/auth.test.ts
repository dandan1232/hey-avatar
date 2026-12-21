import assert from 'node:assert/strict'
import test from 'node:test'
import type { Env } from '../src/shared.ts'
import worker from '../src/worker/index.ts'
import { boot, clearAdminCookie, identity, issueCookie, passwordMatches } from '../src/worker/auth.ts'

const production = new URL('https://hey-avatar.example')
const locked = { demo: false, configured: false, authenticated: false }

function secrets(): Env {
  return {
    ADMIN_PASSWORD: crypto.randomUUID(),
    SESSION_SECRET: crypto.randomUUID(),
    ANAM_API_KEY: crypto.randomUUID(),
  } as Env
}

function request(cookie = '', origin = production) {
  return new Request(origin, { headers: { Cookie: cookie.split(';')[0] } })
}

test('demo requires an explicit flag and a loopback host', async () => {
  const demo = { DEMO_MODE: 'true' } as Env
  for (const host of ['localhost', '127.0.0.1', '[::1]']) {
    const local = request('', new URL('http://' + host + ':8787'))
    assert.deepEqual(await boot(local, demo), { demo: true, configured: true, authenticated: true })
    assert.deepEqual(await boot(local, {} as Env), locked)
  }
  assert.deepEqual(await boot(request(), demo), locked)
  assert.deepEqual(await boot(request('', new URL('https://localhost.example')), demo), locked)
  assert.deepEqual(await boot(request(), { ...secrets(), DEMO_MODE: 'true' }), {
    ...locked,
    configured: true,
  })
})

test('missing configuration or an insecure origin keeps the studio closed', async () => {
  const env = secrets()
  const existing = await issueCookie(env, production, 'admin')
  for (const change of [
    { ADMIN_PASSWORD: ' ' },
    { SESSION_SECRET: undefined },
    { SESSION_SECRET: 'short' },
    { ANAM_API_KEY: '' },
  ]) {
    assert.deepEqual(await boot(request(existing), { ...env, ...change }), locked)
  }
  assert.deepEqual(await boot(request('', new URL('http://hey-avatar.example')), env), locked)
})

test('administrator login, session isolation and logout', async () => {
  const env = secrets()
  assert.equal(await passwordMatches(env, crypto.randomUUID()), false)
  assert.equal(await passwordMatches(env, env.ADMIN_PASSWORD!), true)
  const admin = await issueCookie(env, production, 'admin')
  assert.match(admin, /^__Host-ha_admin=/)
  assert.match(admin, /Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800; Secure/)
  assert.equal((await boot(request(admin), env)).authenticated, true)
  assert.equal(await identity(request(admin), env, 'visitor'), null)
  const visitor = await issueCookie(env, production, 'visitor')
  assert.ok(await identity(request(visitor), env, 'visitor'))
  assert.equal((await boot(request(visitor.replace('ha_visitor', 'ha_admin')), env)).authenticated, false)
  const logout = clearAdminCookie(production)
  assert.match(logout, /Max-Age=0/)
  assert.equal((await boot(request(logout), env)).authenticated, false)
})

test('expired or malformed cookies and rotated secrets prevent administrator access', async (t) => {
  const env = secrets()
  const admin = await issueCookie(env, production, 'admin')
  for (const name of ['SESSION_SECRET', 'ADMIN_PASSWORD']) {
    assert.equal((await boot(request(admin), { ...env, [name]: crypto.randomUUID() })).authenticated, false)
  }
  const tampered = admin.replace(/\.\d{13}\./, '.9999999999999.')
  assert.equal((await boot(request(tampered), env)).authenticated, false)
  assert.equal((await boot(request('__Host-ha_admin=malformed'), env)).authenticated, false)
  const future = Date.now() + 8 * 3600_000
  t.mock.method(Date, 'now', () => future)
  assert.equal((await boot(request(admin), env)).authenticated, false)
})

test('login handler rejects missing credentials, cross-site requests, and repeated guesses', async () => {
  const env = secrets()
  let hits = 0
  env.DB = {
    prepare: () => ({
      bind: () => ({ first: async () => ({ hits: ++hits }), run: async () => ({}) }),
    }),
  } as unknown as Env['DB']
  const login = (password: string, origin = production.origin, config = env) =>
    worker.fetch(
      new Request(new URL('/api/login', production), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: origin },
        body: JSON.stringify({ password }),
      }),
      config,
    )
  assert.equal((await login('x', production.origin, {} as Env)).status, 503)
  assert.equal((await login('x', 'https://elsewhere.example')).status, 403)
  assert.equal((await login('x', '')).status, 403)
  assert.equal((await worker.fetch(new Request(new URL('/api/studio', production)), env)).status, 401)
  const accepted = await login(env.ADMIN_PASSWORD!)
  assert.equal(accepted.status, 200)
  assert.equal((await boot(request(accepted.headers.get('Set-Cookie')!), env)).authenticated, true)
  for (let i = 1; i < 8; i++) {
    const rejected = await login('x')
    assert.equal(rejected.status, 401)
    assert.equal(rejected.headers.has('Set-Cookie'), false)
  }
  assert.equal((await login('x')).status, 429)
})

test('share URLs serve the app shell for navigation and link previews without sending a code to ASSETS', async () => {
  const env = {
    ASSETS: {
      async fetch(input: URL, init: RequestInit) {
        assert.equal(input.href, production.href)
        assert.equal(new Headers(init.headers).get('Accept'), 'text/html')
        return new Response('<!doctype html>', { headers: { 'Content-Type': 'text/html' } })
      },
    },
  } as unknown as Env
  for (const Accept of ['text/html', '*/*']) {
    const response = await worker.fetch(
      new Request(new URL('/s/example-share-code', production), {
        headers: { Accept },
      }),
      env,
    )
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('Content-Type'), 'text/html')
    assert.equal(response.headers.get('Referrer-Policy'), 'no-referrer')
    assert.match(response.headers.get('Cache-Control')!, /no-store/)
    assert.equal(await response.text(), '<!doctype html>')
  }
})
