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
同时修掉 `:::image` / `:::gallery` / `:::image-card` 在「主题给图片加描边」时宽出正文 6px 的问题（补 `box-sizing:border-box`）。
