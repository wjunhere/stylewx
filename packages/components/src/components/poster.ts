/**
 * 版式原语：bleed / screen / overlap / split / col / hscroll（docs/DESIGN.md §35）。
 *
 * 为什么需要它们：既有 26 个组件全是「文字流里的块」——每个都自带左右内边距与上下外边距，
 * 于是整篇永远是「一列带留白的段落」。海报式版面要的不是新字体，而是四件确定性的手法：
 *
 * ① 去掉容器的左右内边距 + 内部 `width:100%` → 横向铺满（`bleed`）；
 * ② **负外边距** → 纵向叠压、块压块（`overlap`）；
 * ③ `flex` + 逐列权重 → 左右拼贴（`split` + `col`）；
 * ④ `overflow-x` + 绕宽内层 + 子项定宽 → 一排图可横滑（`hscroll`）。
 *
 * 一律不用 `position`：微信草稿 API 实测会把它整条过滤（见 `theme/src/css-whitelist.ts` 的 BANNED）。
 * 这是**实测结论**，不是保守估计：`apps/mcp-server/scripts/probe-wechat-poster-css.mjs` 逐属性核对过。
 *
 * 另一个硬约束：主题的元素级样式会被 juice **内联到元素上**（`p { color: … }` → `<p style="color:…">`），
 * 所以色块里的 Markdown 正文不会继承色块的字色。`screen` 因此在渲染后统一改写正文的字色
 * （嵌套组件子树跳过，它们自带配色）—— 否则深色块里的正文必然是一片糊。
 */
import { defineComponent, renderersOf, TONE_CHOICES } from '../definition.js'
import { boolProp, css, escapeAttr, escapeHtml, lengthOf, numProp, prop, ratioOf } from '../style.js'
import type { StyleMap } from '../style.js'
import { alpha, contrastText, darken, luminance, mix, parseColor, toCss } from '../color.js'
import { resolveTone } from '../palette.js'
import { parseImages } from './media.js'
import { unified } from 'unified'
import rehypeParse from 'rehype-parse'
import rehypeStringify from 'rehype-stringify'
import type { ComponentNode, ComponentPalette, RenderContext } from '../types.js'

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

// ---------------------------------------------------------------- 尺寸解析

/** `24px` / `24` / `-20` → 24 / 24 / -20。其它单位（em / % / calc）返回 undefined —— 不猜。 */
function pxOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const m = /^(-?\d+(?:\.\d+)?)(?:px)?$/.exec(raw.trim())
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) ? n : undefined
}

/**
 * 取 `24px 28px` 这类 box shorthand 的四个方向值（px）。任何一段不是 px 就返回 undefined（**不猜**）。
 *
 * 为什么要有它：`:::screen{pad}` 与 `:::hero{pad}` 的横向值要被「文字板」用来抵消
 * （贴满宽度的那条色带就是靠等值的负外边距做出来的），不能只取左右两个数。
 */
function boxOf(shorthand: string | undefined): { top: number; right: number; bottom: number; left: number } | undefined {
  if (!shorthand) return undefined
  const nums: number[] = []
  for (const part of shorthand.trim().split(/\s+/)) {
    const n = pxOf(part)
    if (n === undefined) return undefined
    nums.push(n)
  }
  if (nums.length === 0 || nums.length > 4) return undefined
  const top = nums[0] as number
  const right = nums[1] ?? top
  const bottom = nums[2] ?? top
  const left = nums[3] ?? right
  return { top, right, bottom, left }
}

/** 取 `24px 28px` 这类 box shorthand 的**左右**内边距（px）。有非 px 单位就返回 undefined。 */
function horizontalPadding(shorthand: string | undefined): number | undefined {
  return boxOf(shorthand)?.left
}

/**
 * 读者端的外层留白（px）：微信阅读页在正文两侧**额外**占掉的宽度。
 *
 * **标定值 22**（Android / 小米 HyperOS / 微信 Android 客户端，v4 出血阶梯）：
 * 阶梯容器自身的左右内边距是 22px，`-44px` 那一档刚好让色条贴到屏幕左右两边
 * → chrome = 44 − 22 = 22。
 *
 * ⚠️ **单机单次标定**：换机型 / 换微信版本都可能偏，**iOS 完全未验**。
 * 改这个数之前先重跑阶梯（`apps/mcp-server/scripts/probe-wechat-poster-css.mjs`），
 * 不要按「都是 WebView」推测。记录见 docs/design/poster-layout.md §35.15。
 */
export const READER_CHROME_PX = 22

/**
 * 出血量的**安全阀**（px）—— 防误写用，**不是实测上限**。
 *
 * 三个数不要混：
 * - **44** = 「贴到屏幕边」的标定值（阶梯容器 22 + chrome 22，§35.15）；
 * - **50** = 最宽的水平 pagePadding（28）+ chrome（22），`edge="screen"` 的实际上限；
 * - **56** = 这个阀，比 44 高两档，只为了让「阀」和「标定值」不粘在一起 ——
 *   标定值一变，阀不用跟着动。
 *
 * 负外边距只能贴到**我们自己容器**的边：出血量一旦超过正文容器的左右内边距，
 * 内容就开始溢出文章容器 —— 读者端表现是「页面能左右晃 / 右侧被裁」。
 * 超过 56 一律 clamp 并报诊断，不留「能写坏页面却没提示」的参数。
 *
 * 注意：这是**水平**内边距的量级。36 套主题里只有 16 套声明了 `pagePadding`，
 * 其水平值只有 `20 / 22 / 24 / 28px` 四档（**最大 28**，见 eastern-notes 的 `24px 28px`）。
 * 早先写的「最大 30px」是把 `30px 22px` 里的**垂直**值当成了水平值，已修正。
 */
export const MAX_SAFE_BLEED = 56

/**
 * `edge` 参数 → 左右出血量（px）。
 *
 * - 缺省 / `false` / `0`：不出血，行为与普通流式块一致（这是默认值，破坏面为零）。
 * - `true` / `auto`：按主题声明的页边距出血，即贴到正文内框的边上（Android 已验：这就是那圈白边）。
 * - `screen`：目标**屏幕边**，值 = 主题 `pagePadding` + `READER_CHROME_PX`（22，Android 标定）。
 *   24px 页边距的主题算出来是 46；阶梯标定的 44 用的是 22px 容器，差的那 2px 是页边距，不是 bug（§35.15）。
 * - 数字（`28` / `28px`）：显式指定。用 `:::canvas` 接管了页边距时主题的 pagePadding
 *   不在根节点上，自动值取不到，必须显式给。
 *
 * 超过 `MAX_SAFE_BLEED` 一律 clamp 并报诊断 —— 不留「能写坏页面却没提示」的参数。
 */
function bleedInset(
  raw: string | undefined,
  palette: ComponentPalette,
  ctx?: RenderContext,
  component = 'bleed',
): number {
  if (!raw) return 0
  const v = raw.trim().toLowerCase()
  if (v === 'false' || v === 'none' || v === '0') return 0
  const pagePadding = horizontalPadding(palette.pagePadding) ?? 0
  const resolved =
    v === 'true' || v === 'auto'
      ? pagePadding
      : v === 'screen'
        ? pagePadding + READER_CHROME_PX
        : Math.abs(pxOf(v) ?? 0)
  if (resolved > MAX_SAFE_BLEED) {
    ctx?.diagnostics.push({
      level: 'warning',
      component,
      message: `出血量 ${resolved}px 超过当前安全阀 ${MAX_SAFE_BLEED}px，已收敛到 ${MAX_SAFE_BLEED}px。44px 才是「贴到屏幕边」的标定值，56 只是防误写的阀、不是实测上限；再往上容易让读者端页面能左右晃（标定记录见 docs/design/poster-layout.md §35.15）。`,
    })
    return MAX_SAFE_BLEED
  }
  return resolved
}

/** `8` / `8deg` / `-3deg` → 8 / 8 / -3；其它单位返回 undefined。 */
function degOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const m = /^(-?\d+(?:\.\d+)?)(?:deg)?$/.exec(raw.trim())
  if (!m) return undefined
  const n = Number(m[1])
  return Number.isFinite(n) ? n : undefined
}

/** `0.45` / `45%` → 0.45；非法返回 undefined。 */
function amountOf(raw: string | undefined): number | undefined {
  if (!raw) return undefined
  const v = raw.trim()
  const pct = /^(\d+(?:\.\d+)?)%$/.exec(v)
  const n = pct ? Number(pct[1]) / 100 : Number(v)
  if (!Number.isFinite(n)) return undefined
  return Math.max(0, Math.min(1, n))
}

/**
 * 背景图 URL 写进 CSS：**一律不加引号**，并把会弄坏 `url()` 的字符转成百分号编码。
 *
 * 两条都是实测逼出来的（v5 probe，§35.16 ②）：
 * ① 外层是 `style="…"`，`url("...")` 里的双引号会直接把属性提前闭合（渲染器裸拼字符串，不过 `escapeAttr`）；
 * ② 就算换成 `url('...')` 也活不下去 —— **带引号的 url 会让微信把整条 style 属性清空**
 *   （数字实体 `&#x22;` 与单引号字面量都中招；不加引号或 `&quot;` 才存活）。
 * 所以这里只写 `url(<url>)`，把 `( ) ' " 空白 ; \` 这类字符换成 %XX。
 * 微信自己会把 mmbiz 地址改写成带 `&quot;` 的形式并存下来，不需要我们操心。
 */
function cssUrl(raw: string): string {
  return `url(${encodeUrlForCss(raw)})`
}

