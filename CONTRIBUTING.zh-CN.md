# 开发指南

CLI 和 Zotero 插件共享同一套 TypeScript 检索、排序与 BibTeX 格式化核心。以下命令均在仓库根目录执行。CLI 兼容 Node.js 20 及以上版本，两个客户端目前共同验证的开发环境为 Node.js 26 与 pnpm 12。

```bash
pnpm install --frozen-lockfile
pnpm run dev --help
pnpm test
pnpm typecheck
pnpm build
node dist/main.js config-defaults
```

## 修改入口

| 改动范围 | 主要文件 | 验证方式 |
|---|---|---|
| CLI 命令、PDF 提取或 `.bib` 文件更新 | `src/cli.ts`、`src/pdf.ts`、`src/metadata.ts`、`src/bibtex-file.ts` | 运行上方根目录校验，可用 `pnpm run dev metadata paper.pdf` 检查本地 PDF。 |
| 终端交互选择器 | `src/selection*.ts`、`src/clipboard.ts` | `pnpm exec vitest run tests/selection.test.ts tests/cli.test.ts` |
| 共享检索、排序与 BibTeX 处理 | `src/search.ts`、`src/ranking.ts`、`src/bibtex.ts` | 同时运行根目录测试和 Zotero 宿主测试。 |
| Zotero 菜单、设置页、选择器或条目更新 | `zotero-plugin/src/`、`zotero-plugin/addon/` | 构建指定版本的 scaffold、运行宿主测试，再打包可安装的 XPI。详见[插件构建](zotero-plugin/README.md#构建)与[宿主测试](docs/TESTING.zh-CN.md#zotero-宿主测试)。 |

`refs/zotero-plugin-template/` 仅作插件结构参考，构建与测试脚本会从 `refs/zotero-plugin-scaffold/` 加载工具链。这两个目录以及本地 Zotero 可执行文件均已被 Git 忽略。

## 开发约束

- 运行时代码、构建脚本、skill 和 CLI 均不依赖 Paperlib 内部包、组件或插件生命周期。
- 不将 Grok search 接入 CLI、插件或库 API；它仅可用于开发期的资料检索。
- 不通过静默降级、伪造成功结果、吞掉异常或临时截断来掩盖真实错误。
- 内置来源与自定义来源的真实故障都必须以异常或 `sourceErrors` 形式明确暴露。
- 涉及用户可见行为的改动（命令参数、配置字段、输出结构、来源逻辑或 Zotero 界面）需在同一变更中同步更新测试与中英文文档。
- 严禁提交 API key、token、cookie、私有 PDF 样本或含敏感信息的日志。

## 专项检查

- **CLI 二进制打包**：`make binary` 构建当前平台，`make build-binaries` 构建全部平台。
- **联网 PDF 端到端验证**：备好 `scripts/e2e-pdfs.ts` 指定的三份样本后运行 `make test-e2e`。
- **文档检查**：运行 `git diff --check`。

更多参考见[架构说明](docs/ARCHITECTURE.zh-CN.md)、[配置说明](docs/CONFIGURATION.zh-CN.md)、[测试说明](docs/TESTING.zh-CN.md)和[发布流程](RELEASING.zh-CN.md)。
