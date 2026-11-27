# 变更记录

## 0.1.1

- CLI 和 Zotero 插件新增 OpenAlex、Semantic Scholar 和 Crossref 凭证配置。Semantic Scholar 改为按需启用。
- 搜索会话按主机控制请求速率，遵守服务端指定的重试间隔，并在批量检索和更新时复用已下载的 BibTeX。
- DBLP 主接口返回验证页时改用 SPARQL 检索。有 DOI 的论文可直接查询 OpenAlex 对应记录。

## 0.1.0

- 统一 CLI 与 Zotero 8–10 插件的初始版本（`0.1.0`）。
- 支持 PDF 元数据提取、标题检索以及保留 citation key 的 `.bib` 文件更新（`update`），内置 DBLP、arXiv、Crossref、OpenAlex、DOI 内容协商和 Semantic Scholar 六个来源。
- 支持 `config.toml`、自定义 HTTP JSON 来源，以及带实时过滤和 BibTeX 预览的交互式终端选择器。
- 新增 Zotero 插件（`search-bibtex.xpi`），支持候选条目排序展示、字段级变更预览、带冲突校验与条件撤销的事务更新以及独立设置面板。
- 支持多平台 CLI 二进制构建，以及由版本标签（`v*`）触发的 GitHub Release 统一打包发布（CLI 压缩包与 Zotero `.xpi`）。