/** `url()` 不加引号时不能出现的字符 → 百分号编码（mmbiz 地址里不会出现，但本地路径 / 带参外链可能有）。 */
function encodeUrlForCss(raw: string): string {
  return raw
    .trim()
    .replace(/[()'"\s;\\]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
}

/**
 * 只允许出现在样式值里的字符集：字母、数字、`%`、`.`、`,`、`-`、空白。
 *
 * 用途只有一个：`background-position` 这类**必须原样写出**的 CSS 关键字（`50% 20%` / `top center`）。
 * 挡的两件事都是实测过的：样式值里带引号会让微信**整条 style 被清空**（§35.16 ④），
 * `;` 会把一条声明变成两条（渲染器裸拼字符串，不过 `escapeAttr`）。
 */
function cssKeyword(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  const v = raw.trim().replace(/\s+/g, ' ')
  return /^[a-zA-Z0-9%.,\s-]+$/.test(v) ? v : undefined
}

/**
 * `fill` 参数 → 「一屏高度」的声明串（空串 = 不输出）。
 *
 * - `fill` / `fill="screen"`：`min-height:100vh` + `min-height:100dvh`。
 *   先 vh 后 dvh：不支持 dvh 的 WebView 会丢掉后一条非法声明、回落到 vh，不需要写两套模板。
 * - `fill="svh"`：`min-height:100svh`（视口被浏览器 chrome 挤压时的「小」高度）。
 * - 其它 / 缺省：不输出。
 *
 * **平台：Android 已验（单机单次，§35.11）**：`vh` 指的是**布局视口** = 阅读区（屏幕扣掉状态栏与
 * 微信导航栏），所以 `100vh` ≈ 阅读区高度、**不需要额外扣减** —— 早先预测「比看到的一屏高
 * 60–100px」方向是错的，§35.11 已修正。iOS 未验。
 */
function fillDeclarations(raw: string | undefined): string {
  const v = (raw ?? '').trim().toLowerCase()
  if (!v || v === 'false' || v === 'none' || v === '0') return ''
  if (v === 'svh') return 'min-height:100svh'
  return 'min-height:100vh;min-height:100dvh'
}

/**
 * `pull` 参数 → 向上收进多少 px（返回正数，由调用方写成负外边距）。
 *
 * - 缺省 / `none`：0，普通流式（默认值）。
 * - `auto` / `true`：一个标准块间距（`spacing.block`）—— 正好抵掉上一块的下外边距，
 *   两张连图之间不再露白缝。
 * - 数字：显式值。
 */
function pullAmount(raw: string | undefined, palette: ComponentPalette): number {
  const v = (raw ?? '').trim().toLowerCase()
  if (!v || v === 'none' || v === 'false' || v === '0') return 0
  if (v === 'auto' || v === 'true') return pxOf(palette.blockGap) ?? 16
  return Math.abs(pxOf(v) ?? 0)
}

// ---------------------------------------------------------------- 正文换色

/** 这些元素不吃 `screen` 的统一字色：代码块/图片/分隔线有自己的配色方案。 */
const RECOLOR_SKIP = new Set(['pre', 'code', 'img', 'svg', 'video', 'iframe', 'hr'])

// ---------------------------------------------------------------- 色块里的 code 药丸

/**
 * 色块里行内 `code`（药丸）的派生配色。**全部是实色 hex，不带 alpha** ——
 * 微信端 alpha 的表现不稳（半透明底在深色页面里会被混成脏色，AGENTS.md 铁律⑩同一类问题），
 * 所以这里自己算预混结果，不把混色交给读者端的渲染器。
 */
export interface CodeTone {
  /** 药丸底色：色块底色往色块字色方向混一档。 */
  bg: string
  /** 药丸字色：与 `bg` 的对比度保证 ≥ `CODE_TONE_MIN_CONTRAST`。 */
  fg: string
  /** 药丸边框：与 `bg` 同源（同一对色再往字色方向多混一点）。 */
  border: string
  /** `fg` 与 `bg` 的**实测**对比度（`adjusted` 为 false 时就是作者字色那一档）。 */
  contrast: number
  /** 为了达标，字色是否被推离了色块字色（推的方向见 `pushForContrast`）。 */
  adjusted: boolean
  /** 药丸底色是否往字色的**反方向**偏（底与字色贴得近时才需要，见 `reflectOver`）。 */
  flipped: boolean
}

/** 药丸字色 / 药丸底色的最低对比度：WCAG AA 正文级。 */
export const CODE_TONE_MIN_CONTRAST = 4.5

/** 药丸底色：色块底色往字色方向混的比例（0.12 ≈ GitHub 行内代码那一档的可见度）。 */
const CODE_TONE_TINT = 0.12

/**
 * 药丸边框：药丸底色再往字色方向混的比例。
 *
 * 有意比底色那一档（0.12）重、比「明显描边」轻：主题自己的 `code` 描边只是一条发丝线
 * （dark-code 是 `#3a3a40` on `#2d2d33`，对比度 1.3:1），0.22 算出来大约是 1.55:1 —— 看得到、不抢字。
 */
const CODE_TONE_BORDER_TINT = 0.22

/** WCAG 相对对比度（1~21）。 */
function contrastRatio(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  const hi = Math.max(la, lb)
  const lo = Math.min(la, lb)
  return (hi + 0.05) / (lo + 0.05)
}

/** 带 alpha 的颜色先压到实底上：读者看到的是压完之后的那个色，不是原始 rgba。 */
function flattenOver(color: string, ground: string): string | undefined {
  const c = parseColor(color)
  if (!c) return undefined
  if (c.a >= 0.999) return toCss(c)
  return mix(ground, toCss({ ...c, a: 1 }), c.a)
}

/**
 * 把字色往「对比度更大的那一端」（黑或白）推进，直到达标。
 *
 * 一定收敛：任何颜色与黑或白的对比度都 ≥ 4.58（亮度 0.179 是那个最差点），
 * 所以最后一档必然是黑或白本身，不会留下「浅底浅字」这种更糟的结果。
 * 为什么是「推」而不是直接换成黑/白：作者给的字色是设计意图，只在不够看的时候动它，
 * 动得越少越好（5% 一档，够用就停）。
 */
function pushForContrast(color: string, bg: string): { color: string; ratio: number } {
  const ratio = contrastRatio(color, bg)
  if (ratio >= CODE_TONE_MIN_CONTRAST) return { color, ratio }
  const target = contrastRatio('#000000', bg) >= contrastRatio('#ffffff', bg) ? '#000000' : '#ffffff'
  for (let step = 1; step <= 20; step += 1) {
    const next = mix(color, target, step / 20)
    const nextRatio = contrastRatio(next, bg)
    if (nextRatio >= CODE_TONE_MIN_CONTRAST) return { color: next, ratio: nextRatio }
  }
  return { color: target, ratio: contrastRatio(target, bg) }
}

/**
 * 把字色沿底色**反射到另一侧**（`底色 −（字色 − 底色）`，逐通道、越界就夹）。
 *
 * 用途只有一个：当「药丸底色往字色偏」这一步把对比度吃掉时，改用反方向偏 ——
 * 偏的幅度一样（看着还是色块底色的一档），但离字色更远，于是对比度反而变大。
 * 例：蓝底 `#4d7fe8` + 近黑字 `#08111f`（作者自己这一屏就只有 4.14:1），
 * 往字色偏到 `#4572d0` 只剩 3.6:1；反方向偏到 `#558ceb` 变成 5.71:1，且字色一个字都没动。
 */
function reflectOver(color: string, ground: string): string {
  const c = parseColor(color)
  const g = parseColor(ground)
  if (!c || !g) return ground
  return toCss({ r: 2 * g.r - c.r, g: 2 * g.g - c.g, b: 2 * g.b - c.b, a: 1 })
}

/**
 * 由色块的 `bg` / `fg` 派生行内 `code` 药丸的整套配色。
 *
 * 为什么需要：主题把 `code` 内联成「深底 + 亮蓝字 + 描边」的独立药丸（`code{background-color}`
 * 被 juice 内联到元素上，继承永远输）。色块里的正文换了字色，药丸的底色却还是主题那一条 ——
 * 纸白色块上于是留着一枚深色药丸（真文章 REPORT §2.1 ⑥，第 03 / 05 / 09 屏）。
 *
 * 算法（都只用实色，不靠 alpha）：
 * ① 药丸底 = 色块底往字色方向混 12%（深屏变浅一档、浅屏变深一档）；
 * ② 这一步把对比度吃掉时（底与字色本身贴得近），改成往字色的**反方向**混同样幅度；
 * ③ 药丸字 = 色块字色，只有 ② 也救不回来时才往黑/白推（`pushForContrast`）；
 * ④ 药丸边框 = 药丸底再往字色混 22%（与底色同源，比底色再明显一点）。
 *
 * 半透明 / 解析不了的底色返回 `undefined`（**不猜**，退回主题配色并由调用方报诊断）。
 */
export function deriveCodeTone(bg: string, fg?: string): CodeTone | undefined {
  const base = parseColor(bg)
  // 底本身不透明才算得出「实色药丸」：半透明底背后是什么色我们不知道。
  if (!base || base.a < 0.999) return undefined
  const ground = toCss(base)
  // 没给字色就按底色亮度取黑/白（与 screen 的 defaultFg 同一条规矩）；
  // 给了但带 alpha，就先压到实底上 —— 读者看到的才是压完之后的那个色。
  const ink = (fg ? flattenOver(fg, ground) : undefined) ?? contrastText(ground)

  let pillBg = mix(ground, ink, CODE_TONE_TINT)
  let flipped = false
  if (contrastRatio(ink, pillBg) < CODE_TONE_MIN_CONTRAST) {
    const away = mix(ground, reflectOver(ink, ground), CODE_TONE_TINT)
    if (contrastRatio(ink, away) >= CODE_TONE_MIN_CONTRAST) {
      pillBg = away
      flipped = true
    }
  }

  const border = mix(pillBg, ink, CODE_TONE_BORDER_TINT)
  const pushed = pushForContrast(ink, pillBg)
  return {
    bg: pillBg,
    fg: pushed.color,
    border,
    contrast: pushed.ratio,
    adjusted: pushed.color !== ink,
    flipped,
  }
}

/**
 * `code-tone` 参数：色块里行内代码（药丸）的配色档位。
 *
 * - `inherit`（默认）：色块给了**显式** `bg` 时，药丸配色由 `bg`/`fg` 派生（见 `deriveCodeTone`）；
 *   没给显式 `bg` 时**一条声明都不加**，输出与 0.8.2 逐字节相同。
 * - `keep`：退回旧行为 —— 药丸保持主题给的配色，不跟色块走。
 */
function codeToneMode(raw: string | undefined, ctx: RenderContext, component: string): 'inherit' | 'keep' {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === '' || v === 'inherit' || v === 'on' || v === 'true') return 'inherit'
  if (v === 'keep' || v === 'off' || v === 'false' || v === '0') return 'keep'
  ctx.diagnostics.push({
    level: 'warning',
    component,
    message: `code-tone「${raw}」无法识别（收 inherit / keep），已按 inherit 处理。`,
  })
  return 'inherit'
}

/**
 * 色块 → 药丸配色的入口：只在「给了显式 bg」且没被 `code-tone=keep` 关掉时才派生。
 *
 * 为什么以「显式 bg」为唯一触发条件：那是作者明确指定过这一块的配色（`:::screen{bg="#f1efe8" fg="#14181f"}` 这类），
 * 药丸跟随它是设计意图；而 `tone=` / `variant=` 的底色由主题决定，0.8.2 已经发布过的稿子
 * 全是那一档，跟着改就等于让老文章视觉突变。
 */
function codeToneOf(
  raw: string | undefined,
  bg: string | undefined,
  fg: string | undefined,
  ctx: RenderContext,
  component: string,
): CodeTone | undefined {
  if (!bg) return undefined
  if (codeToneMode(raw, ctx, component) === 'keep') return undefined
  const tone = deriveCodeTone(bg, fg)
  if (!tone) {
    ctx.diagnostics.push({
      level: 'warning',
      component,
      message: `底色「${bg}」不是不透明实色（含 alpha 或无法解析），code 药丸算不出同源的实色配色，已保持主题配色；要它跟随就给一个不透明色值。`,
    })
    return undefined
  }
  if (tone.adjusted) {
    ctx.diagnostics.push({
      level: 'warning',
      component,
      message: `色块字色「${fg ?? '(未给，按底色取)'}」在派生的药丸底色 ${tone.bg} 上不到 ${CODE_TONE_MIN_CONTRAST}:1，已自动把药丸字色推到 ${tone.fg}（${tone.contrast.toFixed(2)}:1）。不想要这手修正就给色块换一个对比更强的 fg。`,
    })
  }
  return tone
}

/** 把若干声明写进元素的行内样式（同名属性覆盖，其余保留）。 */
function mergeDeclarations(node: HastNode, declarations: Record<string, string>): void {
  const props = (node.properties ??= {})
  const style = typeof props['style'] === 'string' ? props['style'] : ''
  const kept: string[] = []
  for (const segment of style.split(';')) {
    const trimmed = segment.trim()
    if (!trimmed) continue
    const colon = trimmed.indexOf(':')
    if (colon <= 0) continue
    const key = trimmed.slice(0, colon).trim().toLowerCase()
    if (key in declarations) continue
    kept.push(trimmed)
  }
  for (const [key, value] of Object.entries(declarations)) kept.push(`${key}:${value}`)
  props['style'] = kept.join(';')
}

function setColorDeclaration(node: HastNode, color: string): void {
  mergeDeclarations(node, { color })
}

/** 正文里算「文字块」的标签：内容内边距只加在它们身上（图片 / 媒体 / 嵌套组件一律不动）。 */
const TEXT_BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'blockquote', 'pre', 'table', 'figure', 'dl'])

