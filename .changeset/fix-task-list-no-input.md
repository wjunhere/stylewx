---
"@stylewx/core": patch
---

GFM 任务列表不再输出微信会过滤的 `<input type="checkbox">`，改为带 `data-swx-task` 状态的内联 `<span>` 标记（勾选带 ✓、未勾选留空框，保留文字与嵌套，普通列表不受影响）；任务列表样刊不再触发禁用标签校验错误。
