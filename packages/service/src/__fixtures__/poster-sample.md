# 海报式排版的最小样本（闸门回归夹具）

这份稿子是一次真文章海报排版（`docs/design/poster-layout.md §35`）的**结构复刻**：
同一种版式原语、同一量级的 `title-size`、同样的内容组件比例。文字是重写的占位内容 ——
真文章是私人产物，不进仓库（`AGENTS.md` 铁律⑫）。

它存在的理由：两处闸门在这类稿子上都误报过，而误报只在「**版式原语搭出来的版面**」上出现，
用普通 Markdown 写的测试永远复现不出来。

- `validator`：`flushImages()` 给「只包一张图的 `<p>`」清零行高（去掉图片基线下方的缝，§35.5 ②），
  被排版基线判成「正文行高仅 0」→ 整篇 `pass=false`。
- `review_article`：`hierarchy` 只认 `px` 字号（默认主题模板的 h1 是 `1.5em`），
  且把**版式原语**与**内容组件**一起算「组件堆砌」。

**不要为了让这份夹具通过而放宽判据。** 它的期望是「合法版面应当通过」；
闸门不能变瞎这件事由另一组用例守着（见 `brand-review.test.ts` 的「塞满内容组件仍报堆砌」）。

::::hero{image="https://mmbiz.qpic.cn/poster/cover.png" edge="screen" gap="0" aspect="47/20" align="end" scrim="0.22" pad="0"}

:::screen{bg="#0b0f16" pad="20px 26px 14px" gap="0" edge="false"}
**占位字幕带：一行压在图的下沿**
:::

::::

:::screen{edge="screen" gap="0" bg="#0b0f16" fill="screen" valign="center" pad="56px 26px" eyebrow="一 · 痛点" title="占位大标题压满一屏" title-size="32px" subtitle="副标题写在这里"}

- 第一条痛点，一行一句
- 第二条痛点，一行一句
- 第三条痛点，一行一句

:::

::::screen{edge="screen" gap="0" bg="#0b0f16" pad="42px 0" valign="center"}

::::split{gap="10px" align="center"}

:::col{span="2" pad="0 0 0 26px"}
:::vtext{size="26px" height="300px" weight="800" tracking="8px" fg="#4d7fe8"}
既能整篇一步到位
:::
:::

:::col{span="8" pad="0 26px 0 4px"}
:::screen{bg="#4d7fe8" fg="#08111f" skew="-4" pad="26px 24px" gap="0" radius="2px"}
**也能拆成小原语分步迭代**

正文一段，说明这个色块里的字是怎么被 recolor 的。
:::
:::

::::

::::

:::screen{edge="screen" gap="0" bg="#121a26" pad="52px 26px 44px" eyebrow="三 · 截屏" title="横向画廊一屏" title-size="34px" subtitle="左右滑动查看"}

:::hscroll{scroll="true" item="66" space="12" radius="4px" edge="26" hint="← 左右滑动查看" hint-color="#8b93a1"}
![占位图一](https://mmbiz.qpic.cn/poster/01.png)
![占位图二](https://mmbiz.qpic.cn/poster/02.png)
![占位图三](https://mmbiz.qpic.cn/poster/03.png)
:::

:::

::::split{gap="0" align="stretch" edge="screen"}

:::col{span="6" bg="#0d131c" valign="center"}
![占位图四](https://mmbiz.qpic.cn/poster/04.png)
:::

:::col{span="6" bg="#f1efe8" fg="#14181f" pad="30px 22px" valign="center"}
**右半纸白短文案**

两行说明，一行一句。
:::

::::

:::screen{edge="screen" gap="0" bg="#0b0f16" pad="56px 26px" eyebrow="五 · 成品" title="折叠框一屏" title-size="30px" subtitle="框内可上滑"}

:::fold{height="420px" hint="↑ 框内向上滑动" hint-color="#8b93a1" bg="#0b0f16" fade-color="#0b0f16"}
![占位长图](https://mmbiz.qpic.cn/poster/05.png)
:::

:::

::::screen{edge="screen" gap="0" bg="#0b0f16" pad="0"}

:::bleed{edge="false" gap="0"}
![占位全幅图](https://mmbiz.qpic.cn/poster/06.png)
:::

:::overlap{pull="56" bg="#f1efe8" fg="#14181f" pad="30px 26px" gap="0"}
**压在全幅图上的纸白文案块。** 一行说明，用来验叠压层级。
:::

::::

:::screen{edge="screen" gap="0" bg="#4d7fe8" fg="#08111f" fill="screen" valign="center" pad="56px 26px" eyebrow="七 · 上手" title="收尾一屏" title-size="36px" subtitle="占位副标题"}

```bash
npx -y @stylewx/mcp-server
```

收尾正文一段。

:::
