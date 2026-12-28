import { fork } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { PRESET_THEMES } from '@stylewx/theme'
import { deleteTheme, listSavedThemes, saveTheme } from './theme-store.js'
import { deleteUserComponent, listUserComponents, saveUserComponent } from './component-store.js'
import { brandSave, readBrandProfile } from './brand-store.js'
import { renderPreview } from './render.js'
import { saveArticle } from './save-article.js'

let root: string
let themes: string
let components: string
const theme = { ...PRESET_THEMES[0]!, name: 'custom' }
const def = { name: 'custom', template: '<p>正文</p>' }
const brand = { name: 'sample', theme, description: '测试品牌', rationale: '从标志中选择辨识度高的主色' }
const previous = new Map<string, string | undefined>()

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'stylewx-storage-'))
  themes = join(root, 'themes.json')
  components = join(root, 'components.json')
  for (const [key, value] of Object.entries({
    STYLEWX_THEMES_PATH: themes,
    STYLEWX_COMPONENTS_PATH: components,
    STYLEWX_BRANDS_PATH: join(root, 'brands'),
    STYLEWX_ARTICLES_DIR: root,
  })) {
    previous.set(key, process.env[key])
    process.env[key] = value
  }
})

afterEach(() => {
  for (const [key, value] of previous) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(root, { recursive: true, force: true })
})

it('真实截断后读、写、删除和预览都报错，原件逐字节不变', async () => {
  saveTheme(theme)
  saveUserComponent(def)
  for (const file of [themes, components]) {
    truncateSync(file, readFileSync(file).length - 1)
    const original = readFileSync(file)
    const actions = file === themes
      ? [listSavedThemes, () => saveTheme(theme), () => deleteTheme(theme.name)]
      : [listUserComponents, () => saveUserComponent(def), () => deleteUserComponent(def.name)]
    for (const action of actions) {
      expect(action).toThrow(expect.objectContaining({ error: expect.objectContaining({ message: expect.stringContaining(file) }) }))
    }
    expect(readFileSync(file)).toEqual(original)
  }
  await expect(renderPreview('正文', theme, { includeScreenshot: false })).rejects.toMatchObject({ error: { code: 'store_corrupted' } })
})

it('整库校验拒绝局部损坏、错误来源表和错误根节点', () => {
  for (const value of [{}, [theme, {}], { themes: [theme], origins: { custom: 42 } }, [theme, theme]]) {
    writeFileSync(themes, JSON.stringify(value))
    expect(() => saveTheme(theme)).toThrow()
    expect(readFileSync(themes, 'utf8')).toBe(JSON.stringify(value))
  }
  writeFileSync(components, JSON.stringify([def, { name: 'bad' }]))
  expect(() => saveUserComponent(def)).toThrow()
  mkdirSync(join(root, 'directory'))
  expect(() => listUserComponents({ file: join(root, 'directory') })).toThrow()
})

it('旧数组升级保留条目和上一版，后续修改保留品牌来源', () => {
  writeFileSync(themes, JSON.stringify([theme]))
  writeFileSync(components, JSON.stringify([def]))
  saveTheme({ ...theme, name: 'other' }, { origin: 'brand:other' })
  saveUserComponent({ ...def, name: 'other' })
  expect(readFileSync(join(root, '.themes.json.stylewx.bak'), 'utf8')).toBe(JSON.stringify([theme]))
  expect(readFileSync(join(root, '.components.json.stylewx.bak'), 'utf8')).toBe(JSON.stringify([def]))
  expect(listUserComponents().map(c => c.name)).toEqual(['custom', 'other'])
  expect(() => deleteTheme('custom')).toThrow()
  deleteTheme('custom', { allowUnknown: true })
  expect(listSavedThemes().origins.other).toBe('brand:other')
  expect(() => deleteTheme('other')).toThrow()
})

it('派生库损坏时保留新档案和损坏库，档案损坏时拒绝覆盖', () => {
  writeFileSync(themes, '{')
  expect(() => brandSave(brand)).toThrow()
  expect(readBrandProfile(brand.name).description).toBe(brand.description)
  expect(readFileSync(themes, 'utf8')).toBe('{')
  const profile = join(root, 'brands', brand.name, 'profile.json')
  writeFileSync(profile, '{')
  expect(() => brandSave(brand)).toThrow()
  expect(readFileSync(profile, 'utf8')).toBe('{')
})

it.skipIf(process.getuid?.() === 0)('只读文章不能通过替换绕过写权限', () => {
  const { path } = saveArticle({ markdown: '原文', path: 'article.md' })
  chmodSync(path, 0o400)
  try {
    expect(() => saveArticle({ markdown: '修改', path })).toThrow()
    expect(readFileSync(path, 'utf8')).toBe('原文')
  } finally {
    chmodSync(path, 0o600)
  }
})

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('目录无写权限时拒绝保存，文章保持原样', () => {
  const { path } = saveArticle({ markdown: '原文', path: 'article.md' })
  chmodSync(root, 0o500)
  try {
    expect(() => saveArticle({ markdown: '修改', path })).toThrow()
    expect(readFileSync(path, 'utf8')).toBe('原文')
    expect(() => saveTheme(theme)).toThrow()
  } finally {
    chmodSync(root, 0o700)
  }
})

function writer(prefix: string) {
  const child = fork(new URL('../tests/storage-writer.ts', import.meta.url), [prefix], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    execArgv: ['--import', 'tsx'],
  })
  const exit = once(child, 'exit')
  const ready = Promise.race([once(child, 'message'), exit.then(() => { throw new Error('子进程提前退出') })])
  return { child, ready, exit }
}

it('持锁进程被杀后可恢复，两进程同时更新主题、组件和品牌记录不丢项', async () => {
  brandSave(brand)
  const original = readFileSync(themes)
  const held = writer('hold')
  const prefixes = ['left', 'right']
  const workers = prefixes.map(writer)
  try {
    const [lock] = await Promise.all([held.ready, ...workers.map(w => w.ready)])
    expect(lock[0]).toBe('locked')
    const writing = workers.map(w => once(w.child, 'message'))
    for (const w of workers) w.child.send('start')
    await Promise.all(writing)
    expect(readFileSync(themes)).toEqual(original)
    held.child.kill('SIGKILL')
    await held.exit
    for (const w of workers) expect(await w.exit).toEqual([0, null])
  } finally {
    for (const w of [held, ...workers]) w.child.kill()
    await Promise.all([held, ...workers].map(w => w.exit))
  }
  const names = prefixes.flatMap(prefix => Array.from({ length: 8 }, (_, i) => prefix + '-' + i))
  expect(listSavedThemes().themes.map(t => t.name).sort()).toEqual([...names, 'sample'])
  expect(listUserComponents().map(c => c.name).sort()).toEqual(names)
  expect(readBrandProfile('sample').learnings.map(l => l.note).sort()).toEqual(names)
}, 30000)
