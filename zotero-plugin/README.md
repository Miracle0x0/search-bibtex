# Search BibTeX for Zotero

Language: [中文](#中文) | [English](#english)

## 中文

适用于 Zotero 8–10 的书目检索与更新插件。你可以直接在 Zotero 文献库中为已有条目搜索更完整、准确的 BibTeX，对比字段差异后一键更新条目，或直接复制 BibTeX。

插件已将检索引擎和更新逻辑打包进 `.xpi` 中，安装后即可使用，不需要额外安装 Node.js 或命令行工具。

### 安装

你可以从仓库的各版本 GitHub Releases 下载预构建的 `search-bibtex.xpi`，也可以按下方[构建](#构建)步骤从源码打包：

1. 在 Zotero 中打开 **工具 → 插件**。
2. 点击右上角齿轮图标，选择 **从文件安装插件**。
3. 选中 `search-bibtex.xpi` 完成安装。

### 使用方式

在文献库中右键点击任意单个普通书目条目，选择 **搜索 BibTeX…**。插件会自动读取该条目的标题、作者、年份、会议信息、USENIX 论文页 URL、DOI 和现代格式的 arXiv 编号，并按设置中的来源顺序检索。启用 USENIX 时，父条目的官方论文页或受支持的 PDF 直链优先。缺少论文链接时，插件会读取 Zotero 首选 PDF 附件的 URL，或从本地 PDF 首页提取论文页链接。遇到无封面的 PDF，若父条目标题为空或只是文件名，检索会使用首页印刷标题。选用 USENIX 结果更新时，URL 字段使用实际取得 BibTeX 的公开论文页。

检索窗口采用左右双栏设计：

- **左栏（候选列表与 BibTeX 预览）**：按匹配度展示候选条目，包含标题、来源徽标、匹配分、年份、刊物、作者以及 DOI / arXiv 标识，下方同步显示完整 BibTeX。可以用鼠标点击、拖拽或键盘方向键、`Home`、`End`、`PageUp`、`PageDown` 切换候选。
- **右栏（条目变更预览）**：逐字段对比选中候选与当前 Zotero 条目的差异。你可以随时切换「更新已有并补全缺失」或「仅补全空白字段」，按需勾选单个字段或创作者角色，并查看条目类型变更（例如从预印本转为会议论文）带来的字段迁移。

确认无误后：

- 点击 **更新条目**：在 Zotero 事务中写入你勾选的变更。原有附件、PDF 标注、笔记、标签、分类、关联条目以及 `Extra` 中的非书目内容都会完整保留。
- 点击 **撤销更新**：写入后窗口会保持打开，方便核对结果。如果后悔了可以直接撤销本次修改；若期间部分字段被外部改动，撤销时只会恢复未冲突的字段。
- 点击 **复制 BibTeX**：复制预览区中的完整 BibTeX 文本。

关闭窗口会自动取消尚未完成的网络请求。如果某个书目来源触发限流（HTTP 429）、返回异常状态码或拦截验证页，窗口会保留清晰的源错误提示，同时继续展示其他正常来源或降级生成的 BibTeX，不会打断整个检索流程。

### 插件设置

打开 **设置 → Search BibTeX**，可以按习惯自定义：

- **检索来源与优先级**：勾选需要启用的来源，通过 **上移** / **下移** 调整优先顺序（越靠前的来源排序加分越高）。默认启用前六个来源；配置好 API Key 后可勾选启用 Semantic Scholar。
- **API 密钥与礼貌池配置**：可选填写 OpenAlex API Key、Semantic Scholar API Key、Crossref 礼貌池邮箱及 Crossref Plus Token（仅保存在本地 Zotero 首选项中；其中 API Key 与 Token 默认以密码框遮蔽并支持切换明文显示，联系邮箱以明文显示）。
- **检索参数**：设置最大候选数、超时秒数，以及是否并行请求各来源。
- **默认更新行为**：配置默认更新模式、是否允许更新条目类型，以及是否同步更新引用键（Citation Key）。

点击 **保存设置** 后，新配置会在下一次打开检索窗口时生效。点击 **恢复默认设置** 可一键还原默认来源（USENIX、DBLP、arXiv、Crossref、OpenAlex、DOI）、10 条候选、30 秒超时、并行检索、清空凭证配置以及默认的条目更新选项。

## 构建

以下命令均在仓库根目录执行。当前验证过的开发环境为 Node.js 26 与 pnpm 12。

全新检出仓库时，需要先准备好构建所用的 [zotero-plugin-scaffold](https://github.com/zotero-plugin-dev/zotero-plugin-scaffold/tree/cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8)；如果本地已有 `refs/zotero-plugin-scaffold/`，用 `git -C refs/zotero-plugin-scaffold rev-parse HEAD` 核对修订号一致即可：

```bash
git clone https://github.com/zotero-plugin-dev/zotero-plugin-scaffold.git refs/zotero-plugin-scaffold
git -C refs/zotero-plugin-scaffold checkout --detach cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8
```

安装依赖并编译 scaffold，随后构建插件安装包。后续修改插件代码时，只需重复最后一条构建命令即可：

```bash
pnpm install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold run build:tsdown
pnpm --dir zotero-plugin run build
```

构建完成后，安装包位于 `zotero-plugin/.scaffold/build/search-bibtex.xpi`。构建过程会用 esbuild 将 `zotero-plugin/src/search.ts`、`settings.ts`、`update.ts` 及其依赖的共享检索模块打包为浏览器模块，再由 scaffold 整合菜单入口、宿主事务桥接、界面与多语言资源。

## 测试

- **单元测试**：在仓库根目录运行 `pnpm test`，覆盖插件适配层与更新规划器的纯逻辑测试。
- **宿主测试**：通过环境变量 `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` 指定本地 Zotero 8–10 可执行文件（工作区 `.local-tools/zotero/` 下提供 10.0.8），启动真实的无头 Zotero 实例验证弹窗、偏好设置、内置 BibTeX Translator 解析、事务更新、冲突检测、条件撤销、故障恢复以及卸载清理。

详细运行命令与临时测试资料库的清理方法，请参见 [中文测试说明](../docs/TESTING.zh-CN.md#zotero-宿主测试) 和 [English Testing Guide](../docs/TESTING.md#zotero-host-tests)。

---

## English

A bibliography search and item-update plugin for Zotero 8–10. Search public academic sources directly from items in your Zotero library, review field-by-field diffs before updating, or copy clean BibTeX in one click.

The `.xpi` package bundles the search engine and update planner, so no Node.js or CLI installation is required.

### Installation

Download the prebuilt `search-bibtex.xpi` from the versioned GitHub Releases, or package it from source using the steps under [Build from Source](#build-from-source):

1. In Zotero, open **Tools → Plugins**.
2. Open the gear menu in the top-right corner and choose **Install Add-on From File…**.
3. Select `search-bibtex.xpi`.

### Usage

Right-click any single regular item in your library and choose **Search BibTeX…**. The plugin reads the item's title, authors, year, conference, USENIX presentation URL, DOI, and modern arXiv ID, then queries your enabled sources in priority order. With USENIX enabled, the parent item’s official paper page or supported PDF URL takes priority. When the parent has no paper link, the plugin checks the preferred PDF attachment’s URL and reads its first page if needed. For papers without a cover, an empty or filename-only item title can be resolved from the printed heading. Applying a USENIX result uses the public paper page for the item URL.

The dialog is split into two columns:

- **Left column (candidates and BibTeX preview)**: shows ranked matches with title, source badge, score, year, venue, authors, and DOI/arXiv tags, paired with the formatted BibTeX preview below. Navigate with the mouse (click or drag) or keyboard (`Up`/`Down`, `Home`/`End`, `PageUp`/`PageDown`).
- **Right column (item changes preview)**: compares the selected candidate against your current Zotero item field by field. Switch between **Overwrite existing and fill missing** and **Fill empty fields only**, toggle individual fields or creator roles, and review any linked changes triggered by an item-type update (such as upgrading a preprint to a conference paper).

From there, you can:

- Click **Update item** to apply the checked changes inside a Zotero transaction. Existing attachments, annotations, notes, tags, collections, relations, and non-bibliographic `Extra` lines are preserved.
- Click **Undo update** if you change your mind—the dialog stays open after saving so you can inspect the result. If some fields were edited elsewhere in the meantime, undo reverts only the unconflicted fields.
- Click **Copy BibTeX** to copy the full preview text to your clipboard.

Closing the window cancels any in-flight requests. If a source responds with HTTP 429, a non-200 status, or an HTML bot-challenge page, the dialog surfaces a warning for that source while still showing results from the remaining sources or structured BibTeX fallbacks.

### Settings

Open **Settings → Search BibTeX** to configure:

- **Sources and priority**: enable or disable sources and reorder them with **Move up** / **Move down** (higher entries earn a higher source score). The first six sources are enabled by default; enable Semantic Scholar after configuring an API key below.
- **API credentials & polite pool**: optionally store an OpenAlex API key, Semantic Scholar API key, Crossref polite-pool email, and Crossref Plus API token in local Zotero preferences (API keys and tokens are masked by default with a show/hide toggle; the contact email is displayed in plain text).
- **Search behavior**: adjust the maximum result count, timeout in seconds, and parallel vs. serial fetching.
- **Default item-update options**: choose the default update mode, whether item types may be changed, and whether the Citation Key should also be updated.

Click **Save settings** to apply your preferences to future searches, or **Restore defaults** to reset to the six default sources (USENIX, DBLP, arXiv, Crossref, OpenAlex, DOI), 10 results, a 30-second timeout, parallel search, cleared credentials, and the default update options.

### Build from Source

Run the following commands from the repository root (verified with Node.js 26 and pnpm 12).

On a fresh checkout, clone the pinned [zotero-plugin-scaffold](https://github.com/zotero-plugin-dev/zotero-plugin-scaffold/tree/cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8) revision (if `refs/zotero-plugin-scaffold/` already exists, verify its commit with `git -C refs/zotero-plugin-scaffold rev-parse HEAD`):

```bash
git clone https://github.com/zotero-plugin-dev/zotero-plugin-scaffold.git refs/zotero-plugin-scaffold
git -C refs/zotero-plugin-scaffold checkout --detach cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8
```

Install dependencies, build the scaffold once, and package the plugin. After making changes to plugin code, you only need to re-run the last command:

```bash
pnpm install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold run build:tsdown
pnpm --dir zotero-plugin run build
```

The installable package is written to `zotero-plugin/.scaffold/build/search-bibtex.xpi`. esbuild bundles `zotero-plugin/src/search.ts`, `settings.ts`, `update.ts`, and the shared search modules for the browser, and the scaffold packages them together with the menu integration, host transaction bridge, UI, and localization files.

### Testing

- **Unit tests**: run `pnpm test` from the repository root to test the plugin adapter and pure update planner.
- **Host tests**: point `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` to a Zotero 8–10 executable (10.0.8 is kept under `.local-tools/zotero/` in this workspace) to run the end-to-end suite in a real headless Zotero instance covering the UI, preferences, built-in BibTeX Translator parsing, transactional updates, conflict checks, conditional undo, failure recovery, and plugin shutdown.

See the [Testing guide](../docs/TESTING.md#zotero-host-tests) and [中文测试说明](../docs/TESTING.zh-CN.md#zotero-宿主测试) for exact commands and profile cleanup steps.
