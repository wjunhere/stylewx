# @stylewx/mcp-server

**stylewx 的入口包**：一个 MCP Server，把微信公众号排版能力交给 AI Agent
（Kimi Code / Claude Code / Cursor / Pi / Codex 等）。

默认内置 **14 个精简工具**（`lean`，降低上下文占用）；显式设置 `STYLEWX_MCP_TOOLSET=full`
可启用完整 **28 个工具**。支持 **stdio** 与 **Streamable HTTP** 两种传输；HTTP 模式下还附带一个
**本地 Web 编辑器**，用于人工排版、主题调试与最后收尾。

## 接入 MCP

stdio（推荐，Agent 里配置这个）：

```json
{
  "mcpServers": {
    "stylewx": {
      "command": "npx",
      "args": ["-y", "@stylewx/mcp-server"]
    }
  }
}
```

HTTP 模式：

```bash
npx @stylewx/mcp-server --transport http --port 3777
# MCP 端点在 http://localhost:3777/mcp
```

工具集默认值与迁移：未设置 `STYLEWX_MCP_TOOLSET`、设为 `lean` 或旧别名 `slim` 时都只暴露 14 个主流程工具；
需要旧版完整 28 工具（`generate_theme`、`brand_doctor`、`save_component` 等）时在启动环境里显式设置
`STYLEWX_MCP_TOOLSET=full`。`slim` 与 `lean` 完全等价，可继续使用；其他值（含空串/大小写不符）启动即报错，
不会静默回退。详见 [TOOLSET.md](./TOOLSET.md)。该变量只影响 MCP，REST API / 编辑器 / CLI 不受影响。

## 本地 Web 编辑器

```bash
npx @stylewx/mcp-server --transport http --port 3777
# 打开 http://localhost:3777/editor
```

编辑器能力：Markdown 编辑与富文本工具栏、24 个内置富组件插入、
**组件库预览页**（内置 + 自定义组件，按当前主题实时渲染）、
**主题预览页**（用统一示例文章对比所有主题的排版与调色板，一键应用）、
390px 实时预览、左右栏同步滚动、导入 HTML（带组件标记时精确还原 `:::` 指令）、
导入/导出 Markdown、一键发布草稿箱、历史记录与图床设置。

> 注意：Agent 里配的 `stylewx` 走 stdio（没有界面）。要用编辑器需**另起**一个 HTTP 实例，
> 两者可以共存。

## 工具（默认 lean 14 个 / full 28 个）

以下未标「仅 full」的工具在默认 `lean` 下全部可用：

**排版与发布**

| 工具 | 说明 |
| --- | --- |
| `render_preview` | Markdown + 主题 → 微信可用 HTML（可选截图） |
| `render_fragment` | 只渲染片段，默认不回整页 HTML（省 token） |
| `validate_article` | 按微信约束校验 HTML |
| `review_article` | 发布前评审：层级比 / 组件堆砌 / 主题独特性 |
| `publish_draft` | 发布到公众号草稿箱（只发草稿，不群发） |
| `save_article` | Markdown 落盘并返回编辑器 URL（人机交接） |

**主题与组件**

| 工具 | 说明 |
| --- | --- |
| `list_themes` | 预置 + 已保存主题清单 |
| `tweak_theme` | 确定性改主题，秒回、不烧 LLM |
| `save_theme` | 保存主题到本地主题库（过校验） |
| `list_components` | 组件目录（props、语义槽位、示例） |

**品牌**

| 工具 | 说明 |
| --- | --- |
| `brand_list` | 列出品牌档案 |
| `brand_interview` | 返回品牌访谈问卷 |
| `brand_save` | 固化品牌档案、主题与品牌组件 |
| `brand_apply` | 加载品牌主题、品牌宪法与专属组件 |

**仅 `full` 模式可用（14 个）**

- 主题：`list_saved_themes`、`generate_theme`、`export_theme`
- 组件与文章：`analyze_article`、`save_component`、`delete_component`
- 品牌运维：`brand_learn`、`brand_doctor`、`brand_export`、`brand_validate`、`brand_import`、`brand_attach_assets`、`brand_delete`
- 发布：`upload_video`（API 上传的视频不能用于图文正文，仅适合菜单/自动回复）

## 环境变量

| 变量 | 用途 |
| --- | --- |
| `STYLEWX_MCP_TOOLSET` | MCP 工具集：未设置 / `lean` / `slim` 别名 = 14 工具（默认）；`full` = 28 工具；非法值启动即报错 |
| `WECHAT_APP_ID` / `WECHAT_APP_SECRET` | 发布草稿箱（不配则只能渲染与预览） |
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | AI 生成主题（`generate_theme`，仅 full）、编辑器 AI 优化 |
| `WECHAT_API_BASE` | 可选，微信接口地址（走代理或自建网关时用） |
| `STYLEWX_ARTICLES_DIR` | 文章读写根目录（默认当前工作目录；`stylewx-editor.bat` 会设为 `<repo>/articles`） |
| `STYLEWX_COMPONENTS_PATH` | 自定义组件库路径（默认 `~/.stylewx/components.json`） |
| `STYLEWX_THEMES_PATH` | 自定义主题库路径（默认 `~/.stylewx/themes.json`） |
| `STYLEWX_EDITOR_URL` | 自定义编辑器地址（`save_article` 交接链接用） |

凭据一律从环境变量注入，不会写进代码或配置文件。文章读写被限制在
`STYLEWX_ARTICLES_DIR` 内，防目录穿越。

> 启动器 `stylewx-editor.bat` 会把 `STYLEWX_WORKSPACE` 默认设为与仓库同级的
> `../stylewx-workspace`，文章就放那里的 `articles/`（外部已定义的值优先）。
> **文章、品牌图源、`.env` 都不进仓库** —— 见 docs/design/repo-hygiene.md §34。

---

属于 **[stylewx](https://github.com/wjunhere/stylewx)** —— 把 Markdown 排成微信公众号文章的工具链。MIT License.
