#!/bin/bash
# 双击这个文件就能启动「冰知」。关掉窗口即停止。
cd "$(dirname "$0")/app" || exit 1

echo ""
echo "  冰知 · 正在启动"
echo ""

pause() { read -r -p "  按回车关闭…" _; }

if ! command -v node >/dev/null 2>&1; then
  echo "  没有找到 Node.js。先装一个：https://nodejs.org （选 LTS，v22.5 以上）"
  echo ""
  pause
  exit 1
fi

# node:sqlite 从 22.5 才有，只比大版本会放过 22.0–22.4
if ! node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)"; then
  echo "  当前 Node 版本 $(node -v) 太旧，需要 v22.5 以上。"
  echo "  去 https://nodejs.org 装最新的 LTS 版本。"
  echo ""
  pause
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "  第一次运行，安装前端依赖（约 1 分钟）…"
  npm install --silent || { echo "  安装失败，检查网络后重试"; pause; exit 1; }
fi

# 每次都重新构建（约 1 秒）：改过前端就不会误跑旧界面
echo "  构建界面…"
if ! npm run build --silent >/tmp/bingzhi-build.log 2>&1; then
  echo "  构建失败，最后几行日志："
  tail -12 /tmp/bingzhi-build.log | sed 's/^/    /'
  echo "  日志全文：/tmp/bingzhi-build.log"
  echo ""
  pause
  exit 1
fi

PORT=${BINGZHI_PORT:-8787}
( sleep 1; open "http://127.0.0.1:$PORT" ) &

node server/index.js

echo ""
echo "  已停止。"
pause
