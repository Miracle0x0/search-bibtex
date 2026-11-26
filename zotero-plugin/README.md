# Search BibTeX for Zotero

在 Zotero 8–10 的文献库中右键单个普通条目，选择 **搜索 BibTeX…**。插件读取标题、作者、年份、DOI 和现代格式的 arXiv 编号，按设置中的来源和优先级检索。用鼠标或方向键选择候选，预览标签显示当前序号和来源。弹窗展示候选 BibTeX 以及与当前 Zotero 条目的字段级变更对比（支持切换「更新已有并补全缺失」/「仅补全空白字段」、按字段和创作者角色勾选、查看类型转换联动变更），点击 **更新条目** 后在事务中写入所选变更；写入后弹窗保持打开，支持点击 **撤销更新** 撤销本次变更（若部分字段已被外部修改，则只恢复未冲突项）。点击 **复制 BibTeX** 可复制预览中的完整文本。关闭窗口会取消待完成的请求。某个来源返回 429 时，窗口会同时显示错误和其他来源的结果。

在 Zotero 的 **工具 → 插件** 中打开齿轮菜单，选择 **从文件安装插件**，再选择 `search-bibtex.xpi`。XPI 内含检索引擎与更新规划逻辑，用户无需安装 Node.js 或 CLI。所有写库变更均在用户确认后于事务内执行，保留原有附件、标注、笔记、标签、分类、关联条目与非书目 `Extra` 内容。

在 **设置 → Search BibTeX** 勾选检索来源，用 **上移** 或 **下移** 调整优先级，也可设置候选数、超时秒数、并行检索以及默认的条目更新模式、是否允许更新条目类型和是否同时更新引用键（Citation Key）。点击 **保存设置** 后，下次打开检索窗口时生效。**恢复默认设置** 会恢复全部六个来源、10 条候选、30 秒超时、并行检索以及默认更新偏好。

Right-click one bibliographic item and choose **Search BibTeX…** to search by title, authors, year, DOI, and modern arXiv IDs, preview a ranked candidate's BibTeX, inspect field-level diffs (switching between **Overwrite existing and fill missing** and **Fill empty fields only**, toggling individual fields and creator roles, and reviewing linked type-migration changes), and click **Update item** to apply the selected changes in a transaction. After committing, the dialog stays open so you can click **Undo update** to revert the last update (restoring only unconflicted items if some fields were modified externally), or click **Copy BibTeX** to copy the full preview text. Closing the window cancels pending requests, and a 429 error from one source is shown alongside results from other sources. Install `search-bibtex.xpi` from the gear menu in **Tools → Plugins**; the XPI bundles both the search engine and update planner without requiring Node.js or the CLI, and preserves existing attachments, annotations, notes, tags, collections, relations, and non-bibliographic `Extra` lines. In **Settings → Search BibTeX**, choose and reorder sources, set the result limit and timeout, toggle parallel search, and configure default item-update options (update mode, item type updates, and Citation Key updates); **Restore defaults** resets all six sources, 10 results, 30s timeout, parallel search, and the default update preferences. Click **Save settings** to apply your choices to the next search.

## 构建

以下命令在仓库根目录执行。当前验证环境为 Node.js 26、pnpm 12。全新检出先准备构建工具；已有 `refs/zotero-plugin-scaffold/` 时，用 `git -C refs/zotero-plugin-scaffold rev-parse HEAD` 核对修订即可。[Scaffold 源码](https://github.com/zotero-plugin-dev/zotero-plugin-scaffold/tree/cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8)

```bash
git clone https://github.com/zotero-plugin-dev/zotero-plugin-scaffold.git refs/zotero-plugin-scaffold
git -C refs/zotero-plugin-scaffold checkout --detach cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8
```

安装依赖并构建 scaffold。此后修改插件代码，只需重复最后一条命令生成安装包。

```bash
pnpm install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold run build:tsdown
pnpm --dir zotero-plugin run build
```

安装包位于 `zotero-plugin/.scaffold/build/search-bibtex.xpi`。esbuild 将 `zotero-plugin/src/search.ts`、`zotero-plugin/src/settings.ts`、`zotero-plugin/src/update.ts` 和项目的共享检索模块打成浏览器模块。scaffold 将它们与菜单入口、宿主事务桥接、窗口及本地化资源一起打包。

## 测试

根目录的 `pnpm test` 运行插件适配层和更新规划器单元测试。宿主测试另外启动由 `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` 指定的 Zotero 可执行文件（工作区 `.local-tools/zotero/` 下提供 10.0.8，也可指向本地安装的 Zotero 8–10），验证设置、弹窗绘制、候选切换、复制、内置 BibTeX Translator 解析、预览与落库一致性、并发冲突检测、有条件撤销、事务故障恢复以及禁用插件。运行命令与测试资料库的清理方法见[中文测试说明](../docs/TESTING.zh-CN.md#zotero-宿主测试)和 [English test guide](../docs/TESTING.md#zotero-host-tests)。
