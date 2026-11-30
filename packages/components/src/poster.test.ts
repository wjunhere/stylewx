import { describe, it, expect } from 'vitest'
import { renderDocument, renderNodes } from './render.js'
import { MAX_SAFE_BLEED, READER_CHROME_PX } from './components/poster.js'
import { buildPalette } from './palette.js'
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

  it('出血块抬 max-width，防止读者端把它夹回 100% 后整体左移（§35.10）', () => {
    expect(firstOpenTag(render(':::bleed{edge="true"}\nx\n:::', '24px 28px'))).toContain('max-width:200%')
    expect(firstOpenTag(render(':::screen{edge="true"}\nx\n:::', '24px 28px'))).toContain('max-width:200%')
    expect(firstOpenTag(render('::::split{edge="true"}\n:::col\nx\n:::\n::::', '24px 28px'))).toContain('max-width:200%')
    // 不出血时不写，输出保持原样
    expect(firstOpenTag(render(':::bleed\nx\n:::', '24px 28px'))).not.toContain('max-width')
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
    // 出血块也要抬 max-width，否则读者端把它夹回 100% → 整体左移、右侧留白
    expect(edge).toContain('max-width:200%')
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
