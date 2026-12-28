import { describe, it, expect } from 'vitest'
import { parseComponents, parseProps } from './parse.js'
import { renderDocument, renderNodes, extractHeadings, COMPONENT_NAMES, COMPONENT_ALIASES } from './render.js'
import { buildPalette } from './palette.js'
import { contrastText, darken, lighten, mix, parseColor } from './color.js'
import { measureEm, truncateEm, wrapText } from './text.js'
import { COMPONENT_CATALOG, COMPONENT_SLOTS, catalogToMarkdown, getComponentSpec } from './catalog.js'
import { formatProps, htmlToMarkdown } from './reverse.js'
import type { UserComponentDef } from './user-component.js'
import type { ComponentNode, RenderContext } from './types.js'

/** 测试用的极简 Markdown 渲染器：只把 **粗体** 转成 <strong>，段落包 <p>。 */
function fakeMarkdown(md: string): string {
  return md
    .split(/\n{2,}/)
    .map((block) => `<p>${block.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\n/g, ' ')}</p>`)
    .join('')
}

function makeCtx(): RenderContext {
  const ctx: RenderContext = {
    renderMarkdown: fakeMarkdown,
    renderChildren: () => '',
    slot: (name: string) => (ctx.slotEnabled ? ' data-swx-slot="' + name + '"' : ''),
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
  return ctx
}

function render(md: string, ctx = makeCtx()): string {
  return renderDocument(md, ctx)
}

describe('parseProps', () => {
  it('解析键值、引号与无值参数', () => {
    expect(parseProps('title="核心 结论" tone=primary flag')).toEqual({
      title: '核心 结论',
      tone: 'primary',
      flag: 'true',
    })
    expect(parseProps("a='单引号' b=1")).toEqual({ a: '单引号', b: '1' })
    expect(parseProps(undefined)).toEqual({})
  })
})

describe('parseComponents', () => {
  it('解析单个组件与正文', () => {
    const nodes = parseComponents(':::card{title="A"}\n正文\n:::')
    expect(nodes).toHaveLength(1)
    const node = nodes[0] as ComponentNode
    expect(node.name).toBe('card')
    expect(node.props.title).toBe('A')
    expect(node.body).toBe('正文')
  })

  it('支持嵌套：外层用更多冒号', () => {
    const md = '::::canvas{tone="paper"}\n:::card{title="内层"}\nx\n:::\n::::'
    const nodes = parseComponents(md)
    const canvas = nodes[0] as ComponentNode
    expect(canvas.name).toBe('canvas')
    const inner = canvas.children.find((c) => c.type === 'component') as ComponentNode
    expect(inner.name).toBe('card')
    expect(inner.props.title).toBe('内层')
  })

  it('保留组件前后的 Markdown 文本', () => {
    const nodes = parseComponents('# 标题\n\n:::divider\n:::\n\n结尾')
    expect(nodes.map((n) => n.type)).toEqual(['markdown', 'component', 'markdown'])
  })

  it('代码围栏内的 ::: 不被解析', () => {
    const nodes = parseComponents('```\n:::card\n```')
    expect(nodes).toHaveLength(1)
    expect(nodes[0]?.type).toBe('markdown')
  })

  it('未闭合组件自动闭合（对 LLM 输出容错）', () => {
    const nodes = parseComponents(':::card{title="A"}\n正文')
    expect((nodes[0] as ComponentNode).name).toBe('card')
    expect((nodes[0] as ComponentNode).body).toBe('正文')
  })

  it('callout 别名支持「:::warning 标题」尾随写法', () => {
    const node = parseComponents(':::warning 小心\n内容\n:::')[0] as ComponentNode
    expect(node.name).toBe('warning')
    expect(node.props.title).toBe('小心')
  })

  it('非 callout 组件的尾随文本不当作开启，避免吞掉后续内容', () => {
    const md = ':::badge{text="a"}:::badge{text="b"}\n\n后续段落'
    const nodes = parseComponents(md)
    expect(nodes.every((n) => n.type === 'markdown')).toBe(true)
  })
})

describe('组件渲染', () => {
  it('card 渲染标题与正文，且不依赖 class', () => {
    const html = render(':::card{title="核心"}\n正文\n:::')
    expect(html).toContain('核心')
    expect(html).toContain('<p>正文</p>')
    expect(html).not.toContain('class=')
  })

  it('gallery 解析 Markdown 图片为网格', () => {
    const html = render(':::gallery{cols="2"}\n![图一](https://x/a.jpg)\n![图二](https://x/b.jpg)\n:::')
    expect(html).toContain('https://x/a.jpg')
    expect(html).toContain('https://x/b.jpg')
    expect(html).toContain('flex-wrap:wrap')
  })

  it('carousel 生成 SVG 轮播且使用 SMIL（无 id 引用）', () => {
    const html = render(':::carousel{height="200"}\n![a](https://x/a.jpg)\n![b](https://x/b.jpg)\n:::')
    expect(html).toContain('<svg')
    expect(html).toContain('<animate')
    expect(html).toContain('repeatCount="indefinite"')
    expect(html).not.toContain('url(#')
    expect(html).not.toMatch(/\sid=/)
  })

  it('reveal 使用 begin="click" 实现点击展开', () => {
    const html = render(':::reveal{label="点我"}\n答案内容\n:::')
    expect(html).toContain('begin="click"')
    expect(html).toContain('点我')
    expect(html).toContain('答案内容')
  })

  it('progress 用 SMIL 动画生长宽度', () => {
    const html = render(':::progress{value="80" label="完成度"}\n:::')
    expect(html).toContain('attributeName="width"')
    expect(html).toContain('完成度')
    expect(html).toContain('80%')
  })

  it('timeline 解析「时间 | 内容」行', () => {
    const html = render(':::timeline{title="历程"}\n- 2023 | 启动\n- 2024 | 上线\n:::')
    expect(html).toContain('2023')
    expect(html).toContain('启动')
    expect(html).toContain('2024')
  })

  it('compare 把两列表格渲染成两栏卡片', () => {
    const html = render(':::compare{layout="stack"}\n| 旧 | 新 |\n| --- | --- |\n| A | B |\n:::')
    expect(html).toContain('旧')
    expect(html).toContain('新')
    expect(html).not.toContain('<table>')
  })

  it('toc 使用注入的标题列表且不含 # 锚点链接', () => {
    const ctx = makeCtx()
    ctx.headings = [
      { level: 1, text: '大标题' },
      { level: 2, text: '第一节' },
      { level: 2, text: '第二节' },
    ]
    const html = render(':::toc{title="目录"}\n:::', ctx)
    expect(html).toContain('第一节')
    expect(html).toContain('第二节')
    expect(html).not.toContain('大标题')
    expect(html).not.toContain('href="#')
  })

  it('canvas 渲染嵌套组件（回归：容器不能吞掉子组件）', () => {
    const html = render('::::canvas{tone="paper"}\n:::card{title="内层"}\n正文\n:::\n::::')
    expect(html).toContain('内层')
    expect(html).toContain('<p>正文</p>')
  })

  it('cover / end-card / divider / badge / callout / quote / image-card 均产出内容', () => {
    expect(render(':::cover{title="封面标题"}\n:::')).toContain('封面标题')
    expect(render(':::end-card{title="感谢阅读"}\n:::')).toContain('感谢阅读')
    expect(render(':::divider{style="wave"}\n:::')).toContain('<svg')
    expect(render(':::badge{text="新"}\n:::')).toContain('新')
    expect(render(':::callout{type="tip" title="提示"}\n内容\n:::')).toContain('提示')
    expect(render(':::quote{author="某人"}\n引用\n:::')).toContain('某人')
    expect(render(':::image-card{src="https://x/a.jpg" title="卡片"}\n:::')).toContain('卡片')
    expect(render(':::draw{shape="check"}\n:::')).toContain('stroke-dashoffset')
    expect(render(':::background{tone="primary"}\n内容\n:::')).toContain('内容')
  })

  it('未知组件降级为 Markdown 并给出诊断', () => {
    const ctx = makeCtx()
    const html = render(':::not-a-component\n正文\n:::', ctx)
    expect(html).toContain('正文')
    expect(ctx.diagnostics[0]?.component).toBe('not-a-component')
  })

  it('自包含组件被写入正文时给出诊断', () => {
    const ctx = makeCtx()
    render(':::badge{text="x"}\n这段不该出现\n:::', ctx)
    expect(ctx.diagnostics.some((d) => d.component === 'badge')).toBe(true)
  })
})


describe('HTML → Markdown 反向导入', () => {
  it('渲染结果带机器可读标记（data-swx / data-swx-props）', () => {
    const html = render(':::card{title="标题" tone=primary}\n正文\n:::')
    expect(html).toContain('data-swx="card"')
    expect(html).toContain('data-swx-props="title=')
    expect(html).toContain('data-swx-body="1"')
  })

  it('结构化正文的组件把原始正文存进 data-swx-src', () => {
    const html = render(':::timeline{title="历程"}\n- 2023 | 启动\n:::')
    expect(html).toContain('data-swx-src=')
    const back = htmlToMarkdown(html)
    expect(back.markdown).toContain(':::timeline{title="历程"}')
    expect(back.markdown).toContain('- 2023 | 启动')
  })

  it('容器组件的 Markdown 正文从 DOM 还原', () => {
    const html = render(':::card{title="标题"}\n正文 **加粗**\n\n- 一\n- 二\n:::')
    const back = htmlToMarkdown(html)
    expect(back.markdown).toContain(':::card{title="标题"}')
    expect(back.markdown).toContain('**加粗**')
    expect(back.markdown).toContain('- 一')
    expect(back.components[0]).toMatchObject({ name: 'card', bodyFrom: 'markdown' })
  })

  it('嵌套组件（canvas > card）能递归还原', () => {
    const html = render('::::canvas{tone="paper"}\n:::card{title="内层"}\n正文\n:::\n::::')
    const back = htmlToMarkdown(html)
    expect(back.markdown).toContain('::::canvas{tone=paper}')
    expect(back.markdown).toContain(':::card{title="内层"}')
    expect(back.components.map((c) => c.name)).toEqual(['canvas', 'card'])
  })

  it('无标记的 HTML 退化为普通 Markdown（不丢内容）', () => {
    const back = htmlToMarkdown('<h1>标题</h1><p>段落 <strong>粗</strong></p><ul><li>项</li></ul>')
    expect(back.markdown).toContain('# 标题')
    expect(back.markdown).toContain('**粗**')
    expect(back.markdown).toContain('- 项')
    expect(back.components).toEqual([])
  })

  it('标题优先取 h1，其次回退到 cover 的 title', () => {
    expect(htmlToMarkdown('<h1>正文标题</h1>').title).toBe('正文标题')
    const cover = render(':::cover{title="封面标题"}\n:::')
    expect(htmlToMarkdown(cover).title).toBe('封面标题')
  })

  it('props 格式化：布尔值省略等号，含空格的值加引号', () => {
    expect(formatProps({ outline: 'true', tone: 'primary', title: '有 空格' })).toBe(
      '{outline tone=primary title="有 空格"}',
    )
    expect(formatProps({})).toBe('')
  })

  it('图片 / 表格 / 代码块能还原为 Markdown', () => {
    const md = htmlToMarkdown(
      '<p><img src="https://x/a.jpg" alt="图" /></p><table><thead><tr><th>列A</th><th>列B</th></tr></thead>' +
        '<tbody><tr><td>1</td><td>2</td></tr></tbody></table><pre><code>const a = 1</code></pre>',
    ).markdown
    expect(md).toContain('![图](https://x/a.jpg)')
    expect(md).toContain('| 列A | 列B |')
    expect(md).toContain('```')
    expect(md).toContain('const a = 1')
  })
})
describe('extractHeadings', () => {
  it('提取标题并跳过代码围栏', () => {
    const h = extractHeadings('# 一\n\n```\n# 不是标题\n```\n\n## 二\n')
    expect(h).toEqual([
      { level: 1, text: '一' },
      { level: 2, text: '二' },
    ])
  })
})

describe('颜色工具', () => {
  it('解析与转换', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#0b6bff')?.b).toBe(255)
    expect(parseColor('rgb(1,2,3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 })
    expect(parseColor('not-a-color')).toBeNull()
  })
  it('混合 / 变亮 / 变暗 / 对比色', () => {
    expect(lighten('#000000', 1)).toBe('#ffffff')
    expect(darken('#ffffff', 1)).toBe('#000000')
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080')
    expect(contrastText('#ffffff')).toBe('#1a1a1a')
    expect(contrastText('#000000')).toBe('#ffffff')
  })
})

describe('文本折行', () => {
  it('CJK 按 1em 计算并按宽度折行', () => {
    expect(measureEm('中文')).toBe(2)
    expect(measureEm('ab')).toBeCloseTo(1.1, 5)
    const lines = wrapText('这是一段很长的中文需要折行', 5)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe('这是一段很长的中文需要折行')
  })
  it('超长文本截断加省略号', () => {
    expect(truncateEm('这是一个很长的标题', 4)).toMatch(/…$/)
  })
})

describe('组件目录', () => {
  it('目录覆盖全部已注册组件', () => {
    const catalogNames = COMPONENT_CATALOG.map((c) => c.name)
    for (const name of COMPONENT_NAMES) {
      expect(catalogNames, `目录缺少组件 ${name}`).toContain(name)
    }
  })
  it('每个组件都有示例且示例能被解析为该组件', () => {
    for (const spec of COMPONENT_CATALOG) {
      const nodes = parseComponents(spec.example)
      const component = nodes.find((n) => n.type === 'component') as ComponentNode | undefined
      expect(component, `${spec.name} 的示例无法解析`).toBeDefined()
      expect(component?.name).toBe(spec.name)
    }
  })
  it('catalogToMarkdown 输出含语法示例', () => {
    const md = catalogToMarkdown()
    expect(md).toContain(':::carousel')
    expect(md).toContain('### 图片')
    expect(getComponentSpec('card')?.summary).toContain('卡片')
  })
})

describe('video 占位组件', () => {
  // 为什么是「占位」：微信正文无法用 API 写入可播放的视频（docs/DESIGN.md §20.10）。
  // 这些断言守住两件事：① 占位标记必须写出去（发布脚本靠它定位插入点）；
  // ② 不能产出任何看起来能播、实际是死链的东西（不写 video/iframe、不造假 src）。
  it('写出 data-swx-video 标记，供发布脚本定位插入点', () => {
    const html = render(':::video{src="https://x/cover.jpg" title="短片"}\n:::')
    expect(html).toContain('data-swx-video="1"')
    expect(html).toContain('data-swx-video-title="短片"')
  })

  it('产出封面图 + 播放三角，而不是空框', () => {
    const html = render(':::video{src="https://x/cover.jpg" title="短片"}\n:::')
    expect(html).toContain('https://x/cover.jpg')
    expect(html).toContain('<svg')
  })

  it('无封面时给虚线提示框，文案说明真视频要人工插入', () => {
    const html = render(':::video{title="待插入"}\n:::')
    expect(html).toContain('data-swx-video')
    expect(html).toContain('dashed')
    expect(html).toContain('发布时由编辑器插入')
  })

  it('绝不产出 video / iframe / 假 src——那会看起来能播但实际是坏的', () => {
    const html = render(':::video{src="https://x/c.jpg" title="T" vid="apiv_1"}\n:::')
    expect(html).not.toContain('<video')
    expect(html).not.toContain('<iframe')
    expect(html).not.toContain('mpvideo')
  })

  it('不用 position / filter——微信草稿 API 会裁掉它们，校验会报 error', () => {
    // 踩过：第一版用 position:absolute 叠播放三角，直接被校验器拦下（BANNED 档）。
    // 现在整块用 SVG 画（与 carousel 同路数）。
    const withCover = render(':::video{src="https://x/c.jpg" title="T"}\n:::')
    const noCover = render(':::video{title="T"}\n:::')
    for (const html of [withCover, noCover]) {
      expect(html).not.toContain('position')
      expect(html).not.toContain('filter')
    }
  })

  it('vid 只写进占位标记，不进 src', () => {
    const html = render(':::video{src="https://x/c.jpg" title="T" vid="apiv_123"}\n:::')
    expect(html).toContain('data-swx-video-vid="apiv_123"')
    expect(html).not.toMatch(/src="apiv/)
  })

  it('能往返回导为 :::video（编辑器改完还能导回）', () => {
    const html = render(':::video{src="https://x/cover.jpg" title="短片"}\n:::')
    expect(htmlToMarkdown(html).markdown).toContain(':::video')
  })
})

describe('music 占位组件', () => {
  // 与 video 相反：音乐**能全自动插入**（标签即数据，保存后 draft/get 读回仍完整）。
  // 实测见 docs/DESIGN.md §26。这些断言守住三件事：
  // ① 标记必须写出去（发布脚本靠它定位插入点）；② source 标签可原样携带；
  // ③ **属性值里含 `>` 时不能把开标签切断**（铁律⑨ —— 这是它的第一个真实受害者）。
  it('写出 data-swx-music 标记与歌名/歌手/关键词', () => {
    const html = render(':::music{song="示例曲目" singer="示例歌手" clue="示例歌手 示例曲目"}\n:::')
    expect(html).toContain('data-swx-music="1"')
    expect(html).toContain('data-swx-music-song="示例曲目"')
    expect(html).toContain('data-swx-music-singer="示例歌手"')
    expect(html).toContain('data-swx-music-clue="示例歌手 示例曲目"')
  })

  it('渲染成虚线占位框，不假装是能播的播放器', () => {
    const html = render(':::music{song="示例曲目" singer="示例歌手"}\n:::')
    expect(html).toContain('dashed')
    expect(html).toContain('音乐将在发布时由编辑器插入')
    expect(html).not.toContain('<audio')
    expect(html).not.toContain('mp-common-clmusic')
  })

  it('source（整段 clmusic 标签）能原样携带，且不切断开标签', () => {
    // 这段标签里的 `>` 是真实的坑：escapeAttr 不转义 `>`，早期 injectMarker 用
    // indexOf('>') 找开标签结尾，会在属性值中间截断，把后续属性写进那个属性的值里，
    // 渲染产物于是多出一段可见的垃圾文本。
    const tag = '<mp-common-clmusic data-pluginname="insertaudio" singer="示例歌手" music_name="示例曲目"></mp-common-clmusic>'
    const html = render(`:::music{song="示例曲目" source='${tag}'}\n:::`)
    expect(html).toContain('data-swx-music-source=')
    // 开标签必须干净闭合：source 属性值之后紧跟 style，中间不能多出裸 `>`
    expect(html).toMatch(/data-swx-music-source="[^"]*"\s+style=/)
    // 不能把片段泄漏成正文
    expect(html).not.toMatch(/<\/mp-common-clmusic>"\s*style/)
  })

  it('能往返回导为 :::music', () => {
    const html = render(':::music{song="示例曲目" singer="示例歌手"}\n:::')
    expect(htmlToMarkdown(html).markdown).toContain(':::music')
  })
})

describe('search 推荐搜索占位组件', () => {
  // 与 music 同族：数据自包含，可离线合成标签、零交互插入（docs/DESIGN.md §27）。
  // 关键约束：**昵称/头像绝不写进 HTML** —— 发布时按当前账号现取（不一致就是导流到别人的号）。
  it('写出 data-swx-search 与关键词标记', () => {
    const html = render(':::search{title="推荐搜索"}\n示例关键词\n示例文章\n:::')
    expect(html).toContain('data-swx-search="1"')
    expect(html).toContain('data-swx-search-keywords="示例关键词|示例文章"')
  })

  it('keywords 参数优先于正文，且最多保留 4 个', () => {
    const html = render(':::search{keywords="a|b|c|d|e|f"}\n忽略这行\n:::')
    expect(html).toContain('data-swx-search-keywords="a|b|c|d"')
    // 被忽略的正文不能出现在**渲染出来的胶囊**里
    // （它仍会留在 data-swx-src 中——那是为了往返回导，不是显示）
    expect(html).not.toContain('>忽略这行<')
  })

  it('不落任何账号信息（昵称/头像必须发布时现取）', () => {
    const html = render(':::search{title="推荐搜索"}\n甲\n:::')
    expect(html).not.toContain('data-nickname')
    expect(html).not.toContain('data-headimg')
    expect(html).not.toContain('qlogo.cn')
    expect(html).not.toContain('mp-common-search')
  })

  it('渲染成虚线占位框 + 关键词胶囊，不假装是真搜索卡', () => {
    const html = render(':::search{title="推荐搜索"}\n示例关键词\n:::')
    expect(html).toContain('dashed')
    expect(html).toContain('搜索组件将在发布时插入')
    expect(html).toContain('推荐搜索')
    expect(html).toContain('示例关键词')
    expect(html).toContain('<svg')
  })

  it('无关键词时列出空关键词（不崩、不报错）', () => {
    const html = render(':::search{show-hint=false}\n:::')
    expect(html).toContain('data-swx-search="1"')
    expect(html).not.toContain('data-swx-search-keywords')
  })

  it('能往返回导为 :::search', () => {
    const html = render(':::search{title="推荐搜索"}\n示例关键词\n:::')
    expect(htmlToMarkdown(html).markdown).toContain(':::search')
  })
})

describe('image 的 aspect：图片比例（路线 A：img + aspect-ratio + object-fit）', () => {
  const imgStyle = (html: string): string => /<img [^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''

  it('不给 aspect：不输出任何比例声明（行为与加参数之前一致）', () => {
    const html = render(':::image{src="https://x/a.jpg"}\n:::')
    expect(html).not.toContain('aspect-ratio')
    expect(imgStyle(html)).toContain('width:100%')
    // 旧的 object-fit 声明保留（无高度约束时它无效果，但也不能动旧产物）
    expect(imgStyle(html)).toContain('object-fit:cover')
  })

  it('aspect 生效：`9/16` 与 `16:9` 都规范化成 CSS 的 `a/b`', () => {
    expect(imgStyle(render(':::image{src="https://x/a.jpg" aspect="9/16"}\n:::'))).toContain('aspect-ratio:9/16')
    expect(imgStyle(render(':::image{src="https://x/a.jpg" aspect="16:9"}\n:::'))).toContain('aspect-ratio:16/9')
    expect(imgStyle(render(':::image{src="https://x/a.jpg" aspect="1"}\n:::'))).toContain('aspect-ratio:1')
  })

  it('fit 控制图怎么填：cover 裁切 / contain 完整显示', () => {
    expect(imgStyle(render(':::image{src="https://x/a.jpg" aspect="4/3"}\n:::'))).toContain('object-fit:cover')
    expect(imgStyle(render(':::image{src="https://x/a.jpg" aspect="4/3" fit="contain"}\n:::'))).toContain('object-fit:contain')
  })

  it('比例写歪了：忽略比例并报诊断（不静默输出一条无效声明）', () => {
    const ctx = makeCtx()
    const html = render(':::image{src="https://x/a.jpg" aspect="宽扁"}\n:::', ctx)
    expect(html).not.toContain('aspect-ratio')
    const warnings = ctx.diagnostics.filter((d) => d.component === 'image')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]?.message).toContain('宽扁')
  })

  it('仍然是 img，不是背景图：alt 与点击看大图都靠它', () => {
    const html = render(':::image{src="https://x/a.jpg" alt="一张图" aspect="9/16"}\n:::')
    expect(html).toContain('<img ')
    expect(html).toContain('alt="一张图"')
    expect(html).not.toContain('background-image')
  })

  it('不产生任何 position 声明', () => {
    expect(render(':::image{src="https://x/a.jpg" aspect="3/4" rounded="true"}\n:::')).not.toContain('position:')
  })
})

describe('image 的 gap：拼贴列里能贴死（以前下外边距写死成主题块间距）', () => {
  const outerStyle = (html: string): string => /^<section style="([^"]*)"/.exec(html)?.[1] ?? ''

  it('不给 gap：仍是主题块间距（与加参数之前逐字一致）', () => {
    expect(outerStyle(render(':::image{src="https://x/a.jpg"}\n:::'))).toContain('margin:0 0 16px')
  })

  it('gap="0" 能去掉图下的那一条列底色', () => {
    expect(outerStyle(render(':::image{src="https://x/a.jpg" gap="0"}\n:::'))).toContain('margin:0 0 0')
    expect(outerStyle(render(':::image{src="https://x/a.jpg" gap="24px"}\n:::'))).toContain('margin:0 0 24px')
  })

  it('gap 显式给出时连图自己的下外边距也归零（否则主题的 img 外边距会从包层塌出去，等于没改）', () => {
    const imgStyle = (html: string): string => /<img [^>]*style="([^"]*)"/.exec(html)?.[1] ?? ''
    expect(imgStyle(render(':::image{src="https://x/a.jpg" gap="0"}\n:::'))).toContain('margin-bottom:0')
    // 没给 gap：一条 margin 声明都不加（旧产物逐字节不变）
    expect(imgStyle(render(':::image{src="https://x/a.jpg"}\n:::'))).not.toContain('margin')
  })

  it('gap 收裸数字（`24` 补成 `24px`）—— 裸数字拼进 margin 是无效声明', () => {
    expect(outerStyle(render(':::image{src="https://x/a.jpg" gap="24"}\n:::'))).toContain('margin:0 0 24px')
    expect(outerStyle(render(':::image{src="https://x/a.jpg" gap="1.5em"}\n:::'))).toContain('margin:0 0 1.5em')
  })

  it('gap 只改下外边距，不动宽度与图本身', () => {
    const html = render(':::image{src="https://x/a.jpg" gap="0" aspect="2/3"}\n:::')
    expect(outerStyle(html)).not.toContain('margin-left')
    expect(/<img [^>]*style="([^"]*)"/.exec(html)?.[1] ?? '').toContain('aspect-ratio:2/3')
    expect(html).not.toMatch(/(?:^|[;\s])position:/)
  })
})

