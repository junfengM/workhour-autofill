---
name: workhour-autofill
description: |
  工时自动填报（工时助手 wh.weiheguang.cn）。当用户提到「填工时 / 工时自动填报 / 每天都要飞书授权填工时 /
  帮我自动提交工时 / 补填工时 / 查我的工时 / 改填报的项目工时 / 周末节假日不用填」等需求，或需要
  安装/检查/卸载工时自动填报定时任务时使用。支持：首次一键配置（飞书扫码 + 自动识别历史填报规则）、
  每天定时自动填报（默认 18:35）、周末与法定节假日自动跳过、调休补班日照常填、登录态 7 天自动续期
  （不用每天扫码）、漏填自动补填、手动补填与状态查询。
homepage: https://wh.weiheguang.cn
version: 1.0.0
metadata:
  openclaw:
    emoji: ⏱️
    requires:
      binaries:
        - name: node
          min_version: "18.0.0"
          reason: 运行 .mjs 脚本
        - name: Google Chrome
          min_version: "100"
          reason: 飞书扫码登录与登录态自动续期（headless + CDP）
  security:
    credentials_usage: |
      登录凭证（token）只保存在本机数据目录 ~/.workhour-autofill/token.json，
      只发送给官方接口 https://api.weiheguang.cn/api/working_hour（Authorization 头）。
      不打印 token、不把 token 写入对话、不上传到任何第三方。
    allowed_domains:
      - api.weiheguang.cn
      - wh.weiheguang.cn
      - accounts.feishu.cn
---

# 工时自动填报

把「每天飞书授权 + 手动填工时」变成全自动：首次扫码一次，之后每天定时自动提交（默认 **18:35**），
周末/法定节假日自动跳过，登录态（7 天有效期）在过期前自动静默续期，不需要每天扫码。

## ⛔ 执行前必读（安全与边界）

1. **数据目录在工作区外**：`~/.workhour-autofill/`（可用 `WH_DATA_DIR` 覆盖）。在 DSH 沙箱下读写这里可能被拒，
   此时对该条 bash 命令申请一次 `danger-full-access` 权限即可；**定时任务由 launchd 运行，不受沙箱影响**。
2. **不要打印、外传 token**：不要 `cat token.json` 或把 token 贴进对话/文件。
3. **真实提交前先预览**：对用户明确要求「现在填/补填」时，先跑 `--dry-run` 把要提交的日期与内容给用户看，
   用户确认后再去掉 `--dry-run` 真实提交。定时任务本身会自动提交（这是已授权的行为）。
4. **只支持 macOS 自动定时**（LaunchAgent）。Linux/Windows 只能手动运行脚本，需自行配置 cron/计划任务。
5. 不要修改 `scripts/` 里的代码；用户要改规则请改数据目录下的 `fill-config.json`。
6. 首次扫码必须由用户本人完成：把实时二维码网页地址发给用户，不要截图二维码（飞书二维码约 40 秒过期，截图必失效）。

## 目录与文件

| 项 | 位置 |
| --- | --- |
| 技能目录 `<SKILL_DIR>` | 本 SKILL.md 所在目录（含 `scripts/`、`references/`） |
| 数据目录 | `~/.workhour-autofill/`（`token.json`、`fill-config.json`、`chrome-profile/`、`fill.log`、`fill-records.json`、`login-status.json`） |
| 实时二维码网页 | `http://127.0.0.1:8799/` |
| 工时站点 / 接口 | `https://wh.weiheguang.cn` / `https://api.weiheguang.cn/api/working_hour` |
| 定时任务 label | `com.dsh.workhour-autofill.daily`（18:35）、`com.dsh.workhour-autofill.catchup`（10:05 补漏） |

运行命令前先 `cd "<SKILL_DIR>"`。所有脚本用 Node 运行，建议命令前加 `NODE_USE_ENV_PROXY=0`。

## 一、首次配置（一键）

