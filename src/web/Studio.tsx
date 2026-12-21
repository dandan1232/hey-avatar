import { useCallback, useEffect, useRef, useState } from 'react'
import {
  UserRound,
  Plus,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  ExternalLink,
  FlaskConical,
  CircleHelp,
  Link2,
  Settings2,
  Sparkles,
  Video,
  X,
  Copy,
  FolderHeart,
  LockKeyhole,
  PencilLine,
  Radio,
  LogOut,
  Trash2,
  Ban,
  Check,
  CircleUserRound,
  WandSparkles,
  Inbox,
  Save,
} from 'lucide-react'
import type { Avatar, AvatarInput, CallRecord, Share, ShareInput, Studio } from '../shared'
import { api, messageOf, clock } from './api'
import { Logo, Modal, Portrait, Preview, ShareResult } from './ui'

const sample: Avatar = {
  id: 'example',
  name: '小悠',
  cover: 'mira',
  persona: '温柔、自然，像老朋友聊家常，偶尔开一个轻松的玩笑。',
  avatarId: '',
  voiceId: '',
  llmId: '',
}
const examples = [
  {
    title: '一份生日惊喜',
    recipientName: '小满',
    openingMessage: '小满，生日快乐！还记得我们在云南一起等日出的那个早上吗？今天，我也想把那份温暖送给你。',
    facts: '我们大学时认识，一起去过云南看日出。那天山上很冷。',
    goal: '聊聊旅行回忆，问问对方今年的生日愿望。',
  },
  {
    title: '好久不见',
    recipientName: '阿远',
    openingMessage: '阿远，好久不见！今天听到我们以前常听的那首歌，突然很想知道你最近过得怎么样。',
    facts: '我们是高中同桌，经常一起听音乐。',
    goal: '问问对方最近在听什么音乐。',
  },
  {
    title: '认识一下我',
    recipientName: '',
    openingMessage: '嗨，很高兴认识你！我是一个喜欢摄影和旅行的数字分身，想听听我最近的创作吗？',
    facts: '喜欢摄影，最近在做一个关于城市清晨的摄影项目。',
    goal: '聊聊创作灵感。',
  },
]
const blank = { title: '', recipientName: '', openingMessage: '', facts: '', goal: '' }
const limits = { maxCalls: 2, maxSecondsPerCall: 90, totalSeconds: 150, validForDays: 7 }
const nav = [
  { label: '创建分享', Icon: PencilLine },
  { label: '我的分享', Icon: Link2 },
  { label: '我的分身', Icon: CircleUserRound },
]
const date = (ms: number) =>
  new Date(ms).toLocaleDateString('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
type Content = typeof blank
const contentOf = (s: Content): Content => ({
  title: s.title,
  recipientName: s.recipientName,
  openingMessage: s.openingMessage,
  facts: s.facts,
  goal: s.goal,
})
const coverNames = { mira: '小悠', sunset: '暮光', forest: '松林', ocean: '海蓝' }

function CallHistory({ shareId }: { shareId: string }) {
  const [calls, setCalls] = useState<CallRecord[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    let current = true
    api<CallRecord[]>('/shares/' + shareId + '/calls')
      .then((value) => {
        if (current) setCalls(value)
      })
      .catch((e) => {
        if (current) setError(messageOf(e))
      })
    return () => {
      current = false
    }
  }, [shareId])
  return (
    <section className="history">
      <strong>已结束的通话</strong>
      {!calls ? (
        <p>{error || '正在读取…'}</p>
      ) : !calls.length ? (
        <p>还没有已结算的通话。</p>
      ) : (
        calls.map((call) => (
          <div key={call.startedAt} className="row between">
            <time dateTime={new Date(call.startedAt).toISOString()}>
              {new Date(call.startedAt).toLocaleString('zh-CN')}
            </time>
            <span>{call.usedSeconds} 秒</span>
          </div>
        ))
      )}
    </section>
  )
}

