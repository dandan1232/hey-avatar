import { createRoot } from 'react-dom/client'
import { lazy, Suspense, useEffect, useState } from 'react'
import type { Boot } from './shared'
import { api, messageOf } from './web/api'
import { Logo } from './web/ui'
import './web/style.css'

const StudioPage = lazy(() => import('./web/Studio'))
const Recipient = lazy(() => import('./web/Recipient'))
const loading = (
  <div className="center">
    <Logo />
    <span className="loader" aria-label="加载中" />
  </div>
)

function App() {
  const [boot, setBoot] = useState<Boot>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const logout = () => setBoot((info) => info && { ...info, authenticated: false })
  useEffect(() => {
    api<Boot>('/boot')
      .then(setBoot)
      .catch((e) => setError(messageOf(e)))
    window.addEventListener('authrequired', logout)
    return () => window.removeEventListener('authrequired', logout)
  }, [])
  if (!boot && !error) return loading
  if (boot?.authenticated) return <StudioPage demo={boot.demo} logout={logout} />
  return (
    <div className="center">
      <div className="login panel">
        <Logo />
        {boot?.configured ? (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault()
              const password = new FormData(e.currentTarget).get('password')
              setBusy(true)
              try {
                await api('/login', { password })
                setBoot({ ...boot, authenticated: true })
                setError('')
              } catch (e) {
                setError(messageOf(e))
              } finally {
                setBusy(false)
              }
            }}
          >
            <h2>进入分身工作台</h2>
            <label>
              管理员密码
              <input type="password" name="password" required autoComplete="current-password" />
            </label>
            <button className="primary" disabled={busy}>
              登录
            </button>
          </form>
        ) : (
          <>
            <h2>暂时无法进入工作台</h2>
            {boot && (
              <p>
                请在 Worker 设置中配置 Anam 密钥和管理员凭证。仅预览时可在本机运行 <code>npm run demo</code>。
              </p>
            )}
            <button className="secondary" onClick={() => location.reload()}>
              重新检查
            </button>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

const code = location.pathname.match(/^\/s\/([^/]+)\/?$/)?.[1]
createRoot(document.getElementById('root')!).render(
  <Suspense fallback={loading}>
    {location.pathname.startsWith('/s/') ? <Recipient code={code || 'invalid'} /> : <App />}
  </Suspense>,
)
