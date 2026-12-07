# 配置说明

`search-bibtex` 支持通过配置文件和命令行参数自定义检索行为，优先级从高到低依次为：

1. 命令行参数（例如 `--limit`、`--timeout`、`--source-priority`、`--weights`、`--parallel`、`--no-parallel` 以及凭证参数）。
2. 环境变量（`OPENALEX_API_KEY`、`SEMANTIC_SCHOLAR_API_KEY`、`CROSSREF_MAILTO`、`CROSSREF_PLUS_API_TOKEN`）。
3. TOML 配置文件。
4. 内置默认值。

默认配置文件路径为 `~/.config/search-bibtex/config.toml`。当默认路径下没有配置文件时，程序会自动使用内置默认值；但如果通过 `--config <path>` 手动指定了不存在或无法读取的文件，命令会直接报错退出。

## 生成配置样板

可以直接将内置样板写入默认路径，再按需修改：

```bash
mkdir -p ~/.config/search-bibtex
search-bibtex config-template > ~/.config/search-bibtex/config.toml
```

样板内容与内置默认值完全一致：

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

## 搜索设置

| 配置项 | 对应的命令行参数 | 默认值 | 说明 |
|---|---|---|---|
| `search.limit` | `--limit <count>` | `10` | 最多返回的候选条目数量。 |
| `search.timeout_seconds` | `--timeout <seconds>` | `30` | 超时时间（秒）。并行模式下按单个来源检索或单条候选 BibTeX 抓取操作的整体耗时计算（包含排队、退避与重试）；串行模式下按整个检索与 BibTeX 抓取阶段总耗时计算。 |
| `search.parallel` | `--parallel` / `--no-parallel` | `true` | 是否同时向多个来源发起并行检索。 |
| `search.source_priority` | `--source-priority <sources>` | `["usenix", "dblp", "arxiv", "crossref", "openalex", "doi"]` | 参与检索的来源列表及其优先顺序。 |

内置来源包括：

```text
usenix
dblp
arxiv
crossref
openalex
doi
semantic-scholar
```

USENIX 读取出版方论文页上的 BibTeX。按标题检索时，通过 DBLP 定位论文页或旧版论文集链接。检索旧站迁移页时会核对官方标题和年份，通过受支持的 PDF 链接检索时还会核对出版方列出的文件。可指定会议名和年份（OSDI、NSDI、FAST、USENIX Security、USENIX ATC、SOUPS、HotStorage 或 HotCloud），也可直接将官网技术议程或研讨会议程 URL 传给 `--venue`。覆盖范围取决于该届会议是否有公开的论文记录。

由于匿名请求 Semantic Scholar 会迅速触发共享池 HTTP 429，默认 `source_priority` 已移除了 `semantic-scholar`；配置 `semantic_scholar_api_key` 后可将其加回。

`source_priority` 也可以包含已启用的自定义来源名称。如果列表中出现了未知或已禁用的来源名，程序会直接抛出配置错误，不会静默忽略。

## API 密钥与礼貌池配置

配置各渠道的 API Key 或联系邮箱后，可脱离拥挤的匿名共享池，显著降低 HTTP 429 概率：

| TOML 配置项 | 环境变量 | 命令行参数 | 发送方式 |
|---|---|---|---|
| `credentials.openalex_api_key` | `OPENALEX_API_KEY` | `--openalex-api-key <key>` | `Authorization: Bearer <key>` 请求头（免费 Key 享 `$1/天` 独立预算与 30 req/s）。 |
| `credentials.semantic_scholar_api_key` | `SEMANTIC_SCHOLAR_API_KEY` | `--semantic-scholar-api-key <key>` | `x-api-key` 请求头（独立 `1 req/s` 配额）。 |
| `credentials.crossref_mailto` | `CROSSREF_MAILTO` | `--crossref-mailto <email>` | Crossref `mailto` 查询参数与 `User-Agent`（进入 Polite Pool 提升并发与限额）。 |
| `credentials.crossref_plus_api_token` | `CROSSREF_PLUS_API_TOKEN` | `--crossref-plus-api-token <token>` | `Crossref-Plus-API-Token: Bearer <token>` 请求头（付费 Metadata Plus）。 |