function AvatarForm({
  demo,
  initial,
  close,
  save,
}: {
  demo: boolean
  initial?: Avatar
  close: () => void
  save: (a: Avatar) => void
}) {
  const [value, setValue] = useState<AvatarInput>(
    initial || { ...sample, name: '', persona: '', cover: 'ocean' },
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return (
    <Modal title={initial ? '另存分身版本' : '新建分身'} close={close}>
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError('')
          const { name, cover, persona, avatarId, voiceId, llmId } = value
          try {
            save(await api<Avatar>('/avatars', { name, cover, persona, avatarId, voiceId, llmId }))
          } catch (e) {
            setError(messageOf(e))
          } finally {
            setBusy(false)
          }
        }}
      >
        <label>
          分身名称
          <input
            maxLength={24}
            required
            placeholder="例如 小悠"
            value={value.name}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
          />
        </label>
        <div>
          <strong>来电封面</strong>
          <div className="covers">
            {(Object.keys(coverNames) as Avatar['cover'][]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setValue({ ...value, cover: c })}
                title={coverNames[c]}
                aria-label={coverNames[c]}
                aria-pressed={value.cover === c}
              >
                <Portrait name={value.name} cover={c} />
                {c === value.cover && <Check />}
              </button>
            ))}
          </div>
        </div>
        <label>
          性格与表达方式
          <textarea
            rows={3}
            maxLength={1000}
            value={value.persona}
            onChange={(e) => setValue({ ...value, persona: e.target.value })}
            placeholder="喜欢轻松地聊天，每次说一两句…"
          />
        </label>
        {demo ? (
          <p className="note">
            演示模式使用静态封面和浏览器朗读。真实通话时，在这里绑定 Anam 形象、声音和模型。
          </p>
        ) : (
          <>
            <p className="sub">
              在{' '}
              <a href="https://lab.anam.ai/" target="_blank" rel="noreferrer">
                Anam Lab <ExternalLink />
              </a>{' '}
              准备已获授权的形象、中文声音和内置模型，填入对应 ID。封面仅用于接听前。
            </p>
            {(['avatarId', 'voiceId', 'llmId'] as const).map((key, i) => (
              <label key={key}>
                {['形象 ID', '音色 ID', '模型 ID'][i]}
                <input
                  required
                  maxLength={128}
                  value={value[key]}
                  onChange={(e) => setValue({ ...value, [key]: e.target.value.trim() })}
                  placeholder={key}
                />
              </label>
            ))}
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy || !value.name.trim()} className="primary">
          保存并使用
        </button>
      </form>
    </Modal>
  )
}

