/**
 * 兼容性样刊的输入用例定义。
 *
 * 35 个组件样刊直接来自 @stylewx/components 的真实目录（previewPrefix + example），
 * 不手抄示例。边缘用例在这里显式定义，保证编号稳定、内容可复现。
 */
import { COMPONENT_CATALOG } from '@stylewx/components'

function svgAsset(width, height, bg, fg, label) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" fill="${bg}"/>` +
    `<rect x="0" y="${height - 12}" width="${width}" height="12" fill="${fg}"/>` +
    `<circle cx="${Math.round(width * 0.22)}" cy="${Math.round(height * 0.42)}" r="${Math.round(height * 0.16)}" fill="${fg}" opacity="0.55"/>` +
    `<text x="${Math.round(width * 0.56)}" y="${Math.round(height * 0.5)}" text-anchor="middle" font-family="sans-serif" font-size="34" fill="${fg}">${label}</text>` +
    `</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

function longTextMarkdown() {
  const lines = ['# 长文本兼容性样刊', '', ':::toc{title="长文目录" max-level="2"}', ':::', '']
  const paragraphs = 520
  for (let i = 1; i <= paragraphs; i += 1) {
    if (i === 1 || i % 50 === 1) {
      lines.push(`## 第 ${i} 组段落`, '')
    }
    if (i % 10 === 1) {
      lines.push(`### 小节 ${i}`, '')
    }
    const body =
      `第 ${i} 段用于验证长文本排版：在有限栏宽里持续换行时，字号、行距、段间距与中文标点压缩都应保持一致。` +
      '排版的目标不是装饰文字，而是让层级清楚、节奏稳定、读者能在长文里快速定位重点信息。' +
      '这一段包含**加粗**、*斜体*、`行内代码`与普通文本，确保长文里混合行内标记也不破坏换行。'
    lines.push(body, '')
  }
  return lines.join('\n')
}

function longTokenMarkdown() {
  const longIdentifier = `${'very-long-identifier-'.repeat(8)}end`
  const longAscii = 'A'.repeat(240)
  const longLinkPath = `https://example.com/${'segment-'.repeat(20)}end`
  return [
    '# 超长不可断行标记与长标题测试',
    '',
    `这一行包含一个超长英文标识符：\`${longIdentifier}\``,
    '',
    longAscii,
    '',
    `超长链接文本：${longLinkPath}`,
    '',
    `:::badge{text="${'超长徽章文字'.repeat(10)}" tone="primary"}`,
    ':::',
    '',
    `:::card{title="${'超长标题'.repeat(12)}" footer="${'尾注'.repeat(20)}"}`,
    `超长正文与窄屏换行测试：${'中文长句用于验证自动换行'.repeat(20)}`,
    ':::',
    '',
    ':::end-card{title="长标记结尾"}',
    '结尾正文同样包含超长中文句子用于检查卡片内部换行。',
    ':::',
    '',
  ].join('\n')
}

function markdownMixMarkdown() {
  return [
    '# Markdown 混合内容样刊',
    '',
    '本页覆盖标题、表格、引用、任务列表、代码围栏与组件混排；代码围栏里的 `:::` 不得被解析为组件。',
    '',
    '## 表格与列表',
    '',
    '| 项目 | 状态 | 说明 |',
    '| --- | --- | --- |',
    '| 表格 | 可用 | 支持 **加粗** 与 `code` |',
    '| 列表 | 可用 | 支持任务项与嵌套 |',
    '',
    '- [x] 已完成项',
    '- [ ] 未完成项',
    '  - 嵌套项',
    '',
    '> 引用段落包含[普通链接](https://example.com/readme)与~~删除线~~。',
    '',
    '```ts',
    "const directive = ':::card{title=\"不该被解析\"}'",
    '```',
    '',
    ':::divider{style="dot" tone="primary"}',
    ':::',
    '',
    ':::section-title{index="03" title="混合排版" subtitle="MARKDOWN MIX" align="left"}',
    ':::',
    '',
    ':::warning 尾随标题写法',
    '旧式 `:::warning` 应渲染为 callout，并保留标题。',
    ':::',
    '',
    ':::quote{author="匿名读者" source="兼容性样刊"}',
    '表格、任务列表、代码围栏与富组件可以出现在同一篇文档里。',
    ':::',
    '',
    ':::end-card{title="样刊结束" footer="markdown-mix"}',
    '感谢阅读。',
    ':::',
    '',
  ].join('\n')
}

