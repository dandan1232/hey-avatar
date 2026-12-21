import type { Avatar, AvatarInput, Env, Share, ShareInput, Studio } from '../shared'

interface ShareRow {
  id: string
  code: string
  snapshot: string
  avatar_version_id: string
  profile: string
  status: 'draft' | 'published' | 'revoked'
  expires_at: number | null
  created_at: number
  calls: number
  seconds: number
}

// Use the same settled-call ledger on both the public admission path and studio.
const selectShare = `
  SELECT s.*, a.profile,
    (SELECT COUNT(*) FROM sessions c WHERE c.share_id=s.id AND c.status='settled') AS calls,
    (SELECT COALESCE(SUM(used_seconds),0) FROM sessions c WHERE c.share_id=s.id AND c.status='settled') AS seconds
  FROM shares s JOIN avatar_versions a ON a.id=s.avatar_version_id
  WHERE s.status != 'deleted'`

function toShare(row: ShareRow): Share {
  const status = row.status === 'published' && (row.expires_at ?? 0) <= Date.now() ? 'expired' : row.status
  return {
    ...(JSON.parse(row.snapshot) as ShareInput),
    id: row.id,
    code: row.code,
    avatar: { ...(JSON.parse(row.profile) as AvatarInput), id: row.avatar_version_id },
    avatarVersionId: row.avatar_version_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    status,
    callsUsed: row.calls,
    secondsUsed: row.seconds,
  }
}

export async function loadShare(env: Env, id: string): Promise<Share | null> {
  const row = await env.DB.prepare(selectShare + ' AND s.id=?')
    .bind(id)
    .first<ShareRow>()
  return row && toShare(row)
}

export async function byCode(env: Env, code: string): Promise<Share | null> {
  const row = await env.DB.prepare(selectShare + ' AND s.code=?')
    .bind(code)
    .first<ShareRow>()
  return row && toShare(row)
}

export function budgetSeconds(env: Env) {
  const budget = Number(env.BUDGET_SECONDS ?? 1500)
  return Number.isSafeInteger(budget) && budget >= 0 ? budget : 0
}

export async function globalUsedSeconds(env: Env, fromMs: number) {
  const result = await env.DB.prepare(
    `
    SELECT COALESCE(SUM(used_seconds),0) AS seconds FROM sessions
    WHERE status='settled' AND started_at>=?`,
  )
    .bind(fromMs)
    .first<{ seconds: number }>()
  return result?.seconds ?? 0
}

export async function loadStudio(env: Env, fromMs: number): Promise<Studio> {
  const [avatars, shares, usedSeconds] = await Promise.all([
    env.DB.prepare('SELECT id, profile FROM avatar_versions ORDER BY created_at DESC').all<{
      id: string
      profile: string
    }>(),
    env.DB.prepare(selectShare + ' ORDER BY s.created_at DESC').all<ShareRow>(),
    globalUsedSeconds(env, fromMs),
  ])
  return {
    avatars: avatars.results.map((a) => ({ ...(JSON.parse(a.profile) as AvatarInput), id: a.id })),
    shares: shares.results.map(toShare),
    usedSeconds,
    budgetSeconds: budgetSeconds(env),
  }
}

export async function addAvatar(env: Env, avatar: AvatarInput): Promise<Avatar> {
  const id = crypto.randomUUID()
  await env.DB.prepare('INSERT INTO avatar_versions(id, profile, created_at) VALUES (?, ?, ?)')
    .bind(id, JSON.stringify(avatar), Date.now())
    .run()
  return { ...avatar, id }
}

function shareCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '')
}

export async function createDraft(env: Env, requestId: string, input: ShareInput) {
  const snapshot = JSON.stringify(input)
  // Persist a single result even if a client repeats its request before receiving a response.
  await env.DB.prepare(
    `
    INSERT INTO shares (id, request_id, avatar_version_id, code, snapshot, status, created_at)
    SELECT ?, ?, id, ?, ?, 'draft', ? FROM avatar_versions WHERE id=?
    ON CONFLICT(request_id) DO NOTHING`,
  )
    .bind(crypto.randomUUID(), requestId, shareCode(), snapshot, Date.now(), input.avatarVersionId)
    .run()
  const existing = await env.DB.prepare('SELECT id, snapshot FROM shares WHERE request_id=?')
    .bind(requestId)
    .first<{ id: string; snapshot: string | null }>()
  if (!existing) return null
  if (existing.snapshot !== snapshot) return 'conflict'
  return loadShare(env, existing.id)
}

export async function publish(env: Env, share: Share) {
  const expiresAt = Date.now() + share.validForDays * 86_400_000
  await env.DB.prepare("UPDATE shares SET status='published', expires_at=? WHERE id=? AND status='draft'")
    .bind(expiresAt, share.id)
    .run()
  return loadShare(env, share.id)
}

export async function disableShare(env: Env, id: string, erase: boolean) {
  const sql = erase
    ? "UPDATE shares SET status='deleted', revoked_at=COALESCE(revoked_at,?), code=NULL, snapshot=NULL, avatar_version_id=NULL WHERE id=?"
    : "UPDATE shares SET status='revoked', revoked_at=COALESCE(revoked_at,?) WHERE id=? AND status!='deleted'"
  await env.DB.prepare(sql).bind(Date.now(), id).run()
}
