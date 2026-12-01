/**
 * 「参数名写错会静默失效」的诊断测试。
 *
 * 这类错误本来完全不报：`:::image{textPad="0"}` 被 `parseProps` 统一小写成 `textpad`，
 * 渲染器读不到就忽略 —— 不报错、不拦发布、只是没效果。人眼看不出来，agent 也看不出来
 * （本项目的第四个静默失败入口，前三个见 docs/design/pitfalls.md）。
 *
 * 所以这里钉住两头：
 *   · 真写错了 → 必须有一条 warning，带组件名 + 参数名 + 该组件的合法参数名；
 *   · 合法写法（`style` / 自定义组件 / 别名）→ 一条都不许报，否则闸门变成噪音，人会把整条诊断关掉。
 * 另外钉住「诊断不改产物」：同一段正文，带不带错参数，输出的 HTML 必须逐字相同。
 */
import { describe, it, expect } from 'vitest'
import { renderDocument, renderNodes, COMPONENT_ALIASES } from './render.js'
import { buildPalette } from './palette.js'
import type { UserComponentDef } from './user-component.js'
import type { ComponentDiagnostic, ComponentNode, RenderContext } from './types.js'

function fakeMarkdown(md: string): string {
  return md
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, ' ')}</p>`)
    .join('')
}

function makeCtx(userComponents?: Record<string, UserComponentDef>): RenderContext {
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
    }),
    headings: [],
    diagnostics: [],
  }
  ctx.renderChildren = (node: ComponentNode) => renderNodes(node.children, ctx)
  if (userComponents) ctx.userComponents = userComponents
  return ctx
}

/** 渲染并只取「参数名写错」这一类诊断（其它诊断另有归属）。 */
function unknownPropDiagnostics(md: string, userComponents?: Record<string, UserComponentDef>): ComponentDiagnostic[] {
  const ctx = makeCtx(userComponents)
  renderDocument(md, ctx)
  return ctx.diagnostics.filter((d) => d.message.includes('不存在'))
}

describe('未知参数诊断', () => {
  it('参数名拼错 → 一条 warning，带组件名、参数名与该组件的合法参数', () => {
    const found = unknownPropDiagnostics(':::badge{text="新" titel="副标题"}\n:::')
    expect(found).toHaveLength(1)
    const d = found[0] as ComponentDiagnostic
    expect(d.level).toBe('warning')
    expect(d.component).toBe('badge')
    expect(d.message).toContain('titel')
    // 合法参数列表要真的给出来，否则人还得再去翻文档
    for (const legal of ['text', 'tone', 'outline', 'block']) expect(d.message).toContain(legal)
    expect(d.line).toBe(1)
  })

  it('camelCase 被解析成小写后同样报，且提示「多个词用连字符」', () => {
    // parseProps 把 textPad 统一成 textpad，渲染器读的是 text-pad → 静默失效
    const found = unknownPropDiagnostics(':::image{src="https://example.com/a.jpg" textPad="0"}\n:::')
    expect(found).toHaveLength(1)
    expect((found[0] as ComponentDiagnostic).message).toContain('textpad')
    expect((found[0] as ComponentDiagnostic).message).toContain('text-pad')
    expect((found[0] as ComponentDiagnostic).message).toContain('连字符')
  })

  it('多个写错 → 每个参数各一条，互不合并（便于逐条定位）', () => {
    const found = unknownPropDiagnostics(':::badge{txt="A" ton="primary"}\n:::')
    expect(found).toHaveLength(2)
    expect(found.map((d) => d.message.match(/「([^」]+)」/)?.[1])).toEqual(['txt', 'ton'])
  })

  it('合法参数一条都不报', () => {
    const md =
      ':::badge{text="新" tone="primary" outline="true" block="true"}\n:::\n\n' +
      ':::image{src="https://example.com/a.jpg" caption="图注" caption-position="bar" rounded="true" gap="0"}\n:::\n\n' +
      ':::hscroll{scroll="true" item="64" space="10" aspect="8/5" hint="左右滑动查看"}\n:::'
    expect(unknownPropDiagnostics(md)).toEqual([])
  })

  it('`style` 是实例级覆盖，任何组件都不报（divider 还把它当自己的线型参数）', () => {
    const md =
      ':::card{title="核心结论" style="border-left-width:5px;padding:18px 20px"}\n正文\n:::\n\n' +
      ':::divider{style="wave"}\n:::'
    expect(unknownPropDiagnostics(md)).toEqual([])
  })

  it('自定义组件不报：props 来自组件定义，不归 catalog 管', () => {
    const def: UserComponentDef = {
      name: 'ink-stat',
      description: '账本数据条',
      template: '<section>{{label}}：{{value}}</section>',
    }
    const ctx = makeCtx({ 'ink-stat': def })
    renderDocument(':::ink-stat{label="房租" value="3200" 随便写的="x"}\n:::', ctx)
    // 自定义组件里写错参数由 user-component.ts 按模板反向诊断，这里不许再插一条「不存在」
    expect(ctx.diagnostics.filter((d) => d.message.includes('不存在'))).toEqual([])
    expect(ctx.diagnostics.some((d) => d.message.includes('模板里没有使用它'))).toBe(true)
  })

  it('未知组件只报「未知组件」，不叠加参数诊断', () => {
    const found = unknownPropDiagnostics(':::no-such{titel="x"}\n正文\n:::')
    expect(found).toEqual([])
  })

  it('旧语法别名按规范名的参数表校验', () => {
    // :::warning 的渲染器就是 callout，合法参数是 type / title / icon
    expect(unknownPropDiagnostics(':::warning{type="warn" title="注意"}\n:::')).toEqual([])
    const found = unknownPropDiagnostics(':::warning{tone="danger"}\n:::')
    expect(found).toHaveLength(1)
    expect((found[0] as ComponentDiagnostic).message).toContain('type')
    expect(COMPONENT_ALIASES.warning).toBe('callout')
  })

  it('诊断不改产物：参数照旧原样进 data-swx-props（回导用），可见 HTML 不受影响', () => {
    // 注意不能直接比整串：`data-swx-props` 本来就原样记录**所有**收到的参数（见 render.ts 的
    // markerAttrs，导入时要靠它精确还原 ::: 指令），所以错参数会出现在那个属性里。
    // 「不改产物」指的是渲染结果：剥掉这层标记后必须逐字相同。
    const strip = (html: string) => html.replace(/ data-swx-props="[^"]*"/, '')
    const withTypo = renderDocument(':::badge{text="新" titel="副标题"}\n:::', makeCtx())
    const clean = renderDocument(':::badge{text="新"}\n:::', makeCtx())
    expect(strip(withTypo)).toBe(strip(clean))
    expect(withTypo).toContain('titel=')
  })

  it('永不升级成 error（闸门只提示，不拦发布）', () => {
    const ctx = makeCtx()
    renderDocument(':::badge{text="新" titel="副标题"}\n:::', ctx)
    expect(ctx.diagnostics.length).toBeGreaterThan(0)
    expect(ctx.diagnostics.every((d) => d.level === 'warning')).toBe(true)
  })
})
