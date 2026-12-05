# AGENT_SETUP.md —— 给「接收方 AI 助手」的执行说明

> 你是任何 AI 助手（DSH / Claude Code / Cursor / Codex / 通义灵码 / 自建 Agent 等），
> 只要能执行 shell 命令、读写本机文件，就可以独立完成本任务，**不需要 DSH**。
> 用户把「工时自动填报工具」交给了你，请按下面步骤安装并配置好。
> 目标网站：工时助手 `https://wh.weiheguang.cn`。配置完成后，用户每天 18:35 的工时会被自动提交，
> 周末/法定节假日自动跳过，飞书登录态自动续期（不用每天扫码）。
>
> ⚠️ **每个同事的项目/任务/工时可能不同**：不要用任何写死的项目。本工具会自动读取**该用户自己**的历史工时
> 来识别规则，并请你向用户确认；确认不对时用 `--rule` 指定。

---

## 0. 前置条件检查

```bash
node -v                                   # 需要 >= 18
ls "/Applications/Google Chrome.app" >/dev/null 2>&1 && echo CHROME_OK   # macOS Chrome
# Linux: 检查 google-chrome / chromium；Windows: 检查 chrome.exe
```

- **自动定时任务仅 macOS**（LaunchAgent）。如果用户不是 macOS：仍可安装并手动使用（`node scripts/wh-fill.mjs`
  等命令可用），但每天自动填报需要用户自己配 cron/计划任务；请如实告知这个限制，可给出 cron 示例：
  `35 18 * * * cd <安装目录> && NODE_USE_ENV_PROXY=0 /path/to/node scripts/wh-fill.mjs >> ~/.workhour-autofill/fill.log 2>&1`
- 找不到 Chrome：请用户安装 Google Chrome，或用 `WH_CHROME_BIN=/path/to/chrome` 指定浏览器路径。

## 1. 安装文件

在用户给你的压缩包/文件夹里执行（**如果你拿到的是 `git clone` 的仓库，也一样：仓库根目录就是技能目录**）：

```bash
bash install.sh                    # 默认安装到 ~/.agent-skills/workhour-autofill
# 或按你所在 Agent 的习惯指定目录：
# bash install.sh --skills-dir ~/.dsh/skills
# bash install.sh --skills-dir ~/.claude/skills
```

如果你拿到的是**单文件安装器** `workhour-autofill-install.mjs`，直接运行：

```bash
node workhour-autofill-install.mjs --skills-dir <安装目录>
```

安装后你会得到 `<安装目录>/workhour-autofill/`，里面有 `SKILL.md`、`AGENT_SETUP.md`、`scripts/` 等。

> **权限提示**：如果执行环境有沙箱（例如 DSH 的 workspace-write、容器只读挂载），写 `$HOME` 下目录可能被拒。
> 遇到 `Operation not permitted` / `Permission denied`：请求用户批准一次更高权限（如 DSH 的 `danger-full-access`），
> 或让脚本/文件改写到可写目录（用 `--skills-dir` / `WH_DATA_DIR` 指定）。
> 所有操作只写本机文件，不上传任何数据。

## 2. 首次配置（需要用户扫码一次）

```bash
cd <安装目录>/workhour-autofill
NODE_USE_ENV_PROXY=0 node scripts/quickstart.mjs
```

**这是一条会等待用户扫码的长任务，不要同步阻塞执行。** 请用你的后台执行能力（后台 bash / `nohup` / 子进程）：

```bash
cd <安装目录>/workhour-autofill
nohup env NODE_USE_ENV_PROXY=0 node scripts/quickstart.mjs > ~/workhour-quickstart.log 2>&1 &
```

然后：

1. 等 3~5 秒，读取数据目录里的登录状态文件 `~/.workhour-autofill/login-status.json`，取出 `port`（默认 8799）；
2. 把 **http://127.0.0.1:8799/** 发给用户，并告诉用户：
   「用手机上的 **飞书 App** 扫屏幕上自动刷新的二维码，然后在手机上点『确认登录』」
   （二维码约 40 秒过期，但网页会自动刷新，扫当前屏幕上的码即可；**不要截图二维码**，一定发这个本地网址）；
3. 轮询 `~/.workhour-autofill/login-status.json`，`phase` 变成 `success` 即登录成功
   （或后台进程退出码为 0）；
4. quickstart 会**只根据当前用户自己的历史工时**识别填报规则（项目/工作类型/工时/备注），
   写入 `~/.workhour-autofill/fill-config.json`，并安装每天 **18:35** 的定时填报 + 次日 **10:05** 的补漏任务；
   输出里的 `rule` 字段会带上项目名、工作类型名和识别依据（例如「最近连续 3 天的填报完全一致」）；
