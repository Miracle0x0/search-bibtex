# 变更记录

## 0.1.5

- 修复升级到 Zotero 11 后插件被自动禁用的问题。从条目右键菜单选择「搜索 BibTeX…」时，检索窗口会在对应的文献库窗口中打开。

## 0.1.4

- Zotero 根据选中的 PDF 附件检索 USENIX 官方 BibTeX。独立 PDF 支持检索和复制 BibTeX。
- Zotero 检索窗口支持按标题、DOI 或 arXiv 编号自定义查询，可调整面板大小，并支持高亮字段差异和批量勾选。

## 0.1.3

- CLI 和 Zotero 插件可通过受支持的 USENIX 官方 PDF 链接和已迁移的旧论文集获取出版方 BibTeX。按标题检索时，可用官网研讨会议程 URL 或会议名和年份限定范围。
- Zotero 可从 PDF 附件封面找到论文页。父条目只有文件名时，也可用首页印刷标题检索。更新时写入已核实的公开论文页 URL，复制时保留出版方原始 BibTeX。

## 0.1.2

- CLI 和 Zotero 插件现可从 USENIX 论文页读取官方 BibTeX。可直接使用论文页 URL，也可通过 DBLP 按标题定位。已知会议和年份时，可在会议议程中按标题查找。
- PDF 检索现在能识别 USENIX 封面。更新 `.bib` 时，即使条目缺少标题，也可通过 USENIX 论文页 URL 补全引用。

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
