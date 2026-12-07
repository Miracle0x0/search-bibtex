# search-bibtex

Language: [中文](#中文) | [English](#english)

## 中文

`search-bibtex` 用来帮你快速找齐并整理学术论文的 BibTeX 引用信息。把本地论文 PDF、论文标题或已有的 `.bib` 文件交给它，它会从多个公开书目数据库中检索候选条目、按匹配度排序，让你在终端里直接挑出最合适的一条，或者在脚本中自动提取。

项目同时提供两个客户端，共享同一套检索引擎，且都不要求本机预装 Node.js：

- **命令行工具（CLI）**：打包为各平台独立可执行文件，适合日常终端查阅、批量更新 `.bib` 文件或接入自动化脚本。
- **Zotero 插件**：打包为独立的 `.xpi` 安装包，可直接在 Zotero 文献库中检索候选、对比字段差异并一键更新条目。详见 [Zotero 插件说明](zotero-plugin/README.md)。

### 主要功能

- **多种输入方式**：支持本地论文 PDF（自动从前几页提取 DOI、arXiv 编号、标题、作者和年份）、单条或多条论文标题（命令行参数或标准输入），以及待整理的 `.bib` 文件。
- **多源聚合与排序**：内置 USENIX 出版方引用、DBLP（并在 `dblp.org` 返回人机验证挑战时自动回退官方 `sparql.dblp.org`）、arXiv、Crossref、OpenAlex、DOI 内容协商和 Semantic Scholar 七个来源，按来源优先级和标题、作者、年份、标识符权重综合打分。
- **限流防护与凭证配置**：内置按域名维度的并发与频率限制、BibTeX DOI 去重缓存、瞬时 429/503 退避重试与会话级熔断，并支持通过 `config.toml`、环境变量、命令行参数及 Zotero 设置页配置 OpenAlex、Semantic Scholar、Crossref 的 API Key 与礼貌池邮箱。
- **自定义配置与扩展**：通过 `config.toml` 调整默认来源顺序、权重、结果数量和并行策略，也可以声明接入自定义的 HTTP JSON 书目接口。
- **终端交互与脚本自动化**：交互式选择器支持 Vim 风格键位、实时过滤和 BibTeX 预览，确认后自动尝试复制到剪贴板；脚本场景下支持用 `--select-index` 直接输出结果。
- **无损更新 `.bib` 文件**：刷新已有 `.bib` 中的书目信息时，完整保留你原本的 citation key，只替换条目内容。
- **透明的错误反馈**：网络超时、接口限流、格式异常或配置有误时都会明确提示，并将单源失败记录在 `sourceErrors` 中，不会静默吞错或捏造条目。
- **Zotero 集成**：在 Zotero 中右键条目即可检索候选、查看字段级变更预览，在事务中安全更新或撤销，保留原有的附件、标注、笔记、标签与分类。

### 安装

#### 方式一：下载预构建二进制

仓库的各版本 GitHub Releases（`v*` 标签触发构建）提供各平台 CLI 压缩包与 Zotero 插件安装包（`search-bibtex.xpi`），下载解压即可运行。如果你是从源码构建的，CLI 产物位于 `dist-bin/` 下：

```text
dist-bin/<platform-arch>/search-bibtex
dist-bin/<platform-arch>/search-bibtex.exe
```

将对应平台目录加入 `PATH`，或直接通过绝对路径调用即可，无需安装 Node.js。

#### 方式二：安装 Zotero 插件

前往 [Zotero 插件说明](zotero-plugin/README.md) 查看 `search-bibtex.xpi` 的安装与构建步骤。

### 快速开始

查看命令帮助、内置默认配置和 TOML 配置样板：

```bash
search-bibtex --help
search-bibtex config-defaults
search-bibtex config-template
```

仅检查从 PDF 提取出的元数据和生成的查询词：

```bash
search-bibtex metadata paper.pdf
```

检索论文 PDF。在交互式终端中找到多条候选时会自动进入选择界面；如果是管道或重定向输出，则会直接打印 JSON：

```bash
search-bibtex search paper.pdf \
  --source-priority usenix,dblp,arxiv,crossref,openalex,doi \
  --limit 5 \
  --timeout 30
```

在脚本中直接取排名第一（索引为 `0`）的候选 BibTeX：

```bash
search-bibtex select paper.pdf --select-index 0 --format bibtex
```

直接按论文标题检索。多个标题默认用英文分号 `;` 分隔，也支持从标准输入读取：

```bash
search-bibtex search-title "Rethinking Process Snapshots for Near-Warm Serverless Cold Starts" --source-priority usenix --venue OSDI --year 2026
search-bibtex search-title "Self-Instruct: Aligning Language Models with Self-Generated Instructions; DFlash: Block Diffusion for Flash Speculative Decoding"

printf 'Self-Instruct: Aligning Language Models with Self-Generated Instructions; DFlash: Block Diffusion for Flash Speculative Decoding' \
  | search-bibtex search-title
```

刷新已有的 `.bib` 文件并保留原 citation key（在终端中会逐条确认，非交互环境下自动采用排名第一的候选）：

```bash
search-bibtex update references.bib --in-place
search-bibtex update references.bib --output updated.bib
```

### 配置

默认配置文件位于 `~/.config/search-bibtex/config.toml`。如果默认路径下没有配置文件，程序会直接使用内置默认值；如果通过 `--config <path>` 手动指定了不存在的文件，则会报错退出。命令行参数始终优先于配置文件。

一份最精简的配置如下：

```toml
[search]
limit = 10
timeout_seconds = 30
parallel = true
source_priority = ["usenix", "dblp", "arxiv", "crossref", "openalex", "doi"]
# 配置 semantic_scholar_api_key 后可加入 "semantic-scholar"

[search.weights]
title = 0.45
author = 0.20
year = 0.10
identifier = 0.20
source = 0.05

[credentials]
# openalex_api_key = ""
# semantic_scholar_api_key = ""
# crossref_mailto = ""
# crossref_plus_api_token = ""
```

更多选项及自定义 HTTP JSON 来源写法，请参阅 [中文配置说明](docs/CONFIGURATION.zh-CN.md) 或 [Configuration](docs/CONFIGURATION.md)。

### CLI 命令一览

| 命令 | 说明 |
|---|---|
| `config-defaults` | 以 JSON 格式输出内置的默认搜索与排序配置。 |
| `config-template` | 输出一份可直接保存修改的 `config.toml` 样板。 |
| `metadata <pdf>` | 提取 PDF 前几页的元数据并展示即将用于检索的查询词。 |
| `search <pdf>` | 检索并排序候选条目；终端中有多条结果时打开选择器，其余情况输出 JSON。 |
| `select <pdf>` | 检索后进入交互选择，或配合 `--select-index` 直接输出单条结果。 |
| `search-title [titles...]` | 按标题、USENIX 论文页或受支持的官方 PDF 链接检索。可用会议名和年份或官网议程 URL 限定范围。 |
| `update <bibtex>` | 按标题模糊匹配并刷新现有 `.bib` 条目，同时保留原 citation key。 |

交互选择器常用键位：

```text
j / Down      向下移动
k / Up        向上移动
g / Home      跳到第一项
G / End       跳到最后一项
/             进入过滤输入模式（此时 j、k、q、/ 均作为普通字符输入）
Ctrl-O        切换精简或完整的 BibTeX 预览
Enter         过滤模式下确认过滤词；浏览模式下选定当前候选
Esc           过滤模式下清空过滤词并返回列表；浏览模式下取消选择
q / Ctrl-C    取消选择
```

### 从源码构建

```bash
pnpm install
pnpm build
pnpm build:binary
```

也可以直接使用 Makefile：

```bash
make install
make build
make binary          # 仅构建当前平台二进制
make build-binaries  # 构建全部目标平台二进制
```

### 相关文档

- [Zotero 插件说明](zotero-plugin/README.md)
- [开发指南](CONTRIBUTING.zh-CN.md) / [Developer Guide](CONTRIBUTING.md)
- [配置说明](docs/CONFIGURATION.zh-CN.md) / [Configuration](docs/CONFIGURATION.md)
- [架构说明](docs/ARCHITECTURE.zh-CN.md) / [Architecture](docs/ARCHITECTURE.md)
- [测试说明](docs/TESTING.zh-CN.md) / [Testing](docs/TESTING.md)
- [发布流程](RELEASING.zh-CN.md) / [Releasing](RELEASING.md)
- [变更记录](CHANGELOG.zh-CN.md) / [Changelog](CHANGELOG.md)

### 使用须知与限制

- **PDF 文本质量**：元数据提取依赖 PDF 内嵌文本。纯图片扫描版 PDF 需要先经过 OCR 处理。
- **Semantic Scholar 与开放数据源限流**：未配置 API Key 时，Semantic Scholar 会迅速触发共享池 HTTP 429，因此默认 `source_priority` 不包含 `semantic-scholar`；OpenAlex 匿名访问也按出口 IP 共享每日 `$0.10` 预算。建议在 `[credentials]`、环境变量或命令行参数中配置免费申请的 API Key 与 Crossref 礼貌池邮箱，详见 [中文配置说明](docs/CONFIGURATION.zh-CN.md#api-密钥与礼貌池配置)。
- **BibTeX 格式差异**：各外部数据库返回的字段风格不尽相同。`search-bibtex` 会保留原始来源的 BibTeX 内容，仅做必要的首尾空白整理。

### 许可证

本项目基于 MIT 协议开源，详见 [LICENSE](LICENSE)。

---

## English

`search-bibtex` helps you find, rank, and keep clean BibTeX entries for academic papers. Give it a local PDF, a paper title, or an existing `.bib` file, and it searches multiple public bibliography sources, ranks the matches, and lets you pick the right entry interactively or from a script.

The project ships two clients backed by the same search engine, neither of which requires Node.js on the user's machine:

- **CLI**: distributed as standalone per-platform binaries for terminal lookup, batch `.bib` refreshing, and scripting.
- **Zotero plugin**: packaged as an `.xpi` add-on so you can search candidates, inspect field-level diffs, and update items directly inside Zotero. See the [Zotero plugin guide](zotero-plugin/README.md).

### Features

- **Flexible inputs**: works with local PDFs (extracting DOI, arXiv ID, title, authors, and year from the opening pages), title strings via CLI arguments or stdin, and existing `.bib` files.
- **Multi-source search and ranking**: queries USENIX publisher BibTeX, DBLP (automatically falling back to the official `sparql.dblp.org` endpoint on bot-challenge responses), arXiv, Crossref, OpenAlex, DOI content negotiation, and Semantic Scholar, scoring candidates by source priority alongside title, author, year, and identifier matches.
- **Rate-limit resilience and credentials**: built-in per-host concurrency and rate limits, BibTeX DOI deduplication, transient 429/503 backoff, and session circuit breaking, with support for configuring OpenAlex, Semantic Scholar, and Crossref credentials via `config.toml`, environment variables, CLI flags, and Zotero settings.
- **Configurable and extensible**: customize source order, ranking weights, result limits, and parallelism in `config.toml`, or plug in your own HTTP JSON bibliography endpoints.
- **Interactive terminal UI and script-friendly output**: browse results with Vim-style keys, live filtering, and BibTeX preview (with automatic clipboard copy on confirmation), or pick a 0-based index with `--select-index` in scripts.
- **Key-preserving `.bib` updates**: refresh stale entries in an existing `.bib` file without changing your citation keys.
- **Clear error reporting**: network timeouts, rate limits, malformed responses, and invalid configs are surfaced explicitly (with per-source failures recorded in `sourceErrors`) rather than hidden behind fabricated results.
- **Zotero integration**: right-click any library item in Zotero to search candidates, review field-by-field changes, and apply or undo updates transactionally while keeping attachments, annotations, notes, tags, and collections intact.

### Installation

#### Option 1: Standalone CLI Binary

Prebuilt CLI archives and the Zotero add-on (`search-bibtex.xpi`) are published under versioned GitHub Releases (`v*` tags). If you build the CLI from source, binaries are placed under `dist-bin/`:

```text
dist-bin/<platform-arch>/search-bibtex
dist-bin/<platform-arch>/search-bibtex.exe
```

Add the directory for your platform to `PATH`, or invoke the binary directly. Node.js is not required to run it.

#### Option 2: Zotero Plugin

See [zotero-plugin/README.md](zotero-plugin/README.md) for instructions on installing or building `search-bibtex.xpi`.

### Quick Start

Check CLI help, built-in defaults, and a starter TOML config:

```bash
search-bibtex --help
search-bibtex config-defaults
search-bibtex config-template
```

Inspect the metadata and search queries extracted from a PDF:

```bash
search-bibtex metadata paper.pdf
```

Search a PDF. When multiple candidates are found in an interactive terminal, the selector opens automatically; when piped or redirected, full JSON is written to stdout:

```bash
search-bibtex search paper.pdf \
  --source-priority usenix,dblp,arxiv,crossref,openalex,doi \
  --limit 5 \
  --timeout 30
```

Print the top-ranked candidate (index `0`) directly as BibTeX for scripts:

```bash
search-bibtex select paper.pdf --select-index 0 --format bibtex
```

Search by paper title instead of a PDF. Multiple titles are split by `;` by default, and stdin is supported:

```bash
search-bibtex search-title "Rethinking Process Snapshots for Near-Warm Serverless Cold Starts" --source-priority usenix --venue OSDI --year 2026
search-bibtex search-title "Self-Instruct: Aligning Language Models with Self-Generated Instructions; DFlash: Block Diffusion for Flash Speculative Decoding"

printf 'Self-Instruct: Aligning Language Models with Self-Generated Instructions; DFlash: Block Diffusion for Flash Speculative Decoding' \
  | search-bibtex search-title
```

Refresh an existing `.bib` file while keeping its citation keys (confirms entry by entry in a terminal, or automatically picks the top match when non-interactive):

```bash
search-bibtex update references.bib --in-place
search-bibtex update references.bib --output updated.bib
```

### Configuration

By default, `search-bibtex` looks for `~/.config/search-bibtex/config.toml`. If that file does not exist, built-in defaults are used automatically. Passing a missing path with `--config <path>` exits with an error. CLI flags always override config file settings.

Minimal example:

```toml
[search]
limit = 10
timeout_seconds = 30
parallel = true
source_priority = ["usenix", "dblp", "arxiv", "crossref", "openalex", "doi"]
# Add "semantic-scholar" above after configuring semantic_scholar_api_key below.

[search.weights]
title = 0.45
author = 0.20
year = 0.10
identifier = 0.20
source = 0.05

[credentials]
# openalex_api_key = ""
# semantic_scholar_api_key = ""
# crossref_mailto = ""
# crossref_plus_api_token = ""
```

For all options and custom HTTP JSON source definitions, see [Configuration](docs/CONFIGURATION.md) or [中文配置说明](docs/CONFIGURATION.zh-CN.md).

### CLI Commands

| Command | Purpose |
|---|---|
| `config-defaults` | Print the built-in search and ranking defaults as JSON. |
| `config-template` | Print a ready-to-edit `config.toml` template. |
| `metadata <pdf>` | Extract metadata and generated search queries from the opening pages of a PDF. |
| `search <pdf>` | Search and rank candidates; opens the interactive selector in a TTY when multiple results are found, or outputs JSON otherwise. |
| `select <pdf>` | Search and choose interactively, or print a single result with `--select-index`. |
| `search-title [titles...]` | Search titles, USENIX paper pages or supported official PDF links from arguments or stdin. Scope a lookup by venue and year or by official program URL. |
| `update <bibtex>` | Refresh entries in an existing `.bib` file while keeping original citation keys. |

Interactive selector keys:

```text
j / Down      Move down
k / Up        Move up
g / Home      Jump to first item
G / End       Jump to last item
/             Edit the filter (j, k, q, and / are typed literally here)
Ctrl-O        Toggle compact or full BibTeX preview
Enter         Apply the filter while editing, or pick the highlighted candidate
Esc           Clear the filter while editing, or cancel while browsing
q / Ctrl-C    Cancel selection
```

### Build from Source

```bash
pnpm install
pnpm build
pnpm build:binary
```

Or use the Makefile shortcuts:

```bash
make install
make build
make binary          # Build for the current platform
make build-binaries  # Build for all configured targets
```

### Documentation

- [Zotero Plugin](zotero-plugin/README.md)
- [Developer Guide](CONTRIBUTING.md) / [开发指南](CONTRIBUTING.zh-CN.md)
- [Configuration](docs/CONFIGURATION.md) / [配置说明](docs/CONFIGURATION.zh-CN.md)
- [Architecture](docs/ARCHITECTURE.md) / [架构说明](docs/ARCHITECTURE.zh-CN.md)
- [Testing](docs/TESTING.md) / [测试说明](docs/TESTING.zh-CN.md)
- [Releasing](RELEASING.md) / [发布流程](RELEASING.zh-CN.md)
- [Changelog](CHANGELOG.md) / [变更记录](CHANGELOG.zh-CN.md)

### Known Limitations

- **PDF text quality**: metadata extraction relies on embedded text. Scanned image-only PDFs need OCR first.
- **Rate limits on Semantic Scholar and open APIs**: unauthenticated Semantic Scholar requests quickly hit HTTP 429 in a shared pool, so `semantic-scholar` is excluded from the default `source_priority`; unauthenticated OpenAlex requests share a `$0.10/day` per-IP budget. Configure your own free API keys and Crossref polite-pool email under `[credentials]`, environment variables, or CLI flags—see [Configuration](docs/CONFIGURATION.md#api-credentials-and-polite-pool).
- **BibTeX style variations**: external databases format BibTeX differently. `search-bibtex` keeps the source BibTeX as returned and only normalizes surrounding whitespace.

### License

MIT — see [LICENSE](LICENSE).
