import type { CallState, CallTicket, Env, Share } from '../shared'
import { Anam, AnamError, demoReply, TOKEN_SECONDS } from './anam.ts'
import type { AnamSession } from './anam'
import { error } from './auth.ts'
import { budgetSeconds, globalUsedSeconds, loadShare } from './store.ts'

interface Command {
  visitorRef: string
  demo: boolean
  shareId?: string
  requestId?: string
  sessionId?: string
  anamSessionId?: string
}

interface Session {
  id: string
  share_id: string
  visitor_ref: string
  demo: number
  status: 'reserved' | 'issued' | 'active' | 'stopping' | 'failed' | 'settled'
  client_label: string
  anam_session_id: string | null
  token_expires_at: number
  reserved_seconds: number
  deadline_at: number
  last_seen_at: number
  started_at: number | null
  settled_at: number | null
  missing_since: number | null
}

const HEARTBEAT_TIMEOUT = 30_000
const SECOND = 1000
const ok = () => Response.json({ ok: true })
const busy = () => error(409, 'CALL_BUSY', '分身正在和另一位朋友通话，请稍后再试。')
const unavailable = () => error(503, 'ANAM_UNAVAILABLE', '暂时无法连接数字人，请稍后再试。')
const closed = () => error(410, 'LINK_UNAVAILABLE', '这条链接已过期或停用。')
const ended = () => error(409, 'SESSION_ENDED', '本次通话已结束，请重新接听。')
const forbidden = () => error(403, 'SESSION_INVALID', '无法验证本次通话。')
const state = (seconds: number) =>
  Response.json({
    active: seconds > 0,
    remainingSeconds: Math.max(0, seconds),
  } satisfies CallState)
const allow = (s: Share | null): s is Share =>
  !!s && s.status === 'published' && (s.expiresAt == null || s.expiresAt > Date.now())

export function periodStart(env: Env, now = new Date()): number {
  const day = Number(env.PERIOD_START_DAY)
  const start = Number.isInteger(day) && day >= 1 && day <= 28 ? day : 1
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - Number(now.getUTCDate() < start), start)
}

/** One SQLite-backed instance per organization. D1 is the source of truth;
 * the durable alarm tracks its sole open reservation, even after eviction. */
export class SessionCoordinator implements DurableObject {
  private readonly storage: DurableObjectStorage
  private readonly env: Env
  private readonly provider: Anam
  private queue = Promise.resolve()

  constructor(ctx: DurableObjectState, env: Env) {
    this.storage = ctx.storage
    this.env = env
    this.provider = new Anam(env.ANAM_API_KEY)
  }

