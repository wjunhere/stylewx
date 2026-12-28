/**
 * 声明式注册表的两条回归：
 * 1. 目录与别名的示例渲染结果必须与重构前（6dce419）逐字节一致（SHA-256 基线）；
 * 2. 单一来源的定义派生出的目录 / 别名 / 槽位 / 解析策略必须自洽，不再有手抄副本。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { COMPONENT_CATALOG, COMPONENT_SLOTS, getComponentSpec, slotsForComponent } from './catalog.js'
import {
  COMPONENT_ALIASES,
  COMPONENT_DEFINITIONS,
  COMPONENT_NAMES,
  COMPONENT_RENDERERS,
  allowsTrailingTitle,
  getComponentDefinition,
  resolveComponentName,
} from './registry.js'
import { renderDocument, renderNodes, extractHeadings } from './render.js'
import { buildPalette, TONES } from './palette.js'
import { TONE_CHOICES } from './definition.js'
import type { ComponentNode, RenderContext } from './types.js'

interface Golden {
  baselineCommit: string
  hashes: Record<string, string>
  aliasHashes: Record<string, string>
  diagnostics: Record<string, unknown[]>
}

const golden = JSON.parse(
  readFileSync(new URL('../test/fixtures/catalog-render-golden.json', import.meta.url), 'utf8'),
) as Golden

/** 与基线生成器完全相同的最小 Markdown 渲染器。 */
function fakeMarkdown(md: string): string {
  return md
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, ' ')}</p>`)
    .join('')
}

function makeCtx(): RenderContext {
  const ctx: RenderContext = {
    renderMarkdown: fakeMarkdown,
    renderChildren: () => '',
    slot: (name: string) => (ctx.slotEnabled ? ' data-swx-slot="' + name + '"' : ''),
    palette: buildPalette({
      primaryColor: '#0b6bff',
      textColor: '#1f2329',
      fontSize: '15px',
      lineHeight: 1.75,
      fontFamily: 'sans-serif',
      spacing: { block: '16px' },
      pagePadding: '24px 28px',
    }),
    headings: [],
    diagnostics: [],
  }
  ctx.renderChildren = (node: ComponentNode) => renderNodes(node.children, ctx)
  return ctx
}

function renderHash(source: string): { hash: string; diagnostics: unknown[] } {
  const ctx = makeCtx()
  ctx.headings = extractHeadings(source)
  const html = renderDocument(source, ctx)
  return {
    hash: createHash('sha256').update(html).digest('hex'),
    diagnostics: ctx.diagnostics,
  }
}

describe('目录示例渲染与重构前（6dce419）逐字节一致', () => {
  it('基线夹具覆盖全部 catalog 条目与别名', () => {
    expect(golden.baselineCommit).toBe('6dce4197a43315b712afb59de45efb23e49be559')
    expect(Object.keys(golden.hashes).sort()).toEqual(COMPONENT_CATALOG.map((c) => c.name).sort())
    expect(Object.keys(golden.aliasHashes).sort()).toEqual(Object.keys(COMPONENT_ALIASES).sort())
  })

  it('每个内置组件的 previewPrefix + example 渲染结果与旧行为一致且无诊断', () => {
    for (const spec of COMPONENT_CATALOG) {
      const result = renderHash((spec.previewPrefix ?? '') + spec.example)
      expect(result.hash, `${spec.name} 的示例渲染结果发生了变化`).toBe(golden.hashes[spec.name])
      expect(result.diagnostics, `${spec.name} 的示例渲染出了诊断`).toEqual([])
    }
  })

  it('每个旧语法别名的示例渲染结果与旧行为一致且无诊断', () => {
    for (const [alias, canonical] of Object.entries(COMPONENT_ALIASES)) {
      const spec = getComponentSpec(canonical)
      expect(spec, `别名 ${alias} 指向不存在的组件 ${canonical}`).toBeDefined()
      const example = spec!.example.replace(`:::${canonical}`, `:::${alias}`)
      const result = renderHash((spec!.previewPrefix ?? '') + example)
      expect(result.hash, `别名 ${alias} 的渲染结果发生了变化`).toBe(golden.aliasHashes[alias])
      expect(result.diagnostics, `别名 ${alias} 的示例渲染出了诊断`).toEqual([])
    }
  })
})

describe('声明式单一来源', () => {
  it('目录顺序与定义数组一致；COMPONENT_NAMES / RENDERERS 覆盖同一批定义', () => {
    expect(COMPONENT_CATALOG.map((c) => c.name)).toEqual(COMPONENT_DEFINITIONS.map((d) => d.name))
    expect([...COMPONENT_NAMES].sort()).toEqual(COMPONENT_DEFINITIONS.map((d) => d.name).sort())
    for (const definition of COMPONENT_DEFINITIONS) {
      expect(typeof definition.render).toBe('function')
      expect(COMPONENT_RENDERERS[definition.name]).toBeTypeOf('function')
      for (const alias of definition.aliases ?? []) {
        expect(COMPONENT_RENDERERS[alias]).toBe(definition.render)
        expect(COMPONENT_ALIASES[alias]).toBe(definition.name)
        expect(resolveComponentName(alias)).toBe(definition.name)
        expect(getComponentDefinition(alias)).toBe(definition)
      }
    }
  })

  it('别名与规范名共享参数表、槽位与尾随标题解析策略', () => {
    expect(getComponentDefinition('warning')).toBe(getComponentDefinition('callout'))
    expect(getComponentDefinition('follow')).toBe(getComponentDefinition('end-card'))
    expect(slotsForComponent('warning')).toEqual(slotsForComponent('callout'))
    expect(slotsForComponent('follow')).toEqual(slotsForComponent('end-card'))
    expect(allowsTrailingTitle('callout')).toBe(true)
    for (const alias of ['info', 'tip', 'important', 'warning', 'danger', 'success', 'note']) {
      expect(allowsTrailingTitle(alias), `${alias} 应允许尾随标题`).toBe(true)
    }
    expect(allowsTrailingTitle('follow')).toBe(false)
    expect(allowsTrailingTitle('card')).toBe(false)
  })

  it('槽位表由定义派生：每个声明的语义槽都在 COMPONENT_SLOTS 中', () => {
    for (const definition of COMPONENT_DEFINITIONS) {
      const semantic = definition.slots ?? []
      if (semantic.length === 0) {
        expect(COMPONENT_SLOTS[definition.name]).toBeUndefined()
        expect(slotsForComponent(definition.name)).toEqual(['root', '*'])
        continue
      }
      expect(COMPONENT_SLOTS[definition.name]).toEqual(['root', '*', ...semantic])
      for (const alias of definition.aliases ?? []) {
        expect(COMPONENT_SLOTS[alias]).toEqual(COMPONENT_SLOTS[definition.name])
      }
    }
  })

  it('tone 可选值仍从现有 palette.TONES 派生，不另抄常量', () => {
    expect(TONE_CHOICES).toBe(TONES.join(' | '))
    const toneProps = COMPONENT_CATALOG.flatMap((spec) => spec.props ?? []).filter((p) => p.type === TONE_CHOICES)
    expect(toneProps.length).toBeGreaterThan(0)
  })

  it('未登记的组件名解析为 undefined，且不伪造渲染器', () => {
    expect(resolveComponentName('no-such-component')).toBeUndefined()
    expect(getComponentDefinition('no-such-component')).toBeUndefined()
    expect(COMPONENT_RENDERERS['no-such-component']).toBeUndefined()
  })
})
