import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, Copy, ExternalLink, Phone, PhoneOff, Play, Square, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { Cover, Share } from '../shared'
import { silence, speak } from './api'

export function Logo() {
  return (
    <span className="logo">
      <img src="/mark.svg" width="36" height="36" alt="" />
      Hey Avatar
    </span>
  )
}

export function Portrait({ cover, name }: { cover: Cover; name: string }) {
  return cover === 'mira' ? (
    <img className="portrait" alt="" src="/mira.png" />
  ) : (
    <span className={'portrait art ' + cover} aria-hidden>
      {Array.from(name.trim())[0] || '嗨'}
    </span>
  )
}

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="modal-inside">
        <div className="row between">
          <h2>{title}</h2>
          <button type="button" className="icon" aria-label="关闭" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export const shareUrl = (s: Share) => location.origin + '/s/' + s.code

export function ShareResult({ share, demo, close }: { share: Share; demo: boolean; close: () => void }) {
  const link = shareUrl(share)
  const [copyState, setCopyState] = useState('')
  const input = useRef<HTMLInputElement>(null)
  async function copy() {
    try {
      await navigator.clipboard.writeText(link)
      setCopyState('已复制')
    } catch {
      input.current?.select()
      setCopyState('请手动复制')
    }
  }
  return (
    <Modal title="分享链接已生成" close={close}>
      <p className="sub">
        {share.title} · {share.maxCalls} 次通话 · {share.validForDays} 天内有效
      </p>
      <div className="qr">
        <QRCodeSVG value={link} size={144} marginSize={2} />
      </div>
      <div className="row copy">
        <input ref={input} readOnly value={link} onFocus={(e) => e.target.select()} aria-label="分享链接" />
        <button className="primary" onClick={copy}>
          {copyState === '已复制' ? <Check /> : <Copy />}
          {copyState || '复制链接'}
        </button>
      </div>
      <p className="note">
        {demo || ['localhost', '127.0.0.1'].includes(location.hostname)
          ? '本机预览链接，仅在这台电脑上可用。部署到云端后才能发给朋友。'
          : '持有链接的人都能接听。仅发给信任的人，转发后将共用通话次数。'}
      </p>
      <a className="secondary wide" href={link} target="_blank" rel="noreferrer">
        <ExternalLink />
        打开接收页
      </a>
    </Modal>
  )
}

export function RingControls({ answer, reject }: { answer: () => void; reject: () => void }) {
  return (
    <div className="ring-controls">
      <button type="button" onClick={reject}>
        <span className="red">
          <PhoneOff fill="white" />
        </span>
        挂断
      </button>
      <button type="button" onClick={answer}>
        <span className="green">
          <Phone fill="white" />
        </span>
        接听
      </button>
    </div>
  )
}

export function RingInfo({ name, title }: { name: string; title: string }) {
  return (
    <div className="ring-info">
      <strong>{name}</strong>
      <p>{title || '邀请你视频通话'}</p>
    </div>
  )
}
export function Waves() {
  return (
    <div className="wave" aria-hidden>
      {[9, 17, 28, 14, 22, 31, 18, 10, 25, 15, 7].map((v, i) => (
        <i key={i} style={{ height: v, animationDelay: i * -0.19 + 's' }} />
      ))}
    </div>
  )
}

export function Preview({
  name,
  cover,
  title,
  opening,
}: {
  name: string
  cover: Cover
  title: string
  opening: string
}) {
  const [playing, setPlaying] = useState(false)
  const [ended, setEnded] = useState(false)
  function stop() {
    silence()
    setPlaying(false)
  }
  function play() {
    setPlaying(true)
    setEnded(false)
    if (opening) speak(opening)
  }
  useEffect(() => {
    stop()
    setEnded(false)
    return silence
  }, [name, title, cover, opening])
  return (
    <div className="device">
      <div className="screen">
        <Portrait name={name} cover={cover} />
        <div className="shade" />
        <div className="phone-header">
          <span className="ai-badge">AI 分身</span>
          <Waves />
        </div>
        {playing ? (
          <div className="rehearsal">
            <div className="bubble">{opening || '填写开场白后可在这里试听。'}</div>
            <button type="button" onClick={stop}>
              <Square fill="white" />
              结束预览
            </button>
          </div>
        ) : ended ? (
          <div className="rehearsal">
            <strong>通话已结束</strong>
            <button type="button" onClick={() => setEnded(false)}>
              返回来电页
            </button>
          </div>
        ) : (
          <>
            <RingInfo name={name} title={title} />
            <RingControls answer={play} reject={() => setEnded(true)} />
          </>
        )}
      </div>
      <button className="preview-play" type="button" onClick={playing ? stop : play}>
        {playing ? <Square /> : <Play fill="currentColor" />}
        {playing ? '结束预览' : '试听开场白'}
      </button>
    </div>
  )
}
