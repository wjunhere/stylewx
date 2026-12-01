---
"@stylewx/validator": patch
"@stylewx/service": patch
---

修两处闸门误报（真文章海报排版实测暴露的）

一次真文章的海报式排版（版式原语 `:::screen` / `:::bleed` / `:::overlap` …）上，两个闸门都给出了
错误判断。两处都是**判据对准的对象错了**，不是阈值太严 —— 所以修法是把判据指向正确对象。

**validator：合法文章被判 `pass=false`。** 唯一一条 error 是 `typography-line-height`
（「正文行高仅 0」），来源是版式原语给「只包一张图的 `<p>`」清零行高（去掉图片基线下方的缝）。
那几段里一个字都没有，行高对空盒子没有意义。现在排版基线只判**渲染后有文本**的段落：
判据是渲染后的文本内容，不是「有没有子元素」—— `<p><img><span></span></p>` 有子元素但没有字，
按子元素判会漏。含文字的段落照旧报，闸门没有放松。

**service：`review_article` 对海报版式是盲的。**

- *层级看不见*：`hierarchy` 只读 `h1`/`h2` 的 px 字号，而主题模板的 h1 是 `1.5em`，
  66 套预置主题里 62 套因此输出 `null`。现在 `em`/`rem`/`%`/`pt` 都按主题正文字号换算成 px，
  并把 `:::screen{title-size}` / `:::vtext{size}` 这类**版面大字**纳入层级判断（新增 `posterRatio`）——
  海报的层级在版面里，不在 Markdown 标题标签上。有版面大字时不再拿 Markdown `h2` 的比值要求它 ≥1.5。
- *把设计判成堆砌*：原来 `:::name` 一律计数，可版式原语是在**搭版面**（清单就要求至少 6 种）。
  现在 `bleed`/`screen`/`overlap`/`split`/`col`/`hscroll`/`vtext`/`fold`/`hero` 与内容组件分开计数，
  堆砌只算内容组件（`componentTypeCount` / `componentsPerKiloChar`），原语单独给
  `layoutUsage` / `layoutTypeCount`。`componentUsage` 仍给全量视图。

顺带修了一个统计错误：组件统计原来用正则扫 Markdown 源码，代码块里的 `:::` 会被算成组件。
现在用 `parseComponents()` 的 AST。

反向守卫：测试里另有一篇「真的塞满 8 种内容组件」的稿子，必须照旧报两条堆砌。
