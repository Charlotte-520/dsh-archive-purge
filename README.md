# dsh-archive-purge · 归档彻底删除

[DeepSeek Harness](https://deepseek.com) (DSH) 插件 / plugin：在左侧栏新增 **「归档清理 / Purge archived」** 页面，选择已归档的对话并**完全删除**它们。

DSH ships archiving but no deletion — the persistence seam documents pruning as "out-of-band backend maintenance". This plugin owns that out-of-band operation for archived sessions only.

## 做什么 / What it does

一次删除，四处清干净 / One action clears all durable traces:

| 移除 / Removes | 位置 / Where |
|---|---|
| 完整会话日志（含全部历史格式代际）/ full session logs, every format generation | `~/.dsh/sessions/<project>/<session>/` |
| 投影缓存记录 / projection-cache record | `~/.dsh/storages/session_projcache/sessions/<id>.json` |
| 归档标记 / archive-set membership | via `workspaceRegistry.unarchiveSession` |
| 侧栏条目 / sidebar rows | client list refresh after purge |

- 子会话随父对话一并删除 / subagent sub-sessions are deleted with their parent
- 仍在内存中打开的会话会被跳过并提示，关闭后可再删 / sessions still open in memory are skipped with a hint
- 批量 ≥10 项需输入 `DELETE` 确认 / bulk deletes (≥10) require typing `DELETE`

## 不做什么 / What it never touches

- 共享附件库（内容寻址、跨会话共享）/ the shared content-addressed attachment store
- 工作目录中已生成的文件 / files already written to your working directories
- 由这些对话 fork 出的其他对话（fork 各自保留历史副本）/ conversations forked from these sessions
- 系统临时目录的工具溢出文件（DSH 自动清理）/ tool-spill files in the OS temp directory

## 安装 / Install

**最快 / Fastest**：打开 DeepSeek Harness → 左侧栏 **插件 / Plugins** → **添加插件 / Add plugin** → 直接粘贴本仓库地址：

```text
https://github.com/Charlotte-520/dsh-archive-purge
```

DSH 会自动 clone 并安装启用，无需下载、无需 GitHub 账号。
DSH clones and installs it for you — no download, no GitHub account needed.

其他 / Otherwise:

1. 下载本仓库（`git clone` 或 **Code → Download ZIP** 并解压）。
   Download or clone this repository.
2. 打开 DeepSeek Harness → 左侧栏 **插件 / Plugins** → **添加插件 / Add plugin** → 选择本目录（包含 `package.json` 的文件夹）。
   In DSH open **Plugins → Add plugin** and pick this folder (the one containing `package.json`).
3. 安装即启用。重启应用或等待热更新后，左侧栏出现「归档清理」。
   Installing enables it. After a restart (or hot reload), the sidebar shows **Purge archived**.

也可以发布到 npm 后按包名安装 / You can also `npm publish` it and install by package name.

## 使用 / Usage

打开「归档清理」→ 列表显示所有已归档对话（标题、日期、工作目录、日志大小、子会话数）→ 勾选 → **彻底删除** → 确认。仍在使用的条目显示「仍在使用」，先关闭对应对话标签页。

Open the page, tick the conversations, hit **Purge**, confirm. Rows marked *still open* need their conversation tab closed first.

## 兼容 / Compatibility

Built and verified against DSH `0.2.2-rc.5` (desktop profile). Requires the standard composition: session persistence (JSONL), workspace registry, projection cache, and the web client. Host half registers two authenticated owner-only fetch routes (`/api/archive-purge/list`, `/api/archive-purge/purge`); the purge route additionally requires `confirm: true`.

## 开发 / Development

- `index.js` — Host half: fetch routes + purge operation (unarchive, delete log directory, delete cache record).
- `client.js` — Client half: sidebar entry (`sidebar.panellist`), main panel (`main`), confirm dialog in `shell.overlay`.
- `cordis.patch.yml` — bundle patch inserting the Host row.
- 本地调试可在 DSH 的 Plugins 页面直接添加本目录；修改代码后重启应用加载新的 Host 模块代际。

## License

MIT
