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

在文献库中右键点击单个书目条目、PDF 子附件或独立 PDF，选择 **搜索 BibTeX…**。插件可以从书目条目读取标题、作者、年份、会议信息、USENIX 论文页 URL、DOI 和现代格式的 arXiv 编号，并按设置检索。启用 USENIX 时，从书目条目发起检索会优先使用条目的官方论文页或受支持的 PDF 直链，缺少链接时检查 Zotero 的首选 PDF。从 PDF 发起检索会优先使用所选附件的 URL 或首页中的官方链接。遇到无封面的 PDF，标题为空或识别为文件名占位时，插件会尝试提取首页印刷标题。独立 PDF 可以检索和复制 BibTeX，子附件的更新写入其父条目。选用 USENIX 结果更新时，URL 字段使用实际取得 BibTeX 的公开论文页。

检索窗口可拖动分隔条调整面板大小，并记住分栏位置。窄窗口中，面板改为上下排列。

- **左栏（候选列表与 BibTeX 预览）**：按匹配度展示候选条目，包含标题、来源徽标、匹配分、年份、刊物、作者以及 DOI / arXiv 标识，下方同步显示完整 BibTeX，并提供 DOI、arXiv 或论文页链接。将鼠标移到匹配分上可查看各项得分与命中方式。可以用鼠标点击、拖拽或键盘方向键、`Home`、`End`、`PageUp`、`PageDown` 切换候选。
- **右栏（条目变更预览）**：逐字段对比选中候选与当前 Zotero 条目的差异。你可以随时切换「更新已有并补全缺失」或「仅补全空白字段」，可以批量勾选或逐项选择字段和创作者角色，展开长文本，核对高亮差异和类型转换带来的字段迁移。降为预印本需要单独勾选。

确认后可执行以下操作。

- 点击 **更新条目**：在 Zotero 事务中写入你勾选的变更。原有附件、PDF 标注、笔记、标签、分类、关联条目以及 `Extra` 中的非书目内容都会完整保留。
- 点击 **撤销更新**：写入后窗口会保持打开，方便核对结果。如果后悔了可以直接撤销本次修改；若期间部分字段被外部改动，撤销时只会恢复未冲突的字段。
- 点击 **复制 BibTeX**：复制预览区中的完整 BibTeX 文本。

焦点在候选列表时，按 `Enter` 或在没有选中文字时按 `Ctrl/Cmd+C` 可复制 BibTeX。焦点在查询表单外时，`Ctrl/Cmd+Enter` 应用当前勾选的变更。`Ctrl/Cmd+Z` 在编辑控件外撤销上次更新。`Escape` 优先收起打开的下拉列表，随后可折叠当前聚焦的展开区或关闭窗口。

更新和撤销期间，检索窗口会保持打开。关闭窗口会取消尚未完成的检索。页面顶部显示检索依据，可以重新检索，或临时输入标题、DOI 或 arXiv 编号。自定义查询生效时，可点击 **恢复条目检索** 清除覆盖条件并立即检索。来源警告可展开查看，遇到限流或凭证问题时可直接打开插件设置。

### 插件设置

打开 **设置 → 搜索 BibTeX** 即可调整以下选项。

- **检索来源与优先级**：勾选需要启用的来源，拖动来源序号或使用 **上移** / **下移** 调整优先顺序（越靠前的来源排序加分越高）。默认启用前六个来源；配置好 API Key 后可勾选启用 Semantic Scholar。
- **API 密钥与礼貌池配置**：OpenAlex API Key、Semantic Scholar API Key、Crossref 礼貌池邮箱及 Crossref Plus Token 仅保存在本地 Zotero 首选项中。API Key 和 Token 默认遮蔽，可单独或一并显示。每个字段都有清空按钮和对应服务的帮助链接。
- **检索参数**：设置最大候选数（1–50）、超时（1–300 秒），以及是否并行请求各来源。
- **默认更新行为**：配置默认更新模式、是否允许更新条目类型，以及是否同步更新引用键（Citation Key）。

