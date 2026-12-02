/**
 * 编辑器「富组件」面板的内置目录（`GET /editor/api/palette`）。
 *
 * 三层断言，缺一不可：
 *  1. **接口层** —— 真起 HTTP server 打这条路由，断言目录含**全部** catalog 组件
 *     （尤其九个版式原语：手抄时代它们一条都不在面板里）；
 *  2. **示例可渲染** —— 每条 `example` 真渲染一遍，断言无诊断（参数名写错会在这里红，
 *     靠 PR #18 的未知参数诊断兜住）；
 *  3. **真入口** —— 起 `dist/index.js` 的服务器进程：路由真挂在用户装到的那份代码上。
 *     测试跑的是 TS 源码，入口契约属于构建产物（同 cli.test.ts 的理由）。
 */
import { describe, it, expect } from 'vitest'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { COMPONENT_CATALOG } from '@stylewx/components'
import { renderMarkdownToHtml } from '@stylewx/core'
import { resolveTheme } from '@stylewx/service'
import { buildComponentPalette, handleEditorPalette } from './editor-palette.js'
import type { ComponentPalette } from './editor-palette.js'

const HERE = dirname(fileURLToPath(import.meta.url))

/** 九个版式原语（docs/design/poster-layout.md §35）：手抄面板时代全都不在。 */
const LAYOUT_PRIMITIVES = ['bleed', 'screen', 'overlap', 'vtext', 'fold', 'hero', 'hscroll', 'split', 'col']

/** 真起一个只挂了 palette 路由的 HTTP server，用真请求验接口。 */
async function servePalette(): Promise<{ base: string; close: () => Promise<void> }> {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (handleEditorPalette(req, res, path)) return
    res.writeHead(404)
    res.end('Not Found')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}

describe('GET /editor/api/palette（接口层）', () => {
  it('返回全部 catalog 组件，且每条示例可直接插入', async () => {
    const { base, close } = await servePalette()
    try {
      const res = await fetch(`${base}/editor/api/palette`)
      expect(res.status).toBe(200)
      const data = (await res.json()) as ComponentPalette
      expect(data.components.map((c) => c.name)).toEqual(COMPONENT_CATALOG.map((c) => c.name))
      for (const c of data.components) {
        expect(c.example.trim(), `${c.name} 的 example 是空的`).not.toBe('')
        expect(c.summary.trim(), `${c.name} 缺 summary`).not.toBe('')
        expect(c.categoryLabel.trim(), `${c.name} 缺分组名`).not.toBe('')
        // 面板插入的就是 example，它的开标签必须真是这个组件（否则插进去是别的东西）
        expect(c.example, `${c.name} 的 example 开头不是 :::${c.name}`).toMatch(
          new RegExp(`^:{3,4}${c.name}\\b`),
        )
        // 选中位置必须真的存在于示例里，否则前端「选中第一个参数值」无从落点
        if (c.selectText) expect(c.example).toContain(`="${c.selectText}"`)
      }
    } finally {
      await close()
    }
  })

  it('分组覆盖所有组件，顺序与 catalog 一致', async () => {
    const data = buildComponentPalette()
    const cats = data.components.map((c) => c.category)
    expect(data.categories.map((c) => c.key)).toEqual([...new Set(cats)])
    for (const c of data.components) expect(c.categoryLabel).toBe(
      data.categories.find((cat) => cat.key === c.category)?.label,
    )
  })

  it('九个版式原语都在（手抄时代它们一条都没有）', async () => {
    const data = buildComponentPalette()
    const names = new Set(data.components.map((c) => c.name))
    for (const name of LAYOUT_PRIMITIVES) expect(names.has(name), `面板缺版式原语 :::${name}`).toBe(true)
  })

  it('示例里没有反斜杠（防「模板字符串里引号转义错」复发）', async () => {
    for (const c of buildComponentPalette().components) {
      expect(c.example, `${c.name} 的示例带反斜杠，插进正文就会被读者看到`).not.toContain('\\')
      expect(c.selectText).not.toContain('\\')
    }
  })

  it('其它路径不归它管（交给 index.ts 的其它端点）', async () => {
    const { base, close } = await servePalette()
    try {
      expect((await fetch(`${base}/editor/api/components`)).status).toBe(404)
      expect((await fetch(`${base}/editor/api/palette`, { method: 'POST' })).status).toBe(404)
    } finally {
      await close()
    }
  })
})

describe('示例可渲染（渲染层）', () => {
  it('每条 example 渲染后没有诊断', async () => {
    const theme = resolveTheme('magazine')
    for (const spec of COMPONENT_CATALOG) {
      // previewPrefix 是 catalog 给「单独渲染不出东西」的组件补的上下文（如 toc 要先有标题）。
      // 它不进 example，所以插进正文的仍是干净的最小写法。
      const source = (spec.previewPrefix ?? '') + spec.example
      const { html, diagnostics } = renderMarkdownToHtml(source, theme)
      expect(diagnostics ?? [], `${spec.name} 的 example 渲染出诊断`).toEqual([])
      expect(html.length, `${spec.name} 的 example 渲染成空 HTML`).toBeGreaterThan(0)
    }
  })
})

describe('真服务器入口（构建产物）', () => {
  const ENTRY = resolve(HERE, '..', 'dist', 'index.js')

  it('dist 存在（没构建就先 pnpm build —— 明确报错而不是静默跳过）', () => {
    expect(existsSync(ENTRY), `MCP server 产物不存在：${ENTRY} —— 先跑 pnpm build`).toBe(true)
  })

  it('dist 里的服务器真的提供 /editor/api/palette', async () => {
    const probe = createServer()
    await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
    const { port } = probe.address() as AddressInfo
    await new Promise<void>((done) => probe.close(() => done()))

    const child = spawn(process.execPath, [ENTRY, '--transport', 'http', '--port', String(port)], {
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    try {
      const data = await fetchPaletteWithRetry(`http://127.0.0.1:${port}/editor/api/palette`)
      expect(data.components.length).toBe(COMPONENT_CATALOG.length)
    } finally {
      child.kill()
      await new Promise<void>((done) => child.once('exit', () => done()))
    }
  }, 30_000)
})

/** 等服务器起来：端口刚开就来的请求会 ECONNREFUSED，重试到超时为止。 */
async function fetchPaletteWithRetry(url: string): Promise<ComponentPalette> {
  const deadline = Date.now() + 20_000
  let lastError: unknown
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return (await res.json()) as ComponentPalette
      lastError = new Error(`HTTP ${res.status}`)
    } catch (error) {
      lastError = error
    }
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`服务器没起来：${url}（${String(lastError)}）`)
}
