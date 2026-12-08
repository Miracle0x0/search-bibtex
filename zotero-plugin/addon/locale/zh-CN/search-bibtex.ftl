search-bibtex-menu =
    .label = 搜索 BibTeX…
search-bibtex-searching = 正在检索书目来源…
search-bibtex-found = 找到 { $count } 个候选条目
search-bibtex-empty = 没有匹配的候选条目
search-bibtex-loading-candidates = 正在各书目来源中检索匹配候选…
search-bibtex-empty-candidates = 在已启用的来源中未找到匹配的候选条目。
search-bibtex-failed = 检索失败
search-bibtex-candidates = 按匹配度排序的候选条目
search-bibtex-candidates-count = 共 { $count } 项
search-bibtex-authors-more = { $authors } 等
search-bibtex-diff-empty-list = 当前选项下没有需要变更的字段。
search-bibtex-preview = BibTeX — 第 { $position }/{ $count } 项 · { $source }
search-bibtex-copied = 已复制 BibTeX
search-bibtex-close = 关闭
search-bibtex-sources = 检索来源和优先级
search-bibtex-source-help = 勾选要检索的来源。列表中越靠前的来源，排序时的来源得分越高。建议在下方配置 API Key 后再启用 Semantic Scholar。
search-bibtex-credentials = API 密钥与礼貌池配置
search-bibtex-credentials-help = 可选配置各数据源的 API Key 或联系邮箱，用于脱离共享匿名池以避免 429 限流。仅保存在本地 Zotero 首选项中。
search-bibtex-openalex-api-key = OpenAlex API Key
search-bibtex-openalex-api-key-input =
    .placeholder = 可选，免费注册可享 $1/天独立额度
search-bibtex-semantic-scholar-api-key = Semantic Scholar API Key
search-bibtex-semantic-scholar-api-key-input =
    .placeholder = 推荐填写，可获得独立 1 req/s 配额
search-bibtex-crossref-mailto = Crossref 礼貌池邮箱
search-bibtex-crossref-mailto-input =
    .placeholder = you@example.org（提升 Crossref 并发与速率）
search-bibtex-crossref-plus-api-token = Crossref Plus Token
search-bibtex-crossref-plus-api-token-input =
    .placeholder = 可选，仅 Metadata Plus 付费用户需要
search-bibtex-show-api-keys = 显示 API Key 和 Token
search-bibtex-search-behavior = 检索行为
search-bibtex-move-up = 上移
    .aria-label = 将 { $source } 上移
search-bibtex-move-down = 下移
    .aria-label = 将 { $source } 下移
search-bibtex-limit = 最多返回的候选数
search-bibtex-timeout = 检索超时（秒）
search-bibtex-parallel = 并行检索各来源
search-bibtex-save = 保存设置
search-bibtex-reset = 恢复默认设置
search-bibtex-saved = 设置已保存，下次检索时生效。
search-bibtex-restored = 已恢复默认设置。
search-bibtex-choose-source = 请至少选择一个来源。
search-bibtex-invalid-email = Crossref 礼貌池邮箱格式无效，请填写有效邮箱或留空。
search-bibtex-settings-read-error = 无法加载已保存的设置（{ $detail }）。点击「恢复默认设置」可重置。
search-bibtex-settings-save-error = 无法保存设置：{ $detail }
search-bibtex-settings-reset-error = 无法恢复默认设置：{ $detail }
search-bibtex-settings-link-error = 无法打开帮助链接：{ $detail }

search-bibtex-update-settings = 条目更新设置
search-bibtex-update-mode-label = 默认更新模式
search-bibtex-update-mode-overwrite = 更新已有并补全缺失
search-bibtex-update-mode-fill-empty = 仅补全空白字段
search-bibtex-update-item-type = 允许更新条目类型（例如从预印本转为会议论文）
search-bibtex-update-citation-key = 同时更新引用键（Citation Key）

search-bibtex-update-preview-heading = 条目变更预览
search-bibtex-diff-field = 字段
search-bibtex-diff-before = 原值
search-bibtex-diff-after = 目标值
search-bibtex-diff-item-type = 条目类型
search-bibtex-diff-empty = （空）
search-bibtex-diff-downgrade-hint = 已有正式条目降为预印本需显式勾选。
search-bibtex-diff-linked-moved = 类型转换联动（字段迁移）
search-bibtex-diff-linked-cleared = 类型转换联动（目标类型不支持，已清空）
search-bibtex-diff-linked-role = 类型转换联动（创作者角色重映射）
search-bibtex-diff-linked-arxiv-preserved = 类型转换联动（原 arXiv 编号已保留到 Extra）
search-bibtex-diff-linked-publisher-cleared = 类型转换联动（未将 arXiv 仓库名写入出版社）

