import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { brandSave } from '@stylewx/service'
import { WeChatClient } from '@stylewx/publisher'
import { createApp } from './app.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const MCP_ENTRY = resolve(HERE, '..', '..', 'mcp-server', 'dist', 'index.js')
const CLI_ENTRY = resolve(HERE, '..', '..', 'mcp-server', 'dist', 'cli.js')

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

const THEME = {
  name: 'tide-notes',
  description: '测试品牌主题',
  tokens: {
    primaryColor: '#1D5C4A',
    textColor: '#2A2A26',
    fontSize: '15px',
    lineHeight: 1.85,
    fontFamily: 'Georgia, serif',
    spacing: { block: '20px' },
  },
  blocks: {
    h1: { 'font-size': '30px', color: '{{primaryColor}}', 'font-weight': 'bold' },
    h2: { 'font-size': '22px', color: '{{primaryColor}}', 'font-weight': 'bold' },
    p: { 'font-size': '15px', color: '{{textColor}}', 'line-height': '{{lineHeight}}' },
  },
}

const ENV_KEYS = [
  'STYLEWX_BRANDS_PATH',
  'STYLEWX_THEMES_PATH',
  'STYLEWX_COMPONENTS_PATH',
  'STYLEWX_ARTICLES_DIR',
  'STYLEWX_ASSETS_DIR',
] as const

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((done) => probe.close(() => done()))
  return port
}

async function fetchJson(path: string, init?: RequestInit): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, init)
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

let base = ''
let child: ReturnType<typeof spawn> | undefined

async function waitReady(url: string): Promise<void> {
  const deadline = Date.now() + 20_000
  let last: unknown
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.ok) return
      last = new Error(`HTTP ${res.status}`)
    } catch (error) {
      last = error
    }
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`server not ready: ${url} (${String(last)})`)
}