describe('组件样式覆盖（root / * / 语义槽位）', () => {
  // 每个组件一份「把所有部位都写出来」的样本，确保登记表里的槽位都真的可达
  const SLOT_SAMPLES: Record<string, string> = {
    card: ':::card{title="标题" icon="★" footer="页脚"}\n正文\n:::',
    callout: ':::callout{type="tip" title="标题"}\n正文\n:::',
    quote: ':::quote{author="作者" source="出处"}\n正文\n:::',
    'section-title': ':::section-title{index="01" title="标题" subtitle="副标题"}\n:::',
    image: ':::image{src="https://x/a.jpg" caption="图注"}\n:::',
    'end-card': ':::end-card{title="标题" footer="页脚"}\n正文\n:::',
    follow: ':::follow{title="标题" footer="页脚"}\n正文\n:::',
    bleed: ':::bleed{edge="true"}\n正文\n:::',
    screen: ':::screen{eyebrow="眉标" title="标题" subtitle="副标题"}\n正文\n:::',
    overlap: ':::overlap{pull="auto"}\n正文\n:::',
    split: '::::split{gap="0"}\n:::col{span="6"}\n左\n:::\n:::col{span="4"}\n右\n:::\n::::',
    col: ':::col\n正文\n:::',
    hscroll: ':::hscroll{scroll="true" hint="左右滑动"}\n![一](https://x/1.jpg)\n![二](https://x/2.jpg)\n:::',
    vtext: ':::vtext{height="200px"}\n竖排标题\n:::',
    fold: ':::fold{height="120px" hint="向上滑动"}\n正文\n:::',
    hero: ':::hero{image="https://x/a.jpg" height="200px"}\n正文\n:::',
  }

  function slotSample(name: string): string | undefined {
    if (SLOT_SAMPLES[name]) return SLOT_SAMPLES[name]
    const canonical = COMPONENT_ALIASES[name]
    const base = canonical ? SLOT_SAMPLES[canonical] : undefined
    if (!base) return undefined
    return base.replace(new RegExp(`^(:{3,})${canonical}\\b`), `$1${name}`)
  }

  it('登记表里的每个组件都有覆盖全部部位的测试样本（防止漏测）', () => {
    for (const name of Object.keys(COMPONENT_SLOTS)) {
      expect(slotSample(name), `COMPONENT_SLOTS.${name} 缺少样本`).toBeDefined()
    }
  })

  it('声明了槽位的组件，每个槽位都能被真实命中', () => {
    for (const [name, slots] of Object.entries(COMPONENT_SLOTS)) {
      for (const slotName of slots) {
        if (slotName === 'root' || slotName === '*') continue
        const ctx = makeCtx()
        ctx.componentStyles = { [name]: { [slotName]: { 'letter-spacing': '7px' } } }
        const html = render(slotSample(name) ?? '', ctx)
        expect(html, `${name}.${slotName} 未命中（登记表与实现漂移）`).toContain('letter-spacing:7px')
      }
    }
  })

  it('root 覆盖组件最外层，* 覆盖内部所有元素', () => {
    const ctx = makeCtx()
    ctx.componentStyles = { card: { root: { padding: '20px' }, '*': { 'line-height': '1.95' } } }
    const html = render(':::card{title="标题"}\n正文\n:::', ctx)
    expect(html).toContain('padding:20px')
    expect(html).toContain('line-height:1.95')
  })

  it('实例级 style 优先级高于主题覆盖，只作用于根元素', () => {
    const ctx = makeCtx()
    ctx.componentStyles = { card: { root: { padding: '20px', 'margin-top': '0' } } }
    const html = render(':::card{title="标题" style="padding:4px"}\n正文\n:::', ctx)
    expect(html).toContain('padding:4px')
    expect(html).not.toContain('padding:20px')
    expect(html).toContain('margin-top:0')
  })

  it('没有覆盖时不产出任何 slot 标记，输出与之前一致', () => {
    const html = render(':::card{title="标题"}\n正文\n:::', makeCtx())
    expect(html).not.toContain('data-swx-slot')
  })

  it('写错槽位时给出诊断', () => {
    const ctx = makeCtx()
    ctx.componentStyles = { card: { nosuchslot: { color: '#f00' } } }
    render(':::card{title="标题"}\n正文\n:::', ctx)
    expect(ctx.diagnostics.some((d) => d.message.includes('nosuchslot'))).toBe(true)
  })
})

