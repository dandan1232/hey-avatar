export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message)
  }
}

export async function api<T>(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
    keepalive: path.endsWith('/stop'),
  }).catch(() => {
    throw new ApiError('暂时无法连接服务，请检查网络后重试。', 'NETWORK', 0)
  })
  const data = (await response.json().catch(() => null)) as { error: string; message: string } | null
  if (!response.ok || !data) {
    if (response.status === 401 && !location.pathname.startsWith('/s/')) {
      window.dispatchEvent(new Event('authrequired'))
    }
    throw new ApiError(data?.message || '操作未完成，请稍后重试。', data?.error || 'UNKNOWN', response.status)
  }
  return data as T
}

export const messageOf = (e: unknown) => (e instanceof ApiError ? e.message : '操作未完成，请稍后重试。')
export const clock = (n: number) => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
export function speak(text: string) {
  if (!('speechSynthesis' in window)) return
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'zh-CN'
  const voice = speechSynthesis
    .getVoices()
    .find((v) => v.localService && v.lang.toLowerCase().startsWith('zh'))
  if (voice) utterance.voice = voice
  window.speechSynthesis.speak(utterance)
}
export function silence() {
  window.speechSynthesis?.cancel()
}
