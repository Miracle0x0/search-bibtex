# 搜索与凭证配置变更审查

本次改动通过审查。上轮的 3 项问题均已在 Linux 上用真实 Zotero 8.0 和 10.0.8 复验通过，未发现本次改动引入的新问题。

## 上轮问题复验

| 问题 | 两个宿主版本的实测结果 |
|---|---|
| Cookie 隔离缺少有效对照 | 本地服务在普通请求中收到了标记 Cookie；对同一地址使用宿主桥时，自动和手动跳转模式的请求均未携带该 Cookie。[对照与匿名请求断言](zotero-plugin/host-test/selector.test.js#L1371) |
| `redirect: "error"` 仍跟随跳转 | 宿主桥在收到 302 后以 `TypeError` 拒绝请求，目标服务的访问次数保持不变。[跳转断言](zotero-plugin/host-test/selector.test.js#L1381) |
| POST 请求和响应无法保留原始字节 | 通过 `Request` 发送包含零字节和非 UTF-8 字节的 4 字节正文。服务端原样回传后，调用方读到的字节与输入完全一致。[二进制往返断言](zotero-plugin/host-test/selector.test.js#L1388) |

## 验证结果

| 检查 | 结果 |
|---|---|
| 工作区覆盖 | 34 个文件全部核对，跳过 0 个。open-code-review-delegate 选中 19 个文件，另核对 15 个文档、测试和界面文件等变更。 |
| 单元测试 | 9 个测试文件中的 105 项测试全部通过。 |
| Zotero 10.0.8 | 宿主测试 13/13 通过。 |
| Zotero 8.0 | 宿主测试 12/13 通过。唯一失败是禁用插件后 `menu.isConnected` 仍为 `true`。上轮在相同版本上测试基线提交 `491e9a6` 时也出现同一失败（11/12 通过）。[菜单断言](zotero-plugin/host-test/selector.test.js#L252) |
| 构建与格式 | 类型检查、CLI 构建及帮助入口、Zotero 插件生产构建和 `git diff --check` 均通过。 |
| jscpd 精确重复扫描 | 在相同代码范围内，基线 `491e9a6` 为 30 对（3.9%），本次改动为 37 对（3.5%）。 |
| 验证限制 | 工作区缺少 PDF 样本，未运行 PDF 端到端测试。 |