```bash
cd "<SKILL_DIR>"
NODE_USE_ENV_PROXY=0 node scripts/quickstart.mjs
```

流程：检查 Node/Chrome → 无有效登录态时启动扫码 → 从最近历史工时**自动识别填报规则**
（项目/工作类型/工时，取最常见的组合）→ 写入 `~/.workhour-autofill/fill-config.json` →
dry-run 试算 → 安装 macOS 定时任务（每天 18:35 填报 + 次日 10:05 补漏）。

- 规则识别不唯一/没有历史时会返回 `need_rule_choice: true`（含候选 `candidates`/`ranked`/`projects`/`work_types`），
  此时问用户选哪组，或让用户直接改 `fill-config.json`；也可用 `--rule "finance_id,tech_id,work_type_id,hours"` 指定。
- **识别到的规则要跟用户确认**：输出 `rule.details` 里带项目名和工作类型名，方便直接给用户看。
- 不想装定时任务加 `--no-schedule`；想改时间加 `--time 18:35`。

### 需要用户扫码时怎么做

```bash
# 后台运行（阻塞等待扫码），成功后会保存 token 并退出
NODE_USE_ENV_PROXY=0 node scripts/wh-login.mjs --timeout 900000
```

启动后 2~3 秒读取 `~/.workhour-autofill/login-status.json`（含 `port`），把 **http://127.0.0.1:8799/** 发给用户，
让用户用手机「飞书 App」扫屏幕上的二维码并点「确认登录」。之后轮询该文件，`phase` 变成 `success` 即登录成功
（或命令退出码 0）。二维码自动刷新，用户随时扫屏幕上的当前码即可。

## 二、日常操作（命令表）

| 用户意图 | 命令 |
| --- | --- |
| 现在填今天的工时（真实提交） | `node scripts/wh-fill.mjs` |
| 只看会提交什么（不提交） | `node scripts/wh-fill.mjs --dry-run` |
| 补填过去 N 天漏掉的 | `node scripts/wh-fill.mjs --lookback 10`（可加 `--dry-run` 预览） |
| 补本月+上月所有漏填 | `node scripts/wh-fill.mjs --all-missing` |
| 填指定日期 | `node scripts/wh-fill.mjs --date 2026-12-04` |
| 只续期登录态（不填） | `node scripts/wh-fill.mjs --renew` |
| 重新扫码登录 | `node scripts/wh-login.mjs` |
| 查某天状态 | `node scripts/wh-api.mjs daily --date 2026-12-04` |
| 查某天明细 | `node scripts/wh-api.mjs detail --date 2026-12-04` |
| 查项目/工作类型 | `node scripts/wh-api.mjs projects` / `node scripts/wh-api.mjs types` |
| 查历史列表 | `node scripts/wh-api.mjs list --start 2026-11-01 --end 2026-12-04` |
| 看定时任务状态 | `launchctl print gui/$(id -u)/com.dsh.workhour-autofill.daily` |
| 立即测试定时任务 | `launchctl kickstart -k gui/$(id -u)/com.dsh.workhour-autofill.daily` |
| 重装/改时间 | `node scripts/setup-launchd.mjs --time 18:35` |
| 卸载定时任务 | `node scripts/setup-launchd.mjs --uninstall` |

退出码：`0` 正常（含跳过）；`2` 需要人工扫码；`1` 出错；`3` 规则需要用户确认。

## 三、填报规则

> ⚠️ **规则是每个人自己的**（项目/工作类型/工时/备注都可能不同）。`quickstart` 只根据**当前登录用户自己**
> 的历史工时自动识别，不使用任何写死的项目；识别结果会写在输出 `rule` 里（含项目名/类型名），
> 需要向用户确认。不对时用 `node scripts/quickstart.mjs --force-rule --rule "finance_id,tech_id,work_type_id,hours[,remark]"` 修正；
> 新员工没有历史时，先把 `wh-api.mjs projects` / `types` 的列表给用户选，再用 `--rule` 指定。

