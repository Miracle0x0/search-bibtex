import { copyFile } from "node:fs/promises";

const dist = ".scaffold/build";

export default {
  name: "Search BibTeX",
  id: "search-bibtex@miracle0x0.github.io",
  namespace: "search-bibtex",
  xpiName: "search-bibtex",
  source: ["addon", "src", "../src"],
  dist,
  build: {
    assets: ["addon/**/*"],
    define: { version: "{{version}}" },
    fluent: { prefixFluentMessages: false, prefixLocaleFiles: false, dts: false },
    esbuildOptions: [{
      entryPoints: ["src/search.ts", "src/settings.ts", "src/update.ts", "src/diff-parts.ts"],
      outdir: `${dist}/addon/content`,
      outExtension: { ".js": ".mjs" },
      bundle: true,
      format: "esm",
      platform: "browser",
      // The Zotero 8.0 release runs on Firefox 140 ESR.
      target: "firefox140"
    }],
    hooks: {
      "build:copyAssets": () => Promise.all(["LICENSE", "THIRD-PARTY.txt"].map(name => copyFile(`../${name}`, `${dist}/addon/${name}`)))
    }
  },
  test: {
    entries: ["host-test"],
    startArgs: ["-headless"],
    watch: false,
    prefs: {
      "network.proxy.type": 1,
      "network.proxy.http": "127.0.0.1",
      "network.proxy.http_port": 1,
      "network.proxy.ssl": "127.0.0.1",
      "network.proxy.ssl_port": 1,
      "network.proxy.no_proxies_on": "localhost, 127.0.0.1"
    }
  }
};
