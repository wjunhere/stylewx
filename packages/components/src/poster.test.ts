import { describe, it, expect } from 'vitest'
import { renderDocument, renderNodes } from './render.js'
import { CODE_TONE_MIN_CONTRAST, MAX_SAFE_BLEED, READER_CHROME_PX, deriveCodeTone } from './components/poster.js'
import { buildPalette } from './palette.js'
import { luminance } from './color.js'
import { htmlToMarkdown } from './reverse.js'
import type { ComponentNode, RenderContext } from './types.js'

/**
 * 版式原语（§35）的测试。
 *
 * 这里守的是三条**契约**，不是快照：
 * ① 不给参数时退化成普通流式（不出血、不叠压、不换色）—— 这是「不破坏既有排版」的底线；
 * ② 给了参数时用的是**微信实测保留**的属性（负 margin / z-index / transform / flex），
 *    绝不出现 `position`（draft API 会整条过滤）；
 * ③ 色块里的正文真的会被换成色块字色，而嵌套组件（自带配色）不被涂改。
 */

/** 极简 Markdown 渲染：段落包 `<p>`，**粗体**转 strong，图片转 img。 */
function fakeMarkdown(md: string): string {
  return md
    .split(/\n{2,}/)
    .map((block) => {
      const img = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(block.trim())
      if (img) return `<img src="${img[2]}" alt="${img[1]}"/>`
      return `<p style="margin: 0 0 16px; color: #36322f;">${block
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, ' ')}</p>`
    })
    .join('')
}

function makeCtx(pagePadding?: string): RenderContext {
  const ctx: RenderContext = {
    renderMarkdown: fakeMarkdown,
    renderChildren: () => '',
    slot: (name: string) => (ctx.slotEnabled ? ` data-swx-slot="${name}"` : ''),
    palette: buildPalette({
      primaryColor: '#0b6bff',
      textColor: '#1f2329',
      fontSize: '15px',
      lineHeight: 1.75,
      fontFamily: 'sans-serif',
      spacing: { block: '16px' },
      pagePadding,
    }),
    headings: [],
    diagnostics: [],
  }
  ctx.renderChildren = (node: ComponentNode) => renderNodes(node.children, ctx)
  return ctx
}

function render(md: string, pagePadding?: string): string {
  return renderDocument(md, makeCtx(pagePadding))
}

/** 取第一个元素的开标签（只到 `>` 为止的错误写法在这里会暴露，所以按引号感知扫描）。 */
function firstOpenTag(html: string): string {
  let quote = ''
  for (let i = 0; i < html.length; i += 1) {
    const ch = html[i]
    if (quote) {
      if (ch === quote) quote = ''
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '>') {
      return html.slice(0, i + 1)
    }
  }
  return html
}

describe('版式原语：默认退化成普通流式', () => {
  it('bleed 不给参数：无负外边距、无出血、不动背景', () => {
    const root = firstOpenTag(render(':::bleed\n正文\n:::', '24px 28px'))
    expect(root).not.toContain('margin-left:-')
    expect(root).not.toContain('margin-right:-')
    expect(root).not.toContain('background-color')
    // 默认 padding 0 不输出（css() 会跳过空值，这里 0 被显式跳过）
    expect(root).not.toContain('padding')
  })

  it('overlap 不给参数：pull=0，普通块流', () => {
    const root = firstOpenTag(render(':::overlap\n正文\n:::'))
    expect(root).toContain('margin:0 0 0')
    expect(root).not.toContain('z-index')
    expect(root).not.toContain('transform')
  })

  it('split 不给参数：就是一个 flex 行容器，无缝隙之外的副作用', () => {
    const root = firstOpenTag(render('::::split\n:::col\n左\n:::\n:::col\n右\n:::\n::::'))
    expect(root).toContain('margin:0 0 16px')
    expect(root).not.toContain('margin-left:-')
  })

  it('screen 不给参数：主题主色实底 + 反色字，不外溢', () => {
    const root = firstOpenTag(render(':::screen\n正文\n:::'))
    expect(root).toContain('background-color:#0b6bff')
    expect(root).toContain('color:#ffffff')
    expect(root).not.toContain('margin-left:-')
  })
})

describe('bleed：横向铺满', () => {
  it('edge=true 按主题页边距出血（左右各 28px）', () => {
    const root = firstOpenTag(render(':::bleed{edge="true"}\n正文\n:::', '24px 28px'))
    expect(root).toContain('margin-left:-28px')
    expect(root).toContain('margin-right:-28px')
  })

  it('页边距是 1 / 3 / 4 值时都能取到左右值', () => {
    expect(firstOpenTag(render(':::bleed{edge="true"}\nx\n:::', '20px'))).toContain('margin-left:-20px')
    expect(firstOpenTag(render(':::bleed{edge="true"}\nx\n:::', '10px 22px 10px'))).toContain('margin-left:-22px')
    expect(firstOpenTag(render(':::bleed{edge="true"}\nx\n:::', '1px 2px 3px 26px'))).toContain('margin-left:-26px')
  })

  it('页边距用了 em / % 时不猜，退化为不出血', () => {
    const root = firstOpenTag(render(':::bleed{edge="true"}\nx\n:::', '1em 2em'))
    expect(root).not.toContain('margin-left:-')
  })

  it('edge 可以直接给像素数（:::canvas 接管页边距时用）', () => {
    const root = firstOpenTag(render(':::bleed{edge="30"}\nx\n:::'))
    expect(root).toContain('margin-left:-30px')
    expect(root).toContain('margin-right:-30px')
  })

  it('圆角会顺手打开裁切，并抵掉最后一块的下外边距（否则 BFC 里会多一段缝）', () => {
    const html = render(':::bleed{radius="14px"}\n正文\n:::')
    expect(firstOpenTag(html)).toContain('overflow:hidden')
    expect(html).toContain('margin-bottom:-16px')
  })

  it('不产生任何 position 声明（微信会过滤）', () => {
    expect(render(':::bleed{edge="true" radius="8px" bg="#eee" frame}\nx\n:::')).not.toContain('position')
  })

  it('出血块抬 max-width 且必须带 !important，否则读者端的 max-width:100% 会把它夹回去（§35.10 / §35.18）', () => {
    // 五个组件都会横向出血，缺一个就是那一屏右边漏白。
    const cases: Array<[string, string]> = [
      ['bleed', ':::bleed{edge="true"}\nx\n:::'],
      ['screen', ':::screen{edge="true"}\nx\n:::'],
      ['split', '::::split{edge="true"}\n:::col\nx\n:::\n::::'],
      ['hscroll', ':::hscroll{edge="true" scroll="true"}\n![a](https://x/1.jpg)\n\n![b](https://x/2.jpg)\n:::'],
      ['hero', ':::hero{edge="true" image="https://x/1.jpg"}\nx\n:::'],
    ]
    for (const [name, md] of cases) {
      const tag = firstOpenTag(render(md, '24px 28px'))
      expect(tag, name).toContain('max-width:200% !important')
    }
    // 不出血时不写，输出保持原样
    expect(firstOpenTag(render(':::bleed\nx\n:::', '24px 28px'))).not.toContain('max-width')
  })

  it('出血块的 max-width 一律带 !important（不带就是「本地绿、真机漏白」）', () => {
    const md = [
      ':::bleed{edge="screen"}\nx\n:::',
      ':::screen{edge="screen"}\nx\n:::',
      '::::split{edge="screen"}\n:::col\nx\n:::\n::::',
      ':::hscroll{edge="screen" scroll="true"}\n![a](https://x/1.jpg)\n\n![b](https://x/2.jpg)\n:::',
      ':::hero{edge="screen" image="https://x/1.jpg"}\nx\n:::',
    ].join('\n\n')
    const html = render(md, '24px 22px')
    // 每一条 max-width:200% 后面都必须跟 !important
    expect(html).not.toMatch(/max-width:200%(?!\s*!important)/)
    expect([...html.matchAll(/max-width:200% !important/g)]).toHaveLength(5)
  })
})

