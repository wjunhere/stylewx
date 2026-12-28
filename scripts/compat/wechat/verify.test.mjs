import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  analyzeHtml,
  assertRedacted,
  compareHtml,
  loadManifest,
  loadReadbackFile,
  runVerification,
} from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '../../..')
const BASELINE = JSON.parse(readFileSync(join(REPO, 'packages/core/src/registry-compat.baseline.json'), 'utf8'))
const realHtml = (name) => BASELINE.components[name].html

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'stylewx-wechat-compat-'))
}

function writeCase(dir, { id, component, title = '示例标题', html, staticStatus = 'pass' }) {
  writeFileSync(join(dir, `${id}.html`), html, 'utf8')
  return { id, component, title, html: `${id}.html`, staticStatus }
}

function writeManifest(dir, cases) {
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: 1, cases }, null, 2), 'utf8')
}

function readbackFromHtml(dir, name, content) {
  mkdirSync(join(dir, 'readbacks'), { recursive: true })
  const file = join(dir, 'readbacks', `${name}.html`)
  writeFileSync(file, content, 'utf8')
  return file
}

test('analyzeHtml 从仓内真实基线 HTML 提取组件与样式/图片摘要', () => {
  const analysis = analyzeHtml(realHtml('image'))
  assert.equal(analysis.components.length, 1)
  const component = analysis.components[0]
  assert.equal(component.name, 'image')
  assert.equal(component.tag, 'section')
  assert.equal(component.profile.images.length, 1)
  assert.ok(component.profile.styles.length > 5)
  assert.equal(component.profile.text, '图注文字')
})

