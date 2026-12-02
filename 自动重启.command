#!/bin/bash
# 双击这个文件 = 开始监听代码改动，改完保存自动重启冰知。
#
# 关掉这个窗口就停止监听（服务本身不受影响，照常运行）。
# 只想重启一次，不改代码：app/tools/service.sh status 看看就行，不必开这个。

cd "$(dirname "$0")/app" || exit 1

# 双击启动时 PATH 很干净，补齐 node（和 bingzhi.command 同一套找法）
for d in /opt/homebrew/bin /usr/local/bin "$HOME"/.nvm/versions/node/*/bin "$HOME"/.workbuddy/binaries/node/versions/*/bin; do
  [ -x "$d/node" ] && PATH="$d:$PATH"
done
export PATH

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  找不到 node。先装一个：https://nodejs.org （LTS，v22.5 以上）"
  echo ""
  read -r -p "  按回车关闭…" _
  exit 1
fi

clear 2>/dev/null
echo ""
echo "  冰知 · 自动重启"
echo ""
node tools/watch.js

echo ""
read -r -p "  按回车关闭这个窗口…" _
