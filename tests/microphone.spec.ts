import { expect, test } from '@playwright/test'

const code = 'abcdefghijklmnopqrstuv'
const path = '/api/public/shares/' + code

// Exercise the real-mode permission flow without asking for a physical
// microphone, starting an Anam session or making external requests.
test.beforeEach(async ({ page }) => {
  await page.route('https://**', (route) => route.abort())
  await page.route(path, (route) =>
    route.fulfill({
      json: {
        title: '测试通话',
        displayName: '小星',
        cover: 'ocean',
        maxSecondsPerCall: 90,
        canCall: true,
        demo: false,
      },
    }),
  )
})

test('opening, declining and denying permission never request a session', async ({ page }) => {
  const starts: string[] = []
  await page.route(path + '/sessions', (route) => {
    starts.push(route.request().url())
    return route.abort()
  })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      document.body.dataset.requested = 'yes'
      throw new DOMException('denied', 'NotAllowedError')
    }
  })
  await page.goto('/s/' + code)
  await expect(page.getByText(/接听将开启麦克风/)).toBeVisible()
  await page.getByRole('button', { name: '挂断' }).click()
  await expect(page.getByText('通话已结束')).toBeVisible()
  expect(await page.locator('body').getAttribute('data-requested')).toBeNull()
  await page.getByRole('button', { name: '返回来电页' }).click()
  await page.getByRole('button', { name: '接听' }).click()
  await expect(page.getByText(/无法使用麦克风/)).toBeVisible()
  expect(await page.locator('body').getAttribute('data-requested')).toBe('yes')
  expect(starts).toEqual([])
})

test('a busy response releases the microphone immediately', async ({ page }) => {
  await page.route(path + '/sessions', (route) =>
    route.fulfill({
      status: 409,
      json: {
        error: 'CALL_BUSY',
        message: '分身正在和另一位朋友通话，请稍后再试。',
      },
    }),
  )
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (!constraints?.audio || constraints.video) throw new Error('expected microphone only')
      const track = {
        stop: () => {
          document.body.dataset.stopped = 'yes'
        },
      }
      return { getTracks: () => [track] } as unknown as MediaStream
    }
  })
  await page.goto('/s/' + code)
  await page.getByRole('button', { name: '接听' }).click()
  await expect(page.getByText(/正在和另一位朋友通话/)).toBeVisible()
  await expect(page.locator('body')).toHaveAttribute('data-stopped', 'yes')
})

test('the packaged Anam SDK tries once and closes the local session on startup failure', async ({ page }) => {
  const sessionId = '1417c297-08df-471e-b62f-fb788a74f2d6'
  const payload = Buffer.from(JSON.stringify({ type: 'ephemeral', accountId: 'test' })).toString('base64url')
  let attempts = 0
  let stops = 0
  await page.route(path + '/sessions', (route) =>
    route.fulfill({ json: { sessionId, maxSeconds: 90, sessionToken: 'test.' + payload + '.stub' } }),
  )
  await page.route('/api/sessions/' + sessionId + '/stop', (route) => {
    stops++
    return route.fulfill({ json: { ok: true } })
  })
  await page.route('https://api.anam.ai/**/engine/session', (route) => {
    attempts++
    return route.fulfill({
      status: 503,
      headers: { 'Access-Control-Allow-Origin': '*' },
      json: { error: 'temporarily unavailable' },
    })
  })
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = new AudioContext().createMediaStreamDestination().stream
      const [track] = stream.getAudioTracks()
      Object.defineProperty(document, 'micState', { get: () => track.readyState })
      return stream
    }
  })
  await page.goto('/s/' + code)
  await page.getByRole('button', { name: '接听' }).click()
  await expect(page.getByText('暂时无法接听')).toBeVisible()
  await expect.poll(() => stops).toBe(1)
  expect(attempts).toBe(1)
  expect(await page.evaluate(() => Reflect.get(document, 'micState'))).toBe('ended')
})
