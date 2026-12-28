// 先启动本地编辑器，再运行 node apps/mcp-server/scripts/test-editor-preview-order.mjs [端口]
// CDP 只暂停、放行服务器实际返回的响应，不替换请求或响应内容。
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { chromium } from 'playwright'

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || undefined })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(10000)
  await page.goto('http://127.0.0.1:' + Number(process.argv[2] ?? 3777) + '/editor')
  const md = page.locator('#md')
  await page.waitForFunction(() => document.querySelector('#themeSel').value)
  await md.fill('校准预览')
  const rendered = (text) => page.waitForFunction((s) => document.querySelector('#pv').srcdoc.includes(s), text)
  await rendered('校准预览')
  const cdp = await page.context().newCDPSession(page)
  const font = (value) => page.locator('#tpFontCustom').evaluate((input, v) => {
    input.value = v
    input.dispatchEvent(new Event('change'))
  }, value)
  const snapshot = () => page.evaluate(() => ['pv', 'wc', 'rt', 'status'].map((id) => {
    const el = document.getElementById(id)
    return id === 'pv' ? [el.srcdoc, el.style.display] : el.textContent
  }))
  for (const fail of [false, true]) {
    for (const clear of [false, true]) {
      const old = '旧文' + Number(fail) + Number(clear)
      const next = '新文' + Number(fail)
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*/editor/api/render', requestStage: 'Response' }] })
      const paused = once(cdp, 'Fetch.requestPaused', { signal: AbortSignal.timeout(10000) })
      if (fail) await font('长'.repeat(201)) // 真主题校验拒绝超长字体名
      await md.fill(old)
      const [response] = await paused
      assert.equal(JSON.parse(response.request.postData).markdown, old)
      assert.equal(response.responseStatusCode, fail ? 400 : 200)
      const resume = ({ requestId }) => cdp.send('Fetch.continueRequest', { requestId })
      cdp.on('Fetch.requestPaused', resume)
      if (fail) await font('')
      await md.fill(clear ? '' : next)
      if (clear) {
        assert.equal(await page.locator('#pv').getAttribute('srcdoc'), '')
        assert.match(await page.locator('#status').textContent(), /编辑器为空/)
      } else {
        await rendered(next)
        assert.match(await page.locator('#status').textContent(), /校验通过/)
      }
      const before = await snapshot()
      const finished = page.waitForEvent('requestfinished', (req) =>
        req.url().endsWith('/editor/api/render') && req.postDataJSON().markdown === old)
      await resume(response)
      await finished
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.deepEqual(await snapshot(), before)
      cdp.off('Fetch.requestPaused', resume)
      await cdp.send('Fetch.disable')
      console.log(response.responseStatusCode, clear ? '清空' : '切换', '通过')
    }
  }
} finally {
  await browser.close()
}