export default function StudioPage({ demo, logout }: { demo: boolean; logout: () => void }) {
  const [page, setPage] = useState(0)
  const [data, setData] = useState<Studio>()
  const [selected, setSelected] = useState('')
  const [value, setValue] = useState<Content>(demo ? examples[0] : blank)
  const [config, setConfig] = useState(limits)
  const [modal, setModal] = useState<
    'help' | 'avatar' | 'pick' | 'templates' | 'context' | 'limits' | 'preview' | null
  >(null)
  const [initial, setInitial] = useState<Avatar>()
  const [published, setPublished] = useState<Share>()
  const [confirm, setConfirm] = useState<{ s: Share; action: 'delete' | 'revoke' }>()
  const [details, setDetails] = useState<Share>()
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const previous = useRef<{ key: string; requestId: string } | null>(null)
  const revision = useRef(0)
  const reload = useCallback(async () => {
    const request = ++revision.current
    try {
      const updated = await api<Studio>('/studio')
      if (request === revision.current) {
        setData(updated)
        setError('')
      }
    } catch (e) {
      if (request === revision.current) setError(messageOf(e))
    }
  }, [])
  useEffect(() => {
    void reload()
    window.addEventListener('focus', reload)
    return () => window.removeEventListener('focus', reload)
  }, [reload])
  useEffect(() => {
    if (status) {
      const t = setTimeout(() => setStatus(''), 3000)
      return () => clearTimeout(t)
    }
  }, [status])
  const avatars = data?.avatars.length ? data.avatars : demo ? [sample] : []
  const current = avatars.find((a) => a.id === selected) || avatars[0]
  function go(p: number) {
    setPage(p)
    setModal(null)
    setError('')
    window.scrollTo(0, 0)
    void reload()
  }
  function add(initial?: Avatar) {
    setInitial(initial)
    setModal('avatar')
  }
  function choose(a: Avatar) {
    setData((prev) =>
      prev && a.id !== sample.id && !prev.avatars.some((item) => item.id === a.id)
        ? { ...prev, avatars: [a, ...prev.avatars] }
        : prev,
    )
    setSelected(a.id)
    go(0)
  }
  function reuse(s: Share) {
    setSelected(s.avatarVersionId)
    setValue(contentOf(s))
    const { maxCalls, maxSecondsPerCall, totalSeconds, validForDays } = s
    setConfig({ maxCalls, maxSecondsPerCall, totalSeconds, validForDays })
    previous.current = null
    setDetails(undefined)
    go(0)
  }
  async function task(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await work()
      await reload()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  async function publish(s: Share) {
    const result = await api<Share>('/shares/' + s.id + '/publish', {})
    setPublished(result)
    previous.current = null
  }
  function submit(live: boolean) {
    if (!current) {
      add()
      return
    }
    void task(async () => {
      let avatar = current
      if (avatar.id === sample.id) {
        const { id, ...input } = sample
        avatar = await api<Avatar>('/avatars', input)
        setSelected(avatar.id)
        setData((prev) => prev && { ...prev, avatars: [avatar] })
      }
      const input: ShareInput = { ...value, ...config, avatarVersionId: avatar.id }
      const key = JSON.stringify(input)
      if (previous.current?.key !== key) previous.current = { key, requestId: crypto.randomUUID() }
      const s = await api<Share>('/shares', { ...input, requestId: previous.current.requestId })
      if (live) await publish(s)
      else {
        setPage(1)
        setStatus('草稿已保存')
      }
    })
  }
  const preview = (
    <Preview
      name={current?.name || '你的分身'}
      cover={current?.cover || 'ocean'}
      title={value.title}
      opening={value.openingMessage}
    />
  )
  const close = () => setModal(null)
  return (
    <>
      <header className="header">
        <div className="header-inner">
          <button type="button" onClick={() => go(0)}>
            <Logo />
          </button>
          <nav>
            {nav.map(({ Icon, label }, i) => (
              <button key={label} aria-current={i === page ? 'page' : undefined} onClick={() => go(i)}>
                <Icon />
                {label}
              </button>
            ))}
          </nav>
          <div className="row account">
            <button className="mode" onClick={() => setModal('help')}>
              {demo ? <FlaskConical /> : <Radio />}
              {demo ? '演示模式' : 'Anam AI'}
            </button>
            <button className="icon" aria-label="使用帮助" onClick={() => setModal('help')}>
              <CircleHelp />
            </button>
            {!demo && (
              <button
                className="icon"
                aria-label="退出登录"
                onClick={() =>
                  void task(async () => {
                    await api('/logout', {})
                    logout()
                  })
                }
              >
                <LogOut />
              </button>
            )}
          </div>
        </div>
      </header>
      <main>
        {error && (
          <p role="alert" className="error">
            {error} <button onClick={reload}>重新加载</button>
          </p>
        )}
        {!data ? (
          !error && <div className="loader" />
        ) : page === 0 ? (
          <div className="workspace">
            <form
              className="panel composer"
              onSubmit={(e) => {
                e.preventDefault()
                submit(true)
              }}
            >
              <div className="row between intro">
                <h1>创建分享</h1>
                <button type="button" className="text-action" onClick={() => setModal('templates')}>
                  <Sparkles />
                  使用模板
                  <ChevronDown />
                </button>
              </div>
              <div className="group">
                <span className="caption">选择分身</span>
                <div className="row picker">
                  <button
                    type="button"
                    className="selector"
                    onClick={() => (current ? setModal('pick') : add())}
                  >
                    {current ? <Portrait name={current.name} cover={current.cover} /> : <UserRound />}
                    <span>{current?.name || '先绑定一个分身'}</span>
                    <ChevronDown />
                  </button>
                  <button type="button" className="secondary" onClick={() => add()}>
                    <Plus />
                    新建分身
                  </button>
                </div>
              </div>
              <div className="pair">
                <label>
                  分享标题
                  <input
                    maxLength={40}
                    required
                    value={value.title}
                    placeholder="给这通电话取个名字"
                    onChange={(e) => setValue({ ...value, title: e.target.value })}
                  />
                </label>
                <label>
                  接收人 <small>选填</small>
                  <input
                    maxLength={24}
                    value={value.recipientName}
                    placeholder="如何称呼对方"
                    onChange={(e) => setValue({ ...value, recipientName: e.target.value })}
                  />
                </label>
              </div>
              <div className="group">
                <div className="row between">
                  <label htmlFor="opening">开场白</label>
                  <small>接听后，分身会先说这段话</small>
                </div>
                <div className="textarea">
                  <textarea
                    id="opening"
                    required
                    maxLength={300}
                    rows={3}
                    placeholder="嗨，有几句话想亲口对你说…"
                    value={value.openingMessage}
                    onChange={(e) => setValue({ ...value, openingMessage: e.target.value })}
                  />
                  <small>{value.openingMessage.length} / 300</small>
                </div>
              </div>
              <div className="options">
                <button type="button" onClick={() => setModal('context')}>
                  <WandSparkles />
                  对话设定<span>{value.facts || value.goal ? '已设置背景与目标' : '添加背景与目标'}</span>
                  <ChevronRight />
                </button>
                <button type="button" onClick={() => setModal('limits')}>
                  <Settings2 />
                  分享设置
                  <span>
                    {config.validForDays} 天有效 · {config.maxCalls} 次 · 每次 {config.maxSecondsPerCall} 秒
                  </span>
                  <ChevronRight />
                </button>
              </div>
              <button className="mobile-preview secondary" type="button" onClick={() => setModal('preview')}>
                <Video />
                预览来电页
              </button>
              <div className="row actions">
                <button
                  className="secondary"
                  type="button"
                  disabled={busy || !value.title.trim() || !value.openingMessage.trim()}
                  onClick={() => submit(false)}
                >
                  <Save />
                  保存草稿
                </button>
                <button
                  className="primary"
                  disabled={busy || !value.title.trim() || !value.openingMessage.trim()}
                >
                  <Link2 />
                  {busy ? '正在保存…' : '生成分享链接'}
                </button>
              </div>
            </form>
            <aside className="preview panel">
              <div className="preview-title">
                <Video />
                来电预览
              </div>
              <div className="orbits" aria-hidden>
                <i />
                <i />
                <i />
              </div>
              {preview}
              <small>浏览器朗读预览 · 不消耗通话时长</small>
            </aside>
          </div>
        ) : (
          <section className="panel library">
            <div className="row between">
              <h1>{nav[page].label}</h1>
              <button className="primary" onClick={() => (page === 1 ? go(0) : add())}>
                <Plus />
                {page === 1 ? '创建分享' : '新建分身'}
              </button>
            </div>
            {page === 1 ? (
              <>
                <div className="usage">
                  <div className="row between">
                    <span>本期本站已用{demo ? '（模拟）' : ''}</span>
                    <b>
                      {clock(data.usedSeconds)} / {clock(data.budgetSeconds)}
                    </b>
                  </div>
                  <progress value={data.usedSeconds} max={data.budgetSeconds || 1} />
                  <small>仅统计本站已结束的通话，实际用量以 Anam 账单为准。</small>
                </div>
                {!data.shares.length && (
                  <div className="empty">
                    <Inbox />
                    还没有分享，先为朋友准备一通来电吧。
                  </div>
                )}
                {data.shares.map((s) => (
                  <article key={s.id} className="item">
                    <Portrait name={s.avatar.name} cover={s.avatar.cover} />
                    <div className="item-details">
                      <h3>
                        {s.title}{' '}
                        <small className={'badge ' + s.status}>
                          {
                            { draft: '草稿', published: '已发布', expired: '已过期', revoked: '已停用' }[
                              s.status
                            ]
                          }
                        </small>
                      </h3>
                      <p>
                        {s.avatar.name} · 已接听 {s.callsUsed}/{s.maxCalls} 次 · 已用 {s.secondsUsed}/
                        {s.totalSeconds} 秒
                      </p>
                      <small>{s.expiresAt ? date(s.expiresAt) + ' 到期' : date(s.createdAt) + ' 保存'}</small>
                    </div>
                    <div className="row">
                      {s.status === 'published' && (
                        <button className="secondary" onClick={() => setPublished(s)}>
                          <Link2 />
                          分享链接
                        </button>
                      )}
                      {s.status === 'draft' && (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => void task(() => publish(s))}
                        >
                          发布草稿
                        </button>
                      )}
                      <button className="icon" aria-label={'管理 ' + s.title} onClick={() => setDetails(s)}>
                        <Ellipsis />
                      </button>
                    </div>
                  </article>
                ))}
              </>
            ) : (
              <>
                <p className="sub">同一分身可以为不同的朋友说不同的话。另存版本不会改动已发布的分享。</p>
                {avatars.length === 0 && (
                  <div className="empty">
                    <UserRound />
                    还没有分身，先绑定你的 Anam 形象。
                  </div>
                )}
                {avatars.map((a) => (
                  <article key={a.id} className="item">
                    <Portrait name={a.name} cover={a.cover} />
                    <div className="item-details">
                      <h3>{a.name}</h3>
                      <p>{a.persona || '使用默认表达方式'}</p>
                    </div>
                    <div className="row">
                      <button className="icon" aria-label="另存版本" onClick={() => add(a)}>
                        <PencilLine />
                      </button>
                      <button className="secondary" onClick={() => choose(a)}>
                        用它创建
                      </button>
                    </div>
                  </article>
                ))}
              </>
            )}
          </section>
        )}
        <footer>
          <LockKeyhole />
          {demo ? '本机演示 · 不会调用 Anam 服务' : '仅持有分享链接的人可访问来电页'}
        </footer>
      </main>
      {modal === 'pick' && (
        <Modal title="选择分身" close={close}>
          <div className="choices">
            {avatars.map((a) => (
              <button key={a.id} onClick={() => choose(a)}>
                <Portrait name={a.name} cover={a.cover} />
                {a.name}
                {a.id === current.id && <Check />}
              </button>
            ))}
          </div>
        </Modal>
      )}
      {modal === 'templates' && (
        <Modal title="选择场景模板" close={close}>
          <p className="sub">选用模板将替换当前标题、接收人、开场白和对话设定。</p>
          <div className="choices">
            {[...examples, blank].map((o) => (
              <button
                key={o.title}
                onClick={() => {
                  setValue(o)
                  close()
                }}
              >
                <FolderHeart />
                {o.title || '清空内容，重新填写'}
                <ChevronRight />
              </button>
            ))}
          </div>
        </Modal>
      )}
      {modal === 'avatar' && <AvatarForm demo={demo} initial={initial} close={close} save={choose} />}
      {modal === 'context' && (
        <Modal title="对话设定" close={close}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const fd = new FormData(e.currentTarget)
              setValue({ ...value, facts: String(fd.get('facts')), goal: String(fd.get('goal')) })
              close()
            }}
          >
            <label>
              允许讲述的背景
              <textarea
                rows={5}
                maxLength={1500}
                defaultValue={value.facts}
                name="facts"
                placeholder="例如，你们在大学认识，一起去过云南…"
              />
            </label>
            <label>
              对话目标
              <textarea
                rows={3}
                maxLength={500}
                defaultValue={value.goal}
                name="goal"
                placeholder="希望分身聊什么，如何结束？"
              />
            </label>
            <p className="note">分身可能在通话中复述这些资料。请勿填写密码、私密答案等敏感信息。</p>
            <button className="primary">完成</button>
          </form>
        </Modal>
      )}
      {modal === 'limits' && (
        <Modal title="分享设置" close={close}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const fd = new FormData(e.currentTarget)
              setConfig({
                validForDays: Number(fd.get('validForDays')),
                maxCalls: Number(fd.get('maxCalls')),
                maxSecondsPerCall: Number(fd.get('maxSecondsPerCall')),
                totalSeconds: Number(fd.get('totalSeconds')),
              })
              close()
            }}
          >
            <div className="pair">
              {(
                [
                  ['validForDays', '有效期（天）', 1, 30],
                  ['maxCalls', '可接通次数', 1, 10],
                  ['maxSecondsPerCall', '单次上限（秒）', 60, 180],
                  ['totalSeconds', '总时长（秒）', 60, 1800],
                ] as const
              ).map(([key, label, min, max]) => (
                <label key={key}>
                  {label}
                  <input name={key} type="number" min={min} max={max} required defaultValue={config[key]} />
                  <small>
                    {min} – {max}
                  </small>
                </label>
              ))}
            </div>
            <p className="note">
              同一链接的访客共享次数与总时长。剩余时间不足 60 秒时不能再发起通话。本站一次只能接听一通。
            </p>
            <button className="primary">完成</button>
          </form>
        </Modal>
      )}
      {modal === 'preview' && (
        <Modal title="来电预览" close={close}>
          {preview}
          <small>使用浏览器朗读，效果与真实通话不同。</small>
        </Modal>
      )}
      {modal === 'help' && (
        <Modal title="关于工作台" close={close}>
          <div className="help">
            <p>
              {demo
                ? '当前是本机演示。分享链接仅在本机访问，接听后使用静态封面、浏览器朗读和示例回应，不会访问麦克风或调用 Anam。'
                : '真实通话由 Anam 提供。接听后需要麦克风，通话中的静音和等待也会计时。'}
            </p>
            <p>
              选择分身，写好第一句话，再通过「对话设定」补充背景。生成链接后，可以在「我的分享」查看用量或停用链接。
            </p>
            <p>
              免费版 Anam 每月 30 分钟，单次最多 3 分钟，同时 1 路，仅限非商业用途。默认预留 5
              分钟给测试。请只使用已授权的照片和声音。
            </p>
            <a href="https://lab.anam.ai/" target="_blank" rel="noreferrer">
              前往 Anam Lab <ExternalLink />
            </a>
          </div>
        </Modal>
      )}
      {published && <ShareResult demo={demo} share={published} close={() => setPublished(undefined)} />}
      {details && (
        <Modal title={details.title} close={() => setDetails(undefined)}>
          <p className="note">{details.openingMessage}</p>
          {details.status !== 'draft' && <CallHistory shareId={details.id} />}
          <div className="choices">
            <button onClick={() => reuse(details)}>
              <Copy />
              复制内容到新分享
            </button>
            {details.status === 'published' && (
              <button
                onClick={() => {
                  setConfirm({ s: details, action: 'revoke' })
                  setDetails(undefined)
                }}
              >
                <Ban />
                停用链接
              </button>
            )}
            <button
              className="danger"
              onClick={() => {
                setConfirm({ s: details, action: 'delete' })
                setDetails(undefined)
              }}
            >
              <Trash2 />
              删除分享
            </button>
          </div>
        </Modal>
      )}
      {confirm && (
        <Modal
          title={confirm.action === 'delete' ? '删除这条分享？' : '停用这条链接？'}
          close={() => setConfirm(undefined)}
        >
          <p>
            「{confirm.s.title}」将不再可用。
            {confirm.action === 'delete' ? '内容将被删除，操作无法撤销。' : '正在进行的通话也会停止。'}
          </p>
          <div className="row end">
            <button className="secondary" onClick={() => setConfirm(undefined)}>
              取消
            </button>
            <button
              disabled={busy}
              className="primary destructive"
              onClick={() =>
                void task(async () => {
                  const { s, action } = confirm
                  setConfirm(undefined)
                  if (action === 'delete') {
                    await api('/shares/' + s.id, {}, 'DELETE')
                    previous.current = null
                  } else await api('/shares/' + s.id + '/revoke', {})
                  setStatus(action === 'delete' ? '分享已删除' : '链接已停用')
                })
              }
            >
              {confirm.action === 'delete' ? '确认删除' : '确认停用'}
            </button>
          </div>
        </Modal>
      )}
      {status && (
        <div className="toast" role="status">
          {status}
          <button onClick={() => setStatus('')}>
            <X />
          </button>
        </div>
      )}
    </>
  )
}
