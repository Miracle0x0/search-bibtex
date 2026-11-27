# Releasing

The GitHub Actions release workflow triggers on version tags (`v*`, e.g. `v0.1.0`) or manual `workflow_dispatch`. It verifies that the tag matches `package.json` and `zotero-plugin/package.json`, packages CLI binaries from `dist-bin/<platform-arch>/`, builds the Zotero plugin (`search-bibtex.xpi`), generates `SHA256SUMS.txt`, and publishes all assets to the corresponding GitHub Release.

## Pre-Release Verification

Run the full check suite before cutting a release:

```bash
make test
make typecheck
make build
make build-binaries
make test-e2e
git diff --check
```

Review the exact diff and working tree state:

```bash
git diff
git status --short --branch
```

If you are creating a commit, check recent commit messages first to match repository conventions:

```bash
git log -n 5 --oneline
```

## Clean Build

```bash
make clean
make install
make build-binaries
```

Expected binary outputs:

```text
dist-bin/linux-x64/search-bibtex
dist-bin/linux-arm64/search-bibtex
dist-bin/macos-x64/search-bibtex
dist-bin/macos-arm64/search-bibtex
dist-bin/win-x64/search-bibtex.exe
dist-bin/win-arm64/search-bibtex.exe
```

## Smoke-Testing Binaries

Verify at least the binary matching your current platform:

```bash
./dist-bin/linux-x64/search-bibtex --help
./dist-bin/linux-x64/search-bibtex config-defaults
```

Adjust the directory name for your OS/architecture. On Windows:

```powershell
dist-bin\win-x64\search-bibtex.exe --help
```

macOS binaries cross-built on Linux are unsigned. Sign them on macOS before publishing:

```bash
codesign --sign - dist-bin/macos-x64/search-bibtex
codesign --sign - dist-bin/macos-arm64/search-bibtex
```

## Documentation Checklist

Before releasing, make sure these files reflect the latest behavior:

- `README.md`
- `zotero-plugin/README.md`
- `CHANGELOG.md` / `CHANGELOG.zh-CN.md`
- `docs/CONFIGURATION.md` / `docs/CONFIGURATION.zh-CN.md`
- `docs/ARCHITECTURE.md` / `docs/ARCHITECTURE.zh-CN.md`
- `docs/TESTING.md` / `docs/TESTING.zh-CN.md`
- `SKILL.md`

When bumping the version, update `package.json`, `zotero-plugin/package.json`, `src/cli.ts`, `CHANGELOG.md`, and `CHANGELOG.zh-CN.md` together, then create an annotated tag (`git tag -a vX.Y.Z -m "Release vX.Y.Z"`) and push the tag when ready to trigger the release workflow.
