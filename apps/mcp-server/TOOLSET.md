# MCP 工具集模式（`STYLEWX_MCP_TOOLSET`）

`@stylewx/mcp-server` 默认暴露排版主流程需要的 **14 个 lean 工具**，降低 `listTools` 占用给 Agent 的上下文。
需要完整能力时显式设置 `STYLEWX_MCP_TOOLSET=full`，暴露完整 28 个工具。

## 取值与校验

| 取值 | 行为 |
| --- | --- |
| 未设置 / `lean` / `slim`（旧别名，与 `lean` 完全等价） | 暴露下文列出的 14 个工具（默认） |
| `full` | 暴露完整 28 个工具，保留旧契约 |
| 其他值（含空串、大小写不符、前后空格） | 启动时立即抛出错误，不做静默回退 |

环境变量在每次创建 MCP Server 时读取；stdio 与 Streamable HTTP 入口启动时都会先校验，非法值直接退出。
该变量只影响 MCP 工具注册；REST API、本地 Web 编辑器与 CLI 不受影响，仍使用完整 service 能力。

### 从旧默认迁移

- 此前默认完整 28 工具，依赖 `generate_theme`、`analyze_article`、`brand_learn`、`brand_doctor`、
  `save_component` 等完整工具集的客户端，升级后在配置里显式加 `STYLEWX_MCP_TOOLSET=full`。
- 原先设置 `STYLEWX_MCP_TOOLSET=slim` 的配置继续有效，行为与 `lean` 完全一致；可改名为 `lean`，但非必须。
- 未配置该变量的新客户端默认只拿到 14 个主流程工具；需要完整工具时再切 `full`。

## lean 默认保留的工具

| 分组 | 工具 | 保留理由 |
| --- | --- | --- |
| 品牌 | `brand_list` | 排版前确认是否已有品牌档案 |
| 品牌 | `brand_apply` | 加载品牌主题、品牌宪法与品牌组件 |
| 品牌 | `brand_interview` | 没有品牌档案时获取访谈问卷 |
| 品牌 | `brand_save` | 固化品牌档案、主题与品牌组件 |
| 主题与组件 | `list_themes` | 查看预置与已保存主题（含 tokens / blocks） |
| 主题与组件 | `tweak_theme` | 确定性微调主题，不调用 LLM |
| 主题与组件 | `save_theme` | 把 Agent 设计的主题 JSON 过校验并落盘 |
| 主题与组件 | `list_components` | 查询富组件语法、参数与可覆盖部位 |
| 排版与校验 | `render_fragment` | 写完一节立即渲染，默认不返回 HTML 以节省上下文 |
| 排版与校验 | `render_preview` | 整篇渲染、截图与校验报告 |
| 排版与校验 | `validate_article` | 按微信兼容规则校验 HTML |
| 排版与校验 | `review_article` | 发布前层级、组件密度与主题独特性评审 |
| 交付与发布 | `save_article` | 落盘 Markdown 并返回编辑器交接地址 |
| 交付与发布 | `publish_draft` | 发布到公众号草稿箱（只发草稿，不群发） |

lean 不包含以下工具，需要这些能力时请显式设置 `STYLEWX_MCP_TOOLSET=full`：

- `generate_theme`：无 Agent 场景的 LLM 生成回退；Agent 主路径直接设计主题 JSON。
- `analyze_article`：关键词启发式分析，不是排版链路必需步骤。
- `list_saved_themes` / `export_theme`：`list_themes` 已合并预置与已保存主题；主题对象可直接由 `tweak_theme` / `brand_apply` 取得。
- `brand_learn` / `brand_doctor` / `brand_export` / `brand_validate` / `brand_import` / `brand_attach_assets` / `brand_delete`：品牌迭代、体检与打包分发运维，不属于单篇文章排版主流程；`brand_delete` 带破坏性。
- `save_component` / `delete_component`：自定义组件管理；品牌组件已可在 `brand_save` 的 `components` 中提交。
- `upload_video`：API 上传的视频只适合自定义菜单与自动回复，不能用于图文正文，放进精简集容易被误用。

## 保留的校验与防误用

- 工具参数 schema 不变，MCP 调用仍由 zod 与 SDK 做参数校验。
- `brand_save` 仍强制要求 `rationale` 与主题 Schema / 微信白名单校验。
- `save_theme`、`tweak_theme` 仍对主题执行 Schema 与微信白名单校验。
- `render_preview`、`render_fragment`、`validate_article`、`review_article`、`publish_draft` 保留渲染诊断、微信兼容校验、发布前评审与正文检查。
- `save_article` 保留路径范围限制、`%file` 字面量占位检测与内容缩水护栏。
- `publish_draft` 缺少微信凭据时返回明确错误，不静默失败。
- lean（含未设置 / `slim` 别名）在工具定义处按模式选择描述文案（含参数描述），保留工具不引用 `generate_theme`；`full` 模式工具描述保持原样。
- lean 模式把 `invalid_theme` 错误提示统一改为只推荐 `list_themes` / `tweak_theme`，不推荐未注册的 `generate_theme`。
- 调用 lean 未暴露的工具时，MCP 返回 `Tool ... not found` 错误，不会隐式回退到完整工具集。
- 非法环境变量值在启动时直接抛错，stdio 与 HTTP 入口一致。

## 精简收益（2026-12-28 实测）

测量方法：构建真实产物 `apps/mcp-server/dist/index.js`，通过真实 stdio MCP Client 对
未设置 / `lean` / `slim` / `full` 逐项调用 `listTools()`；对返回结果整体 JSON 用 `tiktoken` 计数
（`separators=(',', ':')`，`ensure_ascii=False`）。未设置 / `lean` / `slim` 三组定义与计数完全一致。

| 模式 | 工具数 | `listTools` JSON 字符数 | `cl100k_base` tokens | `o200k_base` tokens |
| --- | --- | --- | --- | --- |
| 默认 / `lean` / `slim` 别名 | 14 | 11308 | 4868 | 4171 |
| `full` | 28 | 19763 | 8635 | 7387 |

`cl100k_base` 下从 8635 降到 4868，减少 3767 tokens（43.6%）；`o200k_base` 下从 7387 降到 4171，减少 3216 tokens（43.5%）。不同的模型 tokenizer 会得到不同绝对值，但工具描述与 schema 的裁剪比例接近。
