/**
 * 声明式组件注册的兼容回归：走真实生产入口 `renderMarkdownToHtml`（不是手写替代渲染），
 * 对照 6dce419 用同一入口、同一套预置主题生成的全部目录示例与旧语法别名基线。
 *
 * 基线文件由 6dce419 的构建产物渲染生成（生成方式见基线文件字段）：
 * - 目录：catalog 的 previewPrefix + example；
 * - 别名：把目录示例开头的 :::规范名 替换为 :::别名 后再渲染，并校验替换确实命中。
 */
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { renderMarkdownToHtml } from './index.js'
import { getPresetTheme } from '@stylewx/theme'
import type { Theme } from '@stylewx/theme'
import { COMPONENT_ALIASES, COMPONENT_CATALOG, getComponentSpec, parseComponents } from '@stylewx/components'
import type { ComponentNode } from '@stylewx/components'

interface BaselineEntry {
  source: string
  html: string
}

interface AliasBaselineEntry extends BaselineEntry {
  canonical: string
}

interface Baseline {
  baselineCommit: string
  entry: string
  theme: string
  components: Record<string, BaselineEntry>
  aliases: Record<string, AliasBaselineEntry>
}

const baseline = JSON.parse(
  readFileSync(new URL('./registry-compat.baseline.json', import.meta.url), 'utf8'),
) as Baseline

const theme = getPresetTheme('magazine') as Theme

function renderProduction(source: string, key: string): string {
  const { html, diagnostics } = renderMarkdownToHtml(source, theme)
  expect(diagnostics ?? [], `${key} 渲染出现诊断`).toEqual([])
  expect(html.length, `${key} 渲染为空`).toBeGreaterThan(0)
  return html
}

function firstComponentName(source: string): string | undefined {
  const component = parseComponents(source).find((node) => node.type === 'component') as ComponentNode | undefined
  return component?.name
}

describe('6dce419 生产入口渲染兼容基线', () => {
  it('基线元信息与覆盖范围完整', () => {
    expect(baseline.baselineCommit).toBe('6dce4197a43315b712afb59de45efb23e49be559')
    expect(baseline.entry).toBe('@stylewx/core renderMarkdownToHtml')
    expect(baseline.theme).toBe('magazine')
  })

  it('全部目录示例通过真实生产入口渲染，与 6dce419 输出逐字一致', () => {
    const currentNames = COMPONENT_CATALOG.map((spec) => spec.name).sort()
    expect(currentNames).toEqual(Object.keys(baseline.components).sort())
    for (const spec of COMPONENT_CATALOG) {
      const source = (spec.previewPrefix ?? '') + spec.example
      const entry = baseline.components[spec.name]
      if (!entry) throw new Error(`基线缺少组件 ${spec.name}`)
      expect(source, `${spec.name} 的目录示例与基线源不一致`).toBe(entry.source)
      expect(renderProduction(source, spec.name), `${spec.name} 的渲染结果偏离 6dce419`).toBe(entry.html)
    }
  })

  it('全部旧语法别名替换命中，并通过真实生产入口渲染与 6dce419 输出逐字一致', () => {
    expect(Object.keys(COMPONENT_ALIASES).sort()).toEqual(Object.keys(baseline.aliases).sort())
    for (const [alias, canonical] of Object.entries(COMPONENT_ALIASES)) {
      const spec = getComponentSpec(canonical)
      expect(spec, `别名 ${alias} 指向不存在的组件 ${canonical}`).toBeDefined()
      const canonicalPrefix = `:::${canonical}`
      expect(spec!.example, `${canonical} 示例里找不到 ${canonicalPrefix}`).toContain(canonicalPrefix)
      const aliasExample = spec!.example.replace(canonicalPrefix, `:::${alias}`)
      expect(aliasExample, `别名 ${alias} 的示例替换没有命中`).not.toBe(spec!.example)
      expect(aliasExample).toContain(`:::${alias}`)
      expect(firstComponentName(aliasExample), `别名 ${alias} 解析后没有命中组件名`).toBe(alias)

      const source = (spec!.previewPrefix ?? '') + aliasExample
      const entry = baseline.aliases[alias]
      if (!entry) throw new Error(`基线缺少别名 ${alias}`)
      expect(entry.canonical, `基线里别名 ${alias} 的规范名不一致`).toBe(canonical)
      expect(source, `别名 ${alias} 的渲染源与基线不一致`).toBe(entry.source)
      const aliasHtml = renderProduction(source, `alias:${alias}`)
      expect(aliasHtml, `别名 ${alias} 的渲染结果偏离 6dce419`).toBe(entry.html)
      const canonicalHtml = renderProduction((spec!.previewPrefix ?? '') + spec!.example, canonical)
      expect(aliasHtml, `别名 ${alias} 仍渲染成规范名 ${canonical} 的产物`).not.toBe(canonicalHtml)
    }
  })
})
