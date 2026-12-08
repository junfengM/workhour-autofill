#!/bin/bash
# 构建分享包：zip（含 install.sh / AGENT_SETUP.md / 给同事的话）+ 单文件自解压安装器
# 用法: bash tools/build-share.sh [输出目录，默认 ./dist]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "${1:-$ROOT/dist}"
DIST="$(cd "${1:-$ROOT/dist}" && pwd)"
VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT/meta.json','utf8')).version)")"
SHARE_NAME="workhour-autofill-$VERSION"
STAGE="$(mktemp -d "$DIST/.stage.XXXXXX")"
trap 'rm -rf -- "$STAGE"' EXIT
SHARE="$STAGE/$SHARE_NAME"
mkdir -p "$SHARE/workhour-autofill"

# 技能本体
for item in SKILL.md AGENT_SETUP.md fill-config.example.json site-config.example.json meta.json scripts references; do
  cp -R "$ROOT/$item" "$SHARE/workhour-autofill/"
done
chmod +x "$SHARE/workhour-autofill/scripts/"*.mjs 2>/dev/null || true

# 分享包外层：安装脚本 + 给接收方 Agent 的说明 + 给同事的话
cp "$ROOT/install.sh" "$SHARE/install.sh"
cp "$ROOT/AGENT_SETUP.md" "$SHARE/AGENT_SETUP.md"
cp "$ROOT/docs/分享给别人.md" "$SHARE/给同事的话.md"
chmod +x "$SHARE/install.sh"

# zip
( cd "$STAGE" && zip -r "$STAGE/$SHARE_NAME.zip" "$SHARE_NAME" -x "*.DS_Store" >/dev/null )

# 单文件自解压安装器
node "$ROOT/tools/gen-installer.mjs" "$SHARE/workhour-autofill" "$STAGE/workhour-autofill-install.mjs"
mv -f -- "$STAGE/$SHARE_NAME.zip" "$STAGE/workhour-autofill-install.mjs" "$DIST/"
echo "✅ 构建完成："
ls -lah "$DIST"
