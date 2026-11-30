import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { getPresetTheme, PRESET_THEMES } from '@stylewx/theme'
import type { Theme } from '@stylewx/theme'
import { LAYOUT_PRIMITIVES, reviewArticle } from './brand-store.js'

/**
 * review_article 的确定性评审：层级与组件堆砌。
 *
 * 这一组测试守的是「判据对准了没有」，不是「数值好不好看」：
 * 一次真文章海报排版里，评审器对着合法版面输出了 `hierarchy: {null, null}` 与两条「组件堆砌」——
 * 它只读 `h1` 的 px 字号（而主题模板的 h1 是 `1.5em`），且把**版式原语**与**内容组件**一起计数。
 * 海报的层级在版面里（`screen{title-size}`），版式原语是在搭版面而不是往正文里塞装饰。
 *
 * 另一半是反方向的：闸门不能因此变瞎 —— 真塞满内容组件的文章必须照报堆砌。
 */

const POSTER_FIXTURE = readFileSync(new URL('./__fixtures__/poster-sample.md', import.meta.url), 'utf8')

const densityIssues = (r: ReturnType<typeof reviewArticle>) =>
  r.issues.filter((i) => i.dimension === 'component-density')
const hierarchyIssues = (r: ReturnType<typeof reviewArticle>) =>
  r.issues.filter((i) => i.dimension === 'hierarchy')

/** 只有版式原语、没有内容组件的版面（海报的常态）。 */
const LAYOUT_ONLY = `
:::screen{edge="screen" title="一屏一构图" title-size="34px"}
正文一段。
:::

:::hero{image="https://mmbiz.qpic.cn/a.png" height="420px"}
### 图上叠字
:::

:::bleed{edge="screen"}
![图](https://mmbiz.qpic.cn/b.png)
:::

:::overlap{pull="56"}
压上来的块。
:::

:::split{gap="0"}
:::col{span="6"}
左
:::
:::col{span="6"}
右
:::
:::

:::hscroll{item="66"}
![图](https://mmbiz.qpic.cn/c.png)
:::

:::vtext{size="26px" height="300px"}
竖排
:::

:::fold{height="420px"}
![图](https://mmbiz.qpic.cn/d.png)
:::
`

/** 真的塞满内容组件（8 种、高频）—— 这才是「堆砌」。 */
const DENSE_CONTENT = Array.from({ length: 3 }, (_, i) => `
:::card{title="卡片 ${i}"}
卡片正文。
:::

:::timeline
- 2024 年：一条
- 2025 年：一条
:::

:::steps
1. 第一步
2. 第二步
:::

:::compare
| 左 | 右 |
| --- | --- |
| a | b |
:::

:::quote
一句引用。
:::

:::callout{type="tip"}
一条提示。
:::

:::divider
:::

:::badge{text="标签"}
:::
`).join('\n')

describe('review_article · 层级（hierarchy）', () => {
  const theme = getPresetTheme('dark-code')!

  it('主题 h1/h2 是 em 时也能算出 px 比值（不再一律 null）', () => {
    // dark-code：body 15px、h1 1.5em、h2 1.25em —— 旧实现两个都是 null。
    const r = reviewArticle('正文一段。', theme, { presetThemes: [] })
    expect(r.hierarchy.h1Ratio).toBe(1.5)
    expect(r.hierarchy.h2Ratio).toBe(1.25)
  })

  it('主题 block 里写 {{fontSize}} token 引用也能解析', () => {
    // 预置主题的 p 大多写 `{{fontSize}}`：不展开就取不到正文字号基准。
    const r = reviewArticle('正文一段。', theme, { presetThemes: [] })
    expect(r.hierarchy.h1Ratio).not.toBeNull()
  })

  it('poster 层级取自 screen{title-size}，不靠 Markdown 标题标签', () => {
    // 32px / 15px ≈ 2.13 —— 海报的「大字」在这里，旧实现完全看不到。
    const r = reviewArticle(LAYOUT_ONLY, theme, { presetThemes: [] })
    expect(r.hierarchy.posterRatio).toBe(2.27)
    expect(hierarchyIssues(r)).toHaveLength(0)
  })

  it('版面大字不够大时照样告警（判据没被放松）', () => {
    const md = ':::screen{title="小标题" title-size="20px"}\n正文\n:::\n'
    const r = reviewArticle(md, theme, { presetThemes: [] })
    // 20/15 ≈ 1.33 < 2.0；h1 1.5 也不够 → 应当报层级
    expect(hierarchyIssues(r).length).toBeGreaterThan(0)
    expect(hierarchyIssues(r)[0]!.message).toContain('1.5')
  })

  it('有版面大字时不再拿 Markdown h2 的比值要求它 ≥1.5（海报的次级层级不靠 h2）', () => {
    const r = reviewArticle(LAYOUT_ONLY, theme, { presetThemes: [] })
    expect(r.hierarchy.h2Ratio).toBe(1.25) // 仍然如实报出来
    expect(hierarchyIssues(r)).toHaveLength(0) // 但不因此告警
  })

  it('没有版面大字的普通文章，h2 检查照旧生效', () => {
    // 只有正文、没有 title-size：h1 1.5 / h2 1.25 都不够
    const r = reviewArticle('# 标题\n\n正文一段。\n', theme, { presetThemes: [] })
    const msgs = hierarchyIssues(r).map((i) => i.message)
    expect(msgs.some((m) => m.includes('h2'))).toBe(true)
  })
})