function complexLayoutMarkdown() {
  const a = svgAsset(600, 400, '#dbeafe', '#1d4ed8', 'LAYOUT A')
  const b = svgAsset(600, 400, '#dcfce7', '#15803d', 'LAYOUT B')
  const c = svgAsset(600, 400, '#fee2e2', '#b91c1c', 'LAYOUT C')
  const d = svgAsset(600, 400, '#fef9c3', '#a16207', 'LAYOUT D')
  const e = svgAsset(600, 400, '#ede9fe', '#6d28d9', 'LAYOUT E')
  return `::::canvas{tone="paper" padding="16px"}

:::hero{image="${a}" height="320px" align="end" scrim="0.45"}
### 复杂版面样刊

hero 压图 + screen 色块 + split 拼贴 + overlap 叠压 + hscroll 横滑 + fold 折叠 + vtext 竖排。
:::

:::screen{tone="dark" eyebrow="CHAPTER 01" title="色块屏与拼贴" subtitle="screen > split > col > card / callout" text-pad="14px"}
::::split{gap="10px" align="stretch"}
:::col{span="6" bg="#f4f6f8" pad="10px"}
:::card{title="左列卡片" icon="📌" variant="soft"}
左列正文含 **加粗** 与 \`inline-code\`。
:::
:::
:::col{span="4" bg="#eef6ff" pad="10px"}
:::callout{type="tip" title="右列提示"}
右列提示正文，用于验证嵌套组件样式继承。
:::
:::
::::
:::

:::overlap{pull="auto" bg="#ffffff" pad="12px"}
::::bleed{edge}
![叠压图片](${b})
::::
:::

:::hscroll{scroll="true" item="70" hint="左右滑动查看更多" aspect="4/3"}
![横滑一](${c})
![横滑二](${d})
![横滑三](${e})
:::

::::split{gap="8px" align="stretch"}
:::col{span="7" bg="#faf3f1" pad="10px"}
::::fold{height="150px" hint="上滑展开"}
### 折叠名单

- 导演｜甲
- 编剧｜乙
- 摄影｜丙
- 美术｜丁
- 剪辑｜戊
- 声音｜己
::::
:::
:::col{span="5" bg="#f7f8fa" pad="10px"}
:::vtext{size="24px" height="220px" align="center" tone="primary"}
竖排标题
:::
:::
::::

:::pulse{text="复杂布局样刊 · 兼容性回归" tone="primary"}
:::

::::
`
}

function nestedComponentsMarkdown() {
  return `::::canvas{tone="paper" padding="14px"}

:::background{tone="primary" variant="soft" padding="14px"}
::::split{dir="column" gap="10px"}
:::col{span="1" pad="8px"}
:::card{title="嵌套一级" style="border-radius:14px"}
:::callout{type="info" title="嵌套二级"}
::::quote{author="站内读者"}
:::divider{style="line" tone="primary"}
:::
嵌套引用正文，验证四层组件结构仍能通过静态校验。
::::
:::
:::
:::
::::
:::

:::end-card{title="嵌套样刊结束" footer="nested-components"}
如果这篇对你有帮助，欢迎转发。
:::

::::
`
}

function externalAssetsMarkdown() {
  return [
    '# 外部资源未加载示例',
    '',
    '本页刻意保留仓库组件目录里的外链图片地址，用来验证静态层不会把未加载的外部资源算作通过。',
    '',
    ':::image{src="https://example.com/compat-external-a.jpg" caption="外链图片 A"}',
    ':::',
    '',
    ':::hero{image="https://example.com/compat-external-b.jpg" height="240px" align="end"}',
    '### 外链背景图',
    '',
    '静态层只检查引用与样式，不发起网络请求。',
    ':::',
    '',
    ':::gallery{cols="2"}',
    '![外链一](https://example.com/compat-external-c.jpg)',
    '![外链二](https://example.com/compat-external-d.jpg)',
    ':::',
    '',
  ].join('\n')
}

export const EDGE_CASES = [
  {
    id: 'edge-complex-layout',
    component: 'complex-layout',
    title: '边界例 · 复杂版面（嵌套与版式原语）',
    markdown: complexLayoutMarkdown(),
  },
  {
    id: 'edge-nested-components',
    component: 'nested-components',
    title: '边界例 · 多层嵌套组件',
    markdown: nestedComponentsMarkdown(),
  },
  {
    id: 'edge-long-text',
    component: 'long-text',
    title: '边界例 · 超长文本（触发字数软上限）',
    markdown: longTextMarkdown(),
  },
  {
    id: 'edge-long-token',
    component: 'long-token',
    title: '边界例 · 超长不可断行标记与标题',
    markdown: longTokenMarkdown(),
  },
  {
    id: 'edge-markdown-mix',
    component: 'markdown-mix',
    title: '边界例 · Markdown 混合内容与组件混排',
    markdown: markdownMixMarkdown(),
  },
  {
    id: 'edge-external-assets',
    component: 'external-assets',
    title: '边界例 · 外部资源未加载',
    markdown: externalAssetsMarkdown(),
  },
]

export function buildCaseDefs() {
  const componentCases = COMPONENT_CATALOG.map((spec) => ({
    id: `component-${spec.name}`,
    component: spec.name,
    title: `组件样刊 · ${spec.name}：${spec.summary}`,
    markdown: (spec.previewPrefix ?? '') + spec.example,
  }))
  return [...componentCases, ...EDGE_CASES]
}
