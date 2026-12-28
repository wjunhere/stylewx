# stylewx

<p align="center">
  <picture>
    <source media="(max-width: 700px)" srcset="./docs/assets/banner-640x200.png">
    <img src="./docs/assets/banner-1280x420.png" alt="stylewx：排版内核，可校验。默认14个精简MCP工具（full模式28个）+REST接口" width="100%">
  </picture>
</p>

<p align="left">
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-green.svg"></a>
  <a href="https://github.com/wjunhere/stylewx/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/wjunhere/stylewx/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/@stylewx/mcp-server"><img alt="npm" src="https://img.shields.io/npm/v/@stylewx/mcp-server"></a>
  <img alt="Node" src="https://img.shields.io/badge/Node-%E2%89%A520-3C873A">
  <img alt="pnpm" src="https://img.shields.io/badge/pnpm-%E2%89%A510-F69220">
  <img alt="MCP tools" src="https://img.shields.io/badge/MCP_%E5%B7%A5%E5%85%B7-14-114cbf">
  <img alt="themes" src="https://img.shields.io/badge/%E4%B8%BB%E9%A2%98-36-114cbf">
</p>

stylewx把Markdown排成可发布的微信公众号文章。它提供MCP服务器、REST接口和本地Web编辑器，三者共用同一套排版内核：既可以让Agent一次完成整篇排版，也可以按主题、富组件、逐段渲染与校验分步迭代。本项目只负责排版和草稿发布，不负责正文写作。

<p align="center">
  <img src="./docs/assets/editor-preview.png" alt="stylewx本地Web编辑器：左侧Markdown与富组件插入，右侧390px实时预览" width="100%">
</p>

## 功能

- 默认提供lean精简工具集，需要完整能力时可切换full模式；工具清单与切换方法见下文工具集章节。
- 内置36套预置主题，支持保存自定义主题与微调；提供图片、卡片、时间线、对比、目录、封面、海报原语等富组件，正文用Markdown继续写作。
- 品牌档案把定位、色板论证、语气、禁忌、专属组件与迭代记录固化下来，后续文章复用同一套品牌表达。
- 渲染前与发布前有确定性校验和评审，输出全内联样式HTML，按微信CSS白名单约束动态效果。
- 发布只写入公众号草稿箱，不提供群发；微信与LLM凭据只从环境变量读取。

## 安装与最小配置

运行MCP服务器只需要Node.js≥20；从源码构建另需pnpm≥10。发布草稿需要公众号AppID和AppSecret；LLM凭据仅在full模式的generate_theme和编辑器AI优化时需要；render_preview截图需要Chromium。

把下面的最小配置加入你的MCP客户端即可运行，默认不需要任何环境变量：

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

默认lean工具集自包含本改动的版本起生效；npm上尚未包含该改动的旧版本不保证支持该默认值或工具集切换。

Windows的CMD使用下面的命令字段：

```text
command = "cmd"
args = ["/c", "npx", "-y", "@stylewx/mcp-server"]
```

配置文件位置：Claude Desktop用claude_desktop_config.json，Cursor用项目根.cursor/mcp.json，Pi用~/.pi/agent/mcp.json，Codex用~/.codex/config.toml，Kimi Code用~/.kimi目录下的mcp.json。完整示例见[examples/mcp.json](./examples/mcp.json)与[examples/mcp-http.json](./examples/mcp-http.json)。

下面安装Chromium的命令仅适用于源码工作区；通过npx使用时请另行准备Playwright Chromium：

```bash
pnpm --filter @stylewx/preview exec playwright install chromium
```

## 首次排版示例

接入后可以直接调用render_fragment做一次不需要凭据、不生成截图的排版请求；tech-minimal是预置主题，主题可用list_themes查看，组件参数可用list_components查询。

```json
{
  "name": "render_fragment",
  "arguments": {
    "markdown": ":::card{title=\"核心结论\"}\n正文\n:::",
    "theme": "tech-minimal",
    "includeScreenshot": false
  }
}
```

这是MCP工具调用的name与arguments，任何已接入的客户端都可直接发送；需要落盘交接时再用save_article，发布见下文可选章节。完整组件示例见[component-showcase.md](./examples/component-showcase.md)与[poster-layout.md](./examples/poster-layout.md)。

## 工具集：默认lean、兼容slim、显式full

| STYLEWX_MCP_TOOLSET | 暴露工具 | 说明 |
| --- | --- | --- |
| 未设置、lean或slim | 14个lean工具 | 默认行为；slim是旧别名，与lean完全等价 |
| full | 完整28个工具 | 显式启用全部工具 |
| 其他值 | 启动即报错 | 不做静默回退 |

默认lean覆盖品牌识别、主题与组件选择、片段与整篇渲染、校验、评审、保存和发布主流程；generate_theme、analyze_article、brand_learn、brand_doctor、save_component、upload_video等只在full模式提供。依赖完整28工具的旧客户端请在MCP配置的env中设置STYLEWX_MCP_TOOLSET为full；已在用slim的配置继续有效。该变量只影响MCP工具注册，REST接口、本地编辑器和CLI不受影响；工具清单、校验说明、迁移步骤与token对比见[TOOLSET](./apps/mcp-server/TOOLSET.md)。

```json
{
  "env": {
    "STYLEWX_MCP_TOOLSET": "full"
  }
}
```

## 本地编辑器与REST接口

HTTP模式会在同一进程提供/editor与/mcp：

```bash
npx @stylewx/mcp-server --transport http --port 3777
```

