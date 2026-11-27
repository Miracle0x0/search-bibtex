# Releasing

The GitHub Actions release workflow packages CLI binaries from `dist-bin/<platform-arch>/` and publishes them to the `main-latest` release. The Zotero plugin tracks its own version in `zotero-plugin/package.json` and is packaged separately as an `.xpi` (see the [plugin build guide](zotero-plugin/README.md#build-from-source)).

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

When bumping the CLI version, update `package.json`, `src/cli.ts`, and both changelogs.