describe('overlap：纵向叠压', () => {
  it('pull=auto 正好抵消一个块间距', () => {
    expect(firstOpenTag(render(':::overlap{pull="auto"}\nx\n:::'))).toContain('margin:-16px 0 0')
  })

  it('pull 显式像素值', () => {
    expect(firstOpenTag(render(':::overlap{pull="42"}\nx\n:::'))).toContain('margin:-42px 0 0')
    expect(firstOpenTag(render(':::overlap{overlap="-24px"}\nx\n:::'))).toContain('margin:-24px 0 0')
  })

  it('z 只输出 z-index；pull 生效时同时 lift（transform）——否则会被上一块里的图片盖住', () => {
    const pulled = firstOpenTag(render(':::overlap{pull="20" z="3"}\nx\n:::'))
    expect(pulled).toContain('z-index:3')
    expect(pulled).toContain('transform:translateZ(0)')
    // 只给 pull、不给 z 也要 lift：图片会盖住后一块的背景（§35.13）
    expect(firstOpenTag(render(':::overlap{pull="20"}\nx\n:::'))).toContain('transform:translateZ(0)')
  })

  it('pull=0 且不给 z 时不做多余的 transform（transform 属 GRAY 档）', () => {
    expect(render(':::overlap\nx\n:::')).not.toContain('transform')
  })

  // ---- v6：overlap{edge}，与 :::bleed 同一套出血算法（REPORT §2 ②）

  it('不给 edge：无负外边距、无 max-width（普通流式，与加参数之前逐字一致）', () => {
    const root = firstOpenTag(render(':::overlap{pull="20"}\nx\n:::', '24px 28px'))
    expect(root).not.toContain('margin-left:-')
    expect(root).not.toContain('margin-right:-')
    expect(root).not.toContain('max-width')
  })

  it('edge=true 贴到正文内框（主题页边距），edge="screen" 再多吃一个读者端 chrome', () => {
    const inner = firstOpenTag(render(':::overlap{pull="20" edge="true"}\nx\n:::', '16px 22px'))
    expect(inner).toContain('margin-left:-22px')
    expect(inner).toContain('margin-right:-22px')
    const screen = firstOpenTag(render(':::overlap{pull="20" edge="screen"}\nx\n:::', '16px 22px'))
    expect(screen).toContain(`margin-left:-${22 + READER_CHROME_PX}px`)
    expect(screen).toContain(`margin-right:-${22 + READER_CHROME_PX}px`)
  })

  it('edge 生效时抬 max-width 且必须带 !important（读者端 max-width:100% 会把它夹回去，§35.18）', () => {
    // 不带 !important 的症状是真机上一侧贴死、一侧漏白 —— 这里直接守字符串
    expect(firstOpenTag(render(':::overlap{edge="screen"}\nx\n:::', '16px 22px'))).toContain('max-width:200% !important')
  })

  it('edge 超过安全阀时 clamp 并报诊断（与其它四个原语同一份算法）', () => {
    const ctx = makeCtx('16px 22px')
    const html = renderDocument(':::overlap{edge="200"}\nx\n:::', ctx)
    expect(firstOpenTag(html)).toContain(`margin-left:-${MAX_SAFE_BLEED}px`)
    expect(ctx.diagnostics.filter((d) => d.component === 'overlap')).toHaveLength(1)
  })

  it('edge 不改变叠压行为：pull 仍生效、仍 lift，且不输出 position', () => {
    const root = firstOpenTag(render(':::overlap{pull="56" edge="screen" bg="#fff"}\nx\n:::', '16px 22px'))
    expect(root).toContain('margin:-56px 0 0')
    expect(root).toContain('transform:translateZ(0)')
    expect(render(':::overlap{pull="56" edge="screen"}\nx\n:::')).not.toMatch(/(?:^|[;\s])position:/)
  })
})

describe('screen：全幅色块屏', () => {
  it('色块里的 Markdown 正文会被换成色块字色（主题内联的 color 会盖掉继承）', () => {
    const html = render(':::screen{tone="dark"}\n正文\n:::')
    expect(html).toContain('color:#ffffff')
    // 假 Markdown 渲染出的 <p> 自带主题字色 #36322f，必须被改写
    expect(html).not.toContain('#36322f')
  })

  it('嵌套组件自带配色，整棵子树不涂改', () => {
    const html = render('::::screen{tone="dark"}\n:::card{title="卡片"}\n卡片正文\n:::\n::::')
    // 卡片子树保持主题字色（“白底白字”就是把嵌套盒子的字色也涂了的结果）
    const cardPart = html.slice(html.indexOf('data-swx="card"'))
    expect(cardPart).toContain('#36322f')
    expect(cardPart).not.toContain('color:#ffffff')
  })

  it('recolor=false 时不动正文（给需要保留主题配色的场合）', () => {
    const html = render(':::screen{tone="dark" recolor="false"}\n正文\n:::')
    expect(html).toContain('#36322f')
  })

  it('眉标 / 标题 / 副标题都做了 HTML 转义', () => {
    const html = render(':::screen{eyebrow="A<b>&" title="标题<2>" subtitle="副标题"}\n:::')
    expect(html).toContain('A&lt;b&gt;&amp;')
    expect(html).toContain('标题&lt;2&gt;')
  })

  it('soft 变体用浅底 + 主题字色，gradient 变体用渐变背景', () => {
    const soft = firstOpenTag(render(':::screen{variant="soft"}\nx\n:::'))
    expect(soft).toContain('background-color:#e7f0ff')
    expect(soft).toContain('color:#1f2329')
    const gradient = firstOpenTag(render(':::screen{variant="gradient"}\nx\n:::'))
    expect(gradient).toContain('background-image:linear-gradient(160deg, #0b6bff')
  })

  it('min-height + valign=center 能做整屏构图（用 flex 居中，不用 position）', () => {
    const root = firstOpenTag(render(':::screen{min-height="520px" valign="center"}\nx\n:::'))
    expect(root).toContain('min-height:520px')
    expect(root).toContain('justify-content:center')
    expect(root).not.toContain('position')
  })

  it('无正文时不输出空的正文容器', () => {
    expect(render(':::screen{title="只有标题"}\n:::')).not.toContain('data-swx-body')
  })

  // ---- v6：screen{text-pad}，容器内边距 / 内容内边距拆成两个参数（REPORT §2 ⑤）

  it('不给 text-pad：标题 / 正文的样式与加参数之前逐字一致（不塞 box-sizing / padding）', () => {
    const html = render(':::screen{title="标题"}\n正文\n:::')
    expect(html).toContain('style="font-size:26px;font-weight:700;line-height:1.32;letter-spacing:0.5px"')
    expect(html).toContain('<section data-swx-body="1" style="width:100%;margin-top:18px">')
  })

  it('text-pad 作用在文字上：眉标 / 标题 / 副标题与正文文字块都有内边距', () => {
    const html = render(':::screen{edge="screen" pad="52px 0" text-pad="0 26px" eyebrow="眉标" title="标题" subtitle="副标题"}\n正文\n:::')
    // 三块文字 chrome 各一份 + 正文里那一段 <p> 一份
    expect(html.match(/padding:0 26px/g)?.length).toBe(4)
    expect(/<p style="[^"]*padding:0 26px/.test(html)).toBe(true)
  })

  it('图片与嵌套组件不吃 text-pad：出血屏里才能「图铺满、字不贴边」', () => {
    const html = render('::::screen{pad="52px 0" text-pad="0 26px" title="标题"}\n:::card{title="卡片"}\n卡片正文\n:::\n\n![图](https://x/a.jpg)\n::::')
    // 卡片子树保持自己的内边距，一个字也不改
    const card = html.slice(html.indexOf('data-swx="card"'))
    expect(card).not.toContain('padding:0 26px')
    // 包一张图的包层也不加内边距（否则图会被缩进去）
    const afterImg = html.slice(html.indexOf('<img'))
    expect(afterImg).not.toContain('padding:0 26px')
  })

  it('text-pad 不输出 position（靠 padding 搞定，不用定位）', () => {
    expect(render(':::screen{text-pad="0 26px" title="标题"}\n正文\n:::')).not.toMatch(/(?:^|[;\s])position:/)
  })
})