/**
 * 内容内边距（`:::screen{text-pad}`）：把内边距加在正文的**文字块**上，图片与嵌套组件不吃。
 *
 * 为什么不能直接给正文容器加 padding：出血屏里「让图铺满」与「让字不贴边」是互斥的 ——
 * 一个 padding 同时管了「内容从哪里开始」与「容器留白多少」，于是只能手算 `hscroll{edge}` 去抵消
 * （REPORT §2 ⑤）。拆开之后：容器内边距（`pad`）决定底色的边界，内容内边距（`text-pad`）只管字。
 *
 * 代价说清：这是**按标签**判断的，不是按语义 —— 直接放进正文的 `:::card` 之类（自带底色与内边距）
 * 不吃这条 padding，会贴着屏边。要它有留白就把 `pad` 的横向给回去。
 */
function padTextBlocks(html: string, padding: string): string {
  if (!html.trim()) return html
  const processor = unified().use(rehypeParse, { fragment: true }).use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode

  const walk = (node: HastNode): void => {
    if (node.type !== 'element') {
      for (const child of node.children ?? []) walk(child)
      return
    }
    // 嵌套组件自带版面（它们自己会出血 / 定宽），不归这条 padding 管。
    if (node.properties && 'dataSwx' in node.properties) return
    const tag = (node.tagName ?? '').toLowerCase()
    const elements = (node.children ?? []).filter((child) => child.type === 'element')
    const onlyImage = elements.length === 1 && (elements[0] as HastNode).tagName?.toLowerCase() === 'img'
    if (TEXT_BLOCKS.has(tag) && !onlyImage) {
      mergeDeclarations(node, { padding })
      return
    }
    for (const child of node.children ?? []) walk(child)
  }

  for (const child of tree.children ?? []) walk(child)
  return String(processor.stringify(tree as never))
}

/**
 * 把一段已渲染的正文统一改成 `color` 字色；给了 `code` 就把行内代码药丸的配色也换成派生的那一套。
 *
 * 为什么必须改写而不是「让子元素继承」：主题的 `p {}` / `li {}` 规则被 juice 内联成
 * `<p style="color:#36322f">`，子元素自带声明，继承永远输。色块要能塞 Markdown 正文，
 * 只能在渲染后改它。嵌套组件的子树整棵跳过 —— `:::card` 之类的浅底盒子自带配色，
 * 涂成白字就变成「白底白字」。
 *
 * 为什么要单独处理 `code`：药丸是**自带底色**的盒子，只改 `color` 必定换来「底还是主题那条深底」——
 * 纸白色块上留一枚深色药丸（真文章 REPORT §2.1 ⑥，第 03 / 05 / 09 屏）。
 * 而 `pre`（代码块）是另一种东西：整块深底 + 语法字色是一对，**保持主题原样不动**，
 * 连它里面的 `<code>` 也不碰（那里的 `background-color:transparent` 是主题的 `pre code` 重置，
 * 再上一层药丸色会在代码块里画出一个多余的小框）。
 */
function recolorText(html: string, color: string, code?: CodeTone): string {
  if (!html.trim()) return html
  const processor = unified().use(rehypeParse, { fragment: true }).use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode

  const walk = (node: HastNode, inPre: boolean): void => {
    if (node.type !== 'element') {
      for (const child of node.children ?? []) walk(child, inPre)
      return
    }
    if (node.properties && 'dataSwx' in node.properties) return
    const tag = (node.tagName ?? '').toLowerCase()
    if (tag === 'code' && !inPre && code) {
      // 底色 / 字色 / 描边一起换：只换一个就是「深底浅字」或「浅底浅字」。
      mergeDeclarations(node, { color: code.fg, 'background-color': code.bg, 'border-color': code.border })
    } else if (!RECOLOR_SKIP.has(tag)) {
      setColorDeclaration(node, color)
    }
    for (const child of node.children ?? []) walk(child, inPre || tag === 'pre')
  }

  for (const child of tree.children ?? []) walk(child, false)
  return String(processor.stringify(tree as never))
}

/** 版式容器（色块 / 列 / 叠压块 / 全幅块）里放正文时的统一处理。 */
interface BodyOptions {
  /** 正文容器的行内样式。 */
  style?: StyleMap
  /** 统一字色；不给就不改。 */
  fg?: string
  /** 是否按 fg 改写正文色（默认 true，仅当给了 fg 才生效）。 */
  recolor?: boolean
  /** 是否把裸图片铺平（见 flushImages）。 */
  flush?: boolean
  /** 已渲染好的正文（调用方需要先看一眼内容时用，避免把子节点渲两遍）。 */
  content?: string
  /** 内容内边距：只加在正文的**文字块**上（图片与嵌套组件不吃，见 padTextBlocks）。 */
  textPad?: string
  /** 色块里行内 code 药丸的派生配色（不给就不碰药丸，与 0.8.2 逐字节相同）。 */
  code?: CodeTone
}

/**
 * 渲染一个版面容器的正文：**铺平图片** → **统一字色** → 包正文容器。
 *
 * 为什么这两步不能省：主题的元素样式被 juice **内联**在元素上
 * （`p { color }` → `<p style="color:…">`、`img { margin }` → `<img style="margin:…">`），
 * 继承和父级样式都输给元素自己的声明 —— 于是深色块上会「白底白字」，
 * 全幅图会带上一圈 40px 白边。
 */
function layoutBody(node: ComponentNode, ctx: RenderContext, options: BodyOptions = {}): string {
  const raw = options.content ?? ctx.renderChildren(node)
  if (!raw.trim()) return ''
  const flushed = options.flush ? flushImages(raw) : raw
  const padded = options.textPad ? padTextBlocks(flushed, options.textPad) : flushed
  const fg = options.fg ?? ''
  const body = fg && options.recolor !== false ? recolorText(padded, fg, options.code) : padded
  return `<section data-swx-body="1"${ctx.slot('body')} style="${css(options.style ?? {})}">${body}</section>`
}

/** 只包一张图片的块级容器（`<p>`、`<figure>` 等）：它们的上下外边距也要清零。 */
const IMAGE_WRAPPERS = new Set(['p', 'figure', 'span', 'section', 'div'])

/**
 * 清零图片及其包层的外边距 / 描边 / 圆角。
 *
 * 为什么必须这一步：主题的 `img {}` 会被 juice 内联到**每一张** `<img>` 上（包括
 * `margin: 40px auto`、`border: 3px solid` 这种），组件自己的行内样式盖不住它。
 * 不清理的话，版面格里会得到一张带 40px 白边的带框小图 —— 那叫文章配图，不叫版面。
 * 只对裸图片生效：嵌套组件（含 `:::image`）有自己的参数，整棵子树跳过。
 */
function flushImages(html: string): string {
  if (!html.trim()) return html
  const processor = unified().use(rehypeParse, { fragment: true }).use(rehypeStringify)
  const tree = processor.parse(html) as unknown as HastNode

  const walk = (node: HastNode): void => {
    if (node.type !== 'element') {
      for (const child of node.children ?? []) walk(child)
      return
    }
    // 嵌套组件自己的排版（例如卡片里的图）不属本组件的活儿。
    if (node.properties && 'dataSwx' in node.properties) return
    const tag = (node.tagName ?? '').toLowerCase()
    const elements = (node.children ?? []).filter((child) => child.type === 'element')
    const onlyImage = elements.length === 1 && (elements[0] as HastNode).tagName?.toLowerCase() === 'img'
    if (tag === 'img') {
      mergeDeclarations(node, {
        margin: '0',
        border: 'none',
        'border-radius': '0',
        padding: '0',
        display: 'block',
        width: '100%',
        'max-width': '100%',
      })
    } else if (IMAGE_WRAPPERS.has(tag) && onlyImage) {
      mergeDeclarations(node, { margin: '0', padding: '0', border: 'none', 'border-radius': '0', 'line-height': '0' })
    }
    for (const child of node.children ?? []) walk(child)
  }

  for (const child of tree.children ?? []) walk(child)
  return String(processor.stringify(tree as never))
}

// ---------------------------------------------------------------- bleed

/**
 * 全幅块：去掉左右内边距，让内部的图片/色块 `width:100%` 铺满。
 *
 * 它就是「整幅图屏」的地基 —— 单张图不套它只能铺到正文内框，加上 `edge` 才贴边。
 */
