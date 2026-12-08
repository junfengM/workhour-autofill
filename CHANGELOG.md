# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本](https://semver.org/lang/zh-CN/)。

## 1.0.1（源码）

- 移除实际部署默认值；在本机配置站点并重新登录。凭证绑定到部署且仅保存必要字段。
- 只有用户确认并通过只读试跑才保存建议规则、安装定时任务；提交后未确认则报错。
- 最低要求 Node.js 22；CI 使用模拟工时接口跑回归测试。


## [1.0.0] - 2026-12-05

### 新增

- 飞书扫码登录：本地实时二维码网页 + headless Chrome/CDP 驱动，二维码自动刷新（飞书二维码约 40s 过期）。
- 登录态静默续期：token（JWT，7 天）过期前 24h 自动重新授权，无需每天扫码。
- 每日自动填报：默认 18:35 提交当天工时，次日 10:05 兜底补填漏掉的日期（macOS LaunchAgent）。
- 周末/节假日自动跳过；调休补班日（周末但系统要求工时）照常填报。
- 填报规则按人识别：只从当前登录用户自己的历史工时推断项目/工作类型/工时组合，
  最近连续一致优先；无法确定时返回候选或项目列表供用户确认（`--rule` 指定）。
- 一键初始化 `quickstart.mjs`：环境检查 → 登录 → 规则识别 → dry-run → 安装定时任务。
- 便捷 CLI：`wh-fill.mjs`（填报/补填/预览）、`wh-api.mjs`（状态/明细/项目/类型查询）、
  `setup-launchd.mjs`（定时任务安装/卸载/改时间）。
- 可作为 AI Agent 技能使用：`SKILL.md` + `AGENT_SETUP.md` + `install.sh`，
  任何能执行命令的 Agent（DSH / Claude Code / Cursor / Codex 等）均可完成安装配置。
- 分享包构建：`tools/build-share.sh` 生成 zip 与单文件自解压安装器 `workhour-autofill-install.mjs`。
