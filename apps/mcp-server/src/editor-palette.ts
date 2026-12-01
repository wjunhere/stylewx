/**
 * 编辑器「富组件」插入面板的内置目录：`GET /editor/api/palette`。
 *
 * 为什么要有这个端点：面板以前在 `editor.html` 里**手抄**了一份 22 项的数组，
 * 九个版式原语（`:::bleed` / `:::screen` / `:::overlap` / `:::vtext` / `:::fold` /
 * `:::hero` / `:::hscroll` / `:::split` / `:::col`）一条都不在里面 —— 加组件要改两处，
 * 而且没人守着第二处。现在一律从 `COMPONENT_CATALOG` 生成，加组件只改 catalog。
 *
 * 与 `/editor/api/components` 分开：那个端点专指「我的组件」（用户自定义），
 * 语义不动，既有调用方不受影响。
 */
import { COMPONENT_CATALOG, CATEGORY_LABELS } from '@stylewx/components'
import type { ComponentCategory } from '@stylewx/components'
import type { IncomingMessage, ServerResponse } from 'node:http'

export interface PaletteComponent {
  name: string
  category: ComponentCategory
  /** 分组显示名（中文）。由服务端给，前端不再抄一份「分类 → 中文」映射。 */
  categoryLabel: string
  summary: string
  /** 可直接插入正文的示例（catalog 原文；不带预览用的占位图）。 */
  example: string
  /**
   * 插入后应当选中的那段文字 = 示例里第一个 `key="value"` 的 `value`，
   * 让用户落地就改能改的地方（图片地址、标题）。
   * 没有可填参数（如 `:::bleed{edge}` 这种裸 flag）时为空串 —— 前端把光标放到块末，不报错。
   */
  selectText: string
}

export interface ComponentPalette {
  /** 分组及其顺序（catalog 里分类首次出现的顺序）。 */
  categories: { key: ComponentCategory; label: string }[]
  components: PaletteComponent[]
}

/**
 * 取示例开标签里第一个带引号的参数值。
 *
 * 只看**第一行**（`:::name{...}`）：正文里的 `{` 是内容，不是参数。
 * 属性值里出现 `>` 是常态（`escapeAttr` 不转义它），所以不能用正则切标签，
 * 这里按「第一个 `{` 到本行最后一个 `}`」取参数串，再用引号配对照样能拿到。
 */
function firstPropValue(example: string): string {
  const head = example.split('\n', 1)[0] ?? ''
  const open = head.indexOf('{')
  const close = head.lastIndexOf('}')
  if (open < 0 || close <= open) return ''
  const matched = head.slice(open + 1, close).match(/[^\s{]+="([^"]*)"/)
  return matched?.[1] ?? ''
}

/** 生成面板目录。纯计算：不读盘、不碰网络，便于直接断言。 */
export function buildComponentPalette(): ComponentPalette {
  const categories: { key: ComponentCategory; label: string }[] = []
  const seen = new Set<ComponentCategory>()
  const components = COMPONENT_CATALOG.map((spec) => {
    if (!seen.has(spec.category)) {
      seen.add(spec.category)
      categories.push({ key: spec.category, label: CATEGORY_LABELS[spec.category] })
    }
    return {
      name: spec.name,
      category: spec.category,
      categoryLabel: CATEGORY_LABELS[spec.category],
      summary: spec.summary,
      example: spec.example,
      selectText: firstPropValue(spec.example),
    }
  })
  return { categories, components }
}

export function sendComponentPalette(res: ServerResponse): void {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(buildComponentPalette()))
}

/**
 * 处理 `GET /editor/api/palette`；不是这个请求就返回 false，交给其它端点。
 *
 * 单独抽出来是为了能真起一个 HTTP server 测（`index.ts` 一 import 就会 `main()`，
 * 没法在测试里直接引用）。
 */
export function handleEditorPalette(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  if (path !== '/editor/api/palette' || req.method !== 'GET') return false
  sendComponentPalette(res)
  return true
}
