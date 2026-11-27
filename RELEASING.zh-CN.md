# 发布流程

GitHub Actions 发布工作流会在推送版本标签（`v*`，例如 `v0.1.0`）或手动触发 `workflow_dispatch` 时运行。它会校验标签与 `package.json`、`zotero-plugin/package.json` 的版本号一致，打包 `dist-bin/<platform-arch>/` 下的 CLI 二进制并构建 Zotero 插件安装包 `search-bibtex.xpi`，生成 `SHA256SUMS.txt` 后统一发布到对应版本的 GitHub Release。

## 发布前校验

发布前先跑完完整检查：

```bash
make test
make typecheck
make build
make build-binaries
make test-e2e
git diff --check
```

确认本次变更范围和工作区状态：

```bash
git diff
git status --short --branch
```

如需提交，先查看近期提交记录以保持风格一致：

```bash
git log -n 5 --oneline
```

## 干净构建

```bash
make clean
make install
make build-binaries
```

构建完成后，各平台产物位于：

```text
dist-bin/linux-x64/search-bibtex
dist-bin/linux-arm64/search-bibtex
dist-bin/macos-x64/search-bibtex
dist-bin/macos-arm64/search-bibtex
dist-bin/win-x64/search-bibtex.exe
dist-bin/win-arm64/search-bibtex.exe
```

## 产物验证

至少在当前平台实际运行验证一次：

```bash
./dist-bin/linux-x64/search-bibtex --help
./dist-bin/linux-x64/search-bibtex config-defaults
```

请按实际系统与架构替换目录名。Windows 上执行：

```powershell
dist-bin\win-x64\search-bibtex.exe --help
```

在 Linux 上交叉构建生成的 macOS 二进制没有签名，分发前需在 macOS 上完成签名：

```bash
codesign --sign - dist-bin/macos-x64/search-bibtex
codesign --sign - dist-bin/macos-arm64/search-bibtex
```

## 文档同步清单

发布前请核对以下文档是否已同步到最新状态：

- `README.md`
- `zotero-plugin/README.md`
- `CHANGELOG.md` / `CHANGELOG.zh-CN.md`
- `docs/CONFIGURATION.md` / `docs/CONFIGURATION.zh-CN.md`
- `docs/ARCHITECTURE.md` / `docs/ARCHITECTURE.zh-CN.md`
- `docs/TESTING.md` / `docs/TESTING.zh-CN.md`
- `SKILL.md`

版本号变更时，请同步更新 `package.json`、`zotero-plugin/package.json`、`src/cli.ts` 以及 `CHANGELOG.md` 和 `CHANGELOG.zh-CN.md`，并创建附注标签（`git tag -a vX.Y.Z -m "Release vX.Y.Z"`），推送标签后即可触发发布构建。