  // D1 calls and third-party HTTP requests yield control to other events.
  // Serialize those events without blocking the object's initialization gate.
  private async serial<T>(work: () => Promise<T>): Promise<T> {
    const previous = this.queue
    let release!: () => void
    this.queue = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      return await work()
    } finally {
      release()
    }
  }

  private pending() {
    return this.env.DB.prepare('SELECT * FROM sessions WHERE settled_at IS NULL LIMIT 1').first<Session>()
  }

  async fetch(request: Request): Promise<Response> {
    if (request.method !== 'POST') return error(405, 'METHOD', '请求方式不正确。')
    const cmd = (await request.json()) as Command
    const path = new URL(request.url).pathname
    return this.serial(async () => {
      if (path === '/revoke') {
        const row = await this.pending()
        if (row && row.share_id === cmd.shareId) await this.finish(row, 'revoked')
        return ok()
      }
      if (!cmd.visitorRef) return forbidden()
      if (path === '/start') return this.start(cmd)
      if (!cmd.sessionId) return forbidden()
      const row = await this.env.DB.prepare('SELECT * FROM sessions WHERE id = ? AND visitor_ref = ?')
        .bind(cmd.sessionId, cmd.visitorRef)
        .first<Session>()
      if (!row || Boolean(row.demo) !== cmd.demo) return forbidden()
      if (path === '/stop') {
        if (row.settled_at == null) await this.finish(row, 'hangup')
        return ok()
      }
      if (path !== '/bind' && path !== '/heartbeat') return error(404, 'NOT_FOUND', '接口不存在。')
      if (row.settled_at != null || row.status === 'stopping') return state(0)
      if (!allow(await loadShare(this.env, row.share_id)) || this.timedOut(row)) {
        await this.finish(row, 'expired')
        return state(0)
      }
      if (path === '/bind' && !row.demo) {
        const id = cmd.anamSessionId
        if (!id || !/^[\w-]{1,128}$/.test(id)) return forbidden()
        if (row.anam_session_id && id !== row.anam_session_id) return forbidden()
        if (!row.anam_session_id) {
          // Don't trust a browser to identify which provider session to stop.
          let remote: AnamSession
          try {
            remote = await this.provider.get(id)
          } catch {
            return unavailable()
          }
          if (remote.clientLabel !== row.client_label) return forbidden()
          if (!(await this.accept(row, remote))) return state(0)
        }
      }
      await this.env.DB.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ? AND settled_at IS NULL')
        .bind(Date.now(), row.id)
        .run()
      return state(Math.min(row.reserved_seconds, Math.ceil((row.deadline_at - Date.now()) / SECOND)))
    })
  }

  private demoTicket(share: Share, sessionId: string, maxSeconds: number) {
    return Response.json({
      sessionId,
      maxSeconds,
      demo: { opening: share.openingMessage, reply: demoReply(share) },
    } satisfies CallTicket)
  }

  private async start(cmd: Command) {
    const { shareId, visitorRef, requestId, demo } = cmd
    if (!shareId || !requestId) return forbidden()
    const share = await loadShare(this.env, shareId)
    if (!allow(share)) return closed()
    const db = this.env.DB
    const duplicate = await db
      .prepare('SELECT * FROM sessions WHERE share_id = ? AND visitor_ref = ? AND request_id = ?')
      .bind(shareId, visitorRef, requestId)
      .first<Session>()
    if (duplicate) {
      if (duplicate.settled_at != null || duplicate.status === 'stopping' || this.timedOut(duplicate))
        return ended()
      if (demo && duplicate.demo) {
        return this.demoTicket(share, duplicate.id, Math.ceil((duplicate.deadline_at - Date.now()) / SECOND))
      }
      // A lost token response cannot be replayed from D1 or safely reissued.
      return error(409, 'SESSION_PENDING', '接听请求已受理，请稍候。')
    }
    // Nothing else can have uncommitted usage once this global slot is free.
    if (await this.pending()) return busy()
    if (share.callsUsed >= share.maxCalls || share.totalSeconds - share.secondsUsed < 60) {
      return error(403, 'SHARE_EXHAUSTED', '这条链接的可用通话次数或时长已用完。')
    }
    const budget = budgetSeconds(this.env) - (await globalUsedSeconds(this.env, periodStart(this.env)))
    if (budget < 60) return error(403, 'BUDGET_EXHAUSTED', '本期通话时间已用完。')
    if (!demo) {
      if (!share.avatar.avatarId || !share.avatar.llmId || !share.avatar.voiceId) return unavailable()
      try {
        if (!(await this.provider.available())) return busy()
      } catch {
        return unavailable()
      }
    }
    const now = Date.now()
    const expires = share.expiresAt ?? Number.MAX_SAFE_INTEGER
    const maxSeconds = Math.floor(
      Math.min(
        180,
        budget,
        share.maxSecondsPerCall,
        share.totalSeconds - share.secondsUsed,
        (expires - now) / SECOND,
      ),
    )
    if (maxSeconds < 60) return closed()
    const id = crypto.randomUUID()
    const label = 'ha_' + crypto.randomUUID().replaceAll('-', '')
    const tokenUntil = now + (demo ? 0 : TOKEN_SECONDS * SECOND)
    const deadline = Math.min(expires, tokenUntil + maxSeconds * SECOND)

    // Arm before inserting. A crash must never strand a reservation forever.
    await this.storage.setAlarm(now + 10_000)
    const inserted = await db
      .prepare(
        `
      INSERT INTO sessions
        (id, share_id, visitor_ref, request_id, demo, client_label, status, reserved_seconds,
         created_at, token_expires_at, started_at, deadline_at, last_seen_at)
      SELECT ?, id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM shares
      WHERE id = ? AND status = 'published' AND (expires_at IS NULL OR expires_at > ?)
    `,
      )
      .bind(
        id,
        visitorRef,
        requestId,
        Number(demo),
        label,
        demo ? 'active' : 'reserved',
        maxSeconds,
        now,
        tokenUntil,
        demo ? now : null,
        deadline,
        now,
        share.id,
        now,
      )
      .run()
    if (!inserted.meta.changes) return closed()
    if (demo) return this.demoTicket(share, id, maxSeconds)

    let sessionToken: string
    try {
      sessionToken = await this.provider.issue(share, label, maxSeconds)
    } catch (err) {
      // Even if issuance timed out, no token reached a browser.
      await this.fail(id, 'token_failed')
      return err instanceof AnamError && err.status === 429 ? busy() : unavailable()
    }
    if (!allow(await loadShare(this.env, shareId))) {
      await this.fail(id, 'revoked')
      return closed()
    }
    const issued = Date.now()
    const until = issued + TOKEN_SECONDS * SECOND
    await db
      .prepare(
        `
      UPDATE sessions SET status = 'issued', token_expires_at = ?, deadline_at = ?, last_seen_at = ?
      WHERE id = ? AND status = 'reserved'
    `,
      )
      .bind(until, Math.min(expires, until + maxSeconds * SECOND), issued, id)
      .run()
    return Response.json({ sessionId: id, sessionToken, maxSeconds } satisfies CallTicket, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  }

  private timedOut(row: Session) {
    return row.deadline_at <= Date.now() || row.last_seen_at + HEARTBEAT_TIMEOUT <= Date.now()
  }

  private async fail(id: string, reason: string) {
    const now = Date.now()
    await this.env.DB.prepare(
      `
      UPDATE sessions SET status = 'failed', settled_at = ?, ended_at = ?, end_reason = ?
      WHERE id = ? AND settled_at IS NULL
    `,
    )
      .bind(now, now, reason, id)
      .run()
    await this.storage.deleteAlarm()
  }

  private async settle(row: Session, end: number, lengthMs: number, reason: string) {
    await this.env.DB.prepare(
      `
      UPDATE sessions SET status = 'settled', ended_at = ?, session_length_ms = ?, used_seconds = ?,
        settled_at = ?, end_reason = COALESCE(end_reason, ?)
      WHERE id = ? AND settled_at IS NULL
    `,
    )
      .bind(end, lengthMs, Math.ceil(lengthMs / SECOND), Date.now(), reason, row.id)
      .run()
    await this.storage.deleteAlarm()
  }

  // Only a confirmed label match can bind a session or trigger a remote stop.
  private async accept(row: Session, remote: AnamSession): Promise<boolean> {
    if (
      remote.clientLabel !== row.client_label ||
      (row.anam_session_id && remote.id !== row.anam_session_id)
    ) {
      throw new AnamError()
    }
    if (!row.anam_session_id) {
      const started = Date.parse(remote.startTime)
      const deadline = Math.min(row.deadline_at, started + row.reserved_seconds * SECOND)
      row.status = row.status === 'stopping' ? 'stopping' : 'active'
      await this.env.DB.prepare(
        `
        UPDATE sessions SET status = ?, anam_session_id = ?, started_at = ?, deadline_at = ?
        WHERE id = ? AND settled_at IS NULL
      `,
      )
        .bind(row.status, remote.id, started, deadline, row.id)
        .run()
      row.anam_session_id = remote.id
      row.started_at = started
      row.deadline_at = deadline
    }
    if (remote.endTime != null && remote.sessionLengthMs != null) {
      const status = remote.exitStatus ?? 'closed'
      if (
        !remote.sessionLengthMs &&
        ['FAILED_TO_START', 'FAILED_PENDING_TIMEOUT', 'CLOSED_NEVER_JOINED'].includes(status)
      ) {
        await this.fail(row.id, status)
      } else {
        await this.settle(row, Date.parse(remote.endTime), remote.sessionLengthMs, status)
      }
      return false
    }
    if (remote.endTime == null && (row.status === 'stopping' || this.timedOut(row))) {
      await this.provider.stop(remote.id)
      return false
    }
    return remote.endTime == null
  }

  private async reconcile(row: Session) {
    const remote = row.anam_session_id
      ? await this.provider.get(row.anam_session_id)
      : await this.provider.find(row.client_label)
    if (remote) {
      await this.accept(row, remote)
    } else if (Date.now() >= row.token_expires_at) {
      // Do not release on an HTTP error, on a single empty search, or while
      // a client can still start a session with an outstanding token.
      if (row.missing_since == null) {
        await this.env.DB.prepare('UPDATE sessions SET missing_since = ? WHERE id = ?')
          .bind(Date.now(), row.id)
          .run()
      } else if (Date.now() - row.missing_since >= 10_000) {
        await this.fail(row.id, 'never_started')
      }
    }
  }

  private async finish(row: Session, reason: string) {
    if (row.demo) {
      const end = Math.min(Date.now(), row.deadline_at, row.last_seen_at + HEARTBEAT_TIMEOUT)
      await this.settle(row, end, Math.max(1, end - row.started_at!), reason)
      return
    }
    await this.env.DB.prepare(
      `
      UPDATE sessions SET status = 'stopping', end_reason = COALESCE(end_reason, ?)
      WHERE id = ? AND settled_at IS NULL
    `,
    )
      .bind(reason, row.id)
      .run()
    row.status = 'stopping'
    await this.storage.setAlarm(Date.now() + 5000)
    try {
      await this.reconcile(row)
    } catch {
      /* Persistent alarm will retry. */
    }
  }

  async alarm() {
    await this.serial(async () => {
      // Schedule recovery first, including D1/API failures in this invocation.
      await this.storage.setAlarm(Date.now() + 30_000)
      const row = await this.pending()
      if (!row) return this.storage.deleteAlarm()
      if (row.status === 'reserved') return this.fail(row.id, 'issue_interrupted')
      if (row.status !== 'stopping') {
        if (!allow(await loadShare(this.env, row.share_id))) return this.finish(row, 'revoked')
        if (this.timedOut(row)) return this.finish(row, 'timeout')
      }
      const next =
        row.status === 'stopping'
          ? 10_000
          : Math.min(10_000, row.deadline_at - Date.now(), row.last_seen_at + HEARTBEAT_TIMEOUT - Date.now())
      await this.storage.setAlarm(Date.now() + Math.max(1000, next))
      if (!row.demo) {
        try {
          await this.reconcile(row)
        } catch {
          await this.storage.setAlarm(Date.now() + 20_000)
        }
      }
    })
  }
}
