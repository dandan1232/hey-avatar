import { useCallback, useEffect, useRef, useState } from 'react'
import { Mic, MicOff, PhoneOff, Volume2, Phone, RefreshCw } from 'lucide-react'
import type { CallState, CallTicket, PublicShare } from '../shared'
import { api, ApiError, clock, messageOf, silence, speak } from './api'
import { Logo, Portrait, RingControls, RingInfo, Waves } from './ui'

type Stage = 'ringing' | 'connecting' | 'connected' | 'ended' | 'error'
type Call = {
  ticket?: CallTicket
  mic?: MediaStream
  stopVideo?: () => Promise<void>
  mute?: (muted: boolean) => void
  expires: number
  watchdog?: number
  timer?: number
  heartbeat?: number
  isLive?: boolean
}

export default function Recipient({ code }: { code: string }) {
  const path = '/public/shares/' + encodeURIComponent(code)
  const [info, setInfo] = useState<PublicShare>()
  const [stage, setStage] = useState<Stage>('ringing')
  const [err, setErr] = useState('')
  const [retry, setRetry] = useState(false)
  const [line, setLine] = useState('')
  const [muted, setMuted] = useState(false)
  const [left, setLeft] = useState(0)
  const [blocked, setBlocked] = useState(false)
  const active = useRef<Call | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const current = (call: Call) => active.current === call

  const finish = useCallback((reason = '', again = true) => {
    const call = active.current
    active.current = null
    if (call) {
      clearTimeout(call.watchdog)
      clearInterval(call.timer)
      clearInterval(call.heartbeat)
      silence()
      call.mic?.getTracks().forEach((t) => t.stop())
      void call.stopVideo?.().catch(() => {})
      if (video.current) video.current.srcObject = null
      if (call.ticket) void api('/sessions/' + call.ticket.sessionId + '/stop', {}).catch(() => {})
    }
    setBlocked(false)
    setRetry(again)
    setErr(reason)
    setStage(reason ? 'error' : 'ended')
  }, [])

  useEffect(() => {
    let valid = true
    api<PublicShare>(path)
      .then((data) => {
        if (!valid) return
        setInfo(data)
        if (!data.canCall) finish('这条链接暂时没有可用的通话次数或时长。', false)
      })
      .catch((e) => {
        if (valid) finish(messageOf(e), e.status !== 410 && e.status !== 404)
      })
    const leave = () => {
      if (active.current) finish()
    }
    window.addEventListener('pagehide', leave)
    return () => {
      valid = false
      window.removeEventListener('pagehide', leave)
      leave()
    }
  }, [finish, path])

  function countDown(call: Call, seconds: number) {
    call.expires = Date.now() + seconds * 1000
    setLeft(seconds)
    if (call.timer) return
    call.timer = window.setInterval(() => {
      const n = Math.ceil((call.expires - Date.now()) / 1000)
      if (n <= 0) finish()
      else setLeft(n)
    }, 500)
  }

  async function answer() {
    if (!info || active.current) return
    const call: Call = { expires: 0 }
    active.current = call
    setStage('connecting')
    setMuted(false)
    setLine('')
    call.watchdog = window.setTimeout(() => {
      if (current(call)) finish('连接超时，请检查网络后重试。')
    }, 35000)

    try {
      if (!info.demo) {
        if (!navigator.mediaDevices?.getUserMedia) {
          finish('当前浏览器无法开启麦克风。请用系统浏览器打开 HTTPS 链接。')
          return
        }
        if (!window.RTCPeerConnection || !video.current?.requestVideoFrameCallback) {
          finish('当前浏览器不支持这通视频电话，请使用新版 Chrome 或 Safari 打开。')
          return
        }
        call.mic = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
        if (!current(call)) {
          call.mic.getTracks().forEach((t) => t.stop())
          return
        }
      }
      const ticket = await api<CallTicket>(path + '/sessions', { requestId: crypto.randomUUID() })
      const sessionPath = '/sessions/' + ticket.sessionId
      if (!current(call)) {
        void api(sessionPath + '/stop', {}).catch(() => {})
        return
      }
      call.ticket = ticket
      let lastContact = Date.now()
      const sync = async (anamSessionId?: string) => {
        try {
          const state = await api<CallState>(
            sessionPath + (anamSessionId ? '/bind' : '/heartbeat'),
            anamSessionId ? { anamSessionId } : {},
          )
          if (!current(call)) return
          lastContact = Date.now()
          if (!state.active) finish()
          else if (call.isLive) countDown(call, state.remainingSeconds)
        } catch (e) {
          if (
            current(call) &&
            (Date.now() - lastContact > 24000 || (e instanceof ApiError && e.status === 403))
          ) {
            finish('通话连接已中断，请重新打开链接。')
          }
        }
      }
      call.heartbeat = window.setInterval(() => void sync(), 10000)
      function ready() {
        if (!current(call) || call.isLive) return
        clearTimeout(call.watchdog)
        call.isLive = true
        countDown(call, ticket.maxSeconds)
        setStage('connected')
      }
      if (ticket.demo) {
        ready()
        setLine(ticket.demo.opening)
        speak(ticket.demo.opening)
        return
      }
      if (!ticket.sessionToken) throw new Error()
      const { createClient, AnamEvent } = await import('@anam-ai/js-sdk')
      if (!current(call)) return
      const client = createClient(ticket.sessionToken, {
        api: { retry: { maxAttempts: 1 } },
        metrics: { disableClientMetrics: true },
      })
      const bind = (id: string) => {
        if (current(call)) void sync(id)
      }
      const closed = () => {
        if (current(call)) finish(call.isLive ? '' : '通话未能建立，请稍后重试。')
      }
      client.addListener(AnamEvent.SESSION_READY, bind)
      client.addListener(AnamEvent.VIDEO_PLAY_STARTED, ready)
      client.addListener(AnamEvent.CONNECTION_CLOSED, closed)
      call.stopVideo = async () => {
        client.removeListener(AnamEvent.SESSION_READY, bind)
        client.removeListener(AnamEvent.VIDEO_PLAY_STARTED, ready)
        client.removeListener(AnamEvent.CONNECTION_CLOSED, closed)
        await client.stopStreaming()
      }
      call.mute = (value) => {
        if (value) client.muteInputAudio()
        else client.unmuteInputAudio()
        call.mic?.getAudioTracks().forEach((track) => {
          track.enabled = !value
        })
      }
      await client.streamToVideoElement('avatar-video', call.mic)
      if (!current(call)) {
        await client.stopStreaming()
        return
      }
    } catch (e) {
      if (!current(call)) return
      const msg =
        e instanceof DOMException && ['NotAllowedError', 'NotFoundError', 'NotReadableError'].includes(e.name)
          ? '无法使用麦克风。请确认设备可用且已允许浏览器访问。'
          : e instanceof ApiError
            ? e.message
            : '无法建立视频通话，请使用系统浏览器重试。'
      finish(msg, !(e instanceof ApiError && [403, 404, 410].includes(e.status)))
    }
  }

  if (!info)
    return (
      <div className="center">
        <Logo />
        {err ? (
          <>
            <p>{err}</p>
            {retry && (
              <button className="secondary" onClick={() => location.reload()}>
                重试
              </button>
            )}
          </>
        ) : (
          <div className="loader" />
        )}
      </div>
    )
  const connected = stage === 'connected'
  const demo = active.current?.ticket?.demo
  return (
    <main className="recipient">
      <section className={'screen ' + stage}>
        <Portrait cover={info.cover} name={info.displayName} />
        <video
          id="avatar-video"
          autoPlay
          playsInline
          ref={video}
          className={connected && !info.demo ? 'visible' : ''}
          onLoadedMetadata={(e) => {
            // The SDK attaches srcObject after streamToVideoElement resolves.
            const call = active.current
            const el = e.currentTarget
            if (call && el.srcObject)
              void el.play().catch(() => {
                if (current(call)) setBlocked(true)
              })
          }}
          onPlaying={(e) => setBlocked(e.currentTarget.muted)}
        />
        <div className="shade" />
        <div className="phone-header">
          <span className="ai-badge">AI 分身{info.demo ? ' · 本机演示' : ''}</span>
          {connected ? <b>剩余 {clock(left)}</b> : <Waves />}
        </div>
        {stage === 'ringing' ? (
          <>
            <RingInfo name={info.displayName} title={info.title} />
            <div className="call-note">
              {info.demo
                ? '模拟接听 · 静态封面与示例回应，不使用麦克风'
                : '接听将开启麦克风，由 Anam 云端处理语音。请勿透露敏感信息。'}
              <br />
              本次最长 {info.maxSecondsPerCall} 秒
            </div>
            <RingControls answer={answer} reject={() => finish()} />
          </>
        ) : connected || stage === 'connecting' ? (
          <>
            <div className="call-status" aria-live="polite">
              {!connected ? (
                <>
                  <div className="loader" />
                  正在连接…
                </>
              ) : (
                demo && (
                  <>
                    <div className="bubble">{line}</div>
                    <button
                      onClick={() => {
                        setLine(demo.reply)
                        speak(demo.reply)
                      }}
                    >
                      播放示例回应
                    </button>
                  </>
                )
              )}
              {blocked && (
                <button
                  onClick={async () => {
                    if (video.current) {
                      video.current.muted = false
                      await video.current
                        .play()
                        .then(() => setBlocked(false))
                        .catch(() => {})
                    }
                  }}
                >
                  <Volume2 />
                  点击播放声音
                </button>
              )}
            </div>
            <div className="ring-controls active-controls">
              {connected &&
                (demo ? (
                  <button onClick={() => speak(line)}>
                    <span>
                      <Volume2 />
                    </span>
                    重听
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      active.current?.mute?.(!muted)
                      setMuted(!muted)
                    }}
                  >
                    <span>{muted ? <MicOff /> : <Mic />}</span>
                    {muted ? '取消静音' : '静音'}
                  </button>
                ))}
              <button onClick={() => finish()}>
                <span className="red">
                  <PhoneOff />
                </span>
                挂断
              </button>
            </div>
          </>
        ) : (
          <div className="end-call">
            <strong>{stage === 'error' ? '暂时无法接听' : '通话已结束'}</strong>
            <p>{err || '谢谢你来见我。'}</p>
            {retry && (
              <button onClick={() => location.reload()}>
                {err ? <RefreshCw /> : <Phone />}
                {err ? '重新尝试' : '返回来电页'}
              </button>
            )}
          </div>
        )}
      </section>
    </main>
  )
}