设置页底部会提示未保存的更改。点击 **保存设置** 后，新配置会在下次检索时生效。确认 **恢复默认设置** 后，插件恢复默认来源（USENIX、DBLP、arXiv、Crossref、OpenAlex、DOI）、10 条候选、30 秒超时、并行检索和默认的条目更新选项，同时清除凭证与联系邮箱。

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

Right-click a bibliographic item, a child PDF attachment, or a standalone PDF and choose **Search BibTeX…**. The plugin can search using the item's title, authors, year, conference, USENIX paper URL, DOI, and modern arXiv ID. With USENIX enabled, searching from a bibliographic item uses its official paper page or supported PDF URL first, then checks Zotero's preferred PDF when the item has no paper link. Searching from a PDF prioritizes the selected attachment's URL or an official link on its first page. For papers without a cover, the plugin can extract the printed heading when the item title is empty or a filename placeholder. Standalone PDFs support searching and copying BibTeX. Updates for child PDFs apply to their parent items. Applying a USENIX result uses the public paper page for the item URL.

Drag the dividers to resize the panes. The selector remembers their positions and stacks the panes in narrow windows.

- **Left column (candidates and BibTeX preview)**: shows ranked matches with title, source badge, score, year, venue, authors, and DOI/arXiv tags, paired with the formatted BibTeX preview and links to verify the paper. Hover over a score to see how it was calculated and which query matched. Navigate with the mouse (click or drag) or keyboard (`Up`/`Down`, `Home`/`End`, `PageUp`/`PageDown`).
- **Right column (item changes preview)**: compares the selected candidate against your current Zotero item field by field. Switch between **Overwrite existing and fill missing** and **Fill empty fields only**, select fields and creator roles individually or in bulk, and expand long values to review highlighted differences and changes linked to the item type. Downgrading to preprint requires its own checkbox.

Once you have reviewed the changes, use these actions.

- Click **Update item** to apply the checked changes inside a Zotero transaction. Existing attachments, annotations, notes, tags, collections, relations, and non-bibliographic `Extra` lines are preserved.
- Click **Undo update** if you change your mind—the dialog stays open after saving so you can inspect the result. If some fields were edited elsewhere in the meantime, undo reverts only the unconflicted fields.
- Click **Copy BibTeX** to copy the full preview text to your clipboard.

In the candidate list, press `Enter` or use `Ctrl/Cmd+C` when no text is selected to copy BibTeX. Use `Ctrl/Cmd+Enter` outside the query form to apply the checked changes. Use `Ctrl/Cmd+Z` outside editable controls to undo the last update. `Escape` dismisses an open dropdown first, then collapses the focused expanded section or closes the window.

The selector stays open while an update or undo is in progress. Closing it cancels any active search. The header shows the search basis and lets you retry or temporarily enter a title, DOI, or arXiv ID. While a custom query is active, choose **Search from item** to clear it and run a search using the item's metadata. Expand source warnings for details, and open plugin settings directly for rate-limit or credential issues.

### Settings

Open **Settings → Search BibTeX** to configure these options.

- **Sources and priority**: enable or disable sources and reorder them by dragging their ranks or using **Move up** / **Move down** (higher entries earn a higher source score). The first six sources are enabled by default; enable Semantic Scholar after configuring an API key below.
- **API credentials & polite pool**: Zotero stores your OpenAlex API key, Semantic Scholar API key, Crossref polite-pool email, and Crossref Plus API token locally. Show or hide keys and tokens individually or together. Each field has a clear button and a link to the service's help page.
- **Search behavior**: adjust the maximum result count (1–50), timeout (1–300 seconds), and parallel or serial fetching.
- **Default item-update options**: choose the default update mode, whether item types may be changed, and whether the Citation Key should also be updated.

The action bar indicates unsaved edits. Click **Save settings** to apply them to the next search. Confirm **Restore defaults** to restore the six default sources (USENIX, DBLP, arXiv, Crossref, OpenAlex, DOI), 10 results, a 30-second timeout, parallel search, and the default update options. This also clears saved credentials and the contact email.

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
