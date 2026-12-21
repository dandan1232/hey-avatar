export type Cover = 'mira' | 'sunset' | 'ocean' | 'forest'
export interface AvatarInput {
  name: string
  cover: Cover
  persona: string
  avatarId: string
  voiceId: string
  llmId: string
}
export interface Avatar extends AvatarInput {
  id: string
}
export interface ShareInput {
  avatarVersionId: string
  title: string
  recipientName: string
  openingMessage: string
  facts: string
  goal: string
  maxCalls: number
  maxSecondsPerCall: number
  totalSeconds: number
  validForDays: number
}
export interface Share extends ShareInput {
  id: string
  code: string
  avatar: Avatar
  status: 'draft' | 'published' | 'revoked' | 'expired'
  createdAt: number
  expiresAt: number | null
  callsUsed: number
  secondsUsed: number
}
export interface Studio {
  avatars: Avatar[]
  shares: Share[]
  usedSeconds: number
  budgetSeconds: number
}
export interface Boot {
  demo: boolean
  configured: boolean
  authenticated: boolean
}
export interface PublicShare {
  title: string
  displayName: string
  cover: Cover
  maxSecondsPerCall: number
  canCall: boolean
  demo: boolean
}
export interface CallTicket {
  sessionId: string
  maxSeconds: number
  sessionToken?: string
  demo?: { opening: string; reply: string }
}
export interface CallState {
  active: boolean
  remainingSeconds: number
}
export interface CallRecord {
  startedAt: number
  usedSeconds: number
}
export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  SESSION_COORDINATOR: DurableObjectNamespace
  ANAM_API_KEY?: string
  SESSION_SECRET?: string
  ADMIN_PASSWORD?: string
  DEMO_MODE?: string
  APP_ORIGIN?: string
  BUDGET_SECONDS?: string
  PERIOD_START_DAY?: string
}