凭证按 `TOML < 环境变量 < 命令行参数` 顺序合并，所有密钥类凭证仅通过 HTTP 请求头发送，不会拼接到 URL 查询参数中。

## 排序权重

```toml
[search.weights]
title = 0.45
author = 0.20
year = 0.10
identifier = 0.20
source = 0.05
```

| 权重项 | 含义 |
|---|---|
| `title` | 输入标题与候选标题的文本相似度。 |
| `author` | 作者列表重合度。 |
| `year` | 发表年份匹配度。 |
| `identifier` | DOI 或 arXiv 编号精确匹配。 |
| `source` | 来源在 `source_priority` 中的排位加分。 |

所有权重都必须为非负数。程序不会对权重做自动归一化，数值越大，该维度对最终排名的影响就越高。

也可以在单次执行时用命令行参数临时覆盖部分或全部权重：

```bash
search-bibtex search paper.pdf \
  --weights title=0.5,author=0.2,year=0.1,identifier=0.15,source=0.05
```

## 自定义 HTTP JSON 来源

如果想接入额外的书目检索接口，可以在 `config.toml` 中通过 `[[sources]]` 声明自定义来源。目前支持的 `kind` 为 `http-json`。

自定义来源的 `name` 需以字母或数字开头，可包含字母、数字、点、下划线或短横线，且不能与内置来源重名。配置完成后，记得把该名称加入 `search.source_priority`，检索时才会真正调用它。

```toml
[[sources]]
name = "acm"
kind = "http-json"
enabled = true

[sources.search]
url = "https://example.test/search?query={title}&limit={limit}"

[sources.response]
items_path = "items"

[sources.response.fields]
title = "title"
authors = "authors"
year = "year"
doi = "doi"
source_id = "id"
venue = "venue"
url = "url"

[sources.bibtex]
strategy = "url"
url_template = "https://example.test/bibtex/{sourceId}"
accept = "application/x-bibtex"
```

### 搜索 URL 模板变量

| 变量 | 取值说明 |
|---|---|
| `{title}` | 提取或传入的论文标题。 |
| `{doi}` | 提取到的 DOI。 |
| `{arxiv}` | 提取到的 arXiv 编号。 |
| `{year}` | 提取到的发表年份。 |
| `{limit}` | 当前生效的最大候选数。 |
| `{query}` | 查询生成器排在第一位的查询字符串。 |

所有变量在填入 URL 前都会自动做 URL 编码。如果当前论文缺少模板所需的某个变量，该来源会直接报错，避免发出无效请求。

### 响应字段映射

`items_path` 使用点分路径定位 JSON 响应里的结果数组。如果响应根本身就是数组，可以写 `"."` 或 `"$"`；数字段（如 `authors.0.name`）用于按索引访问数组元素；对对象数组直接继续向下取字段（如 `authors.name`）会自动展开提取。

`sources.response.fields.title` 为必填项，其余字段均为可选：

```text
source_id
authors
year
doi
arxiv_id
venue
url
```

缺少标题的记录会被自动跳过。如果路径语法有误、`items_path` 解析结果不是数组或数组元素不是对象，都会作为明确的源错误上报。

### BibTeX 获取策略

| 策略 | 配置项 | 行为说明 |
|---|---|---|
| `doi` | `strategy = "doi"` | 使用候选条目的 DOI，通过 DOI 内容协商获取 BibTeX。 |
| `url` | `strategy = "url"`、`url_template`、可选 `accept`（默认为 `application/x-bibtex`） | 根据候选字段渲染 URL 并请求 BibTeX 文本。 |
| `generate` | `strategy = "generate"` | 直接根据归一化后的候选元数据生成 BibTeX。 |

`url_template` 支持 `{sourceId}`、`{title}`、`{doi}`、`{arxiv}`、`{year}`、`{venue}` 和 `{url}`。若记录缺少模板所需变量，会针对该记录报错。

## 各命令的配置加载行为

- `metadata` 仅解析本地 PDF 文件，不加载配置文件。
- `search`、`select`、`search-title` 和 `update` 都会加载配置文件，并允许通过命令行参数覆盖相应项。
- `update` 在交互式终端中会逐条展示候选供你确认（同时提供保留原条目的选项）；在非交互环境下则自动选用排名第一的候选。未匹配到候选的条目会原样保留。
