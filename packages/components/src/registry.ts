/**
 * 内置组件注册表：聚合各组件模块里的声明式定义，派生所有对外视图。
 *
 * 唯一事实来源是各 `components/*.ts` 里的 `defineComponent({...})`：
 * 渲染器、目录元数据、别名、样式槽位、解析与往返策略都写在同一份定义里。
 * 这里不重复抄任何组件名或元数据，只负责：
 * - 校验定义（重名 / 别名冲突 / 名称格式）；
 * - 按目录顺序汇总 COMPONENT_DEFINITIONS；
 * - 派生 COMPONENT_CATALOG（在 catalog.ts 里生成对象）、COMPONENT_ALIASES、
 *   COMPONENT_SLOTS、COMPONENT_RENDERERS、COMPONENT_NAMES 这些既有导出；
 * - 提供按名解析（含别名）的查询函数。
 */
import type { ComponentDefinition } from './definition.js'
import type { ComponentRenderer } from './types.js'

import {
  imageDefinition,
  galleryDefinition,
  imageCardDefinition,
  carouselDefinition,
  mediaComponents,
} from './components/media.js'
import { videoDefinition, videoComponents } from './components/video.js'
import { musicDefinition, musicComponents } from './components/music.js'
import { searchDefinition, searchComponents } from './components/search.js'
import {
  cardDefinition,
  timelineDefinition,
  stepsDefinition,
  compareDefinition,
  quoteDefinition,
  tocDefinition,
  structureComponents,
} from './components/structure.js'
import {
  dividerDefinition,
  sectionTitleDefinition,
  badgeDefinition,
  calloutDefinition,
  backgroundDefinition,
  canvasDefinition,
  drawDefinition,
  decorComponents,
} from './components/decor.js'
import {
  revealDefinition,
  progressDefinition,
  pulseDefinition,
  interactiveComponents,
} from './components/interactive.js'
import { coverDefinition, endCardDefinition, articleComponents } from './components/article.js'
import { mermaidDefinition, mermaidComponents } from './components/mermaid.js'
import {
  bleedDefinition,
  screenDefinition,
  overlapDefinition,
  splitDefinition,
  colDefinition,
  hscrollDefinition,
  vtextDefinition,
  foldDefinition,
  heroDefinition,
  posterComponents,
} from './components/poster.js'

/**
 * 全部内置组件的声明式定义，顺序即目录 / 编辑器面板 / MCP 速查表的展示顺序。
 *
 * 新增组件：在对应的 `components/*.ts` 里写一份 `defineComponent`，再把它加入本数组
 * 即可同时获得渲染注册、目录条目、参数校验、别名、槽位与往返策略 —— 不要再去改
 * catalog.ts / render.ts / parse.ts 里的名单。
 */
export const COMPONENT_DEFINITIONS: readonly ComponentDefinition[] = [
  // ---------------- 图片 ----------------
  imageDefinition,
  galleryDefinition,
  hscrollDefinition,
  imageCardDefinition,
  carouselDefinition,
  videoDefinition,
  musicDefinition,
  searchDefinition,

  // ---------------- 结构 ----------------
  bleedDefinition,
  screenDefinition,
  overlapDefinition,
  cardDefinition,
  timelineDefinition,
  stepsDefinition,
  compareDefinition,
  quoteDefinition,
  tocDefinition,
  splitDefinition,
  colDefinition,
  vtextDefinition,
  foldDefinition,
  heroDefinition,

  // ---------------- 装饰 ----------------
  dividerDefinition,
  sectionTitleDefinition,
  badgeDefinition,
  calloutDefinition,
  backgroundDefinition,
  canvasDefinition,
  drawDefinition,

  // ---------------- 交互 ----------------
  revealDefinition,
  progressDefinition,
  pulseDefinition,

  // ---------------- 文章级 ----------------
  coverDefinition,
  endCardDefinition,
  mermaidDefinition,
]