describe('真实跨入口回归：service 收口 + 编辑器 HTTP + REST + CLI', () => {
  let root = ''
  let prev: Record<string, string | undefined> = {}

  beforeEach(async () => {
    expect(existsSync(MCP_ENTRY), `缺少构建产物：${MCP_ENTRY} —— 先跑 pnpm build`).toBe(true)
    expect(existsSync(CLI_ENTRY), `缺少构建产物：${CLI_ENTRY} —— 先跑 pnpm build`).toBe(true)
    root = mkdtempSync(join(tmpdir(), 'stylewx-cross-entry-'))
    prev = {}
    for (const key of ENV_KEYS) prev[key] = process.env[key]
    const envBase = join(root, 'env')
    process.env.STYLEWX_BRANDS_PATH = join(envBase, 'brands')
    process.env.STYLEWX_THEMES_PATH = join(envBase, 'themes.json')
    process.env.STYLEWX_COMPONENTS_PATH = join(envBase, 'components.json')
    process.env.STYLEWX_ARTICLES_DIR = join(envBase, 'articles')
    process.env.STYLEWX_ASSETS_DIR = join(envBase, 'assets')

    brandSave({
      name: 'tide-notes',
      displayName: '潮汐手记',
      description: '生活方式号，气质：温暖、治愈',
      rationale: '主色采自海边礁石的青苔绿，压低饱和度模拟油墨印刷质感',
      theme: THEME,
      logo: 'assets/logo-a.png',
    })
    const assets = join(process.env.STYLEWX_BRANDS_PATH as string, 'tide-notes', 'assets')
    mkdirSync(assets, { recursive: true })
    writeFileSync(join(assets, 'logo-a.png'), PNG_1X1)
    writeFileSync(join(assets, 'cover.png'), PNG_1X1)
    mkdirSync(process.env.STYLEWX_ARTICLES_DIR as string, { recursive: true })
    writeFileSync(
      join(process.env.STYLEWX_ARTICLES_DIR as string, 'sample.md'),
      '---\ntitle: 跨入口标题\ntheme: magazine\n---\n\n正文内容。\n',
      'utf8',
    )

    const port = await freePort()
    base = `http://127.0.0.1:${port}`
    child = spawn(process.execPath, [MCP_ENTRY, '--transport', 'http', '--port', String(port)], {
      env: process.env,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    await waitReady(`${base}/editor/api/themes`)
  }, 30000)

  afterEach(async () => {
    if (child) {
      child.kill()
      await new Promise<void>((done) => child!.once('exit', () => done()))
    }
    for (const key of ENV_KEYS) {
      const value = prev[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(root, { recursive: true, force: true })
  })

  it('编辑器 HTTP 端点的业务规则走 service，并与 REST / CLI 共享同一份产物', async () => {
    // 主题清单：预置 + 品牌同步进主题库的已保存主题
    const themes = await fetchJson('/editor/api/themes')
    expect(themes.status).toBe(200)
    const list = themes.body.themes as Array<{ name: string; origin: string }>
    expect(list.find((t) => t.name === 'magazine')?.origin).toBe('preset')
    expect(list.find((t) => t.name === 'tide-notes')?.origin).toBe('saved')

    // 轻量渲染
    const rendered = await fetchJson('/editor/api/render', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markdown: '# 标题\n\n正文', theme: 'magazine' }),
    })
    expect(rendered.status).toBe(200)
    expect(String(rendered.body.html)).toContain('标题')
    expect(Array.isArray(rendered.body.diagnostics)).toBe(true)

    // HTML 导入
    const imported = await fetchJson('/editor/api/import-html', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ html: '<h1>导入标题</h1><p>导入正文</p>' }),
    })
    expect(imported.status).toBe(200)
    expect(imported.body.title).toBe('导入标题')
    expect(String(imported.body.markdown)).toContain('导入正文')

    // 上传图片并读回字节
    const uploaded = await fetchJson('/editor/api/upload-image', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data: PNG_1X1.toString('base64'), mime: 'image/png', rawBytes: PNG_1X1.length }),
    })
    expect(uploaded.status).toBe(200)
    const assetUrl = String(uploaded.body.url)
    const assetRes = await fetch(`${base}${assetUrl}`)
    expect(assetRes.status).toBe(200)
    expect(Buffer.from(await assetRes.arrayBuffer()).equals(PNG_1X1)).toBe(true)

    // 读取文章
    const articlePath = join(process.env.STYLEWX_ARTICLES_DIR as string, 'sample.md')
    const loaded = await fetchJson(`/editor/api/load-file?file=${encodeURIComponent(articlePath)}`)
    expect(loaded.status).toBe(200)
    expect(loaded.body.title).toBe('跨入口标题')
    expect(loaded.body.theme).toBe('magazine')
    expect(loaded.body.markdown).toBe('正文内容。\n')

    // 保存文章
    const saved = await fetchJson('/editor/api/save-file', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ markdown: '# 新文章\n\n新正文。', title: '新文章', path: 'saved.md', theme: 'magazine' }),
    })
    expect(saved.status).toBe(200)
    expect(existsSync(String(saved.body.path))).toBe(true)

    // 品牌包导出（base64）→ 编辑器校验 → REST 校验 → CLI 校验
    const exported = await fetchJson('/editor/api/brands/export', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'tide-notes', version: '1.2.3' }),
    })
    expect(exported.status).toBe(200)
    expect(exported.body.fileName).toBe('tide-notes-1.2.3.brand')
    const data = String(exported.body.data)
    const bytes = Buffer.from(data, 'base64')

    const editorValidated = await fetchJson('/editor/api/brands/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data, fileName: 'tide-notes-1.2.3.brand' }),
    })
    expect(editorValidated.status).toBe(200)
    expect(editorValidated.body.ok).toBe(true)

    const bundleFile = join(root, 'exported.brand')
    writeFileSync(bundleFile, bytes)
    const api = createApp({})
    const apiValidated = await api.request('/brands/validate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: bundleFile }),
    })
    expect(apiValidated.status).toBe(200)
    expect(((await apiValidated.json()) as { ok: boolean }).ok).toBe(true)

    const tail = execFileSync(process.execPath, [CLI_ENTRY, 'brand', 'validate', bundleFile, '--json'], {
      encoding: 'utf8',
      env: process.env,
    })
    expect((JSON.parse(tail) as { ok: boolean }).ok).toBe(true)

    // 编辑器从字节安装（同源同名 → 升级，不产生 -2）
    const importedBrand = await fetchJson('/editor/api/brands/import', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ data, fileName: 'tide-notes-1.2.3.brand' }),
    })
    expect(importedBrand.status).toBe(201)
    expect(importedBrand.body.name).toBe('tide-notes')
    expect(importedBrand.body.upgraded).toBe(true)

    // CLI 读到的是同一品牌库
    const listed = execFileSync(process.execPath, [CLI_ENTRY, 'brand', 'list', '--json'], {
      encoding: 'utf8',
      env: process.env,
    })
    expect((JSON.parse(listed) as { brands: Array<{ name: string }> }).brands.map((b) => b.name)).toContain('tide-notes')
  }, 30000)

  it('REST 入口复用 service：缺 LLM / 非法稿 / 缺图在调用微信前本地短路', async () => {
    const noLlm = createApp({})
    const generate = await noLlm.request('/themes/generate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ prompt: '学术风', save: true }),
    })
    expect(generate.status).toBe(503)
    expect(((await generate.json()) as { error: { code: string } }).error.code).toBe('missing_llm_config')

    // 真实客户端但无有效凭据；下列路径必须在触网前失败（baseUrl 指向本地关闭端口，万一回归也立即报错）。
    const wechat = new WeChatClient({ appId: '', appSecret: '', baseUrl: 'http://127.0.0.1:1' })
    const app = createApp({ wechat })

    const invalid = await app.request('/drafts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '跨入口非法稿', html: '<section><script>x</script></section>' }),
    })
    expect(invalid.status).toBe(400)
    expect(((await invalid.json()) as { error: { code: string } }).error.code).toBe('validation_failed')

    const missingFile = join(root, 'missing.png')
    const missingImage = await app.request('/drafts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: '跨入口缺图',
        html: `<section><p>正文</p><img src="${pathToFileURL(missingFile).href}"></section>`,
        brand: 'tide-notes',
      }),
    })
    expect(missingImage.status).toBe(400)
    const missingImageBody = (await missingImage.json()) as { error: { code: string; message: string } }
    expect(missingImageBody.error.code).toBe('draft_image_failed')
    expect(missingImageBody.error.message).toContain('missing.png')

    const missingCover = await app.request('/drafts', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: '跨入口缺封面',
        html: '<section><p>正文</p></section>',
        coverImage: 'assets/nope.png',
        brand: 'tide-notes',
      }),
    })
    expect(missingCover.status).toBe(400)
    expect(((await missingCover.json()) as { error: { code: string } }).error.code).toBe('missing_cover')
  }, 30000)
})
