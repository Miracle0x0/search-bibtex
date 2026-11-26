# 测试

## 根目录校验

安装项目依赖后，在仓库根目录运行。Vitest 使用模拟来源响应，覆盖 CLI、共享内核和 Zotero 适配层。类型检查覆盖 TypeScript 源码、脚本和测试，编译后的 CLI 入口为 `dist/main.js`。

```bash
pnpm test
pnpm typecheck
pnpm build
node dist/main.js --help
```

## 测试范围

| Area | 文件 |
|---|---|
| 配置解析和校验 | `tests/config.test.ts` |
| PDF 元数据和查询生成 | `tests/metadata.test.ts` |
| 多源搜索、归一化和错误暴露 | `tests/search.test.ts` |
| 按键与过滤、终端尺寸、慢速输出下的重绘和 TTY 会话清理 | `tests/selection.test.ts` |
| CLI 参数和命令行为 | `tests/cli.test.ts` |
| BibTeX 获取、生成和规范化 | `tests/bibtex.test.ts` |
| 现有 `.bib` 文件解析和更新 | `tests/bibtex-file.test.ts` |
| Zotero 条目元数据、来源选择、设置兼容性、请求取消和超时 | `zotero-plugin/test/search.test.ts` |
| Zotero 条目更新规划、Extra/创作者合并、冲突检测与条件撤销 | `zotero-plugin/test/update.test.ts` |

## Zotero 宿主测试

按[插件构建说明](../zotero-plugin/README.md#构建)准备 scaffold。宿主用例位于 `zotero-plugin/host-test/selector.test.js`，在独立配置中运行真实的无头 Zotero，用模拟书目响应覆盖 429 和 503，并验证候选选择、预览绘制、剪贴板、设置、内置 BibTeX Translator 解析、类型联动迁移、非破坏性条目更新、提交前冲突复核、条件撤销、保存前异常恢复以及禁用插件时的清理。

`ZOTERO_PLUGIN_ZOTERO_BIN_PATH` 指向 Zotero 可执行文件的绝对路径。本工作区将 Linux x86_64 测试宿主保存在 Git 忽略的 `.local-tools/zotero/10.0.8-linux-x86_64/` 中。全新检出可将 Zotero 解包到该目录，也可使用本机已有安装的路径。在仓库根目录运行：

```bash
ZOTERO_PLUGIN_ZOTERO_BIN_PATH="$PWD/.local-tools/zotero/10.0.8-linux-x86_64/zotero" pnpm --dir zotero-plugin test
pnpm --dir zotero-plugin run build
```

宿主测试会以测试模式重建 `.scaffold/build/`。最后执行生产构建，生成 `zotero-plugin/.scaffold/build/search-bibtex.xpi`。宿主退出后可删除 `zotero-plugin/.scaffold/test/`；下次测试会重新创建其中的配置、文库和测试插件。

## 端到端 PDF 测试

端到端测试会读取 `tests/pdfs/` 下的本地 PDF 样本，并访问真实外部书目信息源：

```bash
make test-e2e
```

`scripts/e2e-pdfs.ts` 使用其 `samples` 数组中列出的三个文件名，通过库 API 完成 PDF 解析、搜索、排序、索引 0 选择，并校验标题与 BibTeX 首行。样本目录缺失或为空时跳过；目录有内容时需要备齐三份样本，来源报错会使测试失败。

## 二进制检查

构建当前平台二进制：

```bash
make binary
```

在 Linux x64 上检查：

```bash
./dist-bin/linux-x64/search-bibtex --help
./dist-bin/linux-x64/search-bibtex config-defaults
```

在 Windows 上对应：

```powershell
dist-bin\win-x64\search-bibtex.exe --help
dist-bin\win-arm64\search-bibtex.exe --help
```

全部平台构建：

```bash
make build-binaries
```

Linux 上交叉构建 macOS 目标时会生成未签名文件。分发前必须在 macOS 上签名：

```bash
codesign --sign - dist-bin/macos-x64/search-bibtex
codesign --sign - dist-bin/macos-arm64/search-bibtex
```

## 文档变更校验

文档变更至少检查：

```bash
git diff --check
```

如果命令名、选项名、配置字段或默认来源顺序发生变化，同步更新中英文 README、配置文档、架构文档和 `SKILL.md`。
