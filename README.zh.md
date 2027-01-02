# @miorin/dsh-iceberg

[English](README.md) | 中文

**冰山一角**（Tip of the iceberg）为 DeepSeek Harness 右侧栏提供与原生「文件」页同构的代码量文件树，
底层由 [`@miorin/tokei-napi`](../../packages/tokei-napi/README.zh.md) 驱动，无需用户预装 `tokei` CLI。

## 特性

- 可从右侧栏引导卡片（紧跟原生「文件」）或原生「文件」页顶栏快捷按钮一键打开。
- 提供三种视图排序选项：**按代码量混排**（默认）、**目录优先 · 按代码量**、**按名称排序**；临时切换不覆盖详情页默认值。
- 在插件详情页设置默认排序和是否计入测试、文档、锁文件，使用同一份 DSH 配置的客户端共享这些默认值。
  顶栏临时切换只影响当前页签。「文件」页快捷按钮的显示设置仅保存在当前浏览器或桌面端。
- 语言比例条、可点击语言芯片与语义分面开关（`源码`、`+测试`、`+文档`、`+锁`）在前端内存零延迟重算目录汇总行数。
- 按文件名或子路径即时筛选并高亮命中字符，自动展开匹配祖先路径，按 `Esc` 还原。
- 与版本工作台共用 `<workspace>/.kanon/repositories.json` 与「管理仓库」弹窗（支持 Git 与 Jujutsu），
  自动按递归深度 1 与已配置规则扫描被外层 `.gitignore` 忽略的嵌套仓库（各自遵守自身 `.gitignore` 并去重
  linked worktree），存在未纳入深度 2 嵌套仓时给出安静可关闭的轻量提示。
- 内置可协作取消的 `tokei` 原生模块，并在智能体写入文件后按变更路径增量刷新。
- 手动刷新失败时，仍可查看当前工作区上次扫描的统计和时间，点击「重试」即可重新扫描。

## 安装与检查

安装 `@miorin/dsh-iceberg` 即可使用。
从源码开发时先构建共享偏好包，再运行插件检查。

```sh
pnpm --dir ../../packages/dsh-client-preferences install --frozen-lockfile
pnpm install --offline --ignore-scripts
pnpm test
pnpm run check
```

设计与说明见 [DESIGN.md](DESIGN.md) 与 [docs/README.md](docs/README.md)。
