# 工时自动填报（workhour-autofill）

> **告别每天「飞书授权 + 手动填工时」。** 一个可以交给 AI Agent 安装配置的工时自动填报工具：
> 首次扫码一次，之后每天定时自动提交工时；周末/节假日自动跳过；登录态过期自动静默续期（不用每天扫码）；漏填自动补。

**简体中文** | [English](README_EN.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org)
[![Platform](https://img.shields.io/badge/auto--schedule-macOS-lightgrey?logo=apple)](docs/常见问题.md)
[![Release](https://img.shields.io/github/v/release/junfengM/workhour-autofill?label=release)](https://github.com/junfengM/workhour-autofill/releases)

> 本项目针对「飞书网页 OAuth 登录 + 工时填报」类系统实现，需先配置经授权的部署，仓库不提供真实站点默认值。见「[适配其它站点](#-适配其它站点)」。

---

## ✨ 特性

| 能力 | 说明 |
| --- | --- |
| 🔐 飞书扫码登录 | 首次扫码一次；登录态保存在本机独立 Chrome profile 中，不接触你的日常浏览器 |
| ♾️ 自动续期 | 系统 token 为 JWT（7 天），过期前 24h 自动静默重新授权，**不需要每天扫码** |
| ⏰ 每日自动填报 | 默认每天 **18:35** 自动提交当天工时；次日 **10:05** 兜底补填漏掉的日期 |
| 🏖️ 周末/节假日跳过 | 以系统 `daily_status` 为准；法定节假日自动跳过，**调休补班日**照常填 |
| 🧠 按人识别规则 | 每个人的项目/工作类型/工时不同：自动从**本人历史工时**识别填报组合，并提示确认 |
| 🤖 任意 Agent 可装 | 零第三方依赖，只需 Node.js + 本机 Chrome；可交给 DSH / Claude Code / Cursor / Codex 等任意 AI 助手配置 |
| 🧩 可作为技能使用 | 附带 `SKILL.md`（Agent 技能说明）与 `AGENT_SETUP.md`（安装流程），开箱即用 |
| 🖥️ 纯本地 | 无服务器、无遥测；凭证只在你电脑上 |

## 🧭 工作原理

```mermaid
flowchart LR
    A[手机飞书扫码] --> B[OAuth 回调 code]
    B --> C[换取系统 token<br/>JWT 7 天]
    C --> D[每天 18:35 定时任务]
    D --> E{/wh/daily_status}
    E -->|status=0 待填| F[POST /wh/submit<br/>按本人规则填报]
    E -->|已提交 / 假期| G[跳过]
    C -. 过期前 24h .-> H[headless Chrome<br/>静默重新授权]
```

- 登录：本地起一个**实时二维码网页**（`http://127.0.0.1:8799/`），用 headless Chrome + CDP 驱动飞书授权页
  （飞书二维码只有约 40 秒有效期，网页会自动刷新，所以扫屏幕上的码即可）。
- 填报：调用工时系统接口，先查当天状态，只有「待填且应填工时 > 0」才提交，提交后复查确认。
- 定时：macOS LaunchAgent 负责每天触发；电脑休眠错过会在唤醒后补跑。

更细的接口、填坑记录见 **[references/技术方案.md](references/技术方案.md)**。

> **升级提示：** 请用当前 `main` 源码安装。已发布的 v1.0.0 下载包不包含这些安全修复。

## 🚀 快速开始

### 环境要求

- **Node.js ≥ 22**
- **Google Chrome**（Edge / Chromium 亦可，用 `WH_CHROME_BIN` 指定路径）
- **自动定时任务仅 macOS**；Linux/Windows 可以安装并手动填报，或自行配置 cron/计划任务

### 方式一：交给你的 AI Agent（推荐）

把当前 `main` 源码（或从其重新构建的安装包）发给你的 AI 助手，说：

> 这是「工时自动填报」工具，请按包里的 **AGENT_SETUP.md** 帮我安装配置好。

Agent 会自己安装、拉起二维码网页，你只需要：打开它给的本机网址 → 用手机飞书扫码 → 完成。
之后它会自动识别你的填报规则并安装每日定时任务。

### 方式二：手动安装

```bash
git clone <this-repo> workhour-autofill && cd workhour-autofill
bash install.sh                       # 默认安装到 ~/.agent-skills/workhour-autofill

cd ~/.agent-skills/workhour-autofill
# 先按下文配置本机 site-config.json
export NODE_USE_ENV_PROXY=0           # 如有系统代理，避免本地 CDP 请求走代理
node scripts/quickstart.mjs           # 首次：扫码和预览规则，不启用定时任务
```

`quickstart` 会打印实时二维码网页地址（默认 `http://127.0.0.1:8799/`），用手机飞书扫码并确认登录即可。

> 也可以装进你所用 Agent 的技能目录，例如：
> `bash install.sh --skills-dir ~/.dsh/skills`（DSH）、`bash install.sh --skills-dir ~/.claude/skills`（Claude Code）。

## 🛠 日常使用

在安装目录下执行（`cd ~/.agent-skills/workhour-autofill`）：

| 需求 | 命令 |
| --- | --- |
| 立即填今天的工时 | `node scripts/wh-fill.mjs` |
| 只看会填什么（不提交） | `node scripts/wh-fill.mjs --dry-run` |
| 补填过去 10 天漏掉的 | `node scripts/wh-fill.mjs --lookback 10` |
| 补本月+上月所有漏填 | `node scripts/wh-fill.mjs --all-missing` |
| 只续期登录态 | `node scripts/wh-fill.mjs --renew` |
| 重新扫码登录 | `node scripts/wh-login.mjs` |
| 查某天状态 / 明细 | `node scripts/wh-api.mjs daily --date 2026-01-05` / `node scripts/wh-api.mjs detail --date 2026-01-05` |
| 查项目 / 工作类型 | `node scripts/wh-api.mjs projects` / `node scripts/wh-api.mjs types` |
| 改每日填报时间 | `node scripts/setup-launchd.mjs --time 18:35` |
| 卸载定时任务 | `node scripts/setup-launchd.mjs --uninstall` |

## ⚙️ 配置

数据目录：`~/.workhour-autofill/`（可用 `WH_DATA_DIR` 覆盖）

| 文件 | 说明 |
| --- | --- |
| `fill-config.json` | 填报规则（项目/工作类型/工时/备注、周末策略、定时时间），`quickstart` 自动生成，可手动修改 |
| `token.json` | 登录凭证（自动续期；**请勿提交/外传**） |
| `chrome-profile/` | 飞书登录态（headless Chrome profile） |
| `fill.log` / `fill.err.log` | 运行日志 |
| `fill-records.json` | 最近 100 次运行记录 |

`fill-config.json` 示例见 [fill-config.example.json](fill-config.example.json)：

```json
{
  "skipWeekends": true,
  "fillMakeupWorkdays": true,
  "schedule": { "hour": 18, "minute": 35, "catchupHour": 10, "catchupMinute": 5, "catchupLookback": 10 },
  "details": [
    { "finance_project_id": 123, "tech_project_id": 456, "work_type_id": 1, "hours": 8, "remark": "" }
  ]
}
```

项目/工作类型的 id 以 `node scripts/wh-api.mjs projects` / `types` 的实际返回为准，**不要照抄示例**。

### 🎯 适配其它站点

仅用于你有权操作的工时系统。将 `site-config.example.json` 复制到数据目录为 `site-config.json`，
把三个示例值替换为管理员提供的实际配置。此文件只留本机，不提交。环境变量可临时覆盖同名设置。

首次运行会返回确认码。核对项目、工时、补填范围后，使用相同参数加 `--confirm-rule <确认码>` 重跑。
仅在只读试跑成功后保存和启用。升级旧版需先配置站点并重新扫码，旧 token 不会发往新配置。旧版定时任务如无需继续运行，先卸载。

| 环境变量 | 对应本地字段 | 说明 |
| --- | --- | --- |
| `WH_SITE_ORIGIN` | `siteOrigin` | 站点 origin（回调地址为 `<origin>/login`） |
| `WH_API_BASE` | `apiBase` | 业务 API 前缀 |
| `WH_FEISHU_CLIENT_ID` | `feishuClientId` | 飞书应用 client_id |
| `WH_DATA_DIR` | `~/.workhour-autofill` | 数据目录 |
| `WH_CHROME_BIN` | 自动探测 | Chrome/Edge 可执行文件 |
| `WH_CDP_PORT` / `WH_QR_PORT` | `9222` / `8799` | 调试端口 / 二维码网页端口 |

## 🔐 安全与隐私

- 登录凭证（token）只保存在本机 `~/.workhour-autofill/token.json`，**只发送给工时系统 API**，不上传任何第三方。
- 所有网络请求仅涉及：工时站点、工时 API、`accounts.feishu.cn`（飞书授权）。
- 新构建的安装包不内置实际部署或个人填写信息。旧提交、旧下载中的公开元数据不由此变更清除。
- 自动化操作的是**你本人账号**的工时填报，请遵守所在公司的管理制度。

## ⚠️ 免责声明

本项目为个人开源的**非官方工具**，与工时系统及飞书官方无任何关联，按「现状」提供、不提供任何担保。
使用前请确认符合公司相关规定；因使用本工具造成的任何问题（包括填错工时、账号异常等）由使用者自行承担。

## 🧩 目录结构

```
.
├── SKILL.md                 # Agent 技能说明（触发条件、命令表、约束）
├── AGENT_SETUP.md           # 给接收方 Agent 的安装配置说明
├── install.sh               # 一键安装（支持仓库 / 分享包两种布局）
├── meta.json                # 技能元数据
├── fill-config.example.json # 配置示例
├── scripts/
│   ├── quickstart.mjs       # 一键初始化：扫码 → 识别规则 → 试运行 → 装定时任务
│   ├── wh-fill.mjs          # 自动填报主脚本（核心）
│   ├── wh-login.mjs         # 交互式扫码登录
│   ├── login-lib.mjs        # 飞书登录 / 静默续期
│   ├── setup-launchd.mjs    # macOS 定时任务安装/卸载
│   ├── wh-api.mjs           # 工时接口查询 CLI
│   ├── lib.mjs              # 公共库（CDP / API / 配置 / 路径）
│   └── cdp.mjs              # CDP 调试小工具
├── references/技术方案.md    # 原理与踩坑记录
├── docs/                    # 分享话术、FAQ
└── tools/                   # 构建分享包 / 生成单文件安装器
```

## 👩‍💻 开发

```bash
# 语法检查
for f in scripts/*.mjs tools/*.mjs; do node --check "$f"; done

# 构建分享包（zip + 单文件安装器）
bash tools/build-share.sh dist/

# 单文件安装器 dry-run 测试
node dist/workhour-autofill-install.mjs --dir /tmp/installed --dry-run
```

CI（GitHub Actions）会在 Node 22/24 × Linux/macOS 上做语法检查与构建测试，见 `.github/workflows/ci.yml`。

欢迎 Issue / PR。提交前请确保没有把 `token.json`、`fill-config.json`、`chrome-profile/` 等本地数据带进来（`.gitignore` 已覆盖）。

## 📄 License

[MIT](LICENSE) © 2026 miaojunfeng