打开[本地编辑器](http://localhost:3777/editor)即可编辑Markdown、插入富组件、切换与保存主题、查看390px实时预览、导入或导出文件以及发布草稿；同一进程的[MCP端点](http://localhost:3777/mcp)提供MCP接入。文件读写受STYLEWX_ARTICLES_DIR限制；若新内容不足原文件的25%，保存会拒绝覆盖原稿。REST接口与MCP共用service层，说明见[REST接口文档](./apps/api/README.md)。

## 可选：发布草稿与注意事项

发布是可选项；不发布也可以只用排版、校验、保存与编辑器交接。publish_draft需要WECHAT_APP_ID与WECHAT_APP_SECRET，缺少凭据会返回明确错误；正文没有图片时必须提供coverImage，否则会返回缺少封面错误，不会自动生成封面或发布：

```json
{
  "name": "publish_draft",
  "arguments": {
    "title": "标题",
    "markdown": "# 标题\n\n正文。",
    "theme": "tech-minimal",
    "coverImage": "https://example.com/cover.jpg"
  }
}
```

- 只发布到公众号草稿箱draft/add，不提供群发；发布后仍需在公众号后台人工确认。
- publish_draft走微信API，草稿可能不被后台编辑器认领，人不方便修改。给人编辑或交接的稿子请在源码仓库使用浏览器登录态脚本，并先准备专用Chrome profile扫码登录公众号后台：

```bash
node apps/mcp-server/scripts/publish-via-browser.mjs article.md --theme business --cover cover.jpg
```

- 微信API要求调用方IP在公众号IP白名单内；出口IP不固定时使用浏览器通道或固定出口代理。浏览器通道的选型、安全约束与实测见[publishing.md](./docs/design/publishing.md)。
- API上传的视频不能用于图文正文，upload_video只适合自定义菜单与自动回复；正文视频需要在公众号编辑器中手动插入，可用:::video占位后在发布前删除占位块。
- 不要删除不是自己创建的草稿；修改已有草稿前先保存原稿。

## 品牌与组件

品牌档案存放在~/.stylewx/brands/<name>/，profile.json是唯一真源，brand.md是供人阅读和编辑的品牌宪法，themes.json与components.json是同步副本。用brand_save固化档案，用brand_apply加载主题、品牌宪法与专属组件。打包、校验、安装与一致性体检见[brand-pack.md](./docs/design/brand-pack.md)。

富组件用:::指令书写、可嵌套，参数与微信端约束见[COMPONENTS.md](./docs/COMPONENTS.md)。Agent排版用的完整skill与工作流见[SKILL.md](./.agents/skills/stylewx-article/SKILL.md)，设计决策与实测结论索引见[DESIGN.md](./docs/DESIGN.md)。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| STYLEWX_MCP_TOOLSET | MCP工具集，取值与切换见上文工具集章节 |
| WECHAT_APP_ID、WECHAT_APP_SECRET | 公众号凭据，publish_draft必需 |
| WECHAT_API_BASE | 微信API基地址，默认使用[官方接口](https://api.weixin.qq.com) |
| LLM_BASE_URL、LLM_API_KEY、LLM_MODEL、LLM_API_STYLE | OpenAI兼容接口；full的generate_theme与编辑器AI优化需要；LLM_API_STYLE默认chat，opencode go用responses |
| STYLEWX_ARTICLES_DIR | save_article与编辑器读写文章的根目录 |
| STYLEWX_EDITOR_URL | save_article返回的编辑器地址前缀，默认[本地编辑器地址](http://localhost:3777) |
| STYLEWX_WORKSPACE | 本地工作区，用于放文章、品牌图源与.env等私人产物 |

其余路径配置见[.env.example](./.env.example)。凭据只从环境变量注入，不硬编码、不提交。

## 常见问题

- 发布报40164 invalid ip not in whitelist：把调用方IP加入公众号IP白名单，或改用浏览器通道。
- 暗色整页主题背景不生效：canvasBg需要正文用::::canvas包裹，否则会变成白底暗字。
- 组件语法变成普通文字：:::必须在行首且成对闭合，组件前后留空行；render_fragment的诊断会指出漏闭合或未知组件。
- 更多踩坑记录见[pitfalls.md](./docs/design/pitfalls.md)。

## 源码开发与文档

```bash
pnpm install
pnpm build && pnpm type-check && pnpm test
pnpm stylewx:editor
```

Windows也可双击[stylewx-editor.bat](./stylewx-editor.bat)启动本地编辑器。改动前请先读[AGENTS.md](./AGENTS.md)：包含铁律、发布闸门与文档索引。其他专题：[DESIGN.md](./docs/DESIGN.md)、[COMPONENTS.md](./docs/COMPONENTS.md)、[publishing.md](./docs/design/publishing.md)、[brand-pack.md](./docs/design/brand-pack.md)、[manual-scripts.md](./docs/design/manual-scripts.md)。

## 许可

MIT License，详见[LICENSE](./LICENSE)。

## 致谢

代码为全新实现（MIT），不含参考项目源码。设计思路参考以下开源项目：

- [doocs/md](https://github.com/doocs/md)：Markdown到微信HTML渲染与juice内联思路。
- [WeMD](https://github.com/tenngoxars/WeMD)（MIT）：包拆分与主题设计器思路；20套预置主题移植自其内置主题。
- [caol64/wenyan-mcp](https://github.com/caol64/wenyan-mcp)（Apache-2.0）：微信API封装与MCP远程模式。
- gzh-design-skill：主题JSON结构与微信兼容性规则清单。
