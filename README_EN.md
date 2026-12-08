# workhour-autofill (English)

> Stop doing "Feishu OAuth + manual timesheet" every day. A locally running, agent-friendly
> auto-timesheet tool: scan a QR code once, then your work hours are submitted automatically
> every day — weekends/holidays are skipped, the Feishu session is renewed silently, and
> missed days are back-filled.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A522-339933?logo=node.js&logoColor=white)](https://nodejs.org)

> Built for the "Feishu web OAuth + timesheet" pattern, with no deployment-specific defaults. Copy `site-config.example.json` to `~/.workhour-autofill/site-config.json` and fill in the values supplied by your administrator. Review the proposed rule and rerun with the emitted `--confirm-rule` value; a successful read-only preview is required before enabling scheduling. Re-scan after upgrading from v1.0.0.
> Other sites with a similar flow can be adapted via `WH_SITE_ORIGIN` / `WH_API_BASE` / `WH_FEISHU_CLIENT_ID`.

## Highlights

- 🔐 One Feishu QR-code login; credentials stay on your machine.
- ♾️ Token is a 7-day JWT; silently re-authorized before expiry — no daily QR scan.
- ⏰ Daily auto-submit at **18:35** and a catch-up run at **10:05** (macOS LaunchAgent).
- 🏖️ Skips weekends and statutory holidays; still fills "make-up workdays".
- 🧠 Learns each user's own rule (project / work type / hours) from their own history.
- 🤖 Zero third-party deps; easy to hand to any AI agent (see `AGENT_SETUP.md`).

## Quick start

```bash
git clone <this-repo> workhour-autofill && cd workhour-autofill
bash install.sh
cd ~/.agent-skills/workhour-autofill
NODE_USE_ENV_PROXY=0 node scripts/quickstart.mjs
```

`quickstart` opens a live QR page at `http://127.0.0.1:8799/`; scan it with the Feishu mobile app.
Or simply forward this repo to your AI agent and say *"install and configure it following AGENT_SETUP.md"*.

Requirements: Node.js ≥ 22, Google Chrome, macOS for the automatic scheduler
(Linux/Windows can run the scripts manually or via cron).

## Docs

- [README (中文, 完整说明)](README.md)
- [AGENT_SETUP.md](AGENT_SETUP.md) — step-by-step setup instructions for AI agents
- [references/技术方案.md](references/技术方案.md) — architecture & pitfalls
- [docs/常见问题.md](docs/常见问题.md) — FAQ

## Disclaimer

Unofficial personal project, not affiliated with the timesheet system or Feishu.
Use at your own risk and make sure it complies with your company's policy.

## License

[MIT](LICENSE) © 2026 miaojunfeng
