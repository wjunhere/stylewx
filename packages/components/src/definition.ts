/**
 * 内置组件的声明式定义。
 *
 * 每个组件只在实现文件里写一份 `ComponentDefinition`，把此前分散在
 * render.ts（渲染器 / 别名 / 正文策略）、catalog.ts（目录 / 参数表 / 槽位）、
 * parse.ts（尾随标题策略）里的元数据收在同一处。`registry.ts` 只做聚合与派生，
 * 不再维护第二份名单。
 */
import { TONES } from './palette.js'
import type { ComponentRenderer } from './types.js'

/**
 * `tone` 类参数的合法取值。
 *
 * 直接由 `palette.ts` 的 `TONES` 派生，不另抄一份字面量：`resolveTone()` 只认这 7 个名字，
 * 写别的会**静默回退到 primary**。
 */
export const TONE_CHOICES = TONES.join(' | ')

export type ComponentCategory = 'image' | 'structure' | 'decor' | 'interactive' | 'article' | 'custom'

export interface ComponentPropSpec {
  name: string
  type: string
  description: string
  default?: string
}

export interface ComponentSpec {
  name: string
  category: ComponentCategory
  summary: string
  example: string
  props?: ComponentPropSpec[]
  notes?: string
  /**
   * 仅用于「组件库」预览的上下文前缀。
   *
   * 个别组件单独渲染不出东西（如 `toc` 读的是**全文**的标题，示例里只有空正文），
   * 预览就会是一片空白。这类组件用本字段补一段上下文；它**不进 example**，
   * 所以「插入到正文」「复制示例」拿到的仍是干净的最小写法。
   */
  previewPrefix?: string
  /** 支持的样式覆盖寻址键（root / * / 语义部位），由 COMPONENT_SLOTS 提供。 */
  slots?: string[]
}

/**
 * 组件正文在 HTML 往返里的保存方式。
 *
 * - `markdown`：正文从 DOM 还原（默认；容器类组件）；
 * - `raw`：结构化正文（图片行 / 表格 / 列表行）原样存 `data-swx-src`，DOM 还原会失真；
 * - `props`：不消费正文的组件，若误写了正文也原样存 `data-swx-src`，避免丢失。
 */
export type ComponentBodyMode = 'markdown' | 'raw' | 'props'

/** 一个内置组件的单一事实来源：渲染器 + 目录 + 别名 + 槽位 + 解析/往返策略。 */
export interface ComponentDefinition {
  /** 规范组件名（不含别名）。 */
  name: string
  category: ComponentCategory
  summary: string
  example: string
  props?: ComponentPropSpec[]
  notes?: string
  previewPrefix?: string
  /** 旧语法别名（共用本定义的渲染器与参数表）。 */
  aliases?: readonly string[]
  /** 语义样式槽位（不含所有组件都有的 root / *）。 */
  slots?: readonly string[]
  /** 正文保存方式，缺省 `markdown`。 */
  body?: ComponentBodyMode
  /** 不接受正文：写了正文时产出诊断（见 render.ts）。 */
  selfContained?: boolean
  /** 允许 `:::名字 尾随标题` 的旧式写法（callout 系列）。 */
  trailingTitle?: boolean
  render: ComponentRenderer
}

/** 只做类型收窄的声明辅助；运行时原样返回定义。 */
export function defineComponent<const T extends ComponentDefinition>(definition: T): T {
  return definition
}

/** 从一组定义派生渲染器表；别名与规范名共用同一个渲染器。 */
export function renderersOf(
  definitions: readonly ComponentDefinition[],
): Record<string, ComponentRenderer> {
  const out: Record<string, ComponentRenderer> = {}
  // 先放规范名，再放别名：与旧模块导出表的键顺序保持一致。
  for (const definition of definitions) out[definition.name] = definition.render
  for (const definition of definitions) {
    for (const alias of definition.aliases ?? []) out[alias] = definition.render
  }
  return out
}
