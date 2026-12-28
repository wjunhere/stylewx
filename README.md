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

- 默认暴露14个精简MCP工具，覆盖品牌、主题、组件、排版、校验、评审、保存与草稿发布主流程；需要完整能力时可切到full模式的28个工具。
- 内置36套预置主题，支持保存自定义主题与微调；提供图片、卡片、时间线、对比、目录、封面、海报原语等富组件，正文用Markdown继续写作。
- 品牌档案把定位、色板论证、语气、禁忌、专属组件与迭代记录固化下来，后续文章复用同一套品牌表达。
- 渲染前与发布前有确定性校验和评审，输出全内联样式HTML，按微信CSS白名单约束动态效果。
- 发布只写入公众号草稿箱，不提供群发；微信与LLM凭据只从环境变量读取。

## 安装与最小配置

运行MCP服务器只需要Node.js≥20；从源码构建另需pnpm≥10。发布草稿需要公众号AppID和AppSecret；LLM凭据仅在full模式的generate_theme和编辑器AI优化时需要；render_preview截图需要Chromium。

把下面的配置加入你的MCP客户端即可启动默认lean工具集：

```json
{
  "mcpServers": {
    "stylewx": {
      "command": "npx",
      "args": ["-y", "@stylewx/mcp-server"],
      "env": {
        "STYLEWX_MCP_TOOLSET": "lean",
        "WECHAT_APP_ID": "你的公众号AppID",
        "WECHAT_APP_SECRET": "你的公众号AppSecret"
      }
    }
  }
}
```

Windows的CMD使用下面的命令字段：

```text
command = "cmd"
args = ["/c", "npx", "-y", "@stylewx/mcp-server"]
```

配置文件位置：Claude Desktop用claude_desktop_config.json，Cursor用项目根.cursor/mcp.json，Pi用~/.pi/agent/mcp.json，Codex用~/.codex/config.toml，Kimi Code用~/.kimi目录下的mcp.json。完整示例见[examples/mcp.json](./examples/mcp.json)与[examples/mcp-http.json](./examples/mcp-http.json)。

需要本地编辑器截图功能时，安装Chromium：

```bash
pnpm --filter @stylewx/preview exec playwright install chromium
```

## 首次排版示例

在已接入stylewx MCP的Agent里，让它按下面的顺序调用工具即可完成一篇最小文章；tech-minimal是预置主题，实际排版可以先看品牌档案再选主题和组件。参数名以客户端读取的MCP schema为准。

```text
list_themes
list_components
render_fragment { markdown: ":::card{title=\"核心结论\"}\n正文\n:::", theme: "tech-minimal", includeScreenshot: false }
render_preview { markdown: "# 标题\n\n正文。", theme: "tech-minimal" }
save_article { markdown: "# 标题\n\n正文。", title: "标题", theme: "tech-minimal" }
publish_draft { title: "标题", markdown: "# 标题\n\n正文。", theme: "tech-minimal" }
```

发布前可调用review_article做层级、组件堆砌与主题独特性评审。save_article把Markdown写入文章目录并返回editorUrl，publish_draft只写入草稿箱。完整组件示例见[component-showcase.md](./examples/component-showcase.md)与[poster-layout.md](./examples/poster-layout.md)。

## 工具集：默认lean、兼容slim、显式full

| STYLEWX_MCP_TOOLSET | 暴露工具 | 说明 |
| --- | --- | --- |
| 未设置、lean或slim | 14个lean工具 | 默认行为；slim是旧别名，与lean完全等价 |
| full | 完整28个工具 | 显式启用全部工具 |
| 其他值 | 启动即报错 | 不做静默回退 |

默认lean覆盖品牌识别、主题与组件选择、片段与整篇渲染、校验、评审、保存和发布主流程。generate_theme、analyze_article、brand_learn、brand_doctor、save_component、upload_video等完整工具只在full模式提供。需要完整工具集时，在MCP配置的env中设置STYLEWX_MCP_TOOLSET为full：

```json
{
  "env": {
    "STYLEWX_MCP_TOOLSET": "full"
  }
}
```

此前依赖完整28工具的客户端升级后请显式设为full；已在用slim的配置可继续使用。该变量只影响MCP工具注册，REST接口、本地编辑器和CLI不受影响。lean工具清单、校验说明、迁移步骤与token对比见[TOOLSET](./apps/mcp-server/TOOLSET.md)。

## 本地编辑器与REST接口

HTTP模式会在同一进程提供/editor与/mcp：

```bash
npx @stylewx/mcp-server --transport http --port 3777
```

打开http://localhost:3777/editor即可编辑Markdown、插入富组件、切换与保存主题、查看390px实时预览、导入或导出文件以及发布草稿；MCP端点位于http://localhost:3777/mcp。文件读写受STYLEWX_ARTICLES_DIR限制；若新内容不足原文件的25%，保存会拒绝覆盖原稿。REST接口与MCP复用同一套service层，说明见[apps/api/README.md](./apps/api/README.md)。

## 草稿发布注意事项

- 只发布到公众号草稿箱draft/add，不提供群发；发布后仍需在公众号后台人工确认。
- publish_draft走微信API，草稿可能不被后台编辑器认领，人不方便修改。给人编辑或交接的稿子请在源码仓库使用浏览器登录态脚本，并先准备专用Chrome profile扫码登录公众号后台：

```bash
node apps/mcp-server/scripts/publish-via-browser.mjs article.md --theme business --cover cover.jpg
```

- 微信API要求调用方IP在公众号IP白名单内；出口IP不固定时使用浏览器通道或固定出口代理。浏览器通道的选型、安全约束与实测见[publishing.md](./docs/design/publishing.md)。
- API上传的视频不能用于图文正文，upload_video只适合自定义菜单与自动回复；正文视频需要在公众号编辑器中手动插入，可用:::video占位后在发布前删除占位块。
- 不要删除不是自己创建的草稿；修改已有草稿前先保存原稿。缺少微信或LLM凭据时，工具会返回明确错误，不会静默失败。

## 品牌与组件

品牌档案存放在~/.stylewx/brands/<name>/，profile.json是唯一真源，brand.md是供人阅读和编辑的品牌宪法，themes.json与components.json是同步副本。用brand_save固化档案，用brand_apply加载主题、品牌宪法与专属组件。打包、校验、安装与一致性体检见[brand-pack.md](./docs/design/brand-pack.md)。

富组件用:::指令书写、可嵌套，参数与微信端约束见[COMPONENTS.md](./docs/COMPONENTS.md)。Agent排版用的完整skill与工作流见[SKILL.md](./.agents/skills/stylewx-article/SKILL.md)，设计决策与实测结论索引见[DESIGN.md](./docs/DESIGN.md)。

## 环境变量

| 变量 | 用途 |
| --- | --- |
| STYLEWX_MCP_TOOLSET | MCP工具集：未设置、lean或slim为14个工具（默认）；full为28个工具；非法值启动即报错 |
| WECHAT_APP_ID、WECHAT_APP_SECRET | 公众号凭据，publish_draft必需 |
| WECHAT_API_BASE | 微信API基地址，默认https://api.weixin.qq.com |
| LLM_BASE_URL、LLM_API_KEY、LLM_MODEL、LLM_API_STYLE | OpenAI兼容接口；full的generate_theme与编辑器AI优化需要；LLM_API_STYLE默认chat，opencode go用responses |
| STYLEWX_ARTICLES_DIR | save_article与编辑器读写文章的根目录 |
| STYLEWX_EDITOR_URL | save_article返回的编辑器地址前缀，默认http://localhost:3777 |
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
