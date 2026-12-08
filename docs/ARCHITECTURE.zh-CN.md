# 架构说明

Node.js CLI 与 Zotero 插件共享同一套 TypeScript 检索、排序和 BibTeX 核心模块，各自负责输入适配、配置持久化与交互界面。

`refs/` 目录仅用于本地开发参考和插件构建脚手架；运行时代码不依赖 Paperlib，Grok search 也只作为开发阶段的资料检索工具，不接入任何运行时流程。

## 数据流

```text
CLI: PDF / title / .bib                  Zotero: selected library item
pdf.ts / metadata.ts / bibtex-file.ts    zotero-plugin/src/search.ts
                  \                         /
                   +-- PdfMetadataCandidate --+
                               |
                   queries.ts -> search.ts
                               |
                     source records -> ranking.ts -> bibtex.ts
                               |
                           SearchResult[]
                         /                 \
       CLI stdout or TTY selection      Zotero 选择器弹窗
                                         /             \
                                      剪贴板    BibTeX Translator + update.ts
                                                        |
                                             字段级差异预览 -> 事务写入 / 撤销
```

## 核心模块

| 模块 | 职责 |
|---|---|
| `types.ts` | 定义跨模块共享的数据结构（`PdfMetadataCandidate`、`SearchQueryCandidate`、`SearchResult`、`SearchPreferences`、`SearchSourceError` 等）。 |
| `config.ts` / `defaults.ts` | 负责 CLI 的 TOML 解析与配置校验，同时维护 CLI 和 Zotero 插件共用的内置默认值。 |
| `pdf.ts` | 读取本地 PDF 文件，提取前若干页的文本快照。 |
| `metadata.ts` / `pdf-heading.ts` / `queries.ts` | 提取 PDF 印刷标题和作者，结合文档元数据生成 URL、标识符和标题查询。Zotero 共用首页标题解析逻辑。 |
| `http.ts` | 封装 JSON/文本请求，提供 `SearchSession` 按域名并发与频率限制、遵循 `Retry-After` 的瞬时 429/503 重试、最多 20 跳的手动重定向检查（当调用方传入的 `fetcher` 能返回可读的 3xx 响应——如 Node.js `fetch` 与 Zotero 宿主桥——可在跳转前检查目标域名冷却并按协议、主机、端口完整源清理凭证；若库调用方传入返回 `opaqueredirect` 的普通浏览器 `fetch`，带敏感凭证请求会被直接拒绝，无敏感凭证请求则在剥离源限定头后交给浏览器自动跳转，此时无法在到达目标前执行冷却检查）、会话级熔断（人机挑战、OpenAlex 每日额度耗尽、无 Key 的 Semantic Scholar 429）、BibTeX 去重缓存及分类错误。 |
| `usenix.ts` / `usenix-url.ts` | 从论文页或 PDF 链接、会议议程及 DBLP 电子版链接定位 USENIX 论文，并用出版方记录核对历史迁移页的标题与年份。 |
| `source.ts` | 定义内置来源和自定义来源共同遵循的检索接口。 |
| `custom-source.ts` | 实现声明式 `http-json` 自定义来源，包括 JSON 路径解析与可配置的 BibTeX 获取策略。 |
| `search.ts` | 编排并行或串行多源检索（含 DBLP 遇到验证页时自动回退官方 `sparql.dblp.org`、OpenAlex 优先走 0 消耗 DOI 单实体查询）、归一化记录、排序候选，并分批抓取 BibTeX 与降级生成。 |
| `ranking.ts` | 按标题、作者、年份、标识符和来源优先级计算综合得分。 |
| `bibtex.ts` | 从 USENIX、DBLP 或 DOI 获取并校验 BibTeX，或基于结构化记录生成 BibTeX。 |
| `bibtex-file.ts` | 解析现有 `.bib` 文件、检索更新候选，并在保留原 citation key 的前提下重写条目。 |
| `selection.ts` | 管理终端 TTY 交互会话、调度界面重绘，并在退出时恢复终端状态。 |
| `selection-state.ts` / `selection-view.ts` | 将按键映射为导航与过滤状态，并按当前终端尺寸渲染列表与 BibTeX 预览。 |
| `clipboard.ts` | 调用当前操作系统的本地剪贴板命令，复制用户确认的 BibTeX。 |
| `cli.ts` | 基于 Commander 注册子命令、解析参数、输出进度并格式化最终结果。 |
| `index.ts` | 导出可供外部脚本调用的公共库 API。 |

## 搜索来源

内置来源列表（前六项为默认启用的 `sourcePriority`，`semantic-scholar` 可在配置 API Key 后启用）：

```text
usenix
dblp
arxiv
crossref
openalex
doi
semantic-scholar
```

DOI 来源直接从输入创建候选，在获取 BibTeX 时请求 DOI 服务。外部接口异常会被 `searchBibtex()` 统一捕获并写入 `sourceErrors`。如果最终没有任何候选结果且存在源错误，CLI 会以非零状态退出。

新增一个内置来源时，需要同步修改以下位置：

