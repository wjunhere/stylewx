---
"@stylewx/components": patch
---

内置组件改为声明式注册：每个组件在实现文件里只写一份 `defineComponent` 定义（渲染器、目录元数据、参数表、别名、样式槽位、正文往返与尾随标题解析策略），`registry.ts` 统一校验并派生 `COMPONENT_DEFINITIONS` / 既有导出。目录、别名、解析、渲染与槽位不再各维护一份名单；`COMPONENT_SLOTS` 同时为全部旧语法别名补齐了规范组件的槽位。既有公开 API、别名、自定义参数与目录示例渲染结果保持不变（新增真实生产入口 `renderMarkdownToHtml` 对 6dce419 的 35 个目录示例与 8 个旧别名渲染基线逐字比对，别名替换命中另有断言）。