search-bibtex-update-parsing = 正在解析候选 BibTeX…
search-bibtex-update-no-changes = 当前选项下没有可写入的变更。
search-bibtex-update-readonly = 条目为只读状态，无法更新。
search-bibtex-update-deleted = 条目已被删除或移至回收站。
search-bibtex-update-not-regular = 仅支持更新普通书目条目。
search-bibtex-update-parse-error = 解析 BibTeX 失败，无法更新：{ $detail }
search-bibtex-update-parse-empty = Translator 未返回任何条目。
search-bibtex-update-parse-multiple = Translator 返回了 { $count } 条记录，预期应为 1 条。
search-bibtex-update-parse-non-regular = 解析结果不是普通书目条目（{ $itemType }）。
search-bibtex-update-identifier-conflict = 保留现有 Extra 中的 { $key }（{ $existing }）；候选值为 { $candidate }。
search-bibtex-update-type-blocked-conflict = 因 Extra 中的 { $key } 与保留原预印本编号冲突，已取消本次类型转换。
search-bibtex-update-external-conflict = 条目已被外部修改（{ $fields }），已刷新预览，请重新确认后再更新。
search-bibtex-update-tx-failed = 更新失败：{ $detail }
search-bibtex-undo-failed = 撤销失败：{ $detail }

search-bibtex-name = 搜索 BibTeX
search-bibtex-window-item = { search-bibtex-name } — { $item }
search-bibtex-unnamed-item = 未命名条目
search-bibtex-bibtex = BibTeX
search-bibtex-bibtex-placeholder =
    .placeholder = 选择候选条目即可预览 BibTeX。
search-bibtex-update-placeholder = 选择候选条目后，即可在此预览字段变更。
search-bibtex-update-mode-picker =
    .aria-label = 条目更新模式
search-bibtex-bibtex-splitter =
    .aria-label = 调整候选列表和 BibTeX 预览的高度
search-bibtex-workspace-splitter =
    .aria-label = 调整检索区和条目变更预览的宽度

search-bibtex-search = 检索
search-bibtex-retry = 重新检索
search-bibtex-custom-search = 自定义查询
search-bibtex-custom-query-active = 自定义查询生效中
search-bibtex-reset-query = 恢复条目检索
search-bibtex-query-kind =
    .aria-label = 查询类型
search-bibtex-query-title = 标题
search-bibtex-query-value =
    .aria-label = 自定义查询
    .placeholder = 留空则使用条目中的信息
search-bibtex-query-invalid-doi = 请输入有效的 DOI 或 DOI 链接。
search-bibtex-query-invalid-arxiv = 请输入有效的 arXiv 编号或链接。
search-bibtex-search-unavailable = 检索未完成，可以在此重试。
search-bibtex-basis = 检索依据为 { $values }
search-bibtex-basis-pending = 正在查找条目中的检索信息…
search-bibtex-basis-pdf =
    { $count ->
        [0] 检索依据为 PDF 首页
       *[other] 检索依据为 { $values } · 已读取 PDF 首页
    }
search-bibtex-source-issues = 有 { $count } 个来源遇到问题
search-bibtex-search-issue = 检索错误详情
search-bibtex-open-settings = 打开设置…
search-bibtex-paper-page = 论文页面
search-bibtex-score-query =
    { $query ->
        [url] URL
        [doi] DOI
        [arxiv] arXiv 编号
        [title-author] 标题和作者
       *[title] 标题
    }
search-bibtex-score =
    .title = 按{ search-bibtex-score-query }匹配
        标题 { $title } · 作者 { $author } · 年份 { $year } · 标识符 { $identifier } · 来源 { $source }

search-bibtex-copy = 复制 BibTeX
    .title = 复制 BibTeX（在候选列表中按 { $modifier }+C 或 Enter）
search-bibtex-copy-confirmed = 已复制 BibTeX
    .title = 复制 BibTeX（在候选列表中按 { $modifier }+C 或 Enter）
search-bibtex-apply-update =
    { $count ->
        [0] 更新条目
       *[other] 更新条目（{ $count } 项）
    }
    .title = 更新条目（{ $modifier }+Enter）
