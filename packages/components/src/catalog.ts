/**
 * 组件目录（供 AI 查阅 / MCP 工具返回 / 编辑器组件面板使用）。
 *
 * 这里不再手抄任何组件元数据：目录条目、槽位表都由 `registry.ts` 汇总的声明式定义派生。
 * 新增组件只需在对应 `components/*.ts` 写一份 `defineComponent` 并加入注册表数组。
 */
import type { ComponentCategory, ComponentPropSpec, ComponentSpec } from './definition.js'
import { COMPONENT_DEFINITIONS } from './registry.js'

export type { ComponentCategory, ComponentPropSpec, ComponentSpec } from './definition.js'

export const CATEGORY_LABELS: Record<ComponentCategory, string> = {
  image: '图片',
  structure: '结构',
  decor: '装饰',
  interactive: '交互',
  article: '文章级',
  custom: '自定义',
}

/**
 * 各组件支持的样式覆盖寻址键（主题 `components.<组件名>.<部位>`）。
 *
 * - `root` 组件最外层；`*` 组件内所有元素（这两个所有组件都有）
 * - 其余是语义部位，由渲染器用 `data-swx-slot` 标记
 *
 * 由定义里的 `slots` 派生（含别名）；未登记的组件只支持 `root` 与 `*`。
 * 该表由 `components.test.ts` 逐项自校验：声明的每个部位都必须能被覆盖真实命中，
 * 防止登记表与实现漂移。
 */
export const COMPONENT_SLOTS: Record<string, string[]> = {}
for (const definition of COMPONENT_DEFINITIONS) {
  if (!definition.slots?.length) continue
  const slots = ['root', '*', ...definition.slots]
  COMPONENT_SLOTS[definition.name] = slots
  for (const alias of definition.aliases ?? []) COMPONENT_SLOTS[alias] = [...slots]
}

/** 取某组件支持的寻址键；未登记则返回通用的 root / *。 */
export function slotsForComponent(name: string): string[] {
  return COMPONENT_SLOTS[name] ?? ['root', '*']
}

function specOf(definition: (typeof COMPONENT_DEFINITIONS)[number]): ComponentSpec {
  const spec: ComponentSpec = {
    name: definition.name,
    category: definition.category,
    summary: definition.summary,
    example: definition.example,
  }
  if (definition.props) spec.props = definition.props
  if (definition.notes !== undefined) spec.notes = definition.notes
  if (definition.previewPrefix !== undefined) spec.previewPrefix = definition.previewPrefix
  // 把槽位挂到目录条目上（list_components 直接返回，agent 不用猜）
  spec.slots = slotsForComponent(definition.name)
  return spec
}

export const COMPONENT_CATALOG: ComponentSpec[] = COMPONENT_DEFINITIONS.map(specOf)

/** 按名称查组件规格。 */
export function getComponentSpec(name: string): ComponentSpec | undefined {
  return COMPONENT_CATALOG.find((c) => c.name === name)
}

/** 生成给 LLM 看的组件速查表（Markdown）。 */
export function catalogToMarkdown(categories?: ComponentCategory[]): string {
  const list = categories?.length ? COMPONENT_CATALOG.filter((c) => categories.includes(c.category)) : COMPONENT_CATALOG
  const lines: string[] = []
  for (const category of Object.keys(CATEGORY_LABELS) as ComponentCategory[]) {
    const items = list.filter((c) => c.category === category)
    if (items.length === 0) continue
    lines.push(`### ${CATEGORY_LABELS[category]}`)
    for (const item of items) {
      const slots = slotsForComponent(item.name).filter((x) => x !== 'root' && x !== '*')
      lines.push(`- \`:::${item.name}\` — ${item.summary}${slots.length ? `（可定制部位：root / * / ${slots.join(' / ')}）` : '（可定制：root / *）'}`)
      lines.push('```')
      lines.push(item.example)
      lines.push('```')
    }
  }
  return lines.join('\n')
}