function renderBleed(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const inset = bleedInset(prop(p, 'edge'), palette, ctx, 'bleed')
  const pad = prop(p, 'pad', '0')
  const gap = prop(p, 'gap', palette.blockGap)
  const radius = prop(p, 'radius', '0')
  const bg = prop(p, 'bg')
  const frame = boolProp(p, 'frame', false)
  const clip = boolProp(p, 'clip', radius !== '0')
  // 形成 BFC（有圆角裁切/边框）后，最后一块的下外边距不再与容器折叠，会多出一段。
  // `trim` 就在正文容器上补一个反向外边距把它抵掉。
  const trim = boolProp(p, 'trim', clip || frame)
  const flush = boolProp(p, 'flush', true)
  // 一屏高度：`fill` 与 `min-height` 同时给时，`fill` 生效（它后输出）。
  const fill = fillDeclarations(prop(p, 'fill'))

  const outer = css({
    margin: `0 0 ${gap}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    // 出血块的宽度是「容器宽 + 两边出血」，读者端的 max-width:100% 会把它夹回去（§35.10）。
    'max-width': bleedMaxWidth(inset),
    padding: pad !== '0' ? pad : undefined,
    'background-color': bg || undefined,
    border: frame ? `1px solid ${palette.divider}` : undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: clip ? 'hidden' : undefined,
  })

  return (
    `<section style="${outer}${fill ? `;${fill}` : ''}">` +
    layoutBody(node, ctx, { style: { 'margin-bottom': trim ? `-${palette.blockGap}` : undefined }, flush }) +
    `</section>`
  )
}

// ---------------------------------------------------------------- screen

/**
 * 全幅色块屏：整屏一色块，可上下出血，内部可嵌套任意组件。
 *
 * 与 `:::background` 的区别是**尺度与目的**：background 是 14–16px 内边距的「表格块」，
 * 用来给一段话上底色；screen 是「一屏一构图」，默认 44px 内边距 + 垂直居中的标题区。
 */
function renderScreen(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const variant = prop(p, 'variant', 'solid')
  const inset = bleedInset(prop(p, 'edge'), palette, ctx, 'screen')
  const pad = prop(p, 'pad', '44px 26px')
  const gap = prop(p, 'gap', palette.blockGap)
  const radius = prop(p, 'radius', '0')
  const minHeight = prop(p, 'min-height')
  const fill = fillDeclarations(prop(p, 'fill'))
  const aspect = prop(p, 'aspect')
  // 斜切 / 旋转：**Android 已验**（XWeb）生效且不被裁；iOS 未验（§35.13）。
  // 代价：变换后的四角会溢出原盒，**不要用在贴边/出血块上**（会让页面能左右晃）。
  const skew = degOf(prop(p, 'skew'))
  const rotate = degOf(prop(p, 'rotate'))
  const transform = [skew ? `skewX(${skew}deg)` : '', rotate ? `rotate(${rotate}deg)` : ''].filter(Boolean).join(' ')
  const align = prop(p, 'align', 'left')
  const valign = prop(p, 'valign', 'center')
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const eyebrow = prop(p, 'eyebrow')
  const title = prop(p, 'title')
  const subtitle = prop(p, 'subtitle')
  const titleSize = prop(p, 'title-size', '26px')
  const recolor = boolProp(p, 'recolor', true)
  /**
   * 内容内边距（`text-pad`）：**只**加在文字上，图片与嵌套组件不吃它。
   *
   * 为什么要拆：出血屏里 pad=0 才能让图 / 画廊铺满，但同一份 pad 也管着字的左右留白，
   * 于是「图铺满」与「字不贴边」互斥，只能手算 `hscroll{edge}` 去抵消（REPORT §2 ⑤）。
   * 现在：`pad` 管容器（底色边界），`text-pad` 只管字，**两者相加**。
   */
  const textPad = prop(p, 'text-pad')

  let backgroundColor: string
  let backgroundImage: string | undefined
  let defaultFg: string
  if (variant === 'soft') {
    backgroundColor = tone.soft
    defaultFg = palette.text
  } else if (variant === 'outline') {
    backgroundColor = 'transparent'
    defaultFg = palette.text
  } else if (variant === 'gradient') {
    backgroundColor = tone.base
    backgroundImage = `linear-gradient(160deg, ${tone.base}, ${darken(tone.base, 0.28)})`
    defaultFg = tone.onBase
  } else {
    backgroundColor = tone.base
    defaultFg = tone.onBase
  }
  // 显式 bg 时不猜字色，按背景亮度取黑或白。
  if (bg) {
    backgroundColor = bg
    backgroundImage = undefined
    defaultFg = contrastText(bg)
  }
  const color = fg || defaultFg

  const textPadStyle: StyleMap = textPad ? { 'box-sizing': 'border-box', padding: textPad } : {}
  const eyebrowHtml = eyebrow
    ? `<section${ctx.slot('eyebrow')} style="${css({
        'font-size': '12px',
        'letter-spacing': '3px',
        'font-weight': '600',
        'line-height': '1.6',
        'margin-bottom': '12px',
        opacity: 0.74,
        ...textPadStyle,
      })}">${escapeHtml(eyebrow)}</section>`
    : ''
  const titleHtml = title
    ? `<section${ctx.slot('title')} style="${css({
        'font-size': titleSize,
        'font-weight': '700',
        'line-height': '1.32',
        'letter-spacing': '0.5px',
        ...textPadStyle,
      })}">${escapeHtml(title)}</section>`
    : ''
  const subtitleHtml = subtitle
    ? `<section${ctx.slot('subtitle')} style="${css({
        'font-size': '14px',
        'line-height': '1.8',
        'margin-top': '14px',
        opacity: 0.86,
        ...textPadStyle,
      })}">${escapeHtml(subtitle)}</section>`
    : ''

  const bodyHtml = layoutBody(node, ctx, {
    style: { width: '100%', 'margin-top': title || eyebrow || subtitle ? '18px' : undefined },
    fg: color,
    recolor,
    flush: boolProp(p, 'flush', true),
    textPad: textPad || undefined,
    // 药丸跟随色块：只发生在作者写了显式 bg 的那一档（见 codeToneOf）。
    code: recolor ? codeToneOf(prop(p, 'code-tone'), bg, color, ctx, 'screen') : undefined,
  })

  const outer = css({
    display: 'flex',
    'flex-direction': 'column',
    'justify-content': valign === 'start' ? 'flex-start' : 'center',
    'align-items': align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start',
    'text-align': align === 'center' ? 'center' : align === 'right' ? 'right' : 'left',
    'box-sizing': 'border-box',
    margin: `0 0 ${gap}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    'max-width': bleedMaxWidth(inset),
    padding: pad,
    'min-height': minHeight || undefined,
    // 比例可以代替高度：`aspect="9/16"` 让色块跟着宽度算高（是否被读者端保留见 §35.11）。
    'aspect-ratio': aspect || undefined,
    transform: transform || undefined,
    'background-color': backgroundColor,
    'background-image': backgroundImage,
    border: variant === 'outline' ? `1px solid ${tone.base}` : undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: radius !== '0' ? 'hidden' : undefined,
    color,
  })

  return `<section style="${outer}${fill ? `;${fill}` : ''}">${eyebrowHtml}${titleHtml}${subtitleHtml}${bodyHtml}</section>`
}

// ---------------------------------------------------------------- overlap

/**
 * 纵向叠压：把本块向上收进，压住上一块（负 `margin-top` + `z-index`）。
 *
 * 这是海报感最核心的一手 —— 没有它两屏之间永远是一条白缝，整篇立刻退回「文章配图」。
 */
function renderOverlap(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const pull = pullAmount(prop(p, 'pull', prop(p, 'overlap')), palette)
  const z = prop(p, 'z')
  const gap = prop(p, 'gap', '0')
  const radius = prop(p, 'radius', '0')
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const pad = prop(p, 'pad')
  const clip = boolProp(p, 'clip', radius !== '0')
  // 横向出血：与 :::bleed 同一套算法（同一份 bleedInset + 同一条 `200% !important` 兜底）。
  // 之前没这个参数，压在全幅图上的卡片只能到正文容器边（左右各缩一圈，看着像对齐失误），
  // 只能在外面套一层 `screen{pad=0 edge=screen}` 让 overlap 吃到内宽 —— 代价是多一层容器（REPORT §2 ②）。
  const inset = bleedInset(prop(p, 'edge'), palette, ctx, 'overlap')

  const outer = css({
    margin: `${pull !== 0 ? `-${pull}px` : '0'} 0 ${gap}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    // 出血块的宽度是「容器宽 + 两边出血」：读者端那条 `max-width:100%` 会把它夹回去，
    // 症状是单边漏白（§35.18）。五个出血原语共用同一个兜底值。
    'max-width': bleedMaxWidth(inset),
    // 两个不同的东西，不要搞混（§35.13）：
    // ① `z-index` 只对「定位元素」与「flex / grid 子项」生效，普通块流里**完全不顶用**
    //   （本地实测：A(z=3, DOM 在前) 仍被 B(z=1, DOM 在后) 盖住）。
    // ② 真正让「后一块压住前一块里的图片」的是 `transform`：图片是**替换元素**，
    //   即使 `display:block`，它的绘制阶段也晚于后面那个块的**背景** ——
    //   所以一个普通的白底卡片压到图上会被图盖住（本地命中测试当场变红）。
    //   `transform` 把本块提升为层叠上下文，绘制阶段跳到所有流内内容之后，就能压住图。
    'z-index': z || undefined,
    transform: pull !== 0 || z ? 'translateZ(0)' : undefined,
    'background-color': bg || undefined,
    color: fg || undefined,
    padding: pad || undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: clip ? 'hidden' : undefined,
  })

  return (
    `<section style="${outer}">` +
    layoutBody(node, ctx, {
      fg,
      recolor: boolProp(p, 'recolor', Boolean(fg)),
      flush: boolProp(p, 'flush', true),
      // 不开 recolor 时正文不换色，药丸也不该单独跟（否则字色与正文不是一套）。
      code: boolProp(p, 'recolor', Boolean(fg))
        ? codeToneOf(prop(p, 'code-tone'), bg, fg, ctx, 'overlap')
        : undefined,
    }) +
    `</section>`
  )
}

// ---------------------------------------------------------------- split / col

/**
 * 两栏拼贴容器。
 *
 * 它只负责「把直接子块排成一行」：子块自己决定宽度（`:::col{span=6}`），
 * 因此拆分比写在列上而不是容器上 —— 容器不需要知道有几列、谁占多少。
 * 没有子块时什么都不输出，退化成普通流式。
 */