test('没有真实读回 → untested，保留原始基线且不伪造 pass', () => {
  const dir = tempDir()
  try {
    writeManifest(dir, [writeCase(dir, { id: 'image-no-readback', component: 'image', html: realHtml('image') })])
    const result = runVerification({ dir })
    assert.equal(result.report.layer, 'wechat')
    assert.equal(result.summary.untested, 1)
    assert.equal(result.summary.pass, 0)
    const item = result.report.cases[0]
    assert.equal(item.status, 'untested')
    assert.equal(item.readback.present, false)
    assert.equal(item.readback.reason, 'no-real-readback')
    assert.equal(item.baseline.original.images.length, 1)
    assert.equal(item.baseline.original.images[0].host, 'example.com')
    assert.match(item.baseline.original.images[0].src, /^https:\/\/example\.com\/<path:/)
    assert.ok(!result.json.includes('example.com/a.jpg'))
    assertRedacted(result.json)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('读回内容与原始 HTML 一致 → pass（逐组件）', () => {
  const dir = tempDir()
  try {
    const html = realHtml('card')
    writeManifest(dir, [writeCase(dir, { id: 'card-ok', component: 'card', html })])
    const readback = readbackFromHtml(dir, 'card-ok', html)
    const result = runVerification({ dir, readback })
    assert.equal(result.summary.pass, 1)
    const item = result.report.cases[0]
    assert.equal(item.status, 'pass')
    assert.equal(item.readback.present, true)
    const names = item.checks.map((c) => c.name)
    assert.deepEqual(names, ['structure', 'styles', 'images', 'svg', 'text', 'metadata'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('同份读回 HTML 可覆盖 manifest 中多个组件 case', () => {
  const dir = tempDir()
  try {
    writeManifest(dir, [
      writeCase(dir, { id: 'image-shared', component: 'image', html: realHtml('image') }),
      writeCase(dir, { id: 'gallery-shared', component: 'gallery', html: realHtml('gallery') }),
    ])
    const shared = readbackFromHtml(
      dir,
      'shared',
      `<section>${realHtml('image')}${realHtml('gallery')}</section>`,
    )
    const result = runVerification({ dir, readback: shared })
    assert.equal(result.summary.pass, 2)
    assert.ok(!result.json.includes(shared))
    assert.ok(result.json.includes('readbacks/shared.html'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('图片外链迁移到 mmbiz → pass 且记录 expectedTransforms', () => {
  const dir = tempDir()
  try {
    const html = realHtml('image')
    const relocated = html.replaceAll(
      'https://example.com/a.jpg',
      'https://mmbiz.qpic.cn/mmbiz_png/abc123/640?wx_fmt=png',
    )
    writeManifest(dir, [writeCase(dir, { id: 'image-relocated', component: 'image', html })])
    const readback = readbackFromHtml(dir, 'image-relocated', relocated)
    const result = runVerification({ dir, readback })
    assert.equal(result.summary.pass, 1)
    const imagesCheck = result.report.cases[0].checks.find((c) => c.name === 'images')
    assert.equal(imagesCheck.status, 'pass')
    assert.equal(imagesCheck.detail.expectedTransforms.length, 1)
    assert.equal(imagesCheck.detail.expectedTransforms[0].relation, 'relocated-to-wechat')
    assert.ok(!result.json.includes('abc123/640'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('样式值被改写 → fail；已知 position 被过滤 → warn 而非 fail', () => {
  const dir = tempDir()
  try {
    const html = realHtml('card')
    const changed = html.replaceAll('#3a3232', '#000000')
    writeManifest(dir, [writeCase(dir, { id: 'card-style-changed', component: 'card', html })])
    const readback = readbackFromHtml(dir, 'card-style-changed', changed)
    const result = runVerification({ dir, readback })
    assert.equal(result.summary.fail, 1)
    const styles = result.report.cases[0].checks.find((c) => c.name === 'styles')
    assert.equal(styles.status, 'fail')
    assert.ok(styles.detail.changed.some((d) => d.property === 'color'))

    const originalWithPosition = html.replace(
      'style="margin:0 0 18px;background-color:#faf3f1',
      'style="margin:0 0 18px;position:relative;background-color:#faf3f1',
    )
    const dir2 = tempDir()
    try {
      writeManifest(dir2, [writeCase(dir2, { id: 'card-position', component: 'card', html: originalWithPosition })])
      const readback2 = readbackFromHtml(dir2, 'card-position', html)
      const result2 = runVerification({ dir: dir2, readback: readback2 })
      assert.equal(result2.summary.warn, 1)
      const styles2 = result2.report.cases[0].checks.find((c) => c.name === 'styles')
      assert.equal(styles2.status, 'warn')
      assert.ok(styles2.detail.missing.some((d) => d.property === 'position' && d.tier === 'banned'))
    } finally {
      rmSync(dir2, { recursive: true, force: true })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('组件标记丢失 / 图片丢失 → fail', () => {
  const dir = tempDir()
  try {
    const html = realHtml('gallery')
    const markerLost = html.replace('data-swx="gallery"', 'data-swx="other"')
    writeManifest(dir, [writeCase(dir, { id: 'gallery-marker', component: 'gallery', html })])
    const readback = readbackFromHtml(dir, 'gallery-marker', markerLost)
    const result = runVerification({ dir, readback })
    assert.equal(result.summary.fail, 1)
    const structure = result.report.cases[0].checks.find((c) => c.name === 'structure')
    assert.equal(structure.status, 'fail')

    const imgLost = html.replace(/<img[^>]*>/g, '')
    const dir2 = tempDir()
    try {
      writeManifest(dir2, [writeCase(dir2, { id: 'gallery-img', component: 'gallery', html })])
      const readback2 = readbackFromHtml(dir2, 'gallery-img', imgLost)
      const result2 = runVerification({ dir: dir2, readback: readback2 })
      assert.equal(result2.summary.fail, 1)
      const images = result2.report.cases[0].checks.find((c) => c.name === 'images')
      assert.equal(images.status, 'fail')
      assert.ok(images.failures.some((f) => f.rule === 'image-count-mismatch'))
    } finally {
      rmSync(dir2, { recursive: true, force: true })
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('draft/get JSON 读回：核对明确草稿 ID + 脱敏输出，不泄露 ID/URL 查询串', () => {
  const dir = tempDir()
  try {
    const draftId = 'DRAFTID_ABC1234567890_LONGENOUGH'
    const html = realHtml('image')
    writeManifest(dir, [writeCase(dir, { id: 'image-json', component: 'image', title: '示例标题', html })])
    const readbackContent = html.replaceAll(
      'https://example.com/a.jpg',
      'https://mmbiz.qpic.cn/mmbiz_png/privatepath123/640?token=supersecret123',
    )
    const jsonFile = join(dir, 'readbacks', 'draft.json')
    mkdirSync(dirname(jsonFile), { recursive: true })
    writeFileSync(
      jsonFile,
      JSON.stringify({
        media_id: draftId,
        title: '示例标题',
        fetchedAt: '2026-12-28T00:00:00Z',
        source: 'draft/get',
        news_item: [{ content: readbackContent, title: '示例标题' }],
      }),
      'utf8',
    )
    const result = runVerification({ dir, readback: jsonFile, draftId })
    assert.equal(result.summary.pass, 1)
    const item = result.report.cases[0]
    assert.equal(item.status, 'pass')
    assert.equal(item.readback.draftId, `sha256:${shaPrefix(draftId)}`)
    assert.equal(item.checks.find((c) => c.name === 'metadata').detail.draftIdMatch, 'matched')
    assert.ok(!result.json.includes(draftId))
    assert.ok(!result.json.includes('supersecret123'))
    assert.ok(!result.json.includes('privatepath123'))
    assert.ok(!result.json.includes('example.com/a.jpg'))
    assertRedacted(result.json)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

function shaPrefix(value) {
  return createHash('sha256').update(String(value)).digest('hex').slice(0, 16)
}

test('明确草稿 ID 与读回元数据不一致 → fail', () => {
  const dir = tempDir()
  try {
    const html = realHtml('card')
    writeManifest(dir, [writeCase(dir, { id: 'card-id-mismatch', component: 'card', html })])
    const jsonFile = join(dir, 'readbacks', 'draft.json')
    mkdirSync(dirname(jsonFile), { recursive: true })
    writeFileSync(jsonFile, JSON.stringify({ media_id: 'OTHER_DRAFT_ID_1234567890', news_item: [{ content: html }] }), 'utf8')
    const result = runVerification({ dir, readback: jsonFile, draftId: 'EXPECTED_DRAFT_ID_1234567890' })
    assert.equal(result.summary.fail, 1)
    assert.ok(result.json.includes('draft-id-mismatch'))
    assert.ok(!result.json.includes('OTHER_DRAFT_ID'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('readback-map / readback-dir 约定与共享草稿快照', () => {
  const dir = tempDir()
  try {
    const card = realHtml('card')
    const image = realHtml('image')
    writeManifest(dir, [
      writeCase(dir, { id: 'case-card', component: 'card', html: card }),
      writeCase(dir, { id: 'case-image', component: 'image', html: image }),
    ])
    const readbackDir = join(dir, 'readbacks')
    mkdirSync(readbackDir, { recursive: true })
    writeFileSync(join(readbackDir, 'case-card.html'), card, 'utf8')
    writeFileSync(join(readbackDir, 'case-image.html'), image, 'utf8')
    const perCase = runVerification({ dir, readbackDir })
    assert.equal(perCase.summary.pass, 2)
    assert.equal(perCase.report.cases[0].readback.matchedBy, 'case-id-filename')
    assert.equal(perCase.report.cases[1].readback.matchedBy, 'case-id-filename')

    const sharedDir = join(dir, 'shared-readbacks')
    mkdirSync(sharedDir, { recursive: true })
    writeFileSync(join(sharedDir, 'SHARED_DRAFT_1234567890.html'), `<section>${card}${image}</section>`, 'utf8')
    const shared = runVerification({ dir, readbackDir: sharedDir, draftId: 'SHARED_DRAFT_1234567890' })
    assert.equal(shared.summary.pass, 2)
    assert.equal(shared.report.cases[0].readback.matchedBy, 'draft-id-filename')
    assert.equal(shared.report.cases[1].readback.matchedBy, 'draft-id-filename')
    assert.ok(!shared.json.includes('SHARED_DRAFT'))

    const mapFile = join(dir, 'map.json')
    writeFileSync(
      mapFile,
      JSON.stringify({ cases: [{ id: 'case-card', file: 'readbacks/case-card.html' }, { id: 'case-image', file: 'readbacks/case-image.html' }] }),
      'utf8',
    )
    const mapped = runVerification({ dir, readbackMap: mapFile })
    assert.equal(mapped.summary.pass, 2)
    assert.equal(mapped.report.cases[0].readback.matchedBy, 'map')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('单文件 HTML 读回按明确草稿 ID 命名 → 元数据匹配通过且脱敏', () => {
  const dir = tempDir()
  try {
    const draftId = 'DRAFT_HTML_1234567890_ABC'
    const html = realHtml('card')
    writeManifest(dir, [writeCase(dir, { id: 'card-single-html', component: 'card', html })])
    const readbackFile = join(dir, `${draftId}.html`)
    writeFileSync(readbackFile, html, 'utf8')
    const result = runVerification({ dir, readback: readbackFile, draftId })
    assert.equal(result.summary.pass, 1)
    const metadata = result.report.cases[0].checks.find((c) => c.name === 'metadata')
    assert.equal(metadata.detail.draftIdMatch, 'matched-by-filename')
    assert.ok(!result.json.includes(draftId))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('manifest 校验：版本、路径越界、静态状态非法都拒绝', () => {
  const dir = tempDir()
  try {
    const badVersion = join(dir, 'bad-version.json')
    writeFileSync(badVersion, JSON.stringify({ version: 2, cases: [] }), 'utf8')
    assert.throws(() => loadManifest(dir, badVersion), /version/)
    const badPath = join(dir, 'bad-path.json')
    writeFileSync(badPath, JSON.stringify({ version: 1, cases: [{ id: 'x', component: 'card', title: 't', html: '../outside.html', staticStatus: 'pass' }] }), 'utf8')
    assert.throws(() => loadManifest(dir, badPath), /越出 DIR/)
    const badStatus = join(dir, 'bad-status.json')
    writeFileSync(badStatus, JSON.stringify({ version: 1, cases: [{ id: 'x', component: 'card', title: 't', html: 'x.html', staticStatus: 'ok' }] }), 'utf8')
    assert.throws(() => loadManifest(dir, badStatus), /staticStatus/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('只读边界：拒绝远程读回/凭据文件；源码不含网络或环境凭据读取', () => {
  assert.throws(() => loadReadbackFile('https://example.com/draft.html'), /本地文件/)
  assert.throws(() => loadReadbackFile(join(HERE, '.env')), /凭据|扩展名/)
  for (const name of ['lib.mjs', 'verify.mjs']) {
    const source = readFileSync(join(HERE, name), 'utf8')
    assert.ok(!/from\s+['"]node:(?:http|https|net|tls)['"]/.test(source), `${name} 不应引入网络模块`)
    assert.ok(!/\bfetch\s*\(/.test(source), `${name} 不应调用 fetch`)
    assert.ok(!/\bprocess\.env\b/.test(source), `${name} 不应读取环境变量凭据`)
    assert.ok(!/readFileSync\([^)]*\.env/.test(source), `${name} 不应读取 .env`)
  }
})

test('证据脱敏兜底扫描会拦住未脱敏凭据', () => {
  assert.throws(() => assertRedacted('{"x":"https://a/b?access_token=abc"}'), /脱敏/)
  assert.throws(() => assertRedacted('{"x":"C:\\\\Users\\\\someone\\\\file"}'), /脱敏/)
  assert.doesNotThrow(() => assertRedacted('{"status":"untested","src":"https://example.com/<path:abcd>"}'))
})

test('compareHtml 直接调用：无读回之外的目标丢失与文本变化可判定', () => {
  const html = realHtml('card')
  const readback = { content: html, meta: { format: 'html' } }
  const same = compareHtml({ originalHtml: html, readback, component: 'card', title: '示例标题' })
  assert.equal(same.status, 'pass')
  const textChanged = compareHtml({
    originalHtml: html,
    readback: { content: html.replace('核心结论', '文字被改掉了'), meta: { format: 'html' } },
    component: 'card',
    title: '示例标题',
  })
  assert.equal(textChanged.status, 'fail')
  assert.equal(textChanged.checks.find((c) => c.name === 'text').status, 'fail')
})
