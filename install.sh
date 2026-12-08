#!/bin/bash
# 工时自动填报 - 安装脚本
# 适用于两种布局：git 仓库根目录（本文件与 SKILL.md 同级） / 分享包（./workhour-autofill/）
# 用法:
#   bash install.sh                              # 安装到 ~/.agent-skills/workhour-autofill
#   bash install.sh --skills-dir ~/.dsh/skills   # 安装到 DSH 技能目录
#   bash install.sh --skills-dir ~/.claude/skills
#   bash install.sh --dir /path/to/workhour-autofill
set -euo pipefail

SRC_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -f "$SRC_DIR/SKILL.md" ]; then
  SKILL_SRC="$SRC_DIR"
elif [ -f "$SRC_DIR/workhour-autofill/SKILL.md" ]; then
  SKILL_SRC="$SRC_DIR/workhour-autofill"
else
  echo "❌ 找不到 SKILL.md（请在本仓库根目录或分享包解压目录里运行）" >&2
  exit 1
fi

DEST="$HOME/.agent-skills/workhour-autofill"
while [ $# -gt 0 ]; do
  case "$1" in
    --skills-dir|--dest) DEST="$2/workhour-autofill"; shift 2 ;;
    --dir) DEST="$2"; shift 2 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

command -v node >/dev/null 2>&1 || { echo "❌ 未找到 node，请先安装 Node.js >= 22" >&2; exit 1; }

node -e 'if (Number(process.versions.node.split(".")[0]) < 22) { console.error("需要 Node.js >= 22"); process.exit(1); }'

mkdir -p "$DEST"
for item in SKILL.md AGENT_SETUP.md fill-config.example.json site-config.example.json meta.json scripts references; do
  [ -e "$SKILL_SRC/$item" ] && cp -R "$SKILL_SRC/$item" "$DEST/"
done
chmod +x "$DEST/scripts/"*.mjs 2>/dev/null || true

echo "✅ 已安装到: $DEST"
echo
echo "下一步（Agent 请按 AGENT_SETUP.md 执行；用户可忽略）："
echo "  1. cd \"$DEST\""
echo "  2. NODE_USE_ENV_PROXY=0 node scripts/quickstart.mjs   # 后台运行，首次需要用户手机飞书扫码"
echo "  3. 把 http://127.0.0.1:8799/ 发给用户扫码确认"
echo
echo "说明："
echo "  - 数据目录: ~/.workhour-autofill/（token、配置、日志、Chrome 登录态；不含在技能目录里）"
echo "  - 自动定时任务仅 macOS 支持（LaunchAgent）；其他系统可手动运行或自行配置 cron"