search-bibtex-undo-update = 撤销更新
    .title = 撤销上次更新（{ $modifier }+Z）
search-bibtex-undo-context = { search-bibtex-undo-update }
    .title = 撤销上次从 { $source } 应用的 { $count } 项变更（{ $modifier }+Z）
search-bibtex-update-applying = 正在更新条目…
search-bibtex-update-undoing = 正在撤销上次更新…
search-bibtex-update-ready = 就绪，将应用 { $count } 项变更。
search-bibtex-update-applied = 条目已更新（已应用 { $count } 项变更）。
search-bibtex-undo-applied = 已撤销上次更新（恢复 { $count } 项变更）。
search-bibtex-undo-retained-external =
    { $externalCount ->
        [0] { "" }
       *[other] 保留了以下字段的外部修改：{ $conflicts }。
    }
search-bibtex-undo-retained-linked =
    { $linkedCount ->
        [0] { "" }
       *[other] 条目类型无法回退，因此保留了以下变更：{ $linked }。
    }
search-bibtex-undo-partial = 已部分撤销（恢复 { $undone } 项）。{ search-bibtex-undo-retained-external }{ search-bibtex-undo-retained-linked }
search-bibtex-undo-all-conflicted = 未能撤销任何改动。{ search-bibtex-undo-retained-external }{ search-bibtex-undo-retained-linked }

search-bibtex-diff-select-all =
    .aria-label = 选择所有可批量选中的变更
    .title = 选择所有可批量选中的变更。降为预印本需单独勾选。
search-bibtex-diff-type-locked = Extra 中有冲突的 arXiv 编号，无法转换条目类型。
search-bibtex-diff-expand = 展开
search-bibtex-diff-collapse = 收起

search-bibtex-unsaved = 有未保存的更改。
search-bibtex-reset-confirmation = 确定恢复默认设置？这会清除已保存的 API 凭证与 Crossref 联系邮箱，并丢弃未保存的更改。
search-bibtex-reset-confirm = 确认恢复
search-bibtex-reset-cancel = 取消
search-bibtex-invalid-limit = 请将最多返回的候选数设为 1 到 { $max } 之间的整数。
search-bibtex-invalid-timeout = 请将检索超时设为 1 到 { $max } 秒之间的整数。
search-bibtex-parallel-help = 同时请求已启用的来源可缩短等待时间。关闭后将按优先级依次检索。
search-bibtex-update-settings-help = 更新只修改书目元数据，附件、笔记、标注、标签和分类会保留。
search-bibtex-source-usenix-help = USENIX 会议论文集与论文页面，也支持从 PDF 封面提取线索。
search-bibtex-source-dblp-help = 计算机科学会议论文和期刊记录。
search-bibtex-source-arxiv-help = 预印本及 arXiv 编号检索。
search-bibtex-source-crossref-help = 出版方提交的元数据及 DOI 查询。
search-bibtex-source-openalex-help = 跨学科的学术出版物。
search-bibtex-source-doi-help = 通过 DOI 解析服务直接获取 BibTeX。
search-bibtex-source-semantic-scholar-help = 学术论文及引用元数据。
search-bibtex-credential-set = 已配置
search-bibtex-key-recommended = 建议配置 API Key
search-bibtex-contact-recommended = 建议填写联系邮箱
search-bibtex-credential-name =
    { $field ->
        [openalexApiKey] { search-bibtex-openalex-api-key }
        [semanticScholarApiKey] { search-bibtex-semantic-scholar-api-key }
        [crossrefMailto] { search-bibtex-crossref-mailto }
       *[crossrefPlusApiToken] { search-bibtex-crossref-plus-api-token }
    }
search-bibtex-clear-credential = 清空
    .aria-label = 清空{ search-bibtex-credential-name }
search-bibtex-show-credential = 显示
    .aria-label = 显示{ search-bibtex-credential-name }
search-bibtex-hide-credential = 隐藏
    .aria-label = 隐藏{ search-bibtex-credential-name }
search-bibtex-drag-source =
    .title = 拖动以调整 { $source } 的顺序
search-bibtex-openalex-api-key-help = 获取 API Key
search-bibtex-semantic-scholar-api-key-help = 申请 API Key
search-bibtex-crossref-mailto-help = 了解礼貌池
search-bibtex-crossref-plus-api-token-help = 了解 Metadata Plus
