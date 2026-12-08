# Releasing

When a push to `main` changes the root `package.json` version, GitHub Actions verifies the CLI and Zotero plugin versions and builds the release assets. After the builds pass, it creates an annotated `v<version>` tag at the pushed commit and publishes the CLI archives, `search-bibtex.xpi`, and `SHA256SUMS.txt` to the corresponding GitHub Release. When first enabled, the workflow also publishes the current version if it has no tag.

After publishing a stable XPI, the workflow publishes the `update.json` from the same build to the dedicated `release` prerelease. Zotero uses this public manifest to find the versioned XPI. The workflow keeps the manifest on the newest stable version when older releases are rebuilt.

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

To release a version, update `package.json`, `zotero-plugin/package.json`, `src/cli.ts`, and both changelogs together and merge the changes into `main`. You can also push a `v*` tag to trigger a release, or manually run the `release` workflow in Actions with an existing tag to rebuild and publish it.
