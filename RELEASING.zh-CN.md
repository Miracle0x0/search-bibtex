# 发布流程

推送到 `main` 时，如果根目录 `package.json` 的 `version` 发生变化，GitHub Actions 会校验 CLI 和 Zotero 插件的版本并构建发布产物。构建成功后，工作流会在本次推送的提交上创建附注标签 `v<version>`，将各平台的 CLI 压缩包、`search-bibtex.xpi` 和 `SHA256SUMS.txt` 发布到对应的 GitHub Release。工作流首次启用时也会发布当前尚未打标签的版本。

稳定版 XPI 发布后，工作流会把同一次构建生成的 `update.json` 上传到专用的 `release` 预发布。Zotero 通过这份公开清单找到对应版本的 XPI。重新构建旧版本时，更新清单会继续指向最新的稳定版。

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

发版时，同步更新 `package.json`、`zotero-plugin/package.json`、`src/cli.ts` 和两份更新日志，将变更合入 `main` 即可。也可以直接推送 `v*` 标签触发发布，或在 Actions 中手动运行 `release`，指定已有标签重新构建和发布。
