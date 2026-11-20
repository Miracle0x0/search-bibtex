# 开发指南

CLI 和 Zotero 插件共享 TypeScript 检索、排序和 BibTeX 格式化代码。以下命令从仓库根目录执行。CLI 的运行时目标为 Node.js 20 或更高版本；两个客户端共同验证过的开发环境是 Node.js 26 和 pnpm 12。

```bash
pnpm install --frozen-lockfile
pnpm run dev --help
pnpm test
pnpm typecheck
pnpm build
node dist/main.js config-defaults
```

## 修改入口

| 改动 | 主要文件 | 验证方式 |
|---|---|---|
| CLI 命令、PDF 提取或更新 BibTeX 文件 | `src/cli.ts`、`src/pdf.ts`、`src/metadata.ts`、`src/bibtex-file.ts` | 执行上方根目录校验。可用 `pnpm run dev metadata paper.pdf` 检查本地 PDF。 |
| 终端交互选择 | `src/selection*.ts`、`src/clipboard.ts` | `pnpm exec vitest run tests/selection.test.ts tests/cli.test.ts` |
| 共享检索与排序 | `src/search.ts`、`src/ranking.ts`、`src/bibtex.ts` | 执行根目录测试和 Zotero 宿主测试。 |
| Zotero 菜单、设置或预览 | `zotero-plugin/src/`、`zotero-plugin/addon/` | 构建指定修订的 scaffold，运行宿主测试，再生成可安装的 XPI。见[插件构建](zotero-plugin/README.md#构建)和[宿主测试](docs/TESTING.zh-CN.md#zotero-宿主测试)。 |

`refs/zotero-plugin-template/` 用于参考插件结构，插件的构建和测试脚本从 `refs/zotero-plugin-scaffold/` 加载工具。这两个检出目录和本地 Zotero 可执行程序均由 Git 忽略。

## 改动原则

- 不在运行时代码、构建脚本、skill 或 CLI 中依赖 Paperlib 内部包或插件生命周期。
- 不把 Grok search 接入 CLI 或库 API；它只能作为开发期资料检索工具。
- 不新增静默 fallback、模拟成功路径、吞错逻辑或临时边界限制来掩盖问题。
- 改动用户可见行为（包括命令参数、配置字段、输出结构和来源行为）时，同步更新测试和中英文文档。
- 不提交 API key、token、cookie、PDF 私有样本或包含秘密的日志。
- 自定义来源和内置来源都必须把真实错误暴露为异常或 `sourceErrors`。

## 专项校验

改动 CLI 打包时，`make binary` 构建当前平台，`make build-binaries` 构建全部目标。验证联网 PDF 检索时，`make test-e2e` 使用脚本指定的三份本地样本。文档改动执行 `git diff --check`。详见[测试说明](docs/TESTING.zh-CN.md)和 [CLI 发布流程](RELEASING.zh-CN.md)。

模块边界见[架构](docs/ARCHITECTURE.zh-CN.md)，CLI 参数和自定义来源见[配置](docs/CONFIGURATION.zh-CN.md)。
