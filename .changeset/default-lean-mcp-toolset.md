---
"@stylewx/mcp-server": minor
---

MCP 默认工具集改为 lean 精简模式：`STYLEWX_MCP_TOOLSET` 未设置、`lean` 或旧别名 `slim` 均只暴露排版主流程的 14 个工具，`slim` 与 `lean` 完全等价；显式 `full` 仍提供完整 28 个工具，非法值在 stdio 与 HTTP 入口启动时立即报错。保留工具的参数 schema 校验、发布前检查与防误用描述不变，lean 工具定义不再引用隐藏工具；依赖 `generate_theme`、`analyze_article`、`brand_learn`、`brand_doctor`、`save_component` 等完整工具的既有配置请显式设置 `STYLEWX_MCP_TOOLSET=full`（迁移指引、校验说明与实测 token 见 `apps/mcp-server/TOOLSET.md`）。
