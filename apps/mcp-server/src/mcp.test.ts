import { describe, it, expect } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory'
import { createMcpServer, SERVER_NAME } from './server.js'
import { getPresetTheme } from '@stylewx/theme'
import { WeChatClient } from '@stylewx/publisher'
import type { ToolDeps } from './tools.js'
import type { LlmClient, LlmMessage, LlmJsonOptions } from '@stylewx/service'

async function startClient(deps: ToolDeps = {}) {
  const server = createMcpServer(deps)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  const client = new Client({ name: 'test', version: '0.0.0' })
  await client.connect(clientTransport)
  return { client, server }
}

function parseText(result: { content: Array<{ type: string; text?: string }> }) {
  const text = result.content.find((c) => c.type === 'text')?.text ?? ''
  return JSON.parse(text)
}

async function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void> | void): Promise<void> {
  const prev: Record<string, string | undefined> = {}
  for (const [key, value] of Object.entries(vars)) {
    prev[key] = process.env[key]
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  try {
    await fn()
  } finally {
    for (const [key, value] of Object.entries(prev)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** 只在创建 Server 时临时设 full；注册完成后即可恢复环境变量（工具清单已按创建时模式固定）。 */
async function startFullClient(deps: ToolDeps = {}) {
  let started: Awaited<ReturnType<typeof startClient>> | undefined
  await withEnv({ STYLEWX_MCP_TOOLSET: 'full' }, async () => {
    started = await startClient(deps)
  })
  if (!started) throw new Error('full MCP client 未创建')
  return started
}

function fakeLlm(responses: unknown[]): LlmClient {
  let i = 0
  const completeJson = async (_m: LlmMessage[], _o: LlmJsonOptions): Promise<unknown> => {
    const r = responses[i]
    i += 1
    if (r instanceof Error) throw r
    return r
  }
  return { completeJson } as unknown as LlmClient
}

describe('stylewx MCP Server (in-memory)', () => {
  it('list_themes 返回 ≥6 套主题', async () => {
    const { client } = await startClient()
    const names = await client.listTools()
    expect(names.tools.some((t) => t.name === 'list_themes')).toBe(true)
    const res = await client.callTool({ name: 'list_themes', arguments: {} })
    const data = parseText(res as never)
    expect(data.themes.length).toBeGreaterThanOrEqual(6)
  })

  it('full 模式 list 出全部 28 工具（清单即契约：少一个都要有人解释）', async () => {
    const { client } = await startFullClient()
    const { tools } = await client.listTools()
    const names = tools.map((t) => t.name).sort()
    // 断言完整清单，而不是仅断言数量：数量对不上时这里会直接报出「多了/少了哪个」。
    // 新增工具时同步改本数组（别只改标题里的数字）。
    expect(names).toEqual([
      'analyze_article',
      'brand_apply',
      'brand_attach_assets',
      'brand_delete',
      'brand_doctor',
      'brand_export',
      'brand_import',
      'brand_interview',
      'brand_learn',
      'brand_list',
      'brand_save',
      'brand_validate',
      'delete_component',
      'export_theme',
      'generate_theme',
      'list_components',
      'list_saved_themes',
      'list_themes',
      'publish_draft',
      'render_fragment',
      'render_preview',
      'review_article',
      'save_article',
      'save_component',
      'save_theme',
      'tweak_theme',
      'upload_video',
      'validate_article',
    ])
  })

  it('brand 全生命周期：interview → save → list → apply → learn', async () => {
    // 隔离品牌存储，避免污染真实 ~/.stylewx/brands
    const brandDir = join(mkdtempSync(join(tmpdir(), 'stylewx-brands-')))
    const prevBrandsPath = process.env.STYLEWX_BRANDS_PATH
    process.env.STYLEWX_BRANDS_PATH = brandDir
    // 同步隔离主题库：brand_save 现在会把品牌主题写进 themes.json，
    // 不隔离就会把测试主题 tide-notes 写进用户真实的主题库。
    const themesFile = join(mkdtempSync(join(tmpdir(), 'stylewx-themes-')), 'themes.json')
    const prevThemesPath = process.env.STYLEWX_THEMES_PATH
    process.env.STYLEWX_THEMES_PATH = themesFile
    const { client } = await startFullClient()
    // interview 返回问卷结构
    const iv = parseText((await client.callTool({ name: 'brand_interview', arguments: {} }) as never))
    expect(iv.sections.length).toBeGreaterThanOrEqual(4)
    // save：带完整主题与一个品牌组件
    const theme = {
      name: 'tide-notes',
      description: '测试品牌主题',
      tokens: {
        primaryColor: '#1D5C4A',
        textColor: '#2A2A26',
        fontSize: '15px',
        lineHeight: 1.85,
        fontFamily: "-apple-system, 'PingFang SC', sans-serif",
        spacing: { block: '20px' },
      },
      blocks: {
        h1: { 'font-size': '30px', color: '{{primaryColor}}', 'font-weight': 'bold' },
        h2: { 'font-size': '22px', color: '{{primaryColor}}', 'font-weight': 'bold' },
        p: { 'font-size': '15px', color: '{{textColor}}', 'line-height': '{{lineHeight}}' },
      },
    }
    const saved = parseText((await client.callTool({
        name: 'brand_save',
        arguments: {
          name: 'tide-notes',
          displayName: '潮汐手记',
          description: '生活方式号，气质：温暖、治愈',
          rationale: '主色采自海边礁石的青苔绿，压低饱和度模拟油墨印刷质感',
          theme,
          voice: ['每节末尾一句金句'],
          taboos: ['不要荧光色'],
        },
      }) as never))
    expect(saved.profile.name).toBe('tide-notes')
    expect(saved.doc).toContain('潮汐手记')
    // 品牌主题同步进了主题库 —— 这是「人也能在编辑器里选到它」的前提。
    // 曾经只写 profile.json，结果编辑器主题下拉里根本没有这个品牌主题。
    const listedThemes = parseText((await client.callTool({ name: 'list_saved_themes', arguments: {} }) as never))
    expect(listedThemes.themes.map((t: { name: string }) => t.name)).toContain('tide-notes')
    // list 能看到
    const list = parseText((await client.callTool({ name: 'brand_list', arguments: {} }) as never))
    expect(list.brands.map((b: { name: string }) => b.name)).toContain('tide-notes')
    // apply 返回主题与宪法
    const applied = parseText((await client.callTool({ name: 'brand_apply', arguments: { name: 'tide-notes' } }) as never))
    expect(applied.theme.name).toBe('tide-notes')
    expect(applied.doc).toContain('色彩论证')
    // learn 追加记录
    const learned = parseText((await client.callTool({ name: 'brand_learn', arguments: { name: 'tide-notes', note: '用户嫌卡片太花' } }) as never))
    expect(learned.profile.learnings.length).toBe(1)
    // review_article：层级不足告警 + 正常通过
    const review = parseText((await client.callTool({
        name: 'review_article',
        arguments: { markdown: '# 标题\n\n正文'.repeat(50), theme },
      }) as never))
    expect(typeof review.pass).toBe('boolean')
    // 清理
    const del = parseText((await client.callTool({ name: 'brand_delete', arguments: { name: 'tide-notes' } }) as never))
    expect(del.deleted).toBe('tide-notes')
    if (prevBrandsPath === undefined) delete process.env.STYLEWX_BRANDS_PATH
    else process.env.STYLEWX_BRANDS_PATH = prevBrandsPath
    if (prevThemesPath === undefined) delete process.env.STYLEWX_THEMES_PATH
    else process.env.STYLEWX_THEMES_PATH = prevThemesPath
    rmSync(brandDir, { recursive: true, force: true })
  })

  it('brand_doctor 报出人为制造的漂移，并能 --fix 修好', async () => {
    // 环境变量隔离（不是 options）：brandSave / brandApply 内部的组件校验路径不接受组件库选项，
    // 传 options 会漏到真实 ~/.stylewx。
    const brandDir = join(mkdtempSync(join(tmpdir(), 'stylewx-doctor-')), 'brands')
    const themesFile = join(mkdtempSync(join(tmpdir(), 'stylewx-doctor-themes-')), 'themes.json')
    const componentsFile = join(mkdtempSync(join(tmpdir(), 'stylewx-doctor-comps-')), 'components.json')
    const prev = {
      brands: process.env.STYLEWX_BRANDS_PATH,
      themes: process.env.STYLEWX_THEMES_PATH,
      comps: process.env.STYLEWX_COMPONENTS_PATH,
    }
    process.env.STYLEWX_BRANDS_PATH = brandDir
    process.env.STYLEWX_THEMES_PATH = themesFile
    process.env.STYLEWX_COMPONENTS_PATH = componentsFile
    try {
      const { client } = await startFullClient()
      const theme = {
        name: 'drift-brand',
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
      await client.callTool({
        name: 'brand_save',
        arguments: {
          name: 'drift-brand',
          description: '测试号，气质：干净',
          rationale: '主色采自测试用的青苔绿，压低饱和度模拟油墨质感',
          theme,
        },
      })
      // 制造漂移：改坏 brand.md 里的自动段
      const docPath = join(brandDir, 'drift-brand', 'brand.md')
      writeFileSync(docPath, readFileSync(docPath, 'utf8').replace('`#1D5C4A`', '`#FF00FF`'), 'utf8')

      const before = parseText((await client.callTool({ name: 'brand_doctor', arguments: {} }) as never))
      expect(before.ok).toBe(false)
      expect(before.issues.some((i: { kind: string }) => i.kind === 'doc_drift')).toBe(true)

      const fixed = parseText((await client.callTool({ name: 'brand_doctor', arguments: { fix: true } }) as never))
      expect(fixed.docsSynced).toContain('drift-brand')

      const after = parseText((await client.callTool({ name: 'brand_doctor', arguments: {} }) as never))
      expect(after.ok).toBe(true)
      expect(readFileSync(docPath, 'utf8')).toContain('| 主色 primary | `#1D5C4A` |')
    } finally {
      for (const [key, value] of [
        ['STYLEWX_BRANDS_PATH', prev.brands],
        ['STYLEWX_THEMES_PATH', prev.themes],
        ['STYLEWX_COMPONENTS_PATH', prev.comps],
      ] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(brandDir, { recursive: true, force: true })
      rmSync(join(themesFile, '..'), { recursive: true, force: true })
      rmSync(join(componentsFile, '..'), { recursive: true, force: true })
    }
  })

  it('brand_export → brand_validate → brand_import 全链路（真 zip）', async () => {
    // 源品牌库与目标品牌库分开，模拟「把包发给另一个人」
    const srcRoot = mkdtempSync(join(tmpdir(), 'stylewx-export-src-'))
    const dstRoot = mkdtempSync(join(tmpdir(), 'stylewx-export-dst-'))
    const outDir = mkdtempSync(join(tmpdir(), 'stylewx-export-out-'))
    const prev = {
      brands: process.env.STYLEWX_BRANDS_PATH,
      themes: process.env.STYLEWX_THEMES_PATH,
      comps: process.env.STYLEWX_COMPONENTS_PATH,
    }
    const setEnv = (base: string): void => {
      process.env.STYLEWX_BRANDS_PATH = join(base, 'brands')
      process.env.STYLEWX_THEMES_PATH = join(base, 'themes.json')
      process.env.STYLEWX_COMPONENTS_PATH = join(base, 'components.json')
    }
    try {
      process.env.STYLEWX_BRANDS_PATH = join(srcRoot, 'brands')
      process.env.STYLEWX_THEMES_PATH = join(srcRoot, 'themes.json')
      process.env.STYLEWX_COMPONENTS_PATH = join(srcRoot, 'components.json')
      const { client } = await startFullClient()

      // 建一个带身份位图的品牌（资产必须落成文件，远程 URL 会被拒）
      const { writeFileSync: write, mkdirSync: mkdir } = await import('node:fs')
      const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001' + '0d0a2db40000000049454e44ae426082', 'hex')
      const brandHome = join(srcRoot, 'brands', 'tide-notes')
      mkdir(join(brandHome, 'assets'), { recursive: true })
      write(join(brandHome, 'assets', 'logo-a.png'), png)
      const theme = {
        name: 'tide-notes',
        description: '测试品牌主题',
        tokens: { primaryColor: '#1D5C4A', textColor: '#2A2A26', fontSize: '15px', lineHeight: 1.85, fontFamily: 'Georgia, serif', spacing: { block: '20px' } },
        blocks: {
          h1: { 'font-size': '30px', color: '{{primaryColor}}', 'font-weight': 'bold' },
          h2: { 'font-size': '22px', color: '{{primaryColor}}', 'font-weight': 'bold' },
          p: { 'font-size': '15px', color: '{{textColor}}', 'line-height': '{{lineHeight}}' },
        },
      }
      await client.callTool({
        name: 'brand_save',
        arguments: { name: 'tide-notes', displayName: '潮汐手记', description: '生活方式号，气质：温暖、治愈', rationale: '主色采自海边礁石的青苔绿，压低饱和度模拟油墨印刷质感', theme, logo: 'assets/logo-a.png' },
      })

      // 导出
      const exported = parseText((await client.callTool({ name: 'brand_export', arguments: { name: 'tide-notes', out: outDir, version: '1.2.3' } }) as never))
      expect(exported.path.endsWith('tide-notes-1.2.3.brand')).toBe(true)
      expect(exported.manifest.kind).toBe('stylewx.brand')
      expect(exported.manifest.version).toBe('1.2.3')
      const paths = exported.manifest.files.map((f: { path: string }) => f.path)
      expect(paths).toContain('brand.json')
      expect(paths).toContain('brand.md')
      expect(paths).toContain('assets/logo-a.png')
      // source/ 默认不进包
      expect(paths.some((p: string) => p.startsWith('source/'))).toBe(false)

      // 校验（不落盘）
      const validated = parseText((await client.callTool({ name: 'brand_validate', arguments: { source: exported.path } }) as never))
      expect(validated.ok).toBe(true)
      expect(validated.issues).toEqual([])

      // 换到干净环境安装
      setEnv(dstRoot)
      const installed = parseText((await client.callTool({ name: 'brand_import', arguments: { source: exported.path } }) as never))
      expect(installed.name).toBe('tide-notes')
      expect(installed.upgraded).toBe(false)
      expect(installed.themeName).toBe('tide-notes')
      // 组件与主题副本都同步了，doctor 应绿
      const doctor = parseText((await client.callTool({ name: 'brand_doctor', arguments: {} }) as never))
      expect(doctor.ok).toBe(true)
      // 资产真落地了
      expect(existsSync(join(dstRoot, 'brands', 'tide-notes', 'assets', 'logo-a.png'))).toBe(true)

      // 幂等：再导一次不产生 -2
      const again = parseText((await client.callTool({ name: 'brand_import', arguments: { source: exported.path } }) as never))
      expect(again.name).toBe('tide-notes')
      expect(again.upgraded).toBe(true)
      const brandsDir = readdirSync(join(dstRoot, 'brands'))
      expect(brandsDir).toEqual(['tide-notes'])
    } finally {
      for (const [key, value] of [['STYLEWX_BRANDS_PATH', prev.brands], ['STYLEWX_THEMES_PATH', prev.themes], ['STYLEWX_COMPONENTS_PATH', prev.comps]] as const) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(srcRoot, { recursive: true, force: true })
      rmSync(dstRoot, { recursive: true, force: true })
      rmSync(outDir, { recursive: true, force: true })
    }
  })

  it('list_components 返回组件目录与语法', async () => {
    const { client } = await startClient()
    const res = await client.callTool({ name: 'list_components', arguments: {} })
    const data = parseText(res as never)
    expect(data.syntax.single).toContain(':::card')
    expect(Array.isArray(data.components)).toBe(true)
    expect(data.components.length).toBeGreaterThanOrEqual(18)
    const names = data.components.map((c: { name: string }) => c.name)
    for (const expected of ['card', 'gallery', 'carousel', 'reveal', 'cover', 'end-card', 'timeline', 'progress']) {
      expect(names).toContain(expected)
    }
  })

  it('list_components 支持按类别过滤与 markdown 格式', async () => {
    const { client } = await startClient()
    const res = await client.callTool({ name: 'list_components', arguments: { category: 'interactive' } })
    const data = parseText(res as never)
    expect(data.components.every((c: { category: string }) => c.category === 'interactive')).toBe(true)

    const md = await client.callTool({ name: 'list_components', arguments: { format: 'markdown' } })
    const text = (md as { content: Array<{ type: string; text?: string }> }).content.find((c) => c.type === 'text')?.text ?? ''
    expect(text).toContain(':::carousel')
    expect(text).toContain('图片')
  })

  it('analyze_article 返回分析结论', async () => {
    const { client } = await startFullClient()
    const res = await client.callTool({ name: 'analyze_article', arguments: { markdown: '这是一篇讲前端框架与性能优化的技术文章。' } })
    const data = parseText(res as never)
    expect(data.content.type).toBe('tech')
    expect(data.suggestedTheme.name).toBe('tech-minimal')
  })

  it('render_preview 渲染出无 <style> 的 HTML', async () => {
    const theme = getPresetTheme('tech-minimal')!
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'render_preview',
      arguments: { markdown: '# 标题\n\n正文。\n\n- 项一\n', theme: JSON.parse(JSON.stringify(theme)) },
    })
    const data = parseText(res as never)
    expect(data.html).not.toContain('<style')
    expect(data.html).not.toContain('class=')
    expect(data.validation.pass).toBe(true)
  })

  it('validate_article 返回结构化报告', async () => {
    const { client } = await startClient()
    const res = await client.callTool({ name: 'validate_article', arguments: { html: '<section><script>x</script><p>ok</p></section>' } })
    const data = parseText(res as never)
    expect(data.report.pass).toBe(false)
    expect(data.report.issues.some((i: { rule: string }) => i.rule === 'no-forbidden-tag')).toBe(true)
  })

  it('generate_theme 缺 LLM 时返回统一错误（isError,不崩溃）', async () => {
    const { client } = await startFullClient()
    const res = await client.callTool({ name: 'generate_theme', arguments: { prompt: '科技风' } })
    expect((res as { isError?: boolean }).isError).toBe(true)
    const data = parseText(res as never)
    expect(data.error.code).toBe('missing_llm_config')
    expect(data.error.hint).toBeTruthy()
  })

  it('generate_theme 提供 LLM 时生成主题', async () => {
    const { client } = await startFullClient({ llm: fakeLlm([getPresetTheme('business')!]) })
    const res = await client.callTool({ name: 'generate_theme', arguments: { prompt: '商务风' } })
    const data = parseText(res as never)
    expect(data.fallback).toBe(false)
    expect(data.theme.name).toBe('business')
  })

  it('MCP 无凭据错误路径：generate_theme / publish_draft 不落盘', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stylewx-no-creds-'))
    const themesFile = join(root, 'themes.json')
    const prevThemesPath = process.env.STYLEWX_THEMES_PATH
    process.env.STYLEWX_THEMES_PATH = themesFile
    try {
      const { client } = await startFullClient()
      const generated = await client.callTool({ name: 'generate_theme', arguments: { prompt: '科技风', save: true } })
      expect((generated as { isError?: boolean }).isError).toBe(true)
      expect(parseText(generated as never).error.code).toBe('missing_llm_config')
      expect(existsSync(themesFile)).toBe(false)

      const published = await client.callTool({
        name: 'publish_draft',
        arguments: { title: '标题', html: '<section><p>正文</p></section>', brand: 'tide-notes' },
      })
      expect((published as { isError?: boolean }).isError).toBe(true)
      expect(parseText(published as never).error.code).toBe('missing_wechat_credential')
    } finally {
      if (prevThemesPath === undefined) delete process.env.STYLEWX_THEMES_PATH
      else process.env.STYLEWX_THEMES_PATH = prevThemesPath
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('save_theme 临时主题库真实落盘并可按名读回', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stylewx-save-theme-'))
    const themesFile = join(root, 'themes.json')
    const prevThemesPath = process.env.STYLEWX_THEMES_PATH
    process.env.STYLEWX_THEMES_PATH = themesFile
    try {
      const { client } = await startFullClient()
      const theme = getPresetTheme('business')!
      const saved = parseText((await client.callTool({
        name: 'save_theme',
        arguments: { theme, name: 'wiring-saved' },
      })) as never)
      expect(saved.theme.name).toBe('wiring-saved')
      expect(existsSync(themesFile)).toBe(true)
      const onDisk = JSON.parse(readFileSync(themesFile, 'utf8')) as { themes: Array<{ name: string }> }
      expect(onDisk.themes.map((t) => t.name)).toContain('wiring-saved')
      const listed = parseText((await client.callTool({ name: 'list_saved_themes', arguments: {} })) as never)
      expect(listed.themes.map((t: { name: string }) => t.name)).toContain('wiring-saved')
    } finally {
      if (prevThemesPath === undefined) delete process.env.STYLEWX_THEMES_PATH
      else process.env.STYLEWX_THEMES_PATH = prevThemesPath
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('publish_draft 缺微信凭据时返回清晰错误', async () => {
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'publish_draft',
      arguments: { title: '标题', content: '<p></p>', contentHtml: '<p>x</p>' },
    })
    expect((res as { isError?: boolean }).isError).toBe(true)
    const data = parseText(res as never)
    expect(data.error.code).toBe('missing_wechat_credential')
  })

  it('publish_draft 提供微信客户端时发布成功', async () => {
    const fetchMock = async (input: Parameters<typeof fetch>[0]): Promise<Response> => {
      const url = String(input)
      if (url.includes('/cgi-bin/token')) return Response.json({ access_token: 't', expires_in: 7200 })
      if (url.includes('/cgi-bin/material/add_material')) return Response.json({ media_id: 'm', url: 'https://mmbiz.qpic.cn/u' })
      if (url.includes('/cgi-bin/draft/add')) return Response.json({ media_id: 'draft_mcp' }, { status: 200 })
      return Response.json({})
    }
    const wechat = new WeChatClient({ appId: 'a', appSecret: 's', baseUrl: 'https://api.weixin.qq.com', fetchImpl: fetchMock as never })
    const { client } = await startClient({ wechat })
    const res = await client.callTool({
      name: 'publish_draft',
      arguments: {
        title: '标题', html: '<section><p>hello</p></section>',
        coverImage: 'https://mmbiz.qpic.cn/cover.png',
      },
    })
    const data = parseText(res as never)
    expect(data.media_id).toBe('draft_mcp')
  })

  it('publish_draft 品牌相对封面走真实文件解析，并在本地校验阶段短路', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stylewx-publish-local-'))
    const prevBrandsPath = process.env.STYLEWX_BRANDS_PATH
    process.env.STYLEWX_BRANDS_PATH = join(root, 'brands')
    const coverDir = join(root, 'brands', 'tide-notes', 'assets')
    mkdirSync(coverDir, { recursive: true })
    writeFileSync(
      join(coverDir, 'cover.png'),
      Buffer.from(
        '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
          '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
        'hex',
      ),
    )
    try {
      // 真实 WeChatClient，凭据为空、baseUrl 指向本地未监听端口：只验证本地阶段，
      // 不伪造 token / 素材 / 草稿成功响应，也不连接外部服务。
      const wechat = new WeChatClient({ appId: '', appSecret: '', baseUrl: 'http://127.0.0.1:1' })
      const { client } = await startClient({ wechat })

      const invalid = await client.callTool({
        name: 'publish_draft',
        arguments: {
          title: '本地校验',
          html: '<section><script>x</script></section>',
          coverImage: 'assets/cover.png',
          brand: 'tide-notes',
        },
      })
      expect((invalid as { isError?: boolean }).isError).toBe(true)
      expect(parseText(invalid as never).error.code).toBe('validation_failed')

      const noBrand = parseText((await client.callTool({
        name: 'publish_draft',
        arguments: {
          title: '缺基准',
          html: '<section><p>正文</p></section>',
          coverImage: 'assets/cover.png',
        },
      })) as never)
      expect(noBrand.error.code).toBe('missing_cover')
      expect(String(noBrand.error.message)).toContain('没有提供解析基准')

      const resolved = parseText((await client.callTool({
        name: 'publish_draft',
        arguments: {
          title: '真实封面',
          html: '<section><p>正文</p></section>',
          coverImage: 'assets/cover.png',
          brand: 'tide-notes',
        },
      })) as never)
      // 真实封面文件读取成功后才会进入取 token；本地关闭端口连接失败，不再报缺解析基准。
      expect(resolved.error.code).toBe('publish_failed')
      expect(String(resolved.error.message)).not.toContain('没有提供解析基准')
      expect(String(resolved.error.message)).not.toContain('封面图无法解析')
    } finally {
      if (prevBrandsPath === undefined) delete process.env.STYLEWX_BRANDS_PATH
      else process.env.STYLEWX_BRANDS_PATH = prevBrandsPath
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('tweak_theme 做确定性微调并回传改动字段', async () => {
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'tweak_theme',
      arguments: { theme: 'tech-minimal', tokens: { primaryColor: '#ff6600', fontSize: '17px', radius: '16px' } },
    })
    const data = parseText(res as never)
    expect(data.ok).toBe(true)
    expect(data.theme.tokens.primaryColor).toBe('#ff6600')
    expect(data.theme.tokens.fontSize).toBe('17px')
    expect(data.theme.tokens.radius).toBe('16px')
    expect(data.changed).toContain('tokens.primaryColor')
  })

  it('tweak_theme 非法值返回明确错误', async () => {
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'tweak_theme',
      arguments: { theme: 'tech-minimal', tokens: { primaryColor: 'not-a-color' } },
    })
    const data = parseText(res as never)
    expect(data.error.code).toBe('invalid_theme_patch')
    expect(String(data.error.hint)).toContain('颜色')
  })

  it('render_fragment 默认不回 HTML，返回组件清单与校验', async () => {
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'render_fragment',
      arguments: {
        markdown: ':::card{title="片段标题"}\n正文\n:::',
        theme: 'tech-minimal',
        includeScreenshot: false,
      },
    })
    const data = parseText(res as never)
    expect(data.html).toBeUndefined()
    expect(data.components.map((c: { name: string }) => c.name)).toEqual(['card'])
    expect(data.validation.pass).toBe(true)
  })

  it('render_fragment 可显式要求 HTML', async () => {
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'render_fragment',
      arguments: { markdown: ':::badge{text="新"}\n:::', theme: 'tech-minimal', includeHtml: true, includeScreenshot: false },
    })
    const data = parseText(res as never)
    expect(String(data.html)).toContain('新')
  })

  it('save_article 落盘到允许的根目录并返回编辑器地址', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swx-'))
    process.env.STYLEWX_ARTICLES_DIR = dir
    process.env.STYLEWX_EDITOR_URL = 'http://localhost:3777'
    try {
      const { client } = await startClient()
      const res = await client.callTool({
        name: 'save_article',
        arguments: { markdown: '# 测试标题\n\n正文。', path: 'draft/test.md' },
      })
      const data = parseText(res as never)
      expect(readFileSync(data.path, 'utf8')).toContain('测试标题')
      expect(String(data.editorUrl)).toContain('/editor?file=')
      expect(String(data.path).startsWith(dir)).toBe(true)
    } finally {
      delete process.env.STYLEWX_ARTICLES_DIR
      delete process.env.STYLEWX_EDITOR_URL
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('save_article 拒绝写到允许根之外（writeRoots = 文章根 + 主目录）', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swx-'))
    process.env.STYLEWX_ARTICLES_DIR = dir
    try {
      const { client } = await startClient()
      // C:\Program Files 在任何允许根之外（Windows）；POSIX 上用 /usr/local
      const outside = process.platform === 'win32' ? 'C:\\Program Files\\escape.md' : '/usr/local/escape.md'
      const res = await client.callTool({
        name: 'save_article',
        arguments: { markdown: '内容', path: outside },
      })
      const data = parseText(res as never)
      expect(data.error.code).toBe('path_not_allowed')
    } finally {
      delete process.env.STYLEWX_ARTICLES_DIR
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('tweak_theme 支持组件级样式覆盖（components）', async () => {
    const { client } = await startClient()
    const res = await client.callTool({
      name: 'tweak_theme',
      arguments: {
        theme: 'tech-minimal',
        components: { card: { root: { padding: '20px' }, title: { 'font-size': '19px' } } },
      },
    })
    const data = parseText(res as never)
    expect(data.ok).toBe(true)
    expect(data.theme.components.card.root.padding).toBe('20px')
    expect(data.changed).toContain('components.card.title.font-size')
  })

  it('list_components 返回每个组件可定制的部位', async () => {
    const { client } = await startClient()
    const res = await client.callTool({ name: 'list_components', arguments: {} })
    const data = parseText(res as never)
    const card = data.components.find((c: { name: string }) => c.name === 'card')
    expect(card.slots).toContain('title')
    expect(card.slots).toContain('body')
    const badge = data.components.find((c: { name: string }) => c.name === 'badge')
    expect(badge.slots).toEqual(['root', '*'])
  })

  it('save_component 定义自定义组件，list_components 能查到并标注 origin=user', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swx-c-'))
    process.env.STYLEWX_COMPONENTS_PATH = join(dir, 'components.json')
    try {
      const { client } = await startFullClient()
      const saved = await client.callTool({
        name: 'save_component',
        arguments: {
          name: 'brand-quote',
          description: '品牌引言卡',
          template:
            '<div data-swx-slot="card" style="color:{{theme.primary}}">' +
            '<div data-swx-slot="title">{{title}}</div>{{body}}</div>',
          slots: ['card', 'title'],
        },
      })
      const savedData = parseText(saved as never)
      expect(savedData.component.name).toBe('brand-quote')

      const list = await client.callTool({ name: 'list_components', arguments: {} })
      const listData = parseText(list as never)
      const custom = listData.components.find((c: { name: string }) => c.name === 'brand-quote')
      expect(custom.origin).toBe('user')
      expect(custom.slots).toContain('title')
      const builtin = listData.components.find((c: { name: string }) => c.name === 'card')
      expect(builtin.origin).toBe('builtin')

      const del = await client.callTool({ name: 'delete_component', arguments: { name: 'brand-quote' } })
      expect(parseText(del as never).deleted).toBe('brand-quote')
    } finally {
      delete process.env.STYLEWX_COMPONENTS_PATH
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('save_component 拒绝含 script 的模板', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'swx-c-'))
    process.env.STYLEWX_COMPONENTS_PATH = join(dir, 'components.json')
    try {
      const { client } = await startFullClient()
      const res = await client.callTool({
        name: 'save_component',
        arguments: { name: 'bad-one', template: '<div><script>alert(1)</script></div>' },
      })
      const data = parseText(res as never)
      expect(data.error.code).toBe('invalid_component')
      expect(String(data.error.message)).toContain('script')
    } finally {
      delete process.env.STYLEWX_COMPONENTS_PATH
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
describe('STYLEWX_MCP_TOOLSET（默认 lean / full 显式全量 / slim 等价别名）', () => {
  const LEAN_NAMES = [
    'brand_apply',
    'brand_interview',
    'brand_list',
    'brand_save',
    'list_components',
    'list_themes',
    'publish_draft',
    'render_fragment',
    'render_preview',
    'review_article',
    'save_article',
    'save_theme',
    'tweak_theme',
    'validate_article',
  ]
  const FULL_NAMES = [
    'analyze_article',
    'brand_apply',
    'brand_attach_assets',
    'brand_delete',
    'brand_doctor',
    'brand_export',
    'brand_import',
    'brand_interview',
    'brand_learn',
    'brand_list',
    'brand_save',
    'brand_validate',
    'delete_component',
    'export_theme',
    'generate_theme',
    'list_components',
    'list_saved_themes',
    'list_themes',
    'publish_draft',
    'render_fragment',
    'render_preview',
    'review_article',
    'save_article',
    'save_component',
    'save_theme',
    'tweak_theme',
    'upload_video',
    'validate_article',
  ]

  async function toolsFor(raw: string | undefined) {
    let tools: Array<{ name: string; description?: string; inputSchema?: unknown }> = []
    await withEnv({ STYLEWX_MCP_TOOLSET: raw }, async () => {
      const { client } = await startClient()
      tools = (await client.listTools()).tools
    })
    return tools
  }

  it('未设置 / lean / slim 暴露同一份 14 工具定义，full 暴露完整 28 工具', async () => {
    const unset = await toolsFor(undefined)
    const lean = await toolsFor('lean')
    const slim = await toolsFor('slim')
    const full = await toolsFor('full')

    expect(unset.map((t) => t.name).sort()).toEqual(LEAN_NAMES)
    expect(unset).toHaveLength(14)
    expect(lean).toEqual(unset)
    expect(slim).toEqual(unset)
    expect(full.map((t) => t.name).sort()).toEqual(FULL_NAMES)
    expect(full).toHaveLength(28)
    // lean 工具定义不能把 agent 指向被移除的工具（如 generate_theme）。
    for (const hidden of FULL_NAMES.filter((n) => !LEAN_NAMES.includes(n))) {
      expect(JSON.stringify(unset), `lean 定义不应提及未注册工具 ${hidden}`).not.toContain(hidden)
    }
  })

  it('非法工具集值在创建 Server 时 fast-fail', async () => {
    for (const bad of ['tiny', '', 'LEAN', 'SLIM', 'FULL', ' lean', 'full ', 'slim ']) {
      await withEnv({ STYLEWX_MCP_TOOLSET: bad }, () => {
        expect(() => createMcpServer(), `非法值 ${JSON.stringify(bad)} 应被拒绝`).toThrow(/STYLEWX_MCP_TOOLSET/)
      })
    }
  })

  it('默认 lean 主流程真实调用（真实 MCP 传输 + 本地临时存储，无 mock）', async () => {
    const root = mkdtempSync(join(tmpdir(), 'stylewx-lean-'))
    try {
      await withEnv(
        {
          STYLEWX_MCP_TOOLSET: undefined,
          STYLEWX_BRANDS_PATH: join(root, 'brands'),
          STYLEWX_THEMES_PATH: join(root, 'themes.json'),
          STYLEWX_COMPONENTS_PATH: join(root, 'components.json'),
          STYLEWX_ARTICLES_DIR: join(root, 'articles'),
          STYLEWX_EDITOR_URL: 'http://localhost:3777',
        },
        async () => {
          const { client } = await startClient()
          const call = async (name: string, args: Record<string, unknown>) =>
            parseText((await client.callTool({ name, arguments: args })) as never)

          const themes = await call('list_themes', {})
          expect(themes.themes.length).toBeGreaterThanOrEqual(6)

          const components = await call('list_components', {})
          expect(components.components.length).toBeGreaterThanOrEqual(18)

          const interview = await call('brand_interview', {})
          expect(interview.sections.length).toBeGreaterThanOrEqual(4)

          const theme = {
            name: 'lean-brand',
            description: '精简模式测试主题',
            tokens: {
              primaryColor: '#1D5C4A',
              textColor: '#2A2A26',
              fontSize: '15px',
              lineHeight: 1.85,
              fontFamily: "-apple-system, 'PingFang SC', sans-serif",
              spacing: { block: '20px' },
            },
            blocks: {
              h1: { 'font-size': '30px', color: '{{primaryColor}}', 'font-weight': 'bold' },
              h2: { 'font-size': '22px', color: '{{primaryColor}}', 'font-weight': 'bold' },
              p: { 'font-size': '15px', color: '{{textColor}}', 'line-height': '{{lineHeight}}' },
            },
          }
          const savedBrand = await call('brand_save', {
            name: 'lean-brand',
            description: '精简模式测试号，气质：克制',
            rationale: '主色采自测试主题的深松绿，用于验证精简模式的品牌落盘',
            theme,
          })
          expect(savedBrand.profile.name).toBe('lean-brand')

          const brands = await call('brand_list', {})
          expect(brands.brands.map((b: { name: string }) => b.name)).toContain('lean-brand')

          const applied = await call('brand_apply', { name: 'lean-brand' })
          expect(applied.theme.name).toBe('lean-brand')

          const tweaked = await call('tweak_theme', {
            theme: applied.theme,
            tokens: { primaryColor: '#7C3AED' },
          })
          expect(tweaked.ok).toBe(true)
          expect(tweaked.theme.tokens.primaryColor).toBe('#7C3AED')

          const savedTheme = await call('save_theme', { theme: tweaked.theme, name: 'lean-tweaked' })
          expect(savedTheme.theme.name).toBe('lean-tweaked')
          const themesAfter = await call('list_themes', {})
          expect(themesAfter.themes.map((t: { name: string }) => t.name)).toContain('lean-tweaked')

          const fragment = await call('render_fragment', {
            markdown: ':::card{title="片段"}\n正文\n:::',
            theme: 'lean-tweaked',
            includeScreenshot: false,
          })
          expect(fragment.components.map((c: { name: string }) => c.name)).toEqual(['card'])
          expect(fragment.diagnostics).toEqual([])
          expect(fragment.validation.pass).toBe(true)

          const preview = await call('render_preview', {
            markdown: '# 标题\n\n正文。',
            theme: 'lean-tweaked',
          })
          expect(preview.html).not.toContain('<style')
          expect(preview.validation.pass).toBe(true)

          const validation = await call('validate_article', {
            html: '<section><script>x</script><p>ok</p></section>',
          })
          expect(validation.report.pass).toBe(false)

          const review = await call('review_article', {
            markdown: '# 标题\n\n正文'.repeat(50),
            theme: tweaked.theme,
          })
          expect(typeof review.pass).toBe('boolean')

          const saved = await call('save_article', {
            markdown: '# 测试标题\n\n正文。',
            path: 'draft/lean.md',
          })
          expect(readFileSync(saved.path, 'utf8')).toContain('测试标题')
          expect(String(saved.editorUrl)).toContain('/editor?file=')

          const published = await client.callTool({
            name: 'publish_draft',
            arguments: { title: '标题', markdown: '# 标题\n\n正文。', theme: 'lean-tweaked' },
          })
          expect((published as { isError?: boolean }).isError).toBe(true)
          expect(parseText(published as never).error.code).toBe('missing_wechat_credential')

          // lean 的服务端错误提示也不能推荐未注册的 generate_theme。
          for (const [name, args] of [
            ['render_preview', { markdown: '# 标题\n\n正文。', theme: { name: 'bad-theme' } }],
            ['save_theme', { theme: { name: 'bad-theme' } }],
          ] as const) {
            const failed = parseText((await client.callTool({ name, arguments: args })) as never)
            expect(failed.error.code).toBe('invalid_theme')
            expect(failed.error.hint).toContain('list_themes')
            expect(failed.error.hint).not.toContain('generate_theme')
          }
        },
      )
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('lean（含默认与 slim 别名）下被移除的工具不可调用', async () => {
    for (const raw of [undefined, 'lean', 'slim'] as const) {
      await withEnv({ STYLEWX_MCP_TOOLSET: raw }, async () => {
        const { client } = await startClient()
        const res = await client.callTool({ name: 'generate_theme', arguments: { prompt: '科技风' } })
        expect((res as { isError?: boolean }).isError).toBe(true)
        const text = (res as { content: Array<{ text?: string }> }).content.map((c) => c.text ?? '').join('')
        expect(text).toContain('Tool generate_theme not found')
      })
    }
  })
})

describe('server 元数据', () => {
  it('initialize 握手返回的版本与 package.json 一致', async () => {
    // 回归：SERVER_VERSION 曾经硬编码成 '0.1.0'，连发三个版本都没人发现，
    // 客户端 initialize 时看到的 serverInfo.version 一直停在 0.1.0。
    // 这里直接比对包元数据，版本升级后忘了同步就会红。
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      name: string
      version: string
    }
    const { client } = await startClient()
    const info = client.getServerVersion()
    expect(info?.name).toBe(SERVER_NAME)
    expect(info?.version).toBe(pkg.version)
    expect(info?.version).not.toBe('dev')
  })
})
