import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { COMPONENT_CATALOG } from '@stylewx/components'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../..')
const generator = join(here, 'generate.mjs')

function generate(outDir) {
  execFileSync(process.execPath, [generator, '--out', outDir], { cwd: repoRoot, stdio: 'pipe' })
}

describe('compat cases generator (L1)', () => {
  it('生成 35 组件样刊 + 边界例，契约完整、编号稳定、外链不判 pass', () => {
    const base = mkdtempSync(join(tmpdir(), 'stylewx-compat-cases-'))
    const outA = join(base, 'a')
    const outB = join(base, 'b')
    try {
      generate(outA)
      generate(outB)

      const manifest = JSON.parse(readFileSync(join(outA, 'manifest.json'), 'utf8'))
      assert.equal(manifest.version, 1)
      assert.ok(Array.isArray(manifest.cases))
      const ids = manifest.cases.map((item) => item.id)
      assert.equal(new Set(ids).size, ids.length)
      for (const spec of COMPONENT_CATALOG) {
        assert.ok(ids.includes(`component-${spec.name}`), `缺少组件样刊 ${spec.name}`)
      }
      assert.ok(ids.includes('edge-complex-layout'))
      assert.ok(ids.includes('edge-long-text'))
      assert.ok(ids.includes('edge-external-assets'))

      const statuses = new Set(['pass', 'warn', 'fail', 'untested'])
      for (const item of manifest.cases) {
        assert.ok(statuses.has(item.staticStatus))
        assert.equal(typeof item.component, 'string')
        assert.equal(typeof item.title, 'string')
        assert.ok(!item.html.startsWith('/') && !/^[A-Za-z]:/.test(item.html))
        const htmlPath = join(outA, item.html)
        assert.ok(existsSync(htmlPath), `html 不存在 ${item.html}`)
        const html = readFileSync(htmlPath, 'utf8')
        assert.ok(html.startsWith('<section style='), `${item.id} 不是生产内核输出`)
        const report = JSON.parse(readFileSync(join(outA, 'cases', item.id, 'report.json'), 'utf8'))
        assert.equal(report.id, item.id)
        assert.equal(report.staticStatus, item.staticStatus)
        assert.ok(existsSync(join(outA, 'cases', item.id, 'input.md')))
        if (report.checks.assets.externalUnloaded.length > 0) {
          assert.notEqual(item.staticStatus, 'pass', `${item.id} 有未加载外链却判 pass`)
        }
      }

      const external = manifest.cases.find((item) => item.id === 'edge-external-assets')
      assert.notEqual(external.staticStatus, 'pass')

      const mix = manifest.cases.find((item) => item.id === 'edge-markdown-mix')
      assert.notEqual(mix.staticStatus, 'fail')
      const mixHtml = readFileSync(join(outA, mix.html), 'utf8')
      assert.ok(!mixHtml.includes('<input'), '任务列表不应输出微信禁用的 <input>')
      assert.ok(mixHtml.includes('data-swx-task="checked"'), '已勾选任务态丢失')
      assert.ok(mixHtml.includes('data-swx-task="unchecked"'), '未勾选任务态丢失')
      const mixReport = JSON.parse(readFileSync(join(outA, 'cases', 'edge-markdown-mix', 'report.json'), 'utf8'))
      assert.ok(
        !mixReport.validation.issues.some((issue) => issue.rule === 'no-forbidden-tag'),
        '任务列表仍触发禁用标签校验错误',
      )

      const longToken = manifest.cases.find((item) => item.id === 'edge-long-token')
      const longTokenHtml = readFileSync(join(outA, longToken.html), 'utf8')
      assert.match(longTokenHtml, /^<section style="[^"]*word-break: break-word;/)
      assert.ok(!/^<section style="[^"]*overflow/.test(longTokenHtml), '长英文修复不能靠根节点 overflow 隐藏裁切')

      assert.deepEqual(
        JSON.parse(readFileSync(join(outA, 'manifest.json'), 'utf8')),
        JSON.parse(readFileSync(join(outB, 'manifest.json'), 'utf8')),
      )
      for (const item of manifest.cases) {
        const htmlA = readFileSync(join(outA, item.html), 'utf8')
        const htmlB = readFileSync(join(outB, item.html), 'utf8')
        assert.equal(htmlA, htmlB, `${item.id} 两次生成 HTML 不稳定`)
        const inputA = readFileSync(join(outA, 'cases', item.id, 'input.md'), 'utf8')
        const inputB = readFileSync(join(outB, 'cases', item.id, 'input.md'), 'utf8')
        assert.equal(inputA, inputB, `${item.id} 两次生成输入不稳定`)
      }
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