describe('用户自定义组件（模板引擎）', () => {
  const def: UserComponentDef = {
    name: 'brand-quote',
    description: '测试用',
    template:
      '<div data-swx-slot="card" style="color:{{theme.primary}}">' +
      '<div data-swx-slot="title">{{title}}</div>' +
      '{{#if author}}<div data-swx-slot="author">— {{author}}</div>{{/if}}' +
      '{{#unless compact}}<div data-swx-slot="body">{{body}}</div>{{/unless}}' +
      '{{#each body}}<div data-swx-slot="row">{{@index}}|{{this.0}}|{{this.1}}</div>{{/each}}' +
      '<div>{{rawHtml|raw}}</div>' +
      '</div>',
  }

  function renderUser(md: string, extra?: Partial<RenderContext>) {
    const ctx = makeCtx()
    ctx.userComponents = { [def.name]: def }
    Object.assign(ctx, extra ?? {})
    return { html: render(md, ctx), ctx }
  }

  it('插值默认转义，|raw 不转义', () => {
    const { html } = renderUser(':::brand-quote{title="<b>" rawHtml="<i>x</i>"}\n正文\n:::')
    // 默认转义：不能出现真实的 <b> 元素（转义形式可能是 &lt; 或 &#x3C;）
    expect(html).not.toMatch(/<b>/)
    expect(html).toMatch(/&#x3C;b>|&lt;b&gt;/)
    // |raw 原样输出
    expect(html).toContain('<i>x</i>')
  })

  it('主题配色注入（{{theme.primary}}）', () => {
    const { html } = renderUser(':::brand-quote{title="t"}\n正文\n:::')
    expect(html).toContain('#0b6bff')
  })

  it('#if / #unless 条件块', () => {
    const withAuthor = renderUser(':::brand-quote{title="t" author="张三"}\n正文\n:::').html
    expect(withAuthor).toContain('张三')
    const noAuthor = renderUser(':::brand-quote{title="t"}\n正文\n:::').html
    expect(noAuthor).not.toContain('—')
    // unless compact：给了 compact 就不再输出 body 容器
    const compact = renderUser(':::brand-quote{title="t" compact="true"}\n正文\n:::').html
    expect(compact).not.toContain('data-swx-slot="body"')
  })

  it('#each body 按行迭代，this / this.N / @index 可用', () => {
    const { html } = renderUser(':::brand-quote{title="t"}\nA | 1\nB | 2\n:::')
    expect(html).toContain('1|A|1')
    expect(html).toContain('2|B|2')
  })

  it('渲染后剥离模板里的 slot 标记', () => {
    const { html } = renderUser(':::brand-quote{title="t"}\n正文\n:::')
    expect(html).not.toContain('data-swx-slot')
  })

  it('缺少必需参数 → 诊断', () => {
    // title 不在 #if 里，缺失应报警
    const { ctx } = renderUser(':::brand-quote\n正文\n:::')
    expect(ctx.diagnostics.some((d) => d.message.includes('title'))).toBe(true)
  })

  it('给了模板没用到的参数 → 诊断（防参数名拼错）', () => {
    const { ctx } = renderUser(':::brand-quote{title="t" tagline="x"}\n正文\n:::')
    expect(ctx.diagnostics.some((d) => d.message.includes('tagline'))).toBe(true)
  })

  it('未知组件名不再按未知处理（有定义就渲染）', () => {
    const { html } = renderUser(':::brand-quote{title="标题"}\n正文\n:::')
    expect(html).toContain('标题')
    expect(html).toContain('data-swx="brand-quote"')
    // 自定义组件按 raw body 存原文，保证往返无损
    expect(html).toContain('data-swx-src=')
  })

  it('自定义组件同样支持主题级样式覆盖', () => {
    const ctx = makeCtx()
    ctx.userComponents = { [def.name]: def }
    ctx.componentStyles = { 'brand-quote': { title: { 'letter-spacing': '9px' } } }
    const html = render(':::brand-quote{title="x"}\n正文\n:::', ctx)
    expect(html).toContain('letter-spacing:9px')
  })
})
