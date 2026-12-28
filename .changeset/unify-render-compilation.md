---
"@stylewx/core": minor
"@stylewx/service": patch
---

新增统一的渲染编译入口：`compileMarkdown` 每次只解析一次组件树，并复用同一轮的主题校验、组件树与诊断；`renderPreview` 与 `renderFragment` 共享同一份编译结果，片段渲染不再二次解析 Markdown，公开 API 与输出保持兼容。
