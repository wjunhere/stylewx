import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { WeChatClient } from '@stylewx/publisher'
import { getPresetTheme } from '@stylewx/theme'
import {
  brandDoctor,
  brandSave,
  importHtmlToMarkdown,
  installBrandBytes,
  listThemesWithOrigin,
  loadArticleFile,
  packBrandBytes,
  publishDraft,
  renderCoverImage,
  renderEditorPreview,
  saveTheme,
  storeUploadedImage,
  themeCoverPalette,
  validateBundleBytes,
} from './index.js'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

const ENV_KEYS = [
  'STYLEWX_THEMES_PATH',
  'STYLEWX_BRANDS_PATH',
  'STYLEWX_COMPONENTS_PATH',
  'STYLEWX_ARTICLES_DIR',
  'STYLEWX_ASSETS_DIR',
] as const

function theme(name: string) {
  return {
    name,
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
}

function codeOf(error: unknown): string | undefined {
  return (error as { error?: { code?: string } })?.error?.code
}

let root = ''
let prev: Record<string, string | undefined> = {}

function useEnv(base: string): void {
  process.env.STYLEWX_BRANDS_PATH = join(base, 'brands')
  process.env.STYLEWX_THEMES_PATH = join(base, 'themes.json')
  process.env.STYLEWX_COMPONENTS_PATH = join(base, 'components.json')
  process.env.STYLEWX_ARTICLES_DIR = join(base, 'articles')
  process.env.STYLEWX_ASSETS_DIR = join(base, 'assets')
}

describe('service 边界：入口业务规则收回 service', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'stylewx-boundary-'))
    prev = {}
    for (const key of ENV_KEYS) prev[key] = process.env[key]
    useEnv(join(root, 'env-a'))
  })

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const value = prev[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    rmSync(root, { recursive: true, force: true })
  })

  it('主题清单带来源且预置同名不被已保存副本改写', () => {
    saveTheme({ ...getPresetTheme('academic')! }, { file: process.env.STYLEWX_THEMES_PATH })
    saveTheme({ ...getPresetTheme('academic')!, name: 'my-saved-theme' }, { file: process.env.STYLEWX_THEMES_PATH })
    const { themes } = listThemesWithOrigin()
    expect(themes.find((t) => t.name === 'academic')?.origin).toBe('preset')
    expect(themes.find((t) => t.name === 'my-saved-theme')?.origin).toBe('saved')
    expect(themeCoverPalette(themes.find((t) => t.name === 'academic')!)).toEqual({
      top: expect.stringMatching(/^#[0-9a-f]{6}$/i),
      bottom: expect.stringMatching(/^#[0-9a-f]{6}$/i),
    })
  })

  it('编辑器预览：默认主题、可选占位图、始终不截图', async () => {
    const plain = await renderEditorPreview({ markdown: '# 标题\n\n正文' })
    expect(plain.theme.name).toBe('magazine')
    expect(plain.html).toContain('标题')
    expect((plain as unknown as { screenshotPng?: unknown }).screenshotPng).toBeUndefined()

    const withImage = '![示例](https://example.com/a.png)'
    const shown = await renderEditorPreview({ markdown: withImage, placeholders: true })
    expect(shown.html).toContain('data:image/svg+xml')
    const kept = await renderEditorPreview({ markdown: withImage })
    expect(kept.html).not.toContain('data:image/svg+xml')

    let caught: unknown
    try {
      await renderEditorPreview({ markdown: '' })
    } catch (error) {
      caught = error
    }
    expect(codeOf(caught)).toBe('missing_content')
  })

  it('HTML 导入：真解析并给出空输入错误', () => {
    const result = importHtmlToMarkdown('<h1>导入标题</h1><p>正文 <strong>加粗</strong></p>')
    expect(result.title).toBe('导入标题')
    expect(result.markdown).toContain('正文')
    expect(result.markdown).toContain('**加粗**')
    let caught: unknown
    try {
      importHtmlToMarkdown('   ')
    } catch (error) {
      caught = error
    }
    expect(codeOf(caught)).toBe('missing_content')
  })

  it('上传图片：未超预算保留原字节、落盘并返回可访问 URL', async () => {
    const result = await storeUploadedImage(new Uint8Array(PNG_1X1), 'image/png')
    expect(result.changed).toBe(false)
    expect(result.overBudget).toBe(false)
    expect(result.note).toBe('')
    expect(result.width).toBe(1)
    expect(result.height).toBe(1)
    expect(result.url).toMatch(/^\/editor\/api\/asset\//)
    const fileName = decodeURIComponent(result.url.split('/').pop()!)
    const saved = readFileSync(join(process.env.STYLEWX_ASSETS_DIR!, fileName))
    expect(saved.equals(PNG_1X1)).toBe(true)
  })

  it('读取文章：剥 front-matter、推断标题、限制文章根目录', () => {
    const articles = process.env.STYLEWX_ARTICLES_DIR!
    mkdirSync(articles, { recursive: true })
    const file = join(articles, 'note.md')
    writeFileSync(
      file,
      '---\ntitle: 带元信息的标题\ntheme: dusk-convergence\n---\n\n# 正文标题\n\n正文段落。\n',
      'utf8',
    )
    const loaded = loadArticleFile(file)
    expect(loaded.title).toBe('带元信息的标题')
    expect(loaded.theme).toBe('dusk-convergence')
    expect(loaded.markdown).toBe('# 正文标题\n\n正文段落。\n')

    const fallback = join(articles, 'heading.md')
    writeFileSync(fallback, '# 从一级标题取标题\n\n正文。\n', 'utf8')
    expect(loadArticleFile(fallback).title).toBe('从一级标题取标题')

    let missing: unknown
    try {
      loadArticleFile('')
    } catch (error) {
      missing = error
    }
    expect(codeOf(missing)).toBe('missing_path')

    let outside: unknown
    try {
      loadArticleFile(resolve(articles, '..', 'outside.md'))
    } catch (error) {
      outside = error
    }
    expect(codeOf(outside)).toBe('path_not_allowed')

    const big = join(articles, 'big.md')
    writeFileSync(big, '')
    truncateSync(big, 4 * 1024 * 1024 + 1)
    let tooLarge: unknown
    try {
      loadArticleFile(big)
    } catch (error) {
      tooLarge = error
    }
    expect(codeOf(tooLarge)).toBe('file_too_large')

    const folder = join(articles, 'folder')
    mkdirSync(folder)
    let notFile: unknown
    try {
      loadArticleFile(folder)
    } catch (error) {
      notFile = error
    }
    expect(codeOf(notFile)).toBe('load_failed')
    expect((notFile as { error?: { message?: string } }).error?.message).toContain('不是普通文件')

    let missingFile: unknown
    try {
      loadArticleFile(join(articles, 'missing.md'))
    } catch (error) {
      missingFile = error
    }
    expect(codeOf(missingFile)).toBe('load_failed')
  })

  it('品牌包字节接口：pack → validate → install 与文件路径等价', () => {
    brandSave({
      name: 'tide-notes',
      displayName: '潮汐手记',
      description: '生活方式号，气质：温暖、治愈',
      rationale: '主色采自海边礁石的青苔绿，压低饱和度模拟油墨印刷质感',
      theme: theme('tide-notes'),
      logo: 'assets/logo-a.png',
    })
    const brandDir = join(process.env.STYLEWX_BRANDS_PATH!, 'tide-notes')
    mkdirSync(join(brandDir, 'assets'), { recursive: true })
    writeFileSync(join(brandDir, 'assets', 'logo-a.png'), PNG_1X1)

    const packed = packBrandBytes('tide-notes', { version: '1.2.3' })
    expect(packed.fileName).toBe('tide-notes-1.2.3.brand')
    expect(packed.bytes[0]).toBe(0x50)
    const validation = validateBundleBytes(packed.bytes, packed.fileName)
    expect(validation.ok).toBe(true)
    expect(validation.issues).toEqual([])

    const bad = validateBundleBytes(new TextEncoder().encode('不是 zip'), 'bad.brand')
    expect(bad.ok).toBe(false)
    expect(bad.issues.join(' ')).toContain('bad.brand')

    useEnv(join(root, 'env-b'))
    const installed = installBrandBytes(packed.bytes, { fileName: packed.fileName })
    expect(installed.name).toBe('tide-notes')
    expect(installed.upgraded).toBe(false)
    expect(existsSync(join(process.env.STYLEWX_BRANDS_PATH!, 'tide-notes', 'profile.json'))).toBe(true)
    expect(brandDoctor().ok).toBe(true)
  })

  it('封面生成统一解析主题，非法主题在进入渲染前报 invalid_theme', async () => {
    let caught: unknown
    try {
      await renderCoverImage({ title: '封面', theme: { name: 'bad' } })
    } catch (error) {
      caught = error
    }
    expect(codeOf(caught)).toBe('invalid_theme')
  })

  it('publishDraft 在本地短路：缺标题 / 非法稿 / 缺本地图 / 缺封面', async () => {
    // 真实客户端但 appId/secret 为空；下面所有路径都必须在触网前失败。
    const client = new WeChatClient({ appId: '', appSecret: '', baseUrl: 'http://127.0.0.1:1' })

    const noTitle = await publishDraft(client, { markdown: '# 标题\n\n正文', theme: 'magazine', title: '   ' })
    expect((noTitle as { error?: { code?: string } }).error?.code).toBe('missing_title')

    const invalid = await publishDraft(client, {
      content: '<section><script>x</script></section>',
      title: '标题',
    })
    expect((invalid as { error?: { code?: string } }).error?.code).toBe('validation_failed')

    const missingFile = join(root, 'missing.png')
    const missingBody = await publishDraft(client, {
      content: `<section><p>正文</p><img src="${pathToFileURL(missingFile).href}"></section>`,
      title: '标题',
      brand: 'tide-notes',
    })
    expect((missingBody as { error?: { code?: string } }).error?.code).toBe('draft_image_failed')
    expect((missingBody as { error?: { message?: string } }).error?.message).toContain('missing.png')

    const missingCover = await publishDraft(client, {
      content: '<section><p>正文</p></section>',
      title: '标题',
      coverImage: 'assets/nope.png',
      brand: 'tide-notes',
    })
    expect((missingCover as { error?: { code?: string } }).error?.code).toBe('missing_cover')
  })
})