5. **必须把识别到的规则告诉用户并确认**，例如：
   「识别到你平时填的是：项目『X』/ 工作类型『Y』/ 8 小时，备注空，对吗？」
   - 如果不对：让用户说明要填什么，然后执行
     `node scripts/quickstart.mjs --force-rule --rule "<财务项目id>,<技术项目id>,<工作类型id>,<工时>[,备注]"`；
   - 如果用户想选别的项目：先运行 `node scripts/wh-api.mjs projects` 和 `node scripts/wh-api.mjs types`
     拿到 id 列表给用户选；
6. 如果输出里出现 `need_rule_choice: true`（历史不统一 / 工时与应填不一致 / 新员工没有历史），
   处理方式：
   - 输出里会带 `candidates`（历史候选组合）、`ranked`、`required_hours`，把它们列给用户确认；
   - 如果是 `projects` / `work_types` 列表（说明该账号还没有历史工时）：让用户从中选项目、类型和每天工时，
     再用 `--rule` 重跑；
   - 也可以让用户直接编辑 `~/.workhour-autofill/fill-config.json`（格式见 `fill-config.example.json`）。

> 远程机器提示：二维码网页只监听本机 127.0.0.1。如果用户不在这台机器前面，可让用户通过
> `ssh -L 8799:127.0.0.1:8799 user@host` 转发端口后在本地浏览器打开。

## 3. 完成后向用户汇报（建议话术）

> ✅ 工时自动填报已配置好：每天 18:35 自动提交工时（周末/节假日自动跳过，漏填次日 10:05 自动补），
> 飞书登录态会在过期前自动续期，不用每天扫码。需要时可手动补填或查看状态，直接跟我说就行。

并附上验证结果（quickstart 输出的 `steps` / dry-run 结果）。

## 4. 验证清单（请逐项完成）

```bash
cd <安装目录>/workhour-autofill
export NODE_USE_ENV_PROXY=0

# ① 登录是否有效
node scripts/wh-api.mjs me
# ② 今天状态
node scripts/wh-api.mjs daily --date "$(date +%F)"
# ③ 试运行（不真实提交）
node scripts/wh-fill.mjs --dry-run --lookback 3 --include-today
# ④ 定时任务是否注册（仅 macOS）
launchctl print "gui/$(id -u)/com.dsh.workhour-autofill.daily" | grep -E "state|runs"
# ⑤ 立即测试一次定时任务（仅 macOS）
launchctl kickstart -k "gui/$(id -u)/com.dsh.workhour-autofill.daily"
sleep 5; tail -5 ~/.workhour-autofill/fill.log
```

全部正常后，配置完成。

## 5. 常用后续操作

| 用户需求 | 命令（在技能目录下执行） |
| --- | --- |
| 现在补填今天 | `node scripts/wh-fill.mjs` |
| 补填过去 10 天 | `node scripts/wh-fill.mjs --lookback 10` |
| 只看会填什么 | `node scripts/wh-fill.mjs --dry-run` |
| 改填报项目/工时 | 改 `~/.workhour-autofill/fill-config.json`，或 `--rule` |
| 改每日时间（仅 macOS） | `node scripts/setup-launchd.mjs --time 18:35` |
| 重新扫码 | `node scripts/wh-login.mjs` |
| 卸载定时任务（仅 macOS） | `node scripts/setup-launchd.mjs --uninstall` |

## 6. 排障速查

| 现象 | 处理 |
| --- | --- |
| 退出码 2 / `need_scan` | 飞书登录态失效：`node scripts/wh-login.mjs`，把 `http://127.0.0.1:8799/` 发给用户扫码 |
| `Operation not permitted` | 沙箱限制：申请更高权限重试，或用 `WH_DATA_DIR` / `--skills-dir` 指向可写目录 |
| 找不到 Chrome | 安装 Chrome 或 `WH_CHROME_BIN=/path/to/chrome` |
| 定时任务没跑（macOS） | 看 `~/.workhour-autofill/fill.log`、`fill.err.log`；`launchctl print gui/$(id -u)/com.dsh.workhour-autofill.daily` |
| 换了 Node 版本 | 重新运行 `node scripts/setup-launchd.mjs`（定时任务写的是 Node 绝对路径） |
| 非 macOS | 自动定时不可用，改用 cron/计划任务，或每次手动运行；脚本本身可跨平台（需 Node + Chrome） |

## 7. 安全边界（请遵守）

- `~/.workhour-autofill/token.json` 是用户的登录凭证：**不要 cat、不要打印、不要发给任何人/任何第三方**。
- 所有请求只发往 `api.weiheguang.cn` / `wh.weiheguang.cn` / `accounts.feishu.cn`。
- 真实提交（不带 `--dry-run`）会写用户的工时系统；除已授权的定时任务外，手动真实提交前先给用户看 dry-run 结果并确认。
- 技能目录里不含任何账号信息，可安全转发；每个用户的数据各自保存在自己的 `~/.workhour-autofill/`。

更多细节见 `workhour-autofill/SKILL.md` 与 `workhour-autofill/references/技术方案.md`。
