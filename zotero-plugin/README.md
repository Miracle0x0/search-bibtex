# Search BibTeX for Zotero

在 Zotero 8–10 的文献库中右键单个普通条目，选择 **搜索 BibTeX…**。插件读取标题、作者、年份、DOI 和现代格式的 arXiv 编号，按设置中的来源和优先级检索。用鼠标或方向键选择候选，预览标签显示当前序号和来源。点击 **复制 BibTeX** 可复制预览中的完整文本。关闭窗口会取消待完成的请求。某个来源返回 429 时，窗口会同时显示错误和其他来源的结果。

在 Zotero 的 **工具 → 插件** 中打开齿轮菜单，选择 **从文件安装插件**，再选择 `search-bibtex.xpi`。XPI 内含检索引擎，用户无需安装 Node.js 或 CLI。操作只读取文库已有的条目元数据，复制结果由用户确认。

在 **设置 → Search BibTeX** 勾选检索来源，用 **上移** 或 **下移** 调整优先级，也可设置候选数、超时秒数和并行检索。点击 **保存设置** 后，下次打开检索窗口时生效。**恢复默认设置** 会恢复全部六个来源、10 条候选、30 秒超时和并行检索。

Right-click one bibliographic item and choose **Search BibTeX…** to search, preview a ranked candidate, and copy its BibTeX. Install `search-bibtex.xpi` from the gear menu in **Tools → Plugins**. In **Settings → Search BibTeX**, choose and reorder sources, set the result limit and timeout, and toggle parallel search. Click **Save settings** to apply your choices to the next search.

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

安装包位于 `zotero-plugin/.scaffold/build/search-bibtex.xpi`。esbuild 将 `zotero-plugin/src/search.ts` 和项目的共享检索模块打成浏览器模块。scaffold 将它与菜单入口、窗口及本地化资源一起打包。

## 测试

根目录的 `pnpm test` 运行插件适配层单元测试。宿主测试另外启动 Zotero，验证设置、弹窗绘制、候选切换、复制和禁用插件。仓库本地宿主放在 `.local-tools/zotero/`，由 `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` 指定可执行文件。运行命令与测试资料库的清理方法见[中文测试说明](../docs/TESTING.zh-CN.md#zotero-宿主测试)和 [English test guide](../docs/TESTING.md#zotero-host-tests)。
