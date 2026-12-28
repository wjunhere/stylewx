/**
 * 声明式注册表的真实注册检查（不渲染、不模拟）：
 * 定义、目录、别名、槽位、参数表与解析策略必须由同一份定义派生且彼此自洽。
 */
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
import { TONES } from './palette.js'
import { TONE_CHOICES } from './definition.js'

describe('声明式单一来源（components 注册检查）', () => {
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

  it('按名查目录仍只认规范名（别名走 COMPONENT_ALIASES 解析）', () => {
    expect(getComponentSpec('callout')?.name).toBe('callout')
    expect(getComponentSpec('warning')).toBeUndefined()
  })
})