1. `src/types.ts` 中的 `builtinPaperSources`（配置校验与 Zotero 完整来源列表会自动引用该列表），以及按需更新 `src/defaults.ts` 中的 `defaultSourcePriority`（决定是否默认启用）。
2. `src/config.ts` 中的 `defaultConfigToml` 模板。
3. `src/search.ts` 中的查询、归一化与来源注册逻辑。
4. 通过来源的 `fetchBibtex` 方法接入专用 BibTeX 获取逻辑。
5. `zotero-plugin/addon/content/preferences.mjs` / `selector.mjs` 中的来源显示名称，以及对应的单元测试和宿主测试。
6. `README.md`、`docs/CONFIGURATION*.md`、`docs/ARCHITECTURE*.md` 和 `SKILL.md` 中的来源文档。

自定义来源无需改动源码，直接通过 `config.toml` 的 `[[sources]]` 声明即可。

## 排序机制

排序入口为 `rankBibliographicCandidates(metadata, candidates, preferences)`。总分和分项得分分别写入 `SearchResult.score` 和 `SearchResult.scoreBreakdown`，方便 JSON 调用方和交互界面解释排序依据。

`SearchPreferences.sourcePriority` 既决定本次查询哪些来源，也决定各来源的排位得分（排在越前面得分越高，串行模式下也会优先发起查询）。`SearchPreferences.weights` 控制各维度权重。来源权重为正时，同题且作者名单一致的多个版本中，如含 USENIX，按来源优先级排列。正式出版 DOI、出版年份或 USENIX 论文页 URL 有冲突时，按加权总分排列。

## CLI 边界

- **stdout 与 stderr 分离**：进度条、检索状态和终端交互界面输出到 `stderr`；机器可读的 JSON 或 BibTeX 输出到 `stdout`。
- **`search` 与单标题 `search-title`**：在交互式终端且返回多条候选时自动打开选择器，其余情况输出完整的 `SearchResponse` JSON。
- **`select`**：默认打开交互选择器；传入 `--select-index` 时按指定格式（`bibtex` 或 `json`）直接输出单条结果。
- **`update`**：刷新 `.bib` 条目并保留原有 citation key。在终端中逐条确认，非交互环境下自动选取排名第一的候选，未匹配条目保持原样。

## Zotero 插件边界

Zotero 插件将特权宿主调用与纯前端逻辑做了清晰拆分：

- **`zotero-plugin/addon/bootstrap.js`**：注册文献库右键菜单与设置面板、管理弹窗生命周期，并提供特权宿主桥接——包括通过匿名特权 `XMLHttpRequest({ mozAnon: true })` 配合 `LOAD_ANONYMOUS` 与 `nsIChannelEventSink.asyncOnChannelRedirect` 实现宿主 HTTP 请求（在 Zotero 8.0–10.* 上均确保 `credentials: "omit"` 不会携带站点 Cookie，同时提供逐跳手动重定向检查以避免 Gecko `fetch` 返回 `opaqueredirect` 后绕过目标域名冷却及跨源凭证清理）、调用 Zotero 内置 BibTeX Translator（`libraryID: false, saveAttachments: false`）解析候选、通过未保存的 `Zotero.Item` 推演类型迁移与字段映射，以及在 `Zotero.DB.executeTransaction()` 中执行提交前冲突复核、事务写入、异常回滚和条件撤销。
- **`zotero-plugin/src/search.ts`**：将书目条目字段及 PDF 检索线索写入共享的 `PdfMetadataCandidate` 模型。从 PDF 发起检索时使用所选附件，从书目条目发起时按需读取首选附件。插件偏好设置和 `AbortSignal` 随检索一同传入共享引擎。
- **`zotero-plugin/src/update.ts`**：不依赖 Zotero 运行时的纯 TypeScript 更新规划模块，负责候选规范化、出版类型判定、`Extra` 按行合并、字段与创作者差异计算、冲突检测及逆向撤销规划。
- **`zotero-plugin/src/settings.ts`**：读写 Zotero 首选项（向后兼容旧版配置与新增的 `update` 更新设置），与 CLI 的 TOML 配置彼此独立。
- **`zotero-plugin/addon/content/` 与 `addon/locale/`**：选择器与设置页面实现，以及 Fluent 多语言文本。

浏览器打包入口定义在 `zotero-plugin/zotero-plugin.config.mjs`。所有从这些入口可达的共享模块都必须保持浏览器兼容，不能引入 Node.js 专属 API。

## 二进制打包

`scripts/build-binaries.ts` 先用 `esbuild` 将 `src/main.ts` 打包为单文件 CommonJS 产物，再通过 `@yao-pkg/pkg` 结合 `--public --no-bytecode` 参数生成多平台可执行文件，以避免跨架构的 V8 bytecode 兼容问题。

当前构建目标与产物路径：

```text
node20-linux-x64   -> dist-bin/linux-x64/search-bibtex
node20-linux-arm64 -> dist-bin/linux-arm64/search-bibtex
node20-macos-x64   -> dist-bin/macos-x64/search-bibtex
node20-macos-arm64 -> dist-bin/macos-arm64/search-bibtex
node20-win-x64     -> dist-bin/win-x64/search-bibtex.exe
node20-win-arm64   -> dist-bin/win-arm64/search-bibtex.exe
```
