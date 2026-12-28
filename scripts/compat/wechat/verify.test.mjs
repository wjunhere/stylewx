import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  analyzeHtml,
  assertOutputPathNotInput,
  assertRedacted,
  compareHtml,
  loadManifest,
  loadReadbackFile,
  redactUrl,
  runVerification,
} from './lib.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '../../..')
const VERIFY_CLI = join(HERE, 'verify.mjs')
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
  const path = join(dir, 'manifest.json')
  writeFileSync(path, JSON.stringify({ version: 1, cases }, null, 2), 'utf8')
  return path
}

test('analyzeHtml 从仓内真实基线 HTML 提取组件、样式与图片摘要', () => {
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

test('draft-id 只筛选本地快照：没有本地读回文件时仍 untested', () => {
  const dir = tempDir()
  try {
    const draftId = 'LOCAL_ONLY_DRAFT_ID_1234567890'
    writeManifest(dir, [writeCase(dir, { id: 'image-draft-id', component: 'image', html: realHtml('image') })])
    const result = runVerification({ dir, draftId })
    assert.equal(result.summary.untested, 1)
    assert.equal(result.summary.pass, 0)
    assert.equal(result.report.cases[0].status, 'untested')
    assert.equal(result.report.cases[0].readback.reason, 'no-real-readback-for-draft-id')
    assert.ok(!result.json.includes(draftId))
    assert.ok(result.json.includes('sha256:'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('纯比较函数一致性自检：同一份仓内真实 HTML（不是微信读回证据）', () => {
  const html = realHtml('card')
  const same = compareHtml({
    originalHtml: html,
    readback: { content: html, meta: { format: 'html' } },
    component: 'card',
    title: '卡片',
  })
  assert.equal(same.status, 'pass')
  assert.deepEqual(
    same.checks.map((c) => c.name),
    ['structure', 'styles', 'images', 'svg', 'text', 'metadata'],
  )
})

test('纯比较函数差异检测：两份仓内真实不同组件产物', () => {
  const missingImages = compareHtml({
    originalHtml: realHtml('image'),
    readback: { content: realHtml('card'), meta: { format: 'html' } },
    component: 'image',
    title: '图片',
  })
  assert.equal(missingImages.status, 'fail')
  assert.equal(missingImages.checks.find((c) => c.name === 'images').status, 'fail')
  assert.equal(missingImages.checks.find((c) => c.name === 'structure').status, 'fail')

  const differentComponent = compareHtml({
    originalHtml: realHtml('card'),
    readback: { content: realHtml('gallery'), meta: { format: 'html' } },
    component: 'card',
    title: '卡片',
  })
  assert.equal(differentComponent.status, 'fail')
  assert.ok(differentComponent.checks.some((c) => c.status === 'fail'))
})

test('manifest 校验：版本、路径越界、静态状态非法都拒绝', () => {
  const dir = tempDir()
  try {
    const badVersion = join(dir, 'bad-version.json')
    writeFileSync(badVersion, JSON.stringify({ version: 2, cases: [] }), 'utf8')
    assert.throws(() => loadManifest(dir, badVersion), /version/)
    const badPath = join(dir, 'bad-path.json')
    writeFileSync(
      badPath,
      JSON.stringify({ version: 1, cases: [{ id: 'x', component: 'card', title: 't', html: '../outside.html', staticStatus: 'pass' }] }),
      'utf8',
    )
    assert.throws(() => loadManifest(dir, badPath), /越出 DIR/)
    const badStatus = join(dir, 'bad-status.json')
    writeFileSync(
      badStatus,
      JSON.stringify({ version: 1, cases: [{ id: 'x', component: 'card', title: 't', html: 'x.html', staticStatus: 'ok' }] }),
      'utf8',
    )
    assert.throws(() => loadManifest(dir, badStatus), /staticStatus/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('非法读回输入负测：远程地址、.env、扩展名、坏 JSON、缺正文字段都拒绝', () => {
  const dir = tempDir()
  try {
    assert.throws(() => loadReadbackFile('https://example.com/draft.html'), /本地文件/)
    assert.throws(() => loadReadbackFile(join(HERE, '.env')), /凭据|扩展名/)

    const txt = join(dir, 'readback.txt')
    writeFileSync(txt, 'not allowed', 'utf8')
    assert.throws(() => loadReadbackFile(txt), /扩展名/)

    const malformed = join(dir, 'malformed.json')
    writeFileSync(malformed, 'not-json', 'utf8')
    assert.throws(() => loadReadbackFile(malformed), /解析失败/)

    const noContent = join(dir, 'no-content.json')
    writeFileSync(noContent, JSON.stringify({ title: '缺少正文' }), 'utf8')
    assert.throws(() => loadReadbackFile(noContent), /未包含/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('只读边界：源码不含网络模块、fetch 或环境凭据读取', () => {
  for (const name of ['lib.mjs', 'verify.mjs']) {
    const source = readFileSync(join(HERE, name), 'utf8')
    assert.ok(!/from\s+['"]node:(?:http|https|net|tls)['"]/.test(source), `${name} 不应引入网络模块`)
    assert.ok(!/\bfetch\s*\(/.test(source), `${name} 不应调用 fetch`)
    assert.ok(!/\bprocess\.env\b/.test(source), `${name} 不应读取环境变量凭据`)
    assert.ok(!/readFileSync\([^)]*\.env/.test(source), `${name} 不应读取 .env`)
  }
})

test('脱敏负测：兜底扫描拦住凭据与本机路径；URL 只保留 host', () => {
  assert.throws(() => assertRedacted('{"x":"https://a/b?access_token=abc"}'), /脱敏/)
  assert.throws(() => assertRedacted('{"x":"C:\\\\Users\\\\someone\\\\file"}'), /脱敏/)
  assert.doesNotThrow(() => assertRedacted('{"status":"untested","src":"https://example.com/<path:abcd>"}'))
  const redacted = redactUrl('https://example.com/a.jpg?token=abc')
  assert.equal(redacted.startsWith('https://example.com/<path:'), true)
  assert.ok(!redacted.includes('token'))
  assert.ok(!redacted.includes('a.jpg'))
})

test('输出路径不得覆盖 manifest、样刊 HTML 或读回输入', () => {
  const dir = tempDir()
  try {
    const manifestPath = writeManifest(dir, [
      writeCase(dir, { id: 'card-path-guard', component: 'card', html: realHtml('card') }),
    ])
    const caseHtmlPath = join(dir, 'card-path-guard.html')
    const originalManifest = readFileSync(manifestPath, 'utf8')
    const originalCase = readFileSync(caseHtmlPath, 'utf8')

    assert.throws(() => runVerification({ dir, out: manifestPath }), /不得覆盖/)
    assert.throws(() => runVerification({ dir, out: caseHtmlPath }), /不得覆盖/)
    assert.equal(readFileSync(manifestPath, 'utf8'), originalManifest)
    assert.equal(readFileSync(caseHtmlPath, 'utf8'), originalCase)

    const readbackPath = join(dir, 'readback-input.html')
    assert.throws(() => assertOutputPathNotInput(readbackPath, [readbackPath]), /不得覆盖/)
    assert.doesNotThrow(() => assertOutputPathNotInput(join(dir, 'wechat.json'), [readbackPath]))

    const cli = spawnSync(process.execPath, [VERIFY_CLI, '--dir', dir, '--out', manifestPath], {
      encoding: 'utf8',
    })
    assert.equal(cli.status, 2)
    assert.match(cli.stderr, /不得覆盖/)
    assert.equal(readFileSync(manifestPath, 'utf8'), originalManifest)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
