---
"@stylewx/mcp-server": patch
---

MCP 新增可选精简工具集：设置 `STYLEWX_MCP_TOOLSET=slim` 后只暴露排版主流程的 14 个工具，默认保持完整 28 工具兼容。精简模式保留原有参数校验、发布前检查与防误用提示，说明见 `apps/mcp-server/TOOLSET.md`。
