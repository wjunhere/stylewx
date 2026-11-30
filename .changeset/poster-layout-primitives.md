---
"@stylewx/components": minor
"@stylewx/core": patch
"@stylewx/theme": patch
"@stylewx/validator": patch
"@stylewx/publisher": patch
"@stylewx/preview": patch
"@stylewx/service": patch
"@stylewx/mcp-server": patch
"@stylewx/api": patch
---

新增版式原语 `:::bleed` / `:::screen` / `:::overlap` / `:::split` + `:::col`：铺满、叠压、色块屏、左右拼贴，
让 Markdown 排得出海报式版面而正文仍是真文本。已在真实公众号上实测负外边距 / `z-index` / flex 权重 /
`min-height` / 渐变底会被草稿 API 完整保留（`position` 依旧被过滤），因此实现不依赖绝对定位。
另新增 `:::hscroll` 横向画廊：`overflow-x` + 超宽 track + `inline-block` 子项定宽，纯 CSS 可横滑（需写 `scroll` 才开，否则退化为纵向图片流）。
轨道带 `max-width:N% !important` —— 读者端给 section 压的 `max-width:100%` 会把超宽宽度夹回去，
第一版（flex 轨道、无 max-width）真机就是不滑；同时 core 改为保留内联 `!important`（默认会被无声抹掉）。
同时修掉 `:::image` / `:::gallery` / `:::image-card` 在「主题给图片加描边」时宽出正文 6px 的问题（补 `box-sizing:border-box`）。

另：一屏高度 `fill`（`min-height:100vh` + `100dvh`）与 `aspect`（用比例算高度，Android 真机已验）；
`edge` 新增 `"screen"`（目标屏幕边 = 主题页边距 + 读者端 chrome），并加 `MAX_SAFE_BLEED` 上限，超出时 clamp 并报诊断；
`screen` 新增 `skew` / `rotate`（Android 已验生效且不被裁）；新增 `:::vtext` 竖排文字组件
（`writing-mode: vertical-rl`，Android 已验可用，已做成组件）；
`overlap` 的 `transform` 改为在 `pull` 生效时就输出（否则会被上一屏的图片盖住）。
iOS 均未验，两端差异未知，结论按平台分开写进 `docs/design/poster-layout.md §35.11–§35.13`。