/** 组件名格式：小写字母开头，仅含小写字母 / 数字 / 连字符。 */
const NAME_RE = /^[a-z][a-z0-9-]*$/

const definitionByName = new Map<string, ComponentDefinition>()
for (const definition of COMPONENT_DEFINITIONS) {
  if (!NAME_RE.test(definition.name)) {
    throw new Error(`组件定义名不合法：${definition.name}（小写字母开头，仅含小写字母/数字/连字符）`)
  }
  if (definitionByName.has(definition.name)) {
    throw new Error(`组件定义重名：${definition.name}`)
  }
  if (!definition.summary.trim()) throw new Error(`组件 ${definition.name} 缺少 summary`)
  if (!definition.example.trim()) throw new Error(`组件 ${definition.name} 缺少 example`)
  definitionByName.set(definition.name, definition)
}

/**
 * 旧语法别名 → 规范组件名。
 *
 * 别名由定义里的 `aliases` 派生；别名与规范名共用同一个渲染器与参数表，
 * 因此 `:::warning{type="warn"}` 的合法参数就是 callout 的。
 */
export const COMPONENT_ALIASES: Record<string, string> = {}
for (const definition of COMPONENT_DEFINITIONS) {
  for (const alias of definition.aliases ?? []) {
    if (!NAME_RE.test(alias)) throw new Error(`组件 ${definition.name} 的别名不合法：${alias}`)
    if (definitionByName.has(alias)) {
      throw new Error(`组件 ${definition.name} 的别名 ${alias} 与规范组件名冲突`)
    }
    if (COMPONENT_ALIASES[alias]) {
      throw new Error(`别名 ${alias} 被多个组件声明（${COMPONENT_ALIASES[alias]} / ${definition.name}）`)
    }
    COMPONENT_ALIASES[alias] = definition.name
  }
}

/**
 * 旧模块导出顺序（media → video → music → search → structure → decor → interactive →
 * article → mermaid → poster）。既有导出 COMPONENT_RENDERERS / COMPONENT_NAMES 保持这个
 * 键顺序，避免无谓的对外顺序变化；目录顺序由 COMPONENT_DEFINITIONS 单独决定。
 */
const RENDERER_GROUPS: Record<string, ComponentRenderer>[] = [
  mediaComponents,
  videoComponents,
  musicComponents,
  searchComponents,
  structureComponents,
  decorComponents,
  interactiveComponents,
  articleComponents,
  mermaidComponents,
  posterComponents,
]

/** 全部已注册组件（含旧语法别名 → 同一渲染器）。 */
export const COMPONENT_RENDERERS: Record<string, ComponentRenderer> = Object.assign(
  {},
  ...RENDERER_GROUPS,
)

/** 已注册的规范组件名（不含别名），保持旧导出顺序。 */
export const COMPONENT_NAMES: string[] = RENDERER_GROUPS.flatMap((group) => Object.keys(group)).filter(
  (name) => !(name in COMPONENT_ALIASES),
)

/** 解析规范名（别名会解析到对应规范名）；未登记返回 undefined。 */
export function resolveComponentName(name: string): string | undefined {
  const canonical = COMPONENT_ALIASES[name] ?? name
  return definitionByName.has(canonical) ? canonical : undefined
}

/** 按名称（含别名）取组件定义；未登记返回 undefined。 */
export function getComponentDefinition(name: string): ComponentDefinition | undefined {
  const canonical = COMPONENT_ALIASES[name] ?? name
  return definitionByName.get(canonical)
}

/** 该组件（含别名）是否允许 `:::名字 尾随标题` 的旧式写法。 */
export function allowsTrailingTitle(name: string): boolean {
  return getComponentDefinition(name)?.trailingTitle === true
}

export { defineComponent, renderersOf, TONE_CHOICES } from './definition.js'
export type { ComponentDefinition, ComponentBodyMode } from './definition.js'
