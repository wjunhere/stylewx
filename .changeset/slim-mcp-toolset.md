---
"@stylewx/mcp-server": patch
---

MCP 新增精简工具集：只暴露排版主流程的 14 个工具，覆盖品牌、主题/组件、渲染、评审与交接/发布主流程；保留原有参数校验、发布前检查与防误用描述，未暴露工具调用返回 `Tool ... not found` 而不会隐式回退。说明见 `apps/mcp-server/TOOLSET.md`。
