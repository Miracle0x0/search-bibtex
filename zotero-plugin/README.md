# Search BibTeX for Zotero

在 Zotero 8–10 的文献库中右键单个普通条目，选择 **搜索 BibTeX…**。插件读取标题、作者、年份、DOI 和现代格式的 arXiv 编号，按设置中的来源和优先级检索。用鼠标或方向键选择候选，预览标签显示当前序号和来源。点击 **复制 BibTeX** 可复制预览中的完整文本。关闭窗口会取消待完成的请求。某个来源返回 429 时，窗口会同时显示错误和其他来源的结果。

在 Zotero 的 **工具 → 插件** 中打开齿轮菜单，选择 **从文件安装插件**，再选择 `search-bibtex.xpi`。XPI 内含检索引擎，用户无需安装 Node.js 或 CLI。操作只读取文库已有的条目元数据，复制结果由用户确认。

在 **设置 → Search BibTeX** 勾选检索来源，用 **上移** 或 **下移** 调整优先级，也可设置候选数、超时秒数和并行检索。点击 **保存设置** 后，下次打开检索窗口时生效。**恢复默认设置** 会恢复全部六个来源、10 条候选、30 秒超时和并行检索。

Right-click one bibliographic item and choose **Search BibTeX…** to search, preview a ranked candidate, and copy its BibTeX. Install `search-bibtex.xpi` from the gear menu in **Tools → Plugins**. In **Settings → Search BibTeX**, choose and reorder sources, set the result limit and timeout, and toggle parallel search. Click **Save settings** to apply your choices to the next search.

## 构建

从仓库根目录运行以下命令。本项目在 Node.js 26 和 pnpm 12 下构建，使用参考目录中的 Zotero Plugin Scaffold。当前已验证的 scaffold 修订为 `cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8`。全新检出需先将该修订检出到 `refs/zotero-plugin-scaffold`，构建和宿主测试脚本都会从该路径加载工具。[Scaffold 源码](https://github.com/zotero-plugin-dev/zotero-plugin-scaffold/tree/cf6ac2ee3a67a6bf9a0cc7d1b620de8d2b75eda8)

```bash
pnpm install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold install --frozen-lockfile
pnpm --dir refs/zotero-plugin-scaffold run build:tsdown
pnpm --dir zotero-plugin run build
```

安装包位于 `zotero-plugin/.scaffold/build/search-bibtex.xpi`。esbuild 将 `zotero-plugin/src/search.ts` 和项目的共享检索模块打成浏览器模块。scaffold 将它与菜单入口、窗口及本地化资源一起打包。

## 测试

`pnpm test` 覆盖元数据映射、带来源错误的排序结果和取消请求。宿主测试使用独立的临时文库和模拟网络响应，在无头 Zotero 中验证设置、弹窗绘制和禁用插件时的清理，并逐字核对鼠标或键盘选中的候选、预览和剪贴板文本。

```bash
ZOTERO_PLUGIN_ZOTERO_BIN_PATH=/path/to/zotero pnpm --dir zotero-plugin test
```