describe('review_article · 组件堆砌（版式原语不算）', () => {
  const theme = getPresetTheme('dark-code')!

  it('只用版式原语搭版面 → 不报堆砌', () => {
    const r = reviewArticle(LAYOUT_ONLY, theme, { presetThemes: [] })
    expect(r.layoutTypeCount).toBeGreaterThanOrEqual(6)
    expect(densityIssues(r)).toHaveLength(0)
    expect(r.pass).toBe(true)
  })

  it('版式原语与内容组件分开计数：componentUsage 仍然给全量', () => {
    const md = LAYOUT_ONLY + '\n:::card{title="唯一的卡片"}\n正文\n:::\n'
    const r = reviewArticle(md, theme, { presetThemes: [] })
    expect(r.componentTypeCount).toBe(1) // 只有 card 是内容组件
    expect(r.layoutTypeCount).toBe(9) // 九种原语都在
    expect(r.componentUsage.map((c) => c.name)).toContain('screen') // 全量视图不丢
    expect(densityIssues(r)).toHaveLength(0)
  })

  it('真塞满内容组件仍然报堆砌（闸门没变瞎）', () => {
    const r = reviewArticle(DENSE_CONTENT, theme, { presetThemes: [] })
    expect(r.componentTypeCount).toBe(8)
    expect(densityIssues(r).length).toBe(2) // 类型 >6 + 密度 >4/千字
    expect(densityIssues(r).some((i) => i.message.includes('种内容组件'))).toBe(true)
    expect(densityIssues(r).some((i) => i.message.includes('密度'))).toBe(true)
  })

  it('内容组件多、但夹在版式原语里也一样要报（原语不冲抵内容组件）', () => {
    const r = reviewArticle(LAYOUT_ONLY + DENSE_CONTENT, theme, { presetThemes: [] })
    expect(densityIssues(r).length).toBe(2)
  })

  it('版式原语名单与 §35.3 的原语清单一致', () => {
    expect([...LAYOUT_PRIMITIVES].sort()).toEqual(
      ['bleed', 'col', 'fold', 'hero', 'hscroll', 'overlap', 'screen', 'split', 'vtext'].sort(),
    )
  })
})

describe('review_article · 真海报稿夹具（回归）', () => {
  const theme = getPresetTheme('dark-code')!

  it('pass=true，不再出现「组件堆砌」', () => {
    const r = reviewArticle(POSTER_FIXTURE, theme, { presetThemes: PRESET_THEMES })
    expect(r.pass).toBe(true)
    expect(densityIssues(r)).toHaveLength(0)
    expect(r.issues.some((i) => i.message.includes('堆砌'))).toBe(false)
  })

  it('层级看得见：h1/h2 算出比值，版面大字比值 ≥ 2.0', () => {
    const r = reviewArticle(POSTER_FIXTURE, theme, { presetThemes: PRESET_THEMES })
    expect(r.hierarchy.h1Ratio).toBe(1.5)
    expect(r.hierarchy.posterRatio).not.toBeNull()
    expect(r.hierarchy.posterRatio!).toBeGreaterThanOrEqual(2.0)
    expect(hierarchyIssues(r)).toHaveLength(0)
  })

  it('夹具里确实用了 ≥6 种版式原语（否则这条回归是空转）', () => {
    const r = reviewArticle(POSTER_FIXTURE, theme, { presetThemes: PRESET_THEMES })
    expect(r.layoutTypeCount).toBeGreaterThanOrEqual(6)
  })
})

describe('review_article · 主题字号单位', () => {
  /** 用一份最小主题验证 px / em / rem / % / pt 都能换算。 */
  const themeWith = (h1: string, h2: string): Theme => {
    const base = getPresetTheme('tech-minimal')!
    return {
      ...base,
      blocks: { ...base.blocks, h1: { 'font-size': h1 }, h2: { 'font-size': h2 } },
    }
  }

  it('px 照旧', () => {
    const r = reviewArticle('正文', themeWith('32px', '24px'), { presetThemes: [] })
    expect(r.hierarchy.h1Ratio).toBe(Number((32 / 15).toFixed(2)))
    expect(r.hierarchy.h2Ratio).toBe(Number((24 / 15).toFixed(2)))
  })

  it('em 按正文字号换算', () => {
    const r = reviewArticle('正文', themeWith('2.4em', '1.8em'), { presetThemes: [] })
    expect(r.hierarchy.h1Ratio).toBe(2.4)
    expect(r.hierarchy.h2Ratio).toBe(1.8)
  })

  it('rem 按 16px 根字号换算', () => {
    const r = reviewArticle('正文', themeWith('2rem', '1.5rem'), { presetThemes: [] })
    expect(r.hierarchy.h1Ratio).toBe(Number((32 / 15).toFixed(2)))
    expect(r.hierarchy.h2Ratio).toBe(1.6)
  })

  it('% 与 pt 也能换算', () => {
    const pct = reviewArticle('正文', themeWith('240%', '160%'), { presetThemes: [] })
    expect(pct.hierarchy.h1Ratio).toBe(2.4)
    const pt = reviewArticle('正文', themeWith('24pt', '18pt'), { presetThemes: [] })
    expect(pt.hierarchy.h1Ratio).toBe(Number((32 / 15).toFixed(2)))
  })

  it('解析不出来的写法保持 null（不猜）', () => {
    const r = reviewArticle('正文', themeWith('larger', '1.2ch'), { presetThemes: [] })
    expect(r.hierarchy.h1Ratio).toBeNull()
    expect(r.hierarchy.h2Ratio).toBeNull()
  })
})
