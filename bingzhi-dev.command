#!/bin/bash
# 双击这个文件进入「改界面」模式：改完前端代码，浏览器自动刷新，不用重新构建。
# 日常使用请用 bingzhi.command。
cd "$(dirname "$0")/app" || exit 1

pause() { read -r -p "  按回车关闭…" _; }

if ! command -v node >/dev/null 2>&1; then
  echo "  没有找到 Node.js，先装：https://nodejs.org （LTS，v22.5 以上）"
  pause
  exit 1
fi

if ! node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)"; then
  echo "  当前 Node $(node -v) 太旧，需要 v22.5 以上。"
  pause
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "  安装前端依赖…"
  npm install --silent || { echo "  安装失败，检查网络"; pause; exit 1; }
fi

echo ""
echo "  冰知 · 改界面模式"
echo "  浏览器地址：http://127.0.0.1:5173"
echo "  改 web/src/ 下的文件，保存后浏览器自动刷新"
echo "  关掉这个窗口即停止"
echo ""

npm run dev
pause