function renderSplit(node: ComponentNode, ctx: RenderContext): string {
  const childrenHtml = ctx.renderChildren(node)
  if (!childrenHtml.trim()) return ''
  const p = node.props
  const palette = ctx.palette
  const gap = prop(p, 'gap', '0')
  const gapY = prop(p, 'gap', palette.blockGap)
  const align = prop(p, 'align', 'stretch')
  const wrap = boolProp(p, 'wrap', false)
  const column = prop(p, 'dir', 'row') === 'column'
  const inset = bleedInset(prop(p, 'edge'), palette, ctx, 'split')

  const alignItems =
    align === 'center'
      ? 'center'
      : align === 'start' || align === 'top'
        ? 'flex-start'
        : align === 'end' || align === 'bottom'
          ? 'flex-end'
          : 'stretch'

  const outer = css({
    margin: `0 0 ${gapY}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    'max-width': bleedMaxWidth(inset),
  })
  const inner = css({
    display: 'flex',
    'flex-direction': column ? 'column' : 'row',
    'flex-wrap': wrap ? 'wrap' : undefined,
    gap,
    'align-items': alignItems,
  })

  return (
    `<section style="${outer}">` +
    `<section data-swx-body="1"${ctx.slot('body')} style="${inner}">${childrenHtml}</section>` +
    `</section>`
  )
}

/**
 * 拼贴里的一列。
 *
 * `span` 是权重（`6` + `4` = 60% / 40%），用 `flex: <span> 1 0%` 表达：
 * 百分比宽度 + `gap` 会溢出，权重分配则不会。
 * `pull` 让本列向左压进前一列（重叠），配合 `z` 决定谁在上面。
 * 不在 `:::split` 里时它就是个普通块（`flex` 声明对非 flex 项无效），因此可以随便套。
 */
function renderCol(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const span = Math.max(0.01, numProp(p, 'span', numProp(p, 'w', 1)))
  const pull = Math.abs(pxOf(prop(p, 'pull')) ?? 0)
  const z = prop(p, 'z')
  const pad = prop(p, 'pad')
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const radius = prop(p, 'radius', '0')
  const align = prop(p, 'align')
  const valign = prop(p, 'valign')

  const outer = css({
    flex: `${span} 1 0%`,
    'min-width': 0,
    'box-sizing': 'border-box',
    'margin-left': pull !== 0 ? `-${pull}px` : undefined,
    // col 是 flex 子项（在 :::split 里），z-index 本来就生效；不需要 transform。
    'z-index': z || undefined,
    padding: pad || undefined,
    'background-color': bg || undefined,
    color: fg || undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: radius !== '0' ? 'hidden' : undefined,
    'text-align': align || undefined,
    display: valign ? 'flex' : undefined,
    'flex-direction': valign ? 'column' : undefined,
    'justify-content': valign === 'center' ? 'center' : valign === 'end' ? 'flex-end' : undefined,
  })

  return (
    `<section style="${outer}">` +
    layoutBody(node, ctx, {
      fg,
      recolor: boolProp(p, 'recolor', Boolean(fg)),
      flush: boolProp(p, 'flush', true),
      // 同上：不开 recolor 就不派生（否则会多报一条没用的对比度诊断）。
      code: boolProp(p, 'recolor', Boolean(fg))
        ? codeToneOf(prop(p, 'code-tone'), bg, fg, ctx, 'col')
        : undefined,
    }) +
    `</section>`
  )
}

/**
 * 微信读者端 `max-width` 夹子的兜底值。**必须带 `!important`**。
 *
 * 读者端会给正文里的 section 压一条 `max-width:100%`（§35.10：横向画廊 v1 真机滑不动就是它）。
 * 负外边距的出血块一样会被夹 —— 但症状不是「整体左移」，而是**单边**的：
 * 左边贴死 0、右边漏一条白边（§35.18 记了为什么只有右边）。
 *
 * **`!important` 是真机证据逼出来的，不是保险丝**（这条注释此前写过反话，已推翻）：
 * 读者端那条若是 `!important`，行内不带 `!important` 的声明**必输** —— 行内声明赢的只是
 * 「同重要级别下的特异性」，赢不了 `!important`。同一份产物里 `hscroll` 轨道写的是
 * `max-width:N% !important`（Android 真机横滑正常），出血块写的是 `max-width:200%`
 * （真机右侧漏白）—— 这就是同稿 A/B：两条都在，带 `!important` 的那条活着。
 * 所以这里照轨道的写法硬顶；内联阶段的 `preserveImportant:true`（core/render.ts）保证它不被抹掉。
 *
 * 200% 足够覆盖「页边距量级」的出血；更宽的出血（超过一倍容器宽）没实测过，不支持。
 */
function bleedMaxWidth(inset: number): string | undefined {
  return inset !== 0 ? '200% !important' : undefined
}

// ---------------------------------------------------------------- hscroll

/**
 * 横向画廊：外层 `overflow-x:auto` + 内层超宽 track + 子项定宽 —— 纯 CSS，无 JS。
 *
 * **结构逐字对照一篇真机确认可滑的已发布文章**（§35.10）：
 *
 * | 层 | 写法 |
 * |---|---|
 * | 滚动容器 | `display:inline-block` + `width:100%` + `vertical-align:top` + `overflow-x:auto` + `box-sizing:border-box` |
 * | 轨道 | `overflow:hidden` + `width:N%` + **`max-width:N% !important`** + `box-sizing:border-box` |
 * | 子项 | `display:inline-block` + `vertical-align:middle` + `width:100/张数%` + `box-sizing:border-box` |
 *
 * 三处都不能换：
 * ① 轨道必须自己抬 `max-width` —— 读者端会把 `width:256%` 夹回 100%，夹了就没东西可滚；
 * ② 不用 flex 轨道、不用 `flex:none` 子项 —— v1 就是这么写的，真机不滑；
 * ③ 子项宽度用**向下取整**的百分比（`100/7 → 14.285%`），N 项加起来不超过 100%，
 *    否则亚像素舍入会让最后一项被轨道 `overflow:hidden` 裁掉。
 *
 * 退化（三条都退）：没写 `scroll` / 只有一张图 / 正文里没图片。
 * 横向滑动是**显式声明**的，与其它原语「不给参数就是普通流式」是同一条规矩。
 *
 * 平台：**Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次，§35.14）—— v2 真机滑得动；
 * **iOS 未验**。本仓库仍验不了读者端手感（§35.10）。
 */
function renderHscroll(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const images = parseImages(node.body)
  const edge = bleedInset(prop(p, 'edge'), palette)
  const bottom = prop(p, 'gap', palette.blockGap)
  const radius = prop(p, 'radius', palette.radiusSm)
  const space = Math.max(0, pxOf(prop(p, 'space', '10')) ?? 10)
  const item = Math.min(100, Math.max(20, pxOf(prop(p, 'item', '78')) ?? 78))
  /**
   * 画廊里每张图统一比例（`aspect="8/5"`）：盒子宽度固定（column 百分比），高度由比例算。
   *
   * 为什么需要：项是**定宽**的，混比例图排一条带就底边不齐（1.60 与 1.72 差 5px 台阶，
   * REPORT §2 ③），当时的“解法”是换图。裁切而不压扁同 `:::image{aspect}`（§35.16 ②）。
   * 退化：不给 → 一条比例声明都不输出（保持 `height:auto`，行为与加参数前完全一致）。
   */
  const aspectRaw = prop(p, 'aspect')
  const aspect = ratioOf(aspectRaw)
  if (aspectRaw && !aspect) {
    ctx.diagnostics.push({
      level: 'warning',
      component: 'hscroll',
      message: `比例「${aspectRaw}」无法解析（收 9/16、16:9、1 这类），已忽略比例、按原图。`,
    })
  }
  // 只有一张图时不开启横向：滚不动的滚动容器除了多一条滚动条什么也不给。
  const scroll = boolProp(p, 'scroll', false) && images.length > 1

  const rootStyle = css({
    // 在 flex 父级（:::screen / :::split）里也要吃满宽度：stretch 会覆盖父级的 align-items。
    // 普通块流里它被忽略，auto 宽度靠负 margin 自己算出出血量。
    'align-self': 'stretch',
    margin: `0 0 ${bottom}`,
    'margin-left': edge !== 0 ? `-${edge}px` : undefined,
    'margin-right': edge !== 0 ? `-${edge}px` : undefined,
    'max-width': bleedMaxWidth(edge),
  })

  // 图片自身：定死宽高行为，别被父级 flex / 主题 img 规则拉长压扁。
  const imgStyle = css({
    width: '100%',
    height: 'auto',
    display: 'block',
    margin: '0',
    // 主题可能给 `img{}` 加描边（例如 bauhaus 的 3px 黑框）：内容盒下 width:100%
    // 会把图撑出个 6px，挤进项间距里。
    'box-sizing': 'border-box',
    // 给了 aspect 才能裁切：`object-fit` 丢掉只会退回原图比例（不是变形，§35.16 ②）。
    'aspect-ratio': aspect || undefined,
    'object-fit': aspect ? 'cover' : undefined,
    'border-radius': radius === '0' ? undefined : radius,
  })
  const img = (src: string, alt: string): string =>
    `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" style="${imgStyle}"/>`

  // 没图：把正文当普通 Markdown 渲染（写错、或者想在这块里放别的组件）。
  if (images.length === 0) {
    return `<section style="${rootStyle}">${layoutBody(node, ctx, { flush: true })}</section>`
  }

  // 退化：纵向图片流（一张一张铺满宽度）。
  if (!scroll) {
    const items = images
      .map(
        (image, index) =>
          `<section style="${css({ margin: index === images.length - 1 ? '0' : `0 0 ${bottom}` })}">` +
          `${img(image.src, image.alt)}</section>`,
      )
      .join('')
    return `<section style="${rootStyle}"><section data-swx-body="1"${ctx.slot('body')}>${items}</section></section>`
  }

  // 横向画廊（v2）：结构见函数头注释，与真机可滑的已发布文章逐字一致（Android 真机已验，单机单次）。
  const trackWidth = Math.round(images.length * item * 100) / 100
  // 向下取整：N 项 × width 一定 ≤ 100%，否则亚像素舍入会让最后一项被轨道裁掉。
  const itemWidth = Math.floor((100 / images.length) * 1000) / 1000
  const items = images
    .map(
      (image) =>
        `<section style="${css({
          display: 'inline-block',
          'vertical-align': 'middle',
          width: `${itemWidth}%`,
          'box-sizing': 'border-box',
          'padding-right': space !== 0 ? `${space}px` : undefined,
        })}">${img(image.src, image.alt)}</section>`,
    )
    .join('')

  // 滚烂容器上**不要**加 border-radius / background-clip / padding：
  // 三者都会跟着内容一起被滚动视口裁掉，第一张与最后一张贴边的样子不对称（§35.6）。
  const scroller =
    `<section data-swx-body="1"${ctx.slot('body')} style="${css({
      display: 'inline-block',
      width: '100%',
      'vertical-align': 'top',
      'overflow-x': 'auto',
      'overflow-y': 'hidden',
      'box-sizing': 'border-box',
    })}">` +
    `<section style="${css({
      overflow: 'hidden',
      width: `${trackWidth}%`,
      // 关键那一行：读者端给 section 压的 `max-width:100%` 会把 `width:N%` 夹回 100%，
      // 夹了就没有可滚的余地。参考文章正是靠 `!important` 才绕过去的（§35.10）。
      'max-width': `${trackWidth}% !important`,
      'box-sizing': 'border-box',
    })}">${items}</section>` +
    `</section>`

  const hintRaw = prop(p, 'hint', '左右滑动查看').trim()
  const hintText = hintRaw === '' || hintRaw.toLowerCase() === 'true' ? '左右滑动查看' : hintRaw
  const showHint = !['false', 'none', 'off', '0'].includes(hintText.toLowerCase())
  const hint = showHint
    ? `<section${ctx.slot('hint')} style="${css({
        'font-size': '12px',
        color: prop(p, 'hint-color', palette.weak),
        'text-align': 'center',
        'line-height': '1.6',
        'margin-top': '8px',
      })}">${escapeHtml(hintText)}</section>`
    : ''

  return `<section style="${rootStyle}">${scroller}${hint}</section>`
}

/**
 * 竖排文字：`writing-mode: vertical-rl`，一个字一列往下走，从右向左读。
 *
 * **Android（小米 HyperOS / XWeb）微信实测可用**；iOS 未验，两端差异未知（§35.13）。
 *
 * 只靠 `writing-mode` 一条：中文字在 `vertical-rl` 下默认就是直立的，不需要 `text-orientation`
 * （那一条在微信白名单里归未验，能不写就不写）。英文/数字会旋转 90°，写竖排标题时用中文。
 *
 * 竖排块的高度必须给（`height`，默认 220px）：它是文字「一列能排多长」的边界，
 * 没它就会按父级高度无限长，或者干脆被内容撑成一条。
 */
function renderVtext(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const tone = resolveTone(prop(p, 'tone', 'primary'), palette)
  const align = prop(p, 'align', 'left')

  // 正文可能是 Markdown：只取纯文本（竖排里再嵌块级元素没有意义，也会把每一列拆散）。
  // 注意 `prop()` 缺省时返回空串（不是 undefined），所以用 `||` 而不是 `??`。
  const text = (prop(p, 'text') || node.body)
    .replace(/\s*\n\s*/g, '\n')
    .trim()

  // 没字：当普通容器，正文照常渲染（写错时不静默吞掉内容）。
  if (text === '') {
    return `<section style="${css({ margin: `0 0 ${prop(p, 'gap', palette.blockGap)}` })}">${layoutBody(node, ctx)}</section>`
  }

  const blockStyle = css({
    'writing-mode': 'vertical-rl',
    height: prop(p, 'height', '220px'),
    'font-size': prop(p, 'size', '28px'),
    'font-weight': prop(p, 'weight', '700'),
    'letter-spacing': prop(p, 'tracking', '4px'),
    'line-height': '1.5',
    color: prop(p, 'fg', tone.strong),
    'background-color': prop(p, 'bg'),
    padding: prop(p, 'pad'),
    'border-radius': prop(p, 'radius'),
    'box-sizing': 'border-box',
    'white-space': 'pre-wrap',
    // 竖排块的宽由内容决定，左右 `auto` 才能在行内居中／靠右。
    'margin-bottom': prop(p, 'gap', palette.blockGap),
    'margin-left': align === 'left' ? '0' : 'auto',
    'margin-right': align === 'right' ? '0' : 'auto',
  })

  return (
    `<section data-swx-body="1"${ctx.slot('body')} style="${blockStyle}">` +
    `${escapeHtml(text)}</section>`
  )
}

// ---------------------------------------------------------------- fold

/** `:::fold` 的默认底边渐隐高度（px）。 */
const FOLD_FADE_PX = 56

/**
 * 竖向折叠 / 上滑阅览：**固定高度 + `overflow-y:auto` + 底边渐隐**。
 *
 * 为什么不是 `<details>`：微信会把 `<details>` 剥到只剩 `<summary>`（`COMPONENTS.md` §2），
 * 点击展开这条路在正文里根本不通。真实的公众号做法是「给它一个高度，超出的部分让它自己滚」——
 * 读者看到底边被渐隐吃掉一半的文字，就知道还能往上滑。
 *
 * 结构**逐字照抄 hscroll v2 的成功经验**（§35.10：那一版已在 Android 真机确认能滑）：
 *
 * | 层 | 写法 | 不能改的理由 |
 * |---|---|---|
 * | 滚动容器 | `display:inline-block` + `width:100%` + `vertical-align:top` + `overflow-y:auto` + `overflow-x:hidden` | 微信内核里 v1 那种 flex 容器 + `flex:none` 子项不产生可滚区域；`overflow` **必须成对给**（只给 `-y` 会被读者端补出横向滚动条） |
 * | 渐隐层 | `background-image:linear-gradient(…)` + `margin-top:-H` + `transform:translateZ(0)` + `pointer-events:none` | 不用 `position`（会被整条过滤）；`transform` 把它提升为层叠上下文，才画得在**文字之上**（§35.13 的同一条绘制阶段规则）；`pointer-events:none` 让底部那条照样能被手指拖 |
 * | 提示 | 普通块，`text-align:center` | 只是文案，不需要手感 |
 *
 * **滚动容器上不放 `border-radius`**：它会把滚动内容按圆角裁掉，第一行/最后一行文字被啃出缺口。
 * 代价与逃生口：想要圆角就套一层 `:::bleed{radius}`，把圆角写在**外层**（外层不滚）。
 *
 * 退化：不给 `height` → 正常流式展开，**一条 `overflow` 都不输出**。
 * 折叠高度是**显式声明**的，和 `hscroll{scroll}` 是同一条规矩。
 *
 * 里面可以再放 `:::hscroll`（**结构允许**：两层轴不同、本地几何互不干扰），但真机手势落点未验；
 * `hscroll{edge}` 会被本容器的 `overflow-x:hidden` 裁掉（§35.17）。
 *
 * 平台：**Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次，2026-11-30）——
 * 手指在框内能上滑到底，渐隐层没拦住触摸，`overflow-y:auto` 与 `pointer-events:none` 都按预期工作。
 * 本仓库只能验「属性存活 + 本地几何」，**iOS 未验**（§35.17）。
 */
function renderFold(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const height = lengthOf(prop(p, 'height'))
  const gap = prop(p, 'gap', palette.blockGap)
  const bg = prop(p, 'bg')

  const rootStyle = css({ margin: `0 0 ${gap}`, 'background-color': bg || undefined })
  // 子节点只渲一遍：先看一眼有没有内容，再决定包成哪种容器。
  const inner = ctx.renderChildren(node)
  if (!inner.trim()) return ''

  // 退化：不给折叠高度 = 正常流式。不输出任何 overflow，也不留渐隐与提示。
  if (!height) {
    const asked = prop(p, 'height')
    if (asked && !['false', 'none', 'off', '0'].includes(asked.trim().toLowerCase())) {
      ctx.diagnostics.push({
        level: 'warning',
        component: 'fold',
        message: `折叠高度「${asked}」不是可用的 CSS 长度（收 220 / 220px / 40vh 这类），已按普通流式展开、不折叠。`,
      })
    }
    return `<section style="${rootStyle}">${layoutBody(node, ctx, { flush: true, content: inner })}</section>`
  }

  const scroller = layoutBody(node, ctx, {
    content: inner,
    style: {
      // 三层结构的第一层：与 hscroll v2 同构（inline-block + width:100% + vertical-align:top）。
      display: 'inline-block',
      width: '100%',
      'vertical-align': 'top',
      height,
      // 成对给：只写 overflow-y 时读者端会替我们补一条横向滚动条。
      'overflow-y': 'auto',
      'overflow-x': 'hidden',
      'box-sizing': 'border-box',
    },
    flush: true,
  })

  const fade = foldFadeLayer(prop(p, 'fade'), prop(p, 'fade-color') || bg || '#ffffff')

  const hintRaw = prop(p, 'hint', '向上滑动查看').trim()
  const hintText = hintRaw === '' || hintRaw.toLowerCase() === 'true' ? '向上滑动查看' : hintRaw
  const showHint = !['false', 'none', 'off', '0'].includes(hintText.toLowerCase())
  const hint = showHint
    ? `<section${ctx.slot('hint')} style="${css({
        'font-size': '12px',
        color: prop(p, 'hint-color', palette.weak),
        'text-align': 'center',
        'line-height': '1.6',
        'margin-top': '8px',
      })}">${escapeHtml(hintText)}</section>`
    : ''

  return `<section style="${rootStyle}">${scroller}${fade}${hint}</section>`
}

/**
 * 底边渐隐层：**兄弟层**压在滚动容器下沿，不用 `position`。
 *
 * 两个数字必须一致：`height` 与 `margin-top` 都是同一个渐隐高度 —— 这样它只覆盖最后 H px，
 * 且后续内容仍然从滚动容器底边开始（负外边距把整块抬上去，盒底正好落在容器底边）。
 * `transform:translateZ(0)` 不是装饰：非定位块的背景绘制阶段早于前一个块的行内内容，
 * 没有它这条渐变会画在文字**下面**，等于什么都没干（§35.13 的同一条规则）。
 */
function foldFadeLayer(raw: string | undefined, color: string): string {
  const v = (raw ?? '').trim().toLowerCase()
  if (v === 'false' || v === 'none' || v === 'off') return ''
  // 没给 → 默认渐隐；给了 → 按它自己（`0` 也算关掉）。
  const height = v === '' ? `${FOLD_FADE_PX}px` : lengthOf(raw)
  if (!height) return ''
  // 渐隐到「和周围底色一样」：起点全透明、终点实色。透明态用同一个色的 0 透明度，
  // 避免在深底上渐出灰白 —— 暖色低透明度与底色混色必脏（AGENTS.md 铁律⑩的同类问题）。
  const gradient = `linear-gradient(to bottom, ${alpha(color, 0)} 0%, ${alpha(color, 0.86)} 62%, ${color} 100%)`
  return `<section style="${css({
    height,
    'margin-top': `-${height}`,
    'background-image': gradient,
    transform: 'translateZ(0)',
    'pointer-events': 'none',
  })}"></section>`
}

// ---------------------------------------------------------------- hero

/**
 * 图上叠字（海报最常见的构图）：**图片做底，文字按正常流排在它上面**。
 *
 * `position` 在微信草稿 API 层就被整条过滤（`css-whitelist.ts` 的 BANNED），所以「文字压在图上的蒙层」
 * 唯一可靠的做法不是定位，而是：一块 `background-image` + `background-size:cover` 的容器，
 * 文字是它的**普通子节点**，用 `padding` 与 `flex` 定位。文字仍可搜、可选中、可改。
 *
 * 可读性层 = 多层背景里的第一层（`linear-gradient` 压在 `url()` **上面**）。
 * 层序不是自由的：CSS 里**第一层画在最上面**，把 url 写在前头等于把压暗层藏到图后面 ——
 * 除非图本身透明，否则那一层完全看不见（v5 probe 把两种层序并排摆着验）。
 *
 * 缺图时退化成**纯色块屏**（同 `:::screen` 的做法），不留一块空白。
 *
 * **`board` —— 可定位的实底文字板（v6）。** 封图自带标题字时，再叠大字两层字必互相压；
 * `aspect` 只能把盒子改宽/改高，取不到「只露图的上半幅」，`pad` 只能撑内边距、做不出一条满宽色带。
 * 用的解法就是最普通的那个：**正文本身就是那块色带** —— 底色 + 内边距 + 左右（以及贴边那一侧）
 * 用与 `pad` 等值的负外边距抵消掉容器内边距，于是色带贴满整个块宽。文字仍在普通流里，不是蒙层。
 * 位置沿用 `align`（start=顶部 / center=中间 / end=底部）；`board` 也可以直接写这三个词覆盖 `align`。
 * 板是**不透明**的，因此可读性不再依赖压暗层 —— 压暗方向仍跟 `align`（那是 REPORT §2 ⑩ 的已知缺口）。
 *
 * 图片 URL 由 publisher 的 relocate 搬运：它既改 `<img src>`，也改 `background-image` 里的
 * `url(...)`（§35.16 ④）。漏掉这条，背景图在读者端**整块不显示**（外链被微信清洗），
 * 而草稿 API 回读一切正常 —— 属于「本地全绿、真机白板」那一类，所以做成了管线里的硬要求。
 *
 * 平台：**Android 已验**（单机单次，2026-11-30）：白字压在图上看得清、压暗层正常显示；iOS 未验（§35.17）。
 * v6 的 `board` / `bg-position` 是**新参数，Android 与 iOS 都未验**（没上过真机，不要写成已验）。
 */
function renderHero(node: ComponentNode, ctx: RenderContext): string {
  const p = node.props
  const palette = ctx.palette
  const tone = resolveTone(prop(p, 'tone', 'dark'), palette)
  const image = (prop(p, 'image') || prop(p, 'src')).trim()
  const bg = prop(p, 'bg')
  const fg = prop(p, 'fg')
  const height = lengthOf(prop(p, 'height'))
  const aspectRaw = prop(p, 'aspect')
  const aspect = ratioOf(aspectRaw)
  const align = prop(p, 'align', 'end')
  const scrimAmount = amountOf(prop(p, 'scrim', '0.45')) ?? 0
  const gap = prop(p, 'gap', palette.blockGap)
  const pad = prop(p, 'pad', '28px 24px')
  const radius = prop(p, 'radius', '0')
  const inset = bleedInset(prop(p, 'edge'), palette, ctx, 'hero')

  // 背景图的铺放位置：`aspect` 只能整体裁，取不到「只露图的上半幅」——那靠 background-position。
  // 退化：不给 → 仍然是 `center`（与加参数之前逐字一致）。
  const bgPositionRaw = prop(p, 'bg-position')
  const bgPosition = cssKeyword(bgPositionRaw)
  if (bgPositionRaw && !bgPosition) {
    ctx.diagnostics.push({
      level: 'warning',
      component: 'hero',
      message: `背景位置「${bgPositionRaw}」含非法字符（收 center / top / 50% 20% 这类），已忽略、按 center 铺放。`,
    })
  }

  // 实底文字板：`board` 给 true 就开；直接写 top / center / bottom 还能顺便定位置（覆盖 align 的文字位置）。
  const boardRaw = prop(p, 'board').trim().toLowerCase()
  const boardOn = !['', 'false', 'none', 'off', '0'].includes(boardRaw)
  const boardFix = ['top', 'center', 'middle', 'bottom', 'end', 'start'].includes(boardRaw) ? boardRaw : ''
  const vAlign =
    boardFix === 'top' || boardFix === 'start'
      ? 'start'
      : boardFix === 'center' || boardFix === 'middle'
        ? 'center'
        : boardFix === 'bottom' || boardFix === 'end'
          ? 'end'
          : align

  // 比例写歪了就明说，然后按「没给」处理（不猜一个占位比例）。
  if (aspectRaw && !aspect) {
    ctx.diagnostics.push({
      level: 'warning',
      component: 'hero',
      message: `比例「${aspectRaw}」无法解析（收 9/16、16:9、1 这类），已忽略比例、按内容高度排版。`,
    })
  }

  const backgroundColor = bg || tone.base
  const color = fg || (image ? '#ffffff' : contrastText(backgroundColor))

  // 层序：压暗层在前 = 画在最上面。第二层才是图。
  // 没有图时**不叠压暗层**：那时底色本身就是设计（`tone` / `bg`），再压一层黑就把它弄脏了。
  const layers: string[] = []
  if (image && scrimAmount > 0) layers.push(scrimGradient(scrimAmount, align))
  if (image) layers.push(cssUrl(image))

  // 文字板：底色默认取块的底色（不再是一个新常量），字色按板底色取黑/白。
  // `board-pad` 默认就是 `pad` —— 于是「开板」只改变色带的**范围**，不改变文字的缩进。
  const boardBg = prop(p, 'board-bg') || backgroundColor
  const boardFg = prop(p, 'board-fg') || fg || contrastText(boardBg)
  const boardPad = prop(p, 'board-pad', pad)
  const padBox = boxOf(pad)
  const bodyStyle: StyleMap = boardOn
    ? {
        // 贴满宽度靠 flex 的 stretch：给了左右负外边距之后再写 width:100% 会算成「宽不变、整体左移」。
        'align-self': 'stretch',
        'background-color': boardBg,
        padding: boardPad,
        'box-sizing': 'border-box',
        'margin-left': padBox && padBox.left !== 0 ? `-${padBox.left}px` : undefined,
        'margin-right': padBox && padBox.right !== 0 ? `-${padBox.right}px` : undefined,
        'margin-top': padBox && vAlign === 'start' && padBox.top !== 0 ? `-${padBox.top}px` : undefined,
        'margin-bottom': padBox && vAlign === 'end' && padBox.bottom !== 0 ? `-${padBox.bottom}px` : undefined,
      }
    : { width: '100%' }

  const body = layoutBody(node, ctx, {
    fg: boardOn ? boardFg : color,
    recolor: boolProp(p, 'recolor', true),
    flush: boolProp(p, 'flush', true),
    style: bodyStyle,
  })
  if (!body.trim()) return ''

  const outer = css({
    display: 'flex',
    'flex-direction': 'column',
    // 文字位置用 flex 对齐实现，不用 position：start=顶部 / center=居中 / end=底部。
    'justify-content': vAlign === 'start' ? 'flex-start' : vAlign === 'center' ? 'center' : 'flex-end',
    'box-sizing': 'border-box',
    margin: `0 0 ${gap}`,
    'margin-left': inset !== 0 ? `-${inset}px` : undefined,
    'margin-right': inset !== 0 ? `-${inset}px` : undefined,
    'max-width': bleedMaxWidth(inset),
    padding: pad,
    // 高度用 `min-height` 而不是 `height`：文字比图长时宁可整块变高，也不把文字裁掉一截。
    'min-height': height || undefined,
    'aspect-ratio': aspect || undefined,
    'background-color': backgroundColor,
    'background-image': layers.length ? layers.join(', ') : undefined,
    // 多层背景共用一组铺放参数：cover 让图铺满，位置默认居中裁切（`bg-position` 可改）。
    'background-size': image ? 'cover' : undefined,
    'background-position': image ? bgPosition || 'center' : undefined,
    'background-repeat': image ? 'no-repeat' : undefined,
    'border-radius': radius !== '0' ? radius : undefined,
    overflow: radius !== '0' ? 'hidden' : undefined,
    color: boardOn ? boardFg : color,
  })

  return `<section style="${outer}">${body}</section>`
}

/**
 * 压暗层：文字坐在哪一端，哪一端就更暗。
 *
 * 只做「方向 + 强度」，不做花哨的双向渐晕：海报里的对比度是可以算出来的，
 * 读者也不知道我们用的哪条曲线 —— 能一眼看出「暗得够不够」才是要的。
 */
function scrimGradient(amount: number, align: string): string {
  const strong = alpha('#000000', amount)
  const weak = alpha('#000000', amount * 0.28)
  if (align === 'start') return `linear-gradient(to bottom, ${strong} 0%, ${weak} 100%)`
  if (align === 'center') return `linear-gradient(to bottom, ${strong} 0%, ${strong} 100%)`
  return `linear-gradient(to bottom, ${weak} 0%, ${strong} 100%)`
}

export const bleedDefinition = defineComponent({
  name: 'bleed',
  category: 'structure',
  summary: '全幅块：去掉左右内边距，内部图片/色块 width:100% 铺满（整幅图屏的地基）。',
  example: `:::bleed{edge}
![整幅图](https://example.com/full.jpg)
:::`,
  props: [
    { name: 'edge', type: 'boolean | screen | number', description: '出血：true=贴到正文内框（主题页边距）；screen=贴到屏幕边（页边距 + 读者端 chrome，见 §35.12）；数字=显式像素，超上限自动收敛并告警', default: 'false' },
    { name: 'fill', type: 'boolean | screen | svh', description: '一屏高度：输出 min-height:100vh + 100dvh（Android 已验：≈阅读区高度，见 §35.11；iOS 未验）', default: 'false' },
    { name: 'pad', type: 'css 长度', description: '容器内边距（默认 0 —— 它就是「去内边距」的容器）', default: '0' },
    { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
    { name: 'radius', type: 'css 长度', description: '圆角', default: '0' },
    { name: 'bg', type: '颜色', description: '底色' },
    { name: 'frame', type: 'boolean', description: '是否加发丝描边', default: 'false' },
    { name: 'flush', type: 'boolean', description: '是否清零内部图片的外边距/描边/圆角与包层外边距（主题的 img 规则会给每张图加外边距）', default: 'true' },
    { name: 'clip', type: 'boolean', description: '是否裁切超出圆角的内容', default: '有 radius 时 true' },
    { name: 'trim', type: 'boolean', description: '是否抵掉最后一块的下外边距（有圆角/描边时容器形成 BFC，边距不再折叠）', default: '同 clip' },
  ],
  notes: '横向出血有两道边界：贴正文内框（edge=true，Android 已验）与贴屏幕边（edge="screen" = 主题 pagePadding + 读者端 chrome 22，Android 标定；22px 页边距得 44）。读者端外层留白不由 CSS 控制。',
  slots: ['body'],
  render: renderBleed,
})

export const screenDefinition = defineComponent({
  name: 'screen',
  category: 'structure',
  summary: '全幅色块屏：整屏一色块，可上下出血，内部能嵌套任意组件（一屏一构图）。',
  example: `:::screen{tone="dark" eyebrow="CHAPTER 01" title="一屏一构图" subtitle="色块里的正文会自动换成看得清的字色"}
:::`,
  props: [
    { name: 'variant', type: 'solid | soft | outline | gradient', description: '色块形态：实底 / 浅底 / 描边 / 渐变', default: 'solid' },
    { name: 'tone', type: TONE_CHOICES, description: '配色', default: 'primary' },
    { name: 'bg', type: '颜色', description: '显式底色（给了就不继承主题字色，按亮度取黑或白）' },
    { name: 'fg', type: '颜色', description: '显式字色' },
    { name: 'pad', type: 'css 简写', description: '容器内边距（底色的边界）', default: '44px 26px' },
    { name: 'text-pad', type: 'css 简写', description: '内容内边距：**只**加在文字上（标题 / 副标题 / 正文段落），图片与嵌套组件不吃 —— 出血屏里靠它做到「图铺满、字不贴边」，不用再手算 hscroll{edge} 去抵消', default: '不加' },
    { name: 'min-height', type: 'css 长度', description: '最小高度（配合 valign=center 可做整屏构图）' },
    { name: 'fill', type: 'boolean | screen | svh', description: '一屏高度：输出 min-height:100vh + 100dvh，与 min-height 同时给时它生效（Android 已验：≈阅读区高度，见 §35.11）', default: 'false' },
    { name: 'aspect', type: '比例', description: '用比例算高度（如 9/16）；Android 已验能生效（§35.11）' },
    { name: 'skew', type: 'number', description: '斜切角度（deg）：skewX；Android 已验生效且不被裁 —— 四角会溢出原盒，别用在贴边块上（§35.13）' },
    { name: 'rotate', type: 'number', description: '旋转角度（deg）；代价同上' },
    { name: 'align', type: 'left | center | right', description: '水平对齐', default: 'left' },
    { name: 'valign', type: 'center | start', description: '垂直方向：居中 / 靠上', default: 'center' },
    { name: 'edge', type: 'boolean | screen | number', description: '是否左右出血到容器边缘（超过当前安全阀自动收敛并告警）', default: 'false' },
    { name: 'radius', type: 'css 长度', description: '圆角', default: '0' },
    { name: 'gap', type: 'css 长度', description: '下外边距（两屏相连时给 0）', default: '主题块间距' },
    { name: 'eyebrow', type: 'text', description: '眉标（小字、大字距）' },
    { name: 'title', type: 'text', description: '标题（单行）' },
    { name: 'subtitle', type: 'text', description: '副标题' },
    { name: 'title-size', type: 'css 长度', description: '标题字号', default: '26px' },
    { name: 'recolor', type: 'boolean', description: '是否把正文（含 Markdown 标题/段落）统一改成色块字色；嵌套组件子树不动', default: 'true' },
    { name: 'code-tone', type: 'inherit | keep', description: '行内 `code` 药丸的配色：inherit=给了显式 bg 时由 bg/fg 派生（底色/字色/描边一起换，对比度硬保证 ≥ 4.5:1）；keep=保持主题配色（0.8.2 及之前的行为）。没给显式 bg 时无论哪档都不动药丸', default: 'inherit' },
    { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边；:::image 组件不受影响）', default: 'true' },
  ],
  notes:
    '主题的元素样式会被 juice 内联到元素上，色块里的正文因此不会继承色块字色 —— recolor 在渲染后统一改写（嵌套组件自带配色，整棵子树跳过）。' +
    '行内 `code` 是自带底色的药丸，只改字色会留下「浅底深药丸」—— 所以给了显式 `bg` 时它的底色/描边也由 `bg`/`fg` 派生（`code-tone`）；' +
    '`pre` 代码块**不跟着走**（整块深底 + 语法字色是一对，语义上更像独立组件，见 docs/design/poster-layout.md §35.20）。',
  slots: ['eyebrow', 'title', 'subtitle', 'body'],
  render: renderScreen,
})

export const overlapDefinition = defineComponent({
  name: 'overlap',
  category: 'structure',
  summary: '纵向叠压：把本块向上收进，压住上一块（负 margin-top + z-index）。',
  example: `:::overlap{pull="auto"}
![压在上一张图上的图](https://example.com/next.jpg)
:::`,
  props: [
    { name: 'pull', type: 'auto | number', description: '向上收进多少：auto=一个块间距（正好抵掉上一块的下外边距，连图不再露白缝），数字=像素', default: '0（普通流式）' },
    { name: 'edge', type: 'boolean | screen | number', description: '横向出血：与 :::bleed 同一套算法（true=贴正文内框 / screen=贴屏幕边 / 数字=像素，超上限自动收敛并告警）—— 压在全幅图上的卡片不用再套一层 screen 才能贴边', default: 'false' },
    { name: 'z', type: 'number', description: 'z-index（要压住的是**前一**块时才需要，后块本来画在上面）' },
    { name: 'gap', type: 'css 长度', description: '本块下外边距', default: '0' },
    { name: 'bg', type: '颜色', description: '底色（压在图上的卡片用它）' },
    { name: 'fg', type: '颜色', description: '字色（给了就把正文统一改成这个色；嵌套组件不动）' },
    { name: 'recolor', type: 'boolean', description: '是否按 fg 改写正文色', default: '有 fg 时 true' },
    { name: 'code-tone', type: 'inherit | keep', description: '行内 `code` 药丸是否跟随本块配色（同 :::screen；只在本块给了显式 bg 时生效）', default: 'inherit' },
    { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边；:::image 组件不受影响）', default: 'true' },
    { name: 'pad', type: 'css 简写', description: '内边距' },
    { name: 'radius', type: 'css 长度', description: '圆角', default: '0' },
  ],
  slots: ['body'],
  render: renderOverlap,
})

export const splitDefinition = defineComponent({
  name: 'split',
  category: 'structure',
  summary: '拼贴容器：把直接子块排成一行（默认无缝隙），子块用 :::col 定权重。',
  example: `::::split{gap="0" align="stretch"}
:::col{span="6"}
![左图](https://example.com/left.jpg)
:::
:::col{span="4"}
右侧文字或图
:::
::::`,
  props: [
    { name: 'gap', type: 'css 长度', description: '列间距', default: '0' },
    { name: 'align', type: 'stretch | center | start | end', description: '纵向对齐', default: 'stretch' },
    { name: 'dir', type: 'row | column', description: '横向并排 / 纵向堆叠', default: 'row' },
    { name: 'wrap', type: 'boolean', description: '是否换行', default: 'false' },
    { name: 'edge', type: 'boolean | screen | number', description: '容器本身是否左右出血（超过当前安全阀自动收敛并告警）', default: 'false' },
  ],
  notes: '比例写在列上（:::col{span}），不在容器上 —— 容器不需要知道有几列、谁占多少。',
  slots: ['body'],
  render: renderSplit,
})

export const colDefinition = defineComponent({
  name: 'col',
  category: 'structure',
  summary: '拼贴里的一列：span 权重 + 可选向左重叠。',
  example: `:::col{span="6" pad="12px" bg="#f4f6f8"}
一列的内容（放进 :::split 里才会并排）
:::`,
  props: [
    { name: 'span', type: 'number', description: '宽度权重（6+4 = 60%/40%）', default: '1' },
    { name: 'pull', type: 'number', description: '向左压进前一列多少像素（重叠）' },
    { name: 'z', type: 'number', description: 'z-index（决定重叠时谁在上面）' },
    { name: 'pad', type: 'css 简写', description: '内边距' },
    { name: 'bg', type: '颜色', description: '底色' },
    { name: 'fg', type: '颜色', description: '字色（给了就把正文统一改成这个色；嵌套组件不动）' },
    { name: 'recolor', type: 'boolean', description: '是否按 fg 改写正文色', default: '有 fg 时 true' },
    { name: 'code-tone', type: 'inherit | keep', description: '行内 `code` 药丸是否跟随本列配色（同 :::screen；只在本列给了显式 bg 时生效）', default: 'inherit' },
    { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边；:::image 组件不受影响）', default: 'true' },
    { name: 'radius', type: 'css 长度', description: '圆角' },
    { name: 'align', type: 'left | center | right', description: '文字水平对齐' },
    { name: 'valign', type: 'center | end', description: '内容纵向对齐' },
  ],
  notes: '不在 :::split 里时它就是普通块（flex 声明对非 flex 项无效），可以随便套。',
  slots: ['body'],
  render: renderCol,
})

export const hscrollDefinition = defineComponent({
  name: 'hscroll',
  category: 'image',
  summary: '横向画廊：一排图可左右滑（overflow-x + 超宽内层，纯 CSS）；不写 scroll 就退化成纵向图片流。',
  example: `:::hscroll{scroll="true" item="70" hint="左右滑动查看"}
![第一张](https://example.com/1.jpg)
![第二张](https://example.com/2.jpg)
![第三张](https://example.com/3.jpg)
:::`,
  props: [
    { name: 'scroll', type: 'boolean', description: '显式开启横向滑动（不写 / 只有一张图 → 纵向图片流，不出滚动条）', default: 'false' },
    { name: 'item', type: 'number', description: '每项占容器宽度百分比（20~100）', default: '78' },
    { name: 'space', type: 'css 长度', description: '项间距（用子项右内边距实现，不用 flex gap）', default: '10px' },
    { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
    { name: 'radius', type: 'css 长度', description: '图片圆角（不要写在滚动容器上）', default: '主题小圆角' },
    { name: 'hint', type: 'text', description: '滑动提示文案；hint=false 关掉', default: '左右滑动查看' },
    { name: 'hint-color', type: '颜色', description: '提示文案颜色（深色块里要传）', default: '主题弱文本色' },
    { name: 'edge', type: 'boolean | screen | number', description: '是否左右出血到容器边缘（同 :::bleed）', default: 'false' },
    { name: 'aspect', type: '比例', description: '画廊里每张图统一比例（如 8/5、4/3、1）：定宽项 + 混比例图会在带子下沿留台阶，给比例就按它裁切而不是压扁；不给则按原图' },
  ],
  notes:
    '结构逐字对照一篇**真机确认可滑**的已发布文章（docs/design/poster-layout.md §35.10）：' +
    '滚动容器 inline-block + width:100%，轨道 overflow:hidden + width:N% + max-width:N% !important，子项 inline-block + width:100/张数%。' +
    '轨道上那行 max-width 不能删 —— 读者端会把超过 100% 的 width 夹回去，夹了就没有可滚的余地（v1 就是这样真机不滑的）。' +
    '平台：**Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次）—— v2 结构真机滑得动；**iOS 未验**，换机型 / 微信版本要重新确认。本仓库仍验不了读者端手感：只保证结构同构、属性存活与退化行为。',
  slots: ['body', 'hint'],
  body: 'raw',
  render: renderHscroll,
})

export const vtextDefinition = defineComponent({
  name: 'vtext',
  category: 'structure',
  summary: '竖排文字：字从上往下、行从右往左（writing-mode: vertical-rl），适合做竖排标题／书脊名。',
  example: `:::vtext{size="30px" height="240px" align="center" tone="dark"}
一行竖着的标题
:::`,
  props: [
    { name: 'size', type: 'css 长度', description: '字号', default: '28px' },
    { name: 'height', type: 'css 长度', description: '一列能排多长（不给就按父级无限长）', default: '220px' },
    { name: 'weight', type: 'number', description: '字重', default: '700' },
    { name: 'tracking', type: 'css 长度', description: '字间距（竖排里是「列距」）', default: '4px' },
    { name: 'tone', type: TONE_CHOICES, description: '字色来源', default: 'primary' },
    { name: 'fg', type: '颜色', description: '直接指定字色（优先于 tone）' },
    { name: 'bg', type: '颜色', description: '底色' },
    { name: 'pad', type: 'css 简写', description: '内边距' },
    { name: 'radius', type: 'css 长度', description: '圆角' },
    { name: 'align', type: 'left | center | right', description: '块在父级里的水平位置', default: 'left' },
    { name: 'gap', type: 'css 长度', description: '下外边距', default: '主题块间距' },
    { name: 'text', type: 'text', description: '文字（不给就用正文；只取纯文本，块级元素会把列拆散）' },
  ],
  notes:
    '**平台：Android（小米 HyperOS / XWeb）微信实测可用；iOS 未验，两端差异未知**（docs/design/poster-layout.md §35.13）。' +
    '只靠 `writing-mode: vertical-rl` 一条：中文默认直立，不需要 `text-orientation`（该属性在微信白名单里未验）。' +
    '英文/数字会被旋转 90°，写标题用中文。',
  slots: ['body'],
  body: 'raw',
  render: renderVtext,
})

export const foldDefinition = defineComponent({
  name: 'fold',
  category: 'structure',
  summary: '竖向折叠：给一个固定高度，超出的内容在框内上滑阅览，底边渐隐提示「还有内容」（长主创名单 / 演员简介的高频手法）。',
  example: `:::fold{height="200px" hint="向上滑动查看"}
### 主创名单

- 导演｜某某某
- 编剧｜某某某
- 摄影｜某某某

……一直排到十行以上，超出 200px 的部分就会折叠起来。
:::`,
  props: [
    { name: 'height', type: 'css 长度', description: '折叠高度（如 200 / 200px / 40vh）；**不给就不折叠**，正常流式展开、不输出任何 overflow', default: '不折叠' },
    { name: 'fade', type: 'css 长度', description: '底边渐隐高度；fade=false 关掉（关掉后读者看不出还有内容）', default: '56px' },
    { name: 'fade-color', type: '颜色', description: '渐隐到的颜色，应该等于周围底色（给了 bg 就默认跟 bg）', default: '白色 / bg' },
    { name: 'hint', type: 'text', description: '提示文案；hint=false 关掉', default: '向上滑动查看' },
    { name: 'hint-color', type: '颜色', description: '提示文案颜色（深色块里要传）', default: '主题弱文本色' },
    { name: 'bg', type: '颜色', description: '折叠块自己的底色（渐隐色会跟着它走）' },
    { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
  ],
  notes:
    '`<details>` 在微信端不可用（被剥到只剩 `<summary>`），所以折叠的真实做法是 **固定高度 + overflow-y:auto + 底边渐隐**。' +
    '滚动容器与 `:::hscroll` v2 同构（inline-block + width:100% + vertical-align:top），overflow-x/y 必须成对给；' +
    '**滚动容器上不要加 border-radius**（会把内容按圆角裁掉，想要圆角就套一层 `:::bleed{radius}`）。' +
    '渐隐层是兄弟层 + 负 margin-top + transform:translateZ(0)，不用 position。' +
    '**平台：Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次）：手指在框内能上滑到底、底部渐隐层没拦住触摸；iOS 未验（docs/design/poster-layout.md §35.17）。' +
    '里面可以再放 `:::hscroll`（结构允许：两层轴不同、本地几何互不干扰），但真机手势落点未验；`hscroll{edge}` 会被本容器的 overflow-x:hidden 裁掉（§35.17）。',
  slots: ['body', 'hint'],
  body: 'raw',
  render: renderFold,
})

export const heroDefinition = defineComponent({
  name: 'hero',
  category: 'structure',
  summary: '图上叠字：图片做底、文字按正常流排在它上面（background-image + padding/flex 定位，不用 position），自带压暗层。',
  example: `:::hero{image="https://example.com/photo.jpg" height="420px" align="end" scrim="0.5"}
### 标题压在图上下半部

副标题也在这里，文字是可搜可改的真文本。
:::`,
  props: [
    { name: 'image', type: 'url', description: '背景图地址（发布时自动搬到素材库；外链不搬 = 读者端整块白）' },
    { name: 'height', type: 'css 长度', description: '最小高度（输出 min-height：文字多了宁可整块变高，也不把文字裁掉）' },
    { name: 'aspect', type: '比例', description: '用比例算高度（如 16/9、4/5）；与 height 同时给时两个都生效' },
    { name: 'align', type: 'start | center | end', description: '文字块的垂直位置：顶部 / 居中 / 底部（用 flex 对齐，不用 position）', default: 'end' },
    { name: 'scrim', type: 'number', description: '压暗强度 0~1（linear-gradient 压在图上面）；scrim=0 就不出压暗层，字可能看不清', default: '0.45' },
    { name: 'fg', type: '颜色', description: '字色（默认有图=白、无图=按底色取黑白）' },
    { name: 'tone', type: TONE_CHOICES, description: '无图时的底色来源（退化成纯色块屏）', default: 'dark' },
    { name: 'bg', type: '颜色', description: '显式底色（兼作图的兜底色）' },
    { name: 'board', type: 'boolean | start | center | end', description: '实底文字板：正文变成一条贴满块宽的**不透明色带**（底色 + 内边距，左右/贴边那一侧用负外边距抵消 pad），封图自带字时不会再两层字打架；写 true 位置跟 align，写 start/center/end 则覆盖文字位置。不给 = 以前的行为', default: 'false' },
    { name: 'board-bg', type: '颜色', description: '文字板底色', default: '块的底色（bg / tone）' },
    { name: 'board-fg', type: '颜色', description: '文字板字色', default: 'fg，否则按板底色取黑白' },
    { name: 'board-pad', type: 'css 简写', description: '文字板内边距', default: '同 pad' },
    { name: 'bg-position', type: 'css 关键字', description: '背景图铺放位置（center / top / 50% 20%）：aspect 只能整体裁，取不到「只露图的上半幅」', default: 'center' },
    { name: 'pad', type: 'css 简写', description: '内边距（文字的边距也靠它，不用 position）', default: '28px 24px' },
    { name: 'radius', type: 'css 长度', description: '圆角（给了才开裁切）' },
    { name: 'edge', type: 'boolean | screen | number', description: '是否左右出血到容器边缘（同 :::bleed）', default: 'false' },
    { name: 'recolor', type: 'boolean', description: '是否把正文统一改成 fg 字色；嵌套组件子树不动', default: 'true' },
    { name: 'flush', type: 'boolean', description: '是否把内部裸图片铺平（清零主题加上的外边距/描边）', default: 'true' },
    { name: 'gap', type: 'css 长度', description: '容器下外边距', default: '主题块间距' },
  ],
  notes:
    '`position` 被草稿 API 整条过滤，所以「字压图上」不是定位，而是 **background-image + background-size:cover 的容器 + 普通子节点**：文字仍可搜、可选中、可改。' +
    '压暗层是多层背景的第一层 —— CSS 里**第一层画在最上面**，把 url 写在前头等于把压暗层藏到图后面（v5 probe 两种层序并排验过）。' +
    '缺图时退化成纯色块屏（同 `:::screen`），不留空白。' +
    '背景图 URL 由 publisher 的 relocate 一并搬运（它既改 `<img src>` 也改 `background-image:url(...)`）；搬不到就是整块不显示。' +
    '`board` 是 **v6 新增**：正文本身就是那条色带（底色 + 内边距 + 用等值负外边距抵消 pad），文字仍在普通流里、不用 position；' +
    '`bg-position` 同理（只收 CSS 关键字，含引号或分号会让微信整条 style 被清空，所以写了就直接忽略并告警）。' +
    '**平台：Android 已验**（单机单次，小米 HyperOS / 微信 Android 客户端）：白字压在图上看得清、压暗层正常显示；iOS 未验（§35.17）。' +
    '`board` / `bg-position` 两个新参数**未上真机**（Android / iOS 都未验，只验了本地几何与属性存活）。',
  slots: ['body'],
  body: 'raw',
  render: renderHero,
})

export const posterDefinitions = [
  bleedDefinition,
  screenDefinition,
  overlapDefinition,
  splitDefinition,
  colDefinition,
  hscrollDefinition,
  vtextDefinition,
  foldDefinition,
  heroDefinition,
]

export const posterComponents: Record<string, (node: ComponentNode, ctx: RenderContext) => string> =
  renderersOf(posterDefinitions)