// ---------------------------------------------------------------- 色块里的 code 药丸

/** 主题内联到行内 code 上的那套声明（dark-code 那一档，深底亮蓝字 + 描边）。 */
const THEME_CODE = '<code style="background-color: #2d2d33; color: #7cd1ff; border: 1px solid #3a3a40">x</code>'

/** 取第一个 `<code>` 的开标签（按引号感知扫描，属性值里有 `>` 也不会提前截断，AGENTS 铁律⑨）。 */
function codeTag(html: string): string {
  const m = /<code((?:"[^"]*"|[^>"])*)>/.exec(html)
  return m ? m[0] : ''
}

/** 对比度（与 color.ts 的 luminance 同一套算法）。 */
function ratio(a: string, b: string): number {
  const la = luminance(a)
  const lb = luminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** 从 `<code style="…">` 里取一条声明的值。 */
function decl(tag: string, name: string): string {
  const m = new RegExp(`${name}:\\s*([^;"]+)`).exec(tag)
  return m?.[1]?.trim() ?? ''
}

describe('色块里的 code 药丸：跟随色块（REPORT §2.1 ⑥）', () => {
  it('显式 bg/fg：底色 / 字色 / 描边一起换，不再留主题的深底药丸', () => {
    const html = render(`:::screen{bg="#f1efe8" fg="#14181f"}\n${THEME_CODE}\n:::`)
    const tag = codeTag(html)
    // 主题那条深底亮蓝字一条都不剩（只换字色 = 深底浅字，还是原来那个毛病）
    expect(tag).not.toContain('#2d2d33')
    expect(tag).not.toContain('#7cd1ff')
    expect(decl(tag, 'color')).toBe('#14181f')
    expect(decl(tag, 'background-color')).toBe('#d6d5d0')
    expect(decl(tag, 'border-color')).toBe('#ababa9')
  })

  it('派生出来的都是实色 hex：不靠 alpha（微信端半透明表现不稳）', () => {
    const html = render(`:::screen{bg="#0b0f16"}\n${THEME_CODE}\n:::`)
    const tag = codeTag(html)
    for (const name of ['color', 'background-color', 'border-color']) {
      expect(decl(tag, name)).toMatch(/^#[0-9a-f]{6}$/)
    }
    expect(tag).not.toContain('rgba(')
  })

  it('对比度硬保证 ≥ 4.5:1（浅屏 / 深屏 / 中间调都达标）', () => {
    const cases = [
      ':::screen{bg="#f1efe8" fg="#14181f"}',
      ':::screen{bg="#0b0f16" fg="#ffffff"}',
      ':::screen{bg="#0b0f16"}',
      ':::screen{bg="#4d7fe8" fg="#08111f"}',
      ':::screen{bg="#ffffff" fg="#999999"}',
    ]
    for (const head of cases) {
      const tag = codeTag(render(`${head}\n${THEME_CODE}\n:::`))
      const r = ratio(decl(tag, 'color'), decl(tag, 'background-color'))
      expect(r, `${head} → ${tag}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('底与字色贴得近时：改让药丸底色往反方向偏，而不是把作者的字色涂成白/黑', () => {
    // 蓝底 + 近黑字：这一屏作者自己的正文就只有 4.14:1，往字色偏会掉到 3.6:1
    const tone = deriveCodeTone('#4d7fe8', '#08111f')
    expect(tone).toBeDefined()
    expect(tone?.flipped).toBe(true)
    expect(tone?.adjusted).toBe(false) // 字色一个字没动
    expect(tone?.fg).toBe('#08111f')
    expect(tone?.contrast).toBeGreaterThanOrEqual(4.5)
  })

  it('作者字色本身就看不到时：才往黑/白推，并且一定达标（不留浅底浅字）', () => {
    const tone = deriveCodeTone('#ffffff', '#eeeeee')
    expect(tone).toBeDefined()
    expect(tone?.adjusted).toBe(true)
    expect(tone?.contrast).toBeGreaterThanOrEqual(4.5)
    expect(tone?.fg).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('不给显式 bg：一条声明都不加，与 0.8.2 逐字节相同', () => {
    for (const head of [':::screen', ':::screen{tone="dark"}', ':::screen{variant="soft"}', ':::screen{variant="outline"}']) {
      const html = render(`${head}\n${THEME_CODE}\n:::`)
      // 药丸保持主题原样（既不改色，也不多出 border-color）
      expect(codeTag(html)).toBe('<code style="background-color: #2d2d33; color: #7cd1ff; border: 1px solid #3a3a40">')
    }
  })

  it('code-tone=keep：显式 bg 也退回旧行为（正文照旧换色，药丸不动）', () => {
    const html = render(`:::screen{bg="#f1efe8" fg="#14181f" code-tone="keep"}\n${THEME_CODE}\n:::`)
    expect(codeTag(html)).toBe('<code style="background-color: #2d2d33; color: #7cd1ff; border: 1px solid #3a3a40">')
    // 正文换色这条老行为不受影响
    expect(html).toContain('color:#14181f')
  })

  it('code-tone=inherit 是默认档：显式写出来与不写完全一致', () => {
    const withProp = render(`:::screen{bg="#f1efe8" fg="#14181f" code-tone="inherit"}\n${THEME_CODE}\n:::`)
    const without = render(`:::screen{bg="#f1efe8" fg="#14181f"}\n${THEME_CODE}\n:::`)
    // 唯一差别只能是回导用的 props 回显（data-swx-props），排版一个字不变
    const norm = (html: string) => html.replace(/&amp;code-tone=inherit/g, '')
    expect(norm(withProp)).toBe(norm(without))
  })

  it('code-tone 写歪了：报诊断并按 inherit 处理', () => {
    const ctx = makeCtx()
    const html = renderDocument(`:::screen{bg="#f1efe8" fg="#14181f" code-tone="跟随"}\n${THEME_CODE}\n:::`, ctx)
    expect(html).toContain('background-color:#d6d5d0')
    expect(ctx.diagnostics.some((d) => d.component === 'screen' && d.message.includes('code-tone'))).toBe(true)
  })

  it('底色不是不透明实色（含 alpha）：不猜，保持主题配色并报诊断', () => {
    const ctx = makeCtx()
    const html = renderDocument(`:::screen{bg="rgba(20,24,31,0.6)" fg="#ffffff"}\n${THEME_CODE}\n:::`, ctx)
    expect(codeTag(html)).toBe('<code style="background-color: #2d2d33; color: #7cd1ff; border: 1px solid #3a3a40">')
    expect(ctx.diagnostics.some((d) => d.level === 'warning' && d.message.includes('不是不透明实色'))).toBe(true)
  })

  it('recolor=false：正文不换色，药丸也不单独跟随（不派生、不报对比度诊断）', () => {
    const ctx = makeCtx()
    const html = renderDocument(`:::screen{bg="#f1efe8" fg="#14181f" recolor="false"}\n${THEME_CODE}\n:::`, ctx)
    expect(codeTag(html)).toBe('<code style="background-color: #2d2d33; color: #7cd1ff; border: 1px solid #3a3a40">')
    expect(ctx.diagnostics.filter((d) => d.component === 'screen')).toHaveLength(0)
  })

  it('pre 代码块保持原样：整块与它里面的 <code> 都不碰（那里是主题的 `pre code` 重置）', () => {
    const pre = '<pre style="background-color: #1e1e1e"><code style="background-color: transparent; color: inherit">const a = 1</code></pre>'
    const html = render(`:::screen{bg="#f1efe8" fg="#14181f"}\n${pre}\n:::`)
    expect(html).toContain('<pre style="background-color: #1e1e1e">')
    expect(html).toContain('<code style="background-color: transparent; color: inherit">')
    expect(html).not.toContain('background-color:#d6d5d0')
  })

  it('嵌套组件子树不动：卡片里的 code 不跟着外层色块走', () => {
    const html = render(`::::screen{bg="#f1efe8" fg="#14181f"}\n:::card{title="卡片"}\n${THEME_CODE}\n:::\n::::`)
    expect(codeTag(html.slice(html.indexOf('data-swx="card"')))).toBe(
      '<code style="background-color: #2d2d33; color: #7cd1ff; border: 1px solid #3a3a40">',
    )
  })

  it('col / overlap 也派生（同一套算法，不是 screen 专用）', () => {
    const col = render(`::::split\n:::col{span="6" bg="#f1efe8" fg="#14181f"}\n${THEME_CODE}\n:::\n::::`)
    expect(decl(codeTag(col), 'background-color')).toBe('#d6d5d0')
    const overlap = render(`:::overlap{pull="0" bg="#0b0f16" fg="#ffffff"}\n${THEME_CODE}\n:::`)
    expect(decl(codeTag(overlap), 'background-color')).toBe('#282c32')
  })

  it('派生不引入 position / filter（微信会整条删）', () => {
    const tag = codeTag(render(`:::screen{bg="#f1efe8" fg="#14181f"}\n${THEME_CODE}\n:::`))
    expect(tag).not.toMatch(/(?:^|[;\s])position:/)
    expect(tag).not.toContain('filter')
  })

  it('deriveCodeTone 是纯函数：文档里报的那几个色值算得出来', () => {
    expect(deriveCodeTone('#f1efe8', '#14181f')).toMatchObject({ bg: '#d6d5d0', fg: '#14181f', border: '#ababa9' })
    expect(deriveCodeTone('#0b0f16')).toMatchObject({ bg: '#282c32', fg: '#ffffff' })
    // 半透明 / 解析不了：不猜
    expect(deriveCodeTone('rgba(20,24,31,0.6)')).toBeUndefined()
    expect(deriveCodeTone('not-a-color')).toBeUndefined()
  })

  it('对比度门槛就是 WCAG 正文级 4.5（常量写死，不被随手调低）', () => {
    expect(CODE_TONE_MIN_CONTRAST).toBe(4.5)
  })
})

describe('split / col：两栏拼贴', () => {
  it('split 把子块排成一行；col 用 flex 权重表达比例', () => {
    const html = render('::::split{gap="8px"}\n:::col{span="6"}\n左\n:::\n:::col{span="4"}\n右\n:::\n::::')
    expect(html).toContain('display:flex')
    expect(html).toContain('gap:8px')
    expect(html).toContain('flex:6 1 0%')
    expect(html).toContain('flex:4 1 0%')
  })

  it('col 的 pull 让后一列向左压进前一列；z 只输出 z-index（col 本来就是 flex 子项，无需 hack）', () => {
    const html = render('::::split\n:::col{span="7"}\n左\n:::\n:::col{span="3" pull="20" z="2"}\n右\n:::\n::::')
    expect(html).toContain('margin-left:-20px')
    expect(html).toContain('z-index:2')
    expect(html).not.toContain('translateZ')
  })

  it('col 单独出现时就是普通块（flex 声明对非 flex 项无效），不吞内容', () => {
    const html = render(':::col{span="3"}\n独立正文\n:::')
    expect(html).toContain('独立正文')
    expect(html).toContain('flex:3 1 0%')
  })

  it('split 没有子块时什么都不输出', () => {
    expect(render(':::split\n:::').trim()).toBe('')
  })

  it('拎得动既有组件当列（图片 + 卡片）', () => {
    const html = render(
      '::::split\n:::col{span="5"}\n![图](https://x/a.jpg)\n:::\n:::col{span="5"}\n:::card{title="说明"}\n文字\n:::\n:::\n::::',
    )
    expect(html).toContain('<img src="https://x/a.jpg"')
    expect(html).toContain('data-swx="card"')
  })
})

describe('hscroll：横向画廊', () => {
  const THREE = '![一](https://x/1.jpg)\n![二](https://x/2.jpg)\n![三](https://x/3.jpg)'

  it('不写 scroll：退化成纵向图片流，不出横向滚动条', () => {
    const html = render(`:::hscroll\n${THREE}\n:::`)
    expect(html).not.toContain('overflow-x')
    expect(html).toContain('width:100%')
    // 三张图各自一块，纵向排开
    expect(html.split('<img ').length - 1).toBe(3)
  })

  it('只有一张图时就算写了 scroll 也不横向滚', () => {
    const html = render(':::hscroll{scroll="true"}\n![唯一](https://x/1.jpg)\n:::')
    expect(html).not.toContain('overflow-x')
    expect(html).not.toContain('左右滑动查看')
  })

  it('正文里没有图片时退化为普通 Markdown（不吞内容）', () => {
    const html = render(':::hscroll{scroll="true"}\n这里一个字也没有图\n:::')
    expect(html).toContain('这里一个字也没有图')
    expect(html).not.toContain('overflow-x')
  })

  it('scroll 开启：v2 结构逐条对得上真机可滑的已发布文章（§35.10）', () => {
    const html = render(`:::hscroll{scroll="true"}\n${THREE}\n:::`)
    const scroller = /<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''
    const track = /<section style="([^"]*overflow:hidden[^"]*)"/.exec(html)?.[1] ?? ''
    // 滚动容器：inline-block + width:100% + vertical-align:top + overflow-x:auto
    expect(scroller).toContain('display:inline-block')
    expect(scroller).toContain('width:100%')
    expect(scroller).toContain('vertical-align:top')
    expect(scroller).toContain('overflow-x:auto')
    // 轨道：overflow:hidden + width:N% + max-width:N% !important（3 张 × 78% = 234%）
    expect(track).toContain('overflow:hidden')
    expect(track).toContain('width:234%')
    expect(track).toContain('max-width:234% !important')
    // 子项：inline-block + 百分比宽度（100 / 3 = 33.333%，向下取整）
    expect(html).toContain('width:33.333%')
    expect(html).toContain('display:inline-block')
    expect(html).toContain('vertical-align:middle')
  })

  it('**不出现 flex 轨道**（v1 用 flex 轨道，真机就是不滑）', () => {
    const html = render(`:::hscroll{scroll="true"}\n${THREE}\n:::`)
    expect(html).not.toContain('display:flex')
    expect(html).not.toContain('flex:1')
    expect(html).not.toContain('flex:none')
    expect(html).not.toContain('align-items')
  })

  it('轨道必须抬 max-width（读者端会把超过 100% 的 width 夹回去）', () => {
    const html = render(`:::hscroll{scroll="true" item="70"}\n${THREE}\n:::`)
    expect(html).toContain('max-width:210% !important')
    expect(html).not.toContain('position')
  })

  it('张数多时子项宽度向下取整，N 项加起来不超过 100%（不然最后一项会被轨道裁掉）', () => {
    const seven = Array.from({ length: 7 }, (_, i) => `![${i}](https://x/${i}.jpg)`).join('\n')
    const html = render(`:::hscroll{scroll="true"}\n${seven}\n:::`)
    const width = /vertical-align:middle;width:([\d.]+)%/.exec(html)?.[1] ?? '0'
    expect(Number(width)).toBeLessThanOrEqual(100 / 7)
    expect(Number(width) * 7).toBeLessThanOrEqual(100)
    expect(Number(width)).toBeGreaterThan(14) // 不能不取整得太过份
  })

  it('item / space 参数生效（张数变了也不用改常量）', () => {
    const five = ['1', '2', '3', '4', '5'].map((i) => `![${i}](https://x/${i}.jpg)`).join('\n')
    const html = render(`:::hscroll{scroll="true" item="70" space="6"}\n${five}\n:::`)
    expect(html).toContain('width:350%') // 5 × 70%
    expect(html).toContain('width:20%') // 100 / 5
    expect(html).toContain('padding-right:6px')
  })

  it('图片不被压扁拉长：display:block + width:100% + height:auto', () => {
    const html = render(`:::hscroll{scroll="true"}\n${THREE}\n:::`)
    const img = /<img [^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(img).toContain('width:100%')
    expect(img).toContain('height:auto')
    expect(img).toContain('display:block')
    expect(img).toContain('margin:0')
  })

  // ---- v6：hscroll{aspect}，画廊里统一比例（裁切而非压扁，REPORT §2 ③）

  it('不给 aspect：不输出比例声明，也不碰 object-fit（与加参数之前逐字一致）', () => {
    const img = /<img [^>]*style="([^"]*)"/.exec(render(`:::hscroll{scroll="true"}\n${THREE}\n:::`))?.[1] ?? ''
    expect(img).not.toContain('aspect-ratio')
    expect(img).not.toContain('object-fit')
    expect(img).toContain('height:auto')
  })

  it('aspect 生效：每张图都写同一个比例 + object-fit:cover（统一裁切，不压扁）', () => {
    const html = render(`:::hscroll{scroll="true" aspect="8/5"}\n${THREE}\n:::`)
    expect(html.match(/aspect-ratio:8\/5/g)?.length).toBe(3)
    expect(html.match(/object-fit:cover/g)?.length).toBe(3)
    // 比例接管高度：height:auto 还在，但 aspect-ratio 一在，高度就由比例算
    expect(html).toContain('height:auto')
  })

  it('退化形（不写 scroll 的纵向图片流）也用同一个比例', () => {
    expect(render(`:::hscroll{aspect="1"}\n${THREE}\n:::`)).toContain('aspect-ratio:1')
  })

  it('比例写歪了：忽略并报诊断（不静默输出一条无效声明）', () => {
    const ctx = makeCtx()
    const html = renderDocument(`:::hscroll{scroll="true" aspect="很宽"}\n${THREE}\n:::`, ctx)
    expect(html).not.toContain('aspect-ratio')
    const warnings = ctx.diagnostics.filter((d) => d.component === 'hscroll')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('很宽')
  })

  it('aspect 不输出 position', () => {
    expect(render(`:::hscroll{scroll="true" aspect="3/4"}\n${THREE}\n:::`)).not.toMatch(/(?:^|[;\s])position:/)
  })

  it('滚动容器上不加 border-radius / 内边距（会被滚动视口裁掉）', () => {
    const html = render(`:::hscroll{scroll="true" radius="12px"}\n${THREE}\n:::`)
    const scroller = /<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(scroller).toContain('overflow-x:auto')
    expect(scroller).not.toContain('border-radius')
    expect(scroller).not.toContain('padding')
    // 圆角只出现在图片上
    expect(html).toContain('border-radius:12px')
  })

  it('提示文案默认显示、可以自定义、可以关掉；不再用负 margin 遮罩层（v1 的 flex 行已拆）', () => {
    expect(render(`:::hscroll{scroll="true"}\n${THREE}\n:::`)).toContain('左右滑动查看')
    expect(render(`:::hscroll{scroll="true" hint="← 拖动 →"}\n${THREE}\n:::`)).toContain('← 拖动 →')
    expect(render(`:::hscroll{scroll="true" hint="false"}\n${THREE}\n:::`)).not.toContain('左右滑动查看')
    expect(render(`:::hscroll{scroll="true"}\n${THREE}\n:::`)).not.toContain('linear-gradient')
  })

  it('edge 能贴到容器边缘；不给就是普通流式', () => {
    const plain = firstOpenTag(render(`:::hscroll{scroll="true"}\n${THREE}\n:::`, '24px 28px'))
    expect(plain).not.toContain('margin-left:-')
    const edge = firstOpenTag(render(`:::hscroll{scroll="true" edge="true"}\n${THREE}\n:::`, '24px 28px'))
    expect(edge).toContain('margin-left:-28px')
    expect(edge).toContain('align-self:stretch')
    // 出血块也要抬 max-width（带 !important），否则读者端把它夹回 100% → 右边漏一条白边（§35.18）
    expect(edge).toContain('max-width:200% !important')
  })

  it('能往返回导为 :::hscroll（正文按 raw 保存）', () => {
    const html = render(`:::hscroll{scroll="true" item="70"}\n${THREE}\n:::`)
    expect(html).toContain('data-swx-src=')
    const back = htmlToMarkdown(html)
    expect(back.components[0]?.name).toBe('hscroll')
    expect(back.markdown).toContain(':::hscroll')
    expect(back.markdown).toContain('https://x/2.jpg')
  })
})

describe('一屏高度与出血边界', () => {
  it('fill 输出 100vh + 100dvh（不支持的 WebView 丢掉后一条，回落 vh）', () => {
    const html = render(':::screen{fill="screen"}\n正文\n:::')
    expect(html).toContain('min-height:100vh;min-height:100dvh')
  })

  it('fill="svh" 输出 100svh；fill 与 min-height 同时给时 fill 生效', () => {
    expect(render(':::screen{fill="svh"}\n正文\n:::')).toContain('min-height:100svh')
    const both = render(':::screen{fill min-height="300px"}\n正文\n:::')
    // 两条都在，但 fill 在后面（后者胜）
    expect(both.indexOf('min-height:300px')).toBeLessThan(both.indexOf('min-height:100vh'))
  })

  it('不给 fill 时不输出 vh / dvh（默认行为不变）', () => {
    const html = render(':::screen{min-height="420px"}\n正文\n:::')
    expect(html).toContain('min-height:420px')
    expect(html).not.toContain('100vh')
    expect(html).not.toContain('100dvh')
  })

  it('bleed 也支持 fill（整幅图屏能撑出可一屏的高度）', () => {
    expect(render(':::bleed{fill}\n正文\n:::')).toContain('min-height:100vh;min-height:100dvh')
  })

  it('aspect 用比例算高度（Android 已验可用）', () => {
    expect(render(':::screen{aspect="9/16"}\n正文\n:::')).toContain('aspect-ratio:9/16')
  })

  it('skew / rotate 输出 transform（Android 已验生效；四角会溢出原盒）', () => {
    expect(render(':::screen{skew="8"}\n正文\n:::')).toContain('transform:skewX(8deg)')
    expect(render(':::screen{rotate="-3deg"}\n正文\n:::')).toContain('transform:rotate(-3deg)')
    expect(render(':::screen{skew="8" rotate="-3"}\n正文\n:::')).toContain('transform:skewX(8deg) rotate(-3deg)')
  })

  it('不给 skew / rotate 就不输出 transform（默认输出不变）', () => {
    expect(render(':::screen\n正文\n:::')).not.toContain('transform:')
  })

  it('出血超过安全阀时 clamp 并报诊断（不留能写坏页面却没提示的参数）', () => {
    const ctx = makeCtx('24px 28px')
    const html = renderDocument(':::bleed{edge="120"}\n正文\n:::', ctx)
    expect(html).toContain(`margin-left:-${MAX_SAFE_BLEED}px`)
    expect(html).toContain(`margin-right:-${MAX_SAFE_BLEED}px`)
    const warnings = ctx.diagnostics.filter((d) => d.component === 'bleed')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain(`超过当前安全阀 ${MAX_SAFE_BLEED}px`)
    // 诊断要能把人引到「贴边的真值是 44，56 只是阀」，否则读的人会以为 56 是实测上限
    expect(warnings[0]?.message).toContain('44px')
    expect(warnings[0]?.message).toContain('§35.15')
  })

  it('上限内的出血不告警，输出原值（Android 实测 -32px 仍安全）', () => {
    const ctx = makeCtx('24px 28px')
    const html = renderDocument(':::bleed{edge="32"}\n正文\n:::', ctx)
    expect(html).toContain('margin-left:-32px')
    expect(ctx.diagnostics).toHaveLength(0)
  })

  it('读者端 chrome = 22（Android / 小米 HyperOS / 微信 Android 客户端，单机单次）', () => {
    expect(READER_CHROME_PX).toBe(22)
    // 阶梯容器内边距 22 + chrome 22 = 44：真机上 -44px 那一档刚好贴到屏幕左右两边（§35.15）
    expect(22 + READER_CHROME_PX).toBe(44)
  })

  it('44 是贴边的标定值，56 只是阀：两个数不能粘在一起，阀必须留余量', () => {
    const calibrated = 22 + READER_CHROME_PX // 阶梯标定出来的「贴到屏幕边」出血量
    expect(MAX_SAFE_BLEED).toBe(56)
    expect(MAX_SAFE_BLEED).toBeGreaterThan(calibrated)
    // 最宽的水平页边距 28 + chrome 22 = 50，必须仍在阀内，否则 edge="screen" 会 clamp 自己的正确值
    expect(MAX_SAFE_BLEED).toBeGreaterThan(28 + READER_CHROME_PX)
  })

  it('edge="screen" = 主题页边距 + chrome；24px 主题得 46，与阶梯的 44 差 2px 是页边距不是 bug', () => {
    const with22 = firstOpenTag(render(':::bleed{edge="screen"}\n正文\n:::', '30px 22px'))
    expect(with22).toContain(`margin-left:-${22 + READER_CHROME_PX}px`) // 44，就是阶梯里贴边的那一档
    expect(with22).toContain(`margin-right:-${22 + READER_CHROME_PX}px`)
    const with24 = firstOpenTag(render(':::bleed{edge="screen"}\n正文\n:::', '16px 24px'))
    expect(with24).toContain(`margin-left:-${24 + READER_CHROME_PX}px`) // 46
    // 2px 的来源：阶梯容器内边距 22 vs 主题 pagePadding 24（§35.15）
    expect(24 + READER_CHROME_PX - (22 + READER_CHROME_PX)).toBe(2)
  })

  it('edge="true" 只到正文内框（比 screen 少一个 chrome 宽度）', () => {
    const auto = firstOpenTag(render(':::bleed{edge="true"}\n正文\n:::', '24px 22px'))
    const screen = firstOpenTag(render(':::bleed{edge="screen"}\n正文\n:::', '24px 22px'))
    expect(auto).toContain('margin-left:-22px')
    expect(screen).toContain(`margin-left:-${22 + READER_CHROME_PX}px`)
  })

  it('四个原语共用同一套出血算法（screen / split / hscroll 也能 edge="screen"，不会各写一份）', () => {
    const cases = [
      ':::screen{edge="screen"}\n正文\n:::',
      '::::split{edge="screen"}\n:::col{span="6"}\n左\n:::\n::::',
      ':::hscroll{scroll="true" edge="screen"}\n![a](https://x/a.jpg)\n![b](https://x/b.jpg)\n:::',
    ]
    for (const md of cases) {
      const root = firstOpenTag(render(md, '16px 24px'))
      expect(root).toContain(`margin-left:-${24 + READER_CHROME_PX}px`)
      expect(root).toContain(`margin-right:-${24 + READER_CHROME_PX}px`)
    }
  })
})

describe('版式原语：HTML 往返回导', () => {
  it('split > col 能还原成嵌套的 ::: 指令', () => {
    const html = render('::::split{gap="8px"}\n:::col{span="6"}\n左\n:::\n:::col{span="4"}\n右\n:::\n::::')
    const back = htmlToMarkdown(html)
    expect(back.components.map((c) => c.name)).toEqual(['split', 'col', 'col'])
    expect(back.markdown).toContain('::split')
    expect(back.markdown).toContain('span=6')
    expect(back.markdown).toContain('左')
    expect(back.markdown).toContain('右')
  })

  it('screen / bleed / overlap 的 props 能还原', () => {
    const html = render(':::screen{eyebrow="眉标" title="标题"}\n正文\n:::')
    const back = htmlToMarkdown(html)
    expect(back.markdown).toContain(':::screen{')
    expect(back.markdown).toContain('title="标题"')
    expect(back.markdown).toContain('正文')
  })
})

describe('vtext：竖排文字（Android 已验 / iOS 未验）', () => {
  it('输出 writing-mode: vertical-rl（只靠这一条，不用 text-orientation）', () => {
    const html = render(':::vtext\n竖排标题\n:::')
    expect(html).toContain('writing-mode:vertical-rl')
    expect(html).not.toContain('text-orientation')
  })

  it('height / size / weight / tracking 都能改', () => {
    const style = firstOpenTag(render(':::vtext{height="300px" size="40px" weight="900" tracking="8px"}\n标题\n:::'))
    expect(style).toContain('height:300px')
    expect(style).toContain('font-size:40px')
    expect(style).toContain('font-weight:900')
    expect(style).toContain('letter-spacing:8px')
  })

  it('正文就是文字，HTML 特殊字符被转义（竖排块里不渲染嵌套块级元素）', () => {
    const html = render(':::vtext\nA & B <script>\n:::')
    expect(html).toContain('A &amp; B &lt;script&gt;')
    expect(html).not.toContain('<script>')
  })

  it('text 参数优先于正文', () => {
    expect(render(':::vtext{text="用参数"}\n正文\n:::')).toContain('用参数')
  })

  it('没字时退化成普通容器（不静默吞掉内容）', () => {
    const html = render(':::vtext\n\n:::')
    expect(html).not.toContain('writing-mode')
  })

  it('align=center 用左右 auto 居中；align=left 不留 auto（避免覆盖下外边距）', () => {
    const center = firstOpenTag(render(':::vtext{align="center"}\n标题\n:::'))
    expect(center).toContain('margin-left:auto')
    expect(center).toContain('margin-right:auto')
    const left = firstOpenTag(render(':::vtext{align="left"}\n标题\n:::'))
    expect(left).not.toContain('margin-left:auto')
    expect(left).toContain('margin-bottom:')
  })

  it('不出现 position（draft API 会整条过滤）', () => {
    expect(render(':::vtext{height="200px" bg="#111" pad="8px"}\n标题\n:::')).not.toContain('position:')
  })
})

describe('fold：竖向折叠（固定高度 + overflow-y + 底边渐隐）', () => {
  /** 取滚动容器（带 data-swx-body 的那层）的样式串。 */
  const scrollerStyle = (html: string): string =>
    /<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''

  it('不给 height：正常流式展开，一条 overflow 都不输出（与引进来之前一致）', () => {
    const html = render(':::fold\n正文第一段\n\n正文第二段\n:::')
    expect(html).not.toContain('overflow')
    expect(html).not.toContain('linear-gradient')
    expect(html).not.toContain('向上滑动查看')
    expect(html).toContain('正文第一段')
  })

  it('height 生效：滚动容器与 hscroll v2 同构（inline-block + width:100% + vertical-align:top）', () => {
    const style = scrollerStyle(render(':::fold{height="200px"}\n正文\n:::'))
    expect(style).toContain('display:inline-block')
    expect(style).toContain('width:100%')
    expect(style).toContain('vertical-align:top')
    expect(style).toContain('height:200px')
    expect(style).toContain('box-sizing:border-box')
  })

  it('overflow 成对给：-y:auto 与 -x:hidden 同时出现（只给一个会被补出横向滚动条）', () => {
    const style = scrollerStyle(render(':::fold{height="180"}\n正文\n:::'))
    expect(style).toContain('overflow-y:auto')
    expect(style).toContain('overflow-x:hidden')
  })

  it('滚动容器上不放 border-radius / 内边距（会跟着内容被滚动视口裁掉）', () => {
    const style = scrollerStyle(render(':::fold{height="180px" bg="#f5f5f5"}\n正文\n:::'))
    expect(style).not.toContain('border-radius')
    expect(style).not.toContain('padding')
  })

  it('渐隐层是兄弟层：height 与负 margin-top 是同一个值，且抬层叠上下文、不吃触摸', () => {
    const html = render(':::fold{height="200px" fade="48"}\n正文\n:::')
    const fade = /<section style="height:48px;margin-top:-48px;([^"]*)">/.exec(html)?.[1] ?? ''
    expect(fade).toContain('background-image:linear-gradient')
    expect(fade).toContain('transform:translateZ(0)')
    expect(fade).toContain('pointer-events:none')
  })

  it('渐隐默认 56px，fade=false 关掉，fade-color / bg 决定渐隐到哪个色', () => {
    expect(render(':::fold{height="200px"}\n正文\n:::')).toContain('height:56px;margin-top:-56px')
    expect(render(':::fold{height="200px" fade="false"}\n正文\n:::')).not.toContain('linear-gradient')
    // 给了 bg 就跟着 bg 渐隐（否则深底上会渐出灰白）
    expect(render(':::fold{height="200px" bg="#101014"}\n正文\n:::')).toContain('#101014')
    expect(render(':::fold{height="200px" fade-color="#ff0000"}\n正文\n:::')).toContain('#ff0000')
  })

  it('提示文案默认显示、可以自定义、可以关掉、颜色可改', () => {
    expect(render(':::fold{height="200px"}\n正文\n:::')).toContain('向上滑动查看')
    expect(render(':::fold{height="200px" hint="继续上滑"}\n正文\n:::')).toContain('继续上滑')
    expect(render(':::fold{height="200px" hint="false"}\n正文\n:::')).not.toContain('向上滑动查看')
    expect(render(':::fold{height="200px" hint-color="#abcdef"}\n正文\n:::')).toContain('color:#abcdef')
  })

  it('不产生任何 position 声明（渐隐层靠负外边距叠上去，不是蒙层）', () => {
    expect(render(':::fold{height="200px" bg="#eee" fade="40"}\n正文\n:::')).not.toContain('position')
  })

  it('height 写歪了：退化成普通流式并报诊断（不静默截成 0 高）', () => {
    const ctx = makeCtx()
    const html = renderDocument(':::fold{height="很高"}\n正文\n:::', ctx)
    expect(html).not.toContain('overflow')
    const warnings = ctx.diagnostics.filter((d) => d.component === 'fold')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('很高')
  })

  it('正文里能嵌嵌套组件（长名单 / 任意 Markdown 都行）', () => {
    const html = render('::::fold{height="200px"}\n:::card{title="主创"}\n导演\n:::\n::::')
    expect(html).toContain('data-swx="card"')
    expect(html).toContain('overflow-y:auto')
  })

  it('空正文不输出空壳（不留一段空白高度）', () => {
    expect(render(':::fold{height="200px"}\n\n:::').trim()).toBe('')
  })

  it('能往返回导为 :::fold（正文按 raw 保存）', () => {
    const back = htmlToMarkdown(render(':::fold{height="200px" hint="上滑"}\n第一段\n\n第二段\n:::'))
    expect(back.components[0]?.name).toBe('fold')
    expect(back.markdown).toContain(':::fold')
    expect(back.markdown).toContain('height=200px')
    expect(back.markdown).toContain('第二段')
  })
})

describe('hero：图上叠字（背景图 + 正常流文字，不用 position）', () => {
  const rootStyle = (html: string): string => firstOpenTag(html)

  it('不给图：退化成纯色块屏，不留空白也不叠压暗层', () => {
    const html = render(':::hero{tone="dark"}\n文字\n:::')
    const style = rootStyle(html)
    expect(style).toContain('background-color:#2b2f36')
    expect(style).toContain('color:#ffffff')
    expect(style).not.toContain('url(')
    expect(style).not.toContain('linear-gradient')
  })

  it('有图：压暗层（linear-gradient）必须排在 url 前面 —— CSS 里第一层画在最上面', () => {
    const style = rootStyle(render(':::hero{image="https://x/a.jpg"}\n文字\n:::'))
    const gradientAt = style.indexOf('linear-gradient')
    const urlAt = style.indexOf('url(')
    expect(gradientAt).toBeGreaterThan(-1)
    expect(urlAt).toBeGreaterThan(-1)
    expect(gradientAt).toBeLessThan(urlAt)
    // 铺放参数不能漏：少了 cover 背景图会平铺成四宫格
    expect(style).toContain('background-size:cover')
    expect(style).toContain('background-position:center')
  })

  it('style 值里不放引号：`url(...)` 不加引号（带引号的背景图会让微信清空整条 style，v5 实测）', () => {
    const html = render(':::hero{image="https://x/a b.jpg"}\n文字\n:::')
    const styleValue = /style="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(styleValue).not.toContain("'")
    // 双引号只允许出现在属性分界上，值里一个都不能有（空格已转成 %20）
    expect(styleValue).toContain('url(https://x/a%20b.jpg)')
    expect(styleValue).not.toContain('&#x22;')
  })

  it('scrim 控制压暗强度；scrim=0 时干脆不出压暗层', () => {
    const dark = rootStyle(render(':::hero{image="https://x/a.jpg" scrim="0.6"}\n文字\n:::'))
    expect(dark).toContain('rgba(0,0,0,0.6)')
    const none = rootStyle(render(':::hero{image="https://x/a.jpg" scrim="0"}\n文字\n:::'))
    expect(none).not.toContain('linear-gradient')
    expect(none).toContain('url(')
  })

  it('align 用 flex 对齐实现（start / center / end），不是 position', () => {
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" align="start"}\n文字\n:::'))).toContain('justify-content:flex-start')
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" align="center"}\n文字\n:::'))).toContain('justify-content:center')
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" align="end"}\n文字\n:::'))).toContain('justify-content:flex-end')
    // 不能只查 'position'：background-position 本身就含这个词
    expect(render(':::hero{image="https://x/a.jpg" align="end"}\n文字\n:::')).not.toMatch(/(?:^|[;\s])position:/)
  })

  it('height 输出 min-height（文字多了宁可整块变高，也不裁字），aspect 用比例', () => {
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" height="420"}\n文字\n:::'))).toContain('min-height:420px')
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" aspect="16/9"}\n文字\n:::'))).toContain('aspect-ratio:16/9')
  })

  it('比例写歪了：忽略比例并报诊断，不猜一个占位比例', () => {
    const ctx = makeCtx()
    const html = renderDocument(':::hero{image="https://x/a.jpg" aspect="宽扁"}\n文字\n:::', ctx)
    expect(html).not.toContain('aspect-ratio')
    expect(ctx.diagnostics.filter((d) => d.component === 'hero')).toHaveLength(1)
  })

  it('字色：有图默认白字，fg 优先，正文被统一改色（主题内联的 color 会盖掉继承）', () => {
    const withImage = render(':::hero{image="https://x/a.jpg"}\n正文\n:::')
    expect(withImage).toContain('color:#ffffff')
    expect(withImage).not.toContain('#36322f')
    const custom = render(':::hero{image="https://x/a.jpg" fg="#ffe9a8"}\n正文\n:::')
    expect(custom).toContain('color:#ffe9a8')
    // 无图时按底色亮度取黑白（与 :::screen 同一套）
    expect(render(':::hero{bg="#f7f7f7"}\n正文\n:::')).toContain('color:#1a1a1a')
  })

  it('recolor=false 时不动正文', () => {
    expect(render(':::hero{image="https://x/a.jpg" recolor="false"}\n正文\n:::')).toContain('#36322f')
  })

  it('edge 出血复用同一套算法（screen 目标 = 页边距 + chrome）', () => {
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" edge="true"}\n文字\n:::', '16px 24px'))).toContain('margin-left:-24px')
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" edge="screen"}\n文字\n:::', '16px 24px'))).toContain(
      `margin-left:-${24 + READER_CHROME_PX}px`,
    )
  })

  it('空正文不输出空壳', () => {
    expect(render(':::hero{image="https://x/a.jpg"}\n\n:::').trim()).toBe('')
  })

  // ---- v6：hero{board} —— 可定位的实底文字板（REPORT §2 ①）

  it('不给 board：正文容器仍是 width:100%，没有底色与负外边距（与加参数之前逐字一致）', () => {
    const html = render(':::hero{image="https://x/a.jpg" pad="28px 24px"}\n文字\n:::')
    const body = /<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(body).toBe('width:100%')
  })

  it('board 生效：正文变成贴满宽度的实底文字板（左右负外边距抵消容器内边距）', () => {
    const html = render(':::hero{image="https://x/a.jpg" pad="28px 24px" align="end" board="true"}\n文字\n:::')
    const body = /<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''
    // 左右各抵消 24px；align=end 再把下内边距也抵掉 —— 于是色带贴到块的底边
    expect(body).toContain('margin-left:-24px')
    expect(body).toContain('margin-right:-24px')
    expect(body).toContain('margin-bottom:-28px')
    // 默认底色取块的底色，字色按板底色取（黑/白）
    expect(body).toContain('background-color:')
    // 贴满宽度靠 flex 的 stretch：再写 width:100% 会算成「宽不变、整体左移」
    expect(body).toContain('align-self:stretch')
    expect(body).not.toContain('width:100%')
  })

  it('board 的位置跟 align；也可直接写 board="top" / "bottom" 覆盖（只覆盖文字，不碰压暗方向）', () => {
    const start = render(':::hero{image="https://x/a.jpg" pad="20px" align="start" board="true"}\n文字\n:::')
    expect(/<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(start)?.[1] ?? '').toContain('margin-top:-20px')
    expect(firstOpenTag(start)).toContain('justify-content:flex-start')
    const top = render(':::hero{image="https://x/a.jpg" pad="20px" align="end" board="top"}\n文字\n:::')
    expect(firstOpenTag(top)).toContain('justify-content:flex-start')
    expect(/<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(top)?.[1] ?? '').toContain('margin-top:-20px')
    const bottom = render(':::hero{image="https://x/a.jpg" pad="20px" align="start" board="bottom"}\n文字\n:::')
    expect(firstOpenTag(bottom)).toContain('justify-content:flex-end')
  })

  it('board-bg / board-fg / board-pad 都能改；默认 board-pad 跟 pad（开板只改色带范围，不改文字缩进）', () => {
    const body = (md: string): string => /<section data-swx-body="1"[^>]*style="([^"]*)"/.exec(render(md))?.[1] ?? ''
    expect(body(':::hero{image="https://x/a.jpg" pad="26px 18px" board="true"}\n文字\n:::')).toContain('padding:26px 18px')
    const custom = body(':::hero{image="https://x/a.jpg" board="true" board-bg="#0b0f16" board-fg="#f1efe8" board-pad="18px 26px"}\n文字\n:::')
    expect(custom).toContain('background-color:#0b0f16')
    expect(custom).toContain('padding:18px 26px')
    // 板里的字走普通流，字色按板底色取
    expect(render(':::hero{image="https://x/a.jpg" board="true" board-bg="#0b0f16" board-fg="#f1efe8"}\n文字\n:::')).toContain('color:#f1efe8')
  })

  it('board 不输出 position（文字仍在普通流里，不是蒙层）', () => {
    expect(render(':::hero{image="https://x/a.jpg" pad="26px 20px" align="end" board="true" board-bg="#000"}\n文字\n:::')).not.toMatch(/(?:^|[;\s])position:/)
  })

  // ---- v6：hero{bg-position}（aspect 只能整体裁，取不到「只露图的上半幅」）

  it('bg-position 默认 center（与加参数之前一致），可改成 top / 50% 20%', () => {
    expect(rootStyle(render(':::hero{image="https://x/a.jpg"}\n文字\n:::'))).toContain('background-position:center')
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" bg-position="top"}\n文字\n:::'))).toContain('background-position:top')
    expect(rootStyle(render(':::hero{image="https://x/a.jpg" bg-position="50% 20%"}\n文字\n:::'))).toContain('background-position:50% 20%')
  })

  it('bg-position 写歪了（含引号 / 分号）：忽略并报诊断，不把整条 style 弄坏', () => {
    const ctx = makeCtx()
    const style = /style="([^"]*)"/.exec(renderDocument(':::hero{image="https://x/a.jpg" bg-position="top;color:red"}\n文字\n:::', ctx))?.[1] ?? ''
    expect(style).toContain('background-position:center')
    expect(style).not.toContain('color:red')
    expect(ctx.diagnostics.filter((d) => d.component === 'hero')).toHaveLength(1)
  })

  it('bg-position 也不输出 position（只改 background-position，不是定位）', () => {
    const html = render(':::hero{image="https://x/a.jpg" bg-position="50% 20%" board="true"}\n文字\n:::')
    expect(html).toContain('background-position:50% 20%')
    expect(html).not.toMatch(/(?:^|[;\s])position:/)
  })

  it('能往返回导为 :::hero', () => {
    const back = htmlToMarkdown(render(':::hero{image="https://x/a.jpg" height="300px"}\n图上文字\n:::'))
    expect(back.components[0]?.name).toBe('hero')
    expect(back.markdown).toContain(':::hero')
    expect(back.markdown).toContain('图上文字')
  })
})
