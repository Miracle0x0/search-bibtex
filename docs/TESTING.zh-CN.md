# 测试说明

## 根目录校验

安装依赖后，在仓库根目录运行以下基础校验。Vitest 使用模拟响应覆盖 CLI、共享内核和 Zotero 适配层；类型检查涵盖源码、脚本和测试；构建产物输出到 `dist/main.js`。

```bash
pnpm test
pnpm typecheck
pnpm build
node dist/main.js --help
```

## 单元测试覆盖范围

| 测试模块 | 对应文件 |
|---|---|
| 配置解析与校验 | `tests/config.test.ts` |
| PDF 元数据抽取与查询生成 | `tests/metadata.test.ts` |
| 多源检索、记录归一化与错误上报 | `tests/search.test.ts` |
| 终端按键、实时过滤、尺寸适配、背压重绘与 TTY 清理 | `tests/selection.test.ts` |
| CLI 参数与子命令行为 | `tests/cli.test.ts` |
| BibTeX 抓取、校验、生成与格式化 | `tests/bibtex.test.ts` |
| `.bib` 解析与保留 citation key 更新 | `tests/bibtex-file.test.ts` |
| Zotero 条目映射、设置兼容性、取消信号与超时控制 | `zotero-plugin/test/search.test.ts` |
| Zotero 更新规划、`Extra` 与创作者合并、冲突检测及条件撤销 | `zotero-plugin/test/update.test.ts` |

## Zotero 宿主测试

首次运行前，请先按[插件构建说明](../zotero-plugin/README.md#构建)准备好 scaffold。

宿主测试入口为 `zotero-plugin/host-test/selector.test.js`，它会在独立测试配置中启动真实的无头 Zotero，并用模拟书目响应（包含 HTTP 429 和 503 场景）验证：

- 候选列表选择、BibTeX 预览渲染、剪贴板复制以及插件偏好设置读写。
- 内置 BibTeX Translator 解析与条目类型变更时的字段联动迁移。
- 非破坏性事务写入、提交前外部改动冲突复核、条件撤销以及保存前异常恢复。
- 禁用插件时的资源清理。

运行前将 `ZOTERO_PLUGIN_ZOTERO_BIN_PATH` 指向本机 Zotero 可执行文件的绝对路径。当前工作区在 Git 忽略的 `.local-tools/zotero/10.0.8-linux-x86_64/` 下保留了 Linux x86_64 版 Zotero 10.0.8（全新检出可将 Zotero 解压到此处，或指向本机已安装路径）。在仓库根目录执行：

```bash
ZOTERO_PLUGIN_ZOTERO_BIN_PATH="$PWD/.local-tools/zotero/10.0.8-linux-x86_64/zotero" pnpm --dir zotero-plugin test
pnpm --dir zotero-plugin run build
```

宿主测试会以测试模式覆写 `.scaffold/build/`，因此跑完测试后建议再执行一次生产构建，重新生成可分发的 `zotero-plugin/.scaffold/build/search-bibtex.xpi`。Zotero 进程退出后可直接删除 `zotero-plugin/.scaffold/test/`，下次测试会自动重建临时配置与测试文献库。

## 端到端 PDF 测试

端到端测试会读取 `tests/pdfs/` 中的本地 PDF 样本，并向真实外部书目数据库发起请求：

```bash
make test-e2e
```

`scripts/e2e-pdfs.ts` 会校验其 `samples` 数组中指定的三份样本，完整走通 PDF 解析、联网检索、排序和索引 `0` 选择流程，并核对标题与 BibTeX 首行。当 `tests/pdfs/` 不存在或为空时，测试会自动跳过；一旦目录中放入了文件，就需要备齐全部三份样本，且任意来源报错都会导致测试失败。

## 二进制检查

构建并验证当前平台的可执行文件：

```bash
make binary
```

Linux x64 检查示例：

```bash
./dist-bin/linux-x64/search-bibtex --help
./dist-bin/linux-x64/search-bibtex config-defaults
```

Windows 检查示例：

```powershell
dist-bin\win-x64\search-bibtex.exe --help
dist-bin\win-arm64\search-bibtex.exe --help
```

构建全部目标平台二进制：

```bash
make build-binaries
```

在 Linux 上交叉构建的 macOS 可执行文件默认未签名，分发前请在 macOS 机器上签名：

```bash
codesign --sign - dist-bin/macos-x64/search-bibtex
codesign --sign - dist-bin/macos-arm64/search-bibtex
```

## 文档变更校验

修改文档后，至少运行一次空白与格式检查：

```bash
git diff --check
```

如果改动涉及命令名称、命令行选项、配置项或默认来源顺序，请在同一变更中同步更新中英文 README、配置文档、架构文档和 `SKILL.md`。
