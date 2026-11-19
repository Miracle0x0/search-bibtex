# Search BibTeX for Zotero

在 Zotero 8–10 的文献库中右键单个普通条目，选择 **搜索 BibTeX…**。插件读取标题、作者、年份、DOI 和现代格式的 arXiv 编号，使用项目内置的六个来源和默认排序权重检索。选中候选即可预览并复制 BibTeX。关闭窗口会取消待完成的请求。某个来源返回 429 时，窗口会同时显示错误和其他来源的结果。

在 Zotero 的 **工具 → 插件** 中打开齿轮菜单，选择 **从文件安装插件**，再选择 `search-bibtex.xpi`。XPI 内含检索引擎，用户无需安装 Node.js 或 CLI。操作只读取文库已有的条目元数据，复制结果由用户确认。

Right-click one bibliographic item and choose **Search BibTeX…** to search, preview a ranked candidate, and copy its BibTeX. Install `search-bibtex.xpi` from the gear menu in **Tools → Plugins**. The extension includes the search engine and uses its built-in sources and settings.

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

`pnpm test` 覆盖元数据映射、带来源错误的排序结果和取消请求。宿主测试使用独立的临时文库、模拟网络响应和剪贴板，在 Zotero 中验证右键菜单、候选预览、复制以及禁用插件时的清理。

```bash
ZOTERO_PLUGIN_ZOTERO_BIN_PATH=/path/to/zotero pnpm --dir zotero-plugin test
```
