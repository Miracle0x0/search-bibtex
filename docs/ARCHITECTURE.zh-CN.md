# 架构

Node.js CLI 和 Zotero 插件共享 TypeScript 检索内核，各自处理输入、设置和界面。Paperlib 仓库用于参考，Grok search 用于开发阶段的资料检索。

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

## 模块职责

| Module | 职责 |
|---|---|
| `types.ts` | 定义跨模块数据结构，包括 `PdfMetadataCandidate`、`SearchQueryCandidate`、`SearchResult`、`SearchPreferences` 和 `SearchSourceError`。 |
| `config.ts` / `defaults.ts` | CLI 解析 TOML 并校验来源配置。CLI 和 Zotero 插件共享内置默认值。 |
| `pdf.ts` | 读取 PDF 文件并提取前若干页文本快照。 |
| `metadata.ts` / `queries.ts` | 从 PDF 文本提取元数据，共享查询模块按 DOI、arXiv 编号、标题和作者生成查询。 |
| `http.ts` | 封装 JSON/text fetch 和 HTTP 错误，保留状态码和消息。 |
| `source.ts` | 定义内置和自定义来源统一接口。 |
| `custom-source.ts` | 实现声明式 HTTP JSON 来源、响应路径读取和自定义 BibTeX 策略。 |
| `search.ts` | 编排多源检索、归一化、排序和 BibTeX 获取。 |
| `ranking.ts` | 计算标题、作者、年份、标识符和来源优先级分数。 |
| `bibtex.ts` | 抓取 DBLP/DOI BibTeX，或根据记录生成 BibTeX。 |
| `bibtex-file.ts` | 解析现有 `.bib` 文件、提取标题、模糊搜索并保留 citation key 重写条目。 |
| `selection.ts` | 管理 TTY 会话、调度重绘并在退出时恢复终端状态。 |
| `selection-state.ts` / `selection-view.ts` | 处理按键、过滤和导航状态，按终端尺寸绘制候选列表及预览。 |
| `clipboard.ts` | 调用本地剪贴板命令复制已确认的 BibTeX。 |
| `cli.ts` | 用 Commander 暴露命令、参数解析、进度输出和输出格式。 |
| `index.ts` | 导出公共库 API，供脚本和未来集成使用。 |

## 搜索来源

内置来源是：

```text
dblp
arxiv
crossref
openalex
doi
semantic-scholar
```

默认来源优先级同上。每个来源的搜索函数只表达真实请求和真实解析逻辑；外部服务错误由 `searchBibtex()` 捕获并写入 `sourceErrors`。没有候选且存在源错误时，CLI 以失败状态退出。

新增内置来源需要同时修改：

1. `types.ts` 中的来源列表。
2. `config.ts` 中的默认 TOML 模板。运行时默认值和来源名称校验直接使用 `types.ts` 中的列表。
3. `search.ts` 中的搜索、归一化和来源注册逻辑。
4. `bibtex.ts` 中的专用 BibTeX 获取逻辑，若该来源需要。
5. `zotero-plugin/addon/content/preferences.mjs` 中的来源名称及对应的检索测试。
6. `README.md`、配置文档、架构文档和 `SKILL.md` 中的来源说明。

自定义来源不修改源码，通过 `config.toml` 的 `[[sources]]` 声明加入。

## 排序

排序入口是 `rankBibliographicCandidates(metadata, candidates, preferences)`。结果写入 `SearchResult.score` 和 `SearchResult.scoreBreakdown`，供 JSON 输出和交互界面解释排序来源。

`SearchPreferences.sourcePriority` 决定查询哪些来源及其优先级。靠前的来源得分更高，在串行模式下也会先查询。排序器使用 `SearchPreferences.weights` 指定的各项权重。

## CLI 边界

进度信息和交互 UI 写入 stderr，机器可读 JSON 或 BibTeX 写入 stdout。`search` 和单标题 `search-title` 搜索成功后，在 TTY 中有多个候选时进入选择器，其他情况输出完整的 `SearchResponse` JSON。`select` 默认交互选择，指定 `--select-index` 时输出 `bibtex` 或 `json`。

`update` 读取现有 `.bib` 文件并保留 citation key。TTY 环境中逐条确认；非 TTY 环境中使用排序第一的候选。无匹配条目保留原内容。

## Zotero 插件边界

`zotero-plugin/addon/bootstrap.js` 注册文库菜单和设置页、管理检索窗口，并提供宿主桥接（通过内置 BibTeX Translator 以 `libraryID: false, saveAttachments: false` 解析 BibTeX、借助未保存的 `Zotero.Item` 演练类型迁移和字段映射，以及在 `Zotero.DB.executeTransaction()` 中执行提交前复核、写入、故障恢复与条件撤销）。`zotero-plugin/src/search.ts` 将 Zotero 条目映射为共享元数据模型，把设置和取消信号传入检索流程。`zotero-plugin/src/update.ts` 实现无 Zotero 运行时依赖的纯 TypeScript 更新规划逻辑（候选规范化、出版类型判型、创作者角色与 `Extra` 按行合并、Diff 计算、冲突检测及逆向撤销规划）。插件的 `src/settings.ts` 向后兼容地读写 Zotero 首选项（含 `update` 更新设置），CLI 单独读取 TOML 配置。

`zotero-plugin/zotero-plugin.config.mjs` 定义浏览器构建入口，这些入口引用的模块需要兼容浏览器。插件的 `addon/content/` 存放选择器与设置界面，`addon/locale/` 存放 Fluent 本地化文本。

## 构建产物

`scripts/build-binaries.ts` 先用 `esbuild` 把 `src/main.ts` 打成单文件 CommonJS bundle，再用 `pkg` 为多个平台输出可执行文件。打包使用 `--public --no-bytecode`，避免跨架构 V8 bytecode 差异。

当前目标：

```text
node20-linux-x64
node20-linux-arm64
node20-macos-x64
node20-macos-arm64
node20-win-x64
node20-win-arm64
```

输出目录：

```text
dist-bin/linux-x64/search-bibtex
dist-bin/linux-arm64/search-bibtex
dist-bin/macos-x64/search-bibtex
dist-bin/macos-arm64/search-bibtex
dist-bin/win-x64/search-bibtex.exe
dist-bin/win-arm64/search-bibtex.exe
```
