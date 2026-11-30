/** 内联样式 / 属性拼装小工具（同构，无依赖）。 */

export type StyleMap = Record<string, string | number | undefined | null>

/** 把对象拼成 `prop: value;` 形式的内联样式串（跳过空值）。 */
export function css(style: StyleMap): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(style)) {
    if (value === undefined || value === null || value === '') continue
    parts.push(`${key}:${typeof value === 'number' ? String(value) : value}`)
  }
  return parts.join(';')
}

/** 生成 `style="…"` 属性（空样式返回空串）。 */
export function styleAttr(style: StyleMap): string {
  const value = css(style)
  return value ? ` style="${escapeAttr(value)}"` : ''
}

/** HTML 文本转义。 */
export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** HTML 属性值转义。 */
export function escapeAttr(input: string): string {
  return String(input).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** 取 props 中的值，不存在时返回默认值。 */
export function prop(props: Record<string, string>, key: string, fallback = ''): string {
  const v = props[key]
  return v === undefined || v === '' ? fallback : v
}

/** 取布尔型 props（true/1/yes/on）。 */
export function boolProp(props: Record<string, string>, key: string, fallback = false): boolean {
  const v = props[key]
  if (v === undefined || v === '') return fallback
  return ['true', '1', 'yes', 'on', ''].includes(v.toLowerCase())
}

/** 取数字型 props。 */
export function numProp(props: Record<string, string>, key: string, fallback: number): number {
  const v = props[key]
  if (v === undefined || v === '') return fallback
  const n = Number(v)
  return Number.isFinite(n) ? n : fallback
}

/** 转义正则元字符（用于按用户输入切分文本）。 */
export function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 尺寸参数 → CSS 长度：`220` / `220px` / `40vh` 都收，其它返回 undefined（**不猜**）。
 *
 * 不给单位按 px（和本项目其它尺寸参数一致）。`false` / `none` / `off` / `0` 一律当「没给」。
 * 写成 `style.ts` 而不是某个组件里：`:::fold{height}` / `:::hero{height}` / `:::image{aspect}`
 * 都需要同一套解析，两份必然锈。
 */
export function lengthOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const v = raw.trim()
  if (['false', 'none', 'off', '0'].includes(v.toLowerCase())) return undefined
  const m = /^(\d+(?:\.\d+)?)(px|vh|vw|rem|em)?$/.exec(v)
  if (!m) return undefined
  return `${m[1]}${m[2] ?? 'px'}`
}

/**
 * 比例参数 → `aspect-ratio` 的值：`9/16` / `9:16` / `0.75` 规范化后返回，非法返回 undefined。
 *
 * **不猜**：解析不出来就当没给（退化到「按原图 / 按内容」）。比例绝不写成常量 ——
 * 海报的节奏由图片比例决定，写死一个值等于把版式钉死。
 */
export function ratioOf(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const m = /^(\d+(?:\.\d+)?)(?:[/:](\d+(?:\.\d+)?))?$/.exec(raw.trim().replace(/\s+/g, ''))
  if (!m) return undefined
  const a = Number(m[1])
  if (!Number.isFinite(a) || a <= 0) return undefined
  if (m[2] === undefined) return m[1] as string
  const b = Number(m[2])
  if (!Number.isFinite(b) || b <= 0) return undefined
  return `${m[1]}/${m[2]}`
}