- 先查 `daily_status`，只有 **`status = 0` 且 `required_hours > 0`** 才提交；已提交/假期一律跳过。
- **周末、法定节假日**：系统返回「应填 0h / 假期无需填写」→ 跳过。
- **调休补班日**（周末但系统要求填 8h）→ 照常填（`fillMakeupWorkdays: true`）。
- 未来日期不填；配置的工时合计必须等于 `required_hours`，否则报错不提交。
- 提交后自动复查 `status = 1`（工时已提交）才算成功。
- `fill-config.json` 结构（详见 `fill-config.example.json`）：
  ```json
  {
    "skipWeekends": true,
    "fillMakeupWorkdays": true,
    "schedule": { "hour": 18, "minute": 35, "catchupHour": 10, "catchupMinute": 5, "catchupLookback": 10 },
    "details": [{ "finance_project_id": 123, "tech_project_id": 456, "work_type_id": 1, "hours": 8, "remark": "" }]
  }
  ```
  已知对应关系可用 `wh-api.mjs projects` / `types` 查询；多段工作就往 `details` 里加对象（合计小时=应填工时）。

## 四、故障排查

| 现象 | 处理 |
| --- | --- |
| 退出码 2 / `need_scan` | 飞书登录态失效：跑 `node scripts/wh-login.mjs`，把 `http://127.0.0.1:8799/` 发给用户扫码 |
| 提示找不到 Chrome | 安装 Google Chrome，或设置 `WH_CHROME_BIN=/path/to/chrome` |
| `Operation not permitted`（写 `~/.workhour-autofill` / `~/Library/LaunchAgents`） | 这是 DSH 沙箱，申请一次 `danger-full-access` 重试；定时任务不受影响 |
| 定时任务没跑 | 看 `~/.workhour-autofill/fill.log`、`fill.err.log`；`launchctl print gui/$(id -u)/com.dsh.workhour-autofill.daily`；漏跑会在开机后补跑，次日 10:05 还有兜底补填 |
| 换过 Node 版本后定时任务失效 | 定时任务里写的是当前 Node 绝对路径，重新跑 `node scripts/setup-launchd.mjs` 即可 |
| 想换填报项目/工时 | 让用户改 `~/.workhour-autofill/fill-config.json`，或 `--rule` 重新指定；改完 `node scripts/wh-fill.mjs --dry-run` 验证 |

## 五、分享给别人

1. 使用分享包（`workhour-autofill-v1.0.0.zip`）：里面有给接收方 Agent 的执行说明 **AGENT_SETUP.md**、
   一键安装脚本 **install.sh**、以及技能本体；也可用单文件安装器 `workhour-autofill-install.mjs`。
2. 对方怎么用：把 zip（或安装器）发给他的 **AI 助手**（DSH / Claude Code / Cursor / Codex / 任意能执行命令的
   agent 都行），说「按 AGENT_SETUP.md 安装配置」即可。**本工具不依赖 DSH**：`AGENT_SETUP.md` 里全是
   普通 shell 步骤，任何 agent 都能独立完成；DSH 用户只是额外支持 `--skills-dir ~/.dsh/skills` 的安装方式。
3. 手动方式：解压/复制 `workhour-autofill/` 到 `~/.dsh/skills/`，重启 DSH 或新开会话即可被识别；
   首次运行 `node scripts/quickstart.mjs`（扫码一次，请用后台任务运行，二维码网页地址发给用户）。
4. 每个人的数据都在各自的 `~/.workhour-autofill/`，技能目录里不含任何账号信息，可直接分享。

## 六、技术原理

飞书扫码登录（二维码 40 秒 TTL → 本地实时二维码网页）、headless Chrome + CDP、
登录态静默续期、工时接口与填报逻辑等细节见 **`references/技术方案.md`**。
