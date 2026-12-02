#!/bin/bash
# 冰知常驻服务管理。
#
# 用法：
#   ./tools/service.sh install     装成开机自启 + 崩溃自动重启（只做一次）
#   ./tools/service.sh status      看跑没跑、跑多久、多少笔记
#   ./tools/service.sh restart     改完代码重启（前端要记得先 build）
#   ./tools/service.sh stop        临时停掉
#   ./tools/service.sh logs        看今天的日志尾巴
#   ./tools/service.sh uninstall   彻底卸掉，恢复成手动启动
#
# 装好之后不需要再双击 bingzhi.command —— 开机自己起，崩了自己回来。

set -u

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="cn.bingzhi.server"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$APP_DIR/data/logs"
LOG_FILE="$LOG_DIR/bingzhi-$(date '+%Y-%m-%d').log"
PORT="${BINGZHI_PORT:-8787}"
UID_NUM="$(id -u)"

health() {
  curl -s -m 2 "http://127.0.0.1:$PORT/api/health" 2>/dev/null
}

write_plist() {
  mkdir -p "$LOG_DIR" "$HOME/Library/LaunchAgents"
  cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/bash</string>
    <string>$APP_DIR/tools/run.sh</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$APP_DIR</string>
  <key>RunAtLoad</key>
  <true/>
  <!-- 只有「非正常退出」才重启：正常停止、端口被占（退出码 0）都不反复拉起 -->
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>5</integer>
  <key>StandardOutPath</key>
  <string>$LOG_DIR/daemon.log</string>
  <key>StandardErrorPath</key>
  <string>$LOG_DIR/daemon.log</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>LANG</key>
    <string>zh_CN.UTF-8</string>
  </dict>
</dict>
</plist>
PLIST_EOF
  chmod +x "$APP_DIR/tools/run.sh"
}

case "${1:-status}" in
  install)
    write_plist
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null
    launchctl bootstrap "gui/$UID_NUM" "$PLIST" || {
      echo "  装载失败。手动执行看看报错："
      echo "    launchctl bootstrap gui/$UID_NUM \"$PLIST\""
      exit 1
    }
    launchctl enable "gui/$UID_NUM/$LABEL" 2>/dev/null
    # 等它真正能响应，而不是「命令返回了就算成功」
    for i in $(seq 1 25); do
      if [ -n "$(health)" ]; then
        echo "  已装好并启动：http://127.0.0.1:$PORT"
        echo "  开机自启、崩溃自动重启、关掉终端也不影响。"
        echo "  卸载：$APP_DIR/tools/service.sh uninstall"
        exit 0
      fi
      sleep 0.4
    done
    echo "  装好了，但 10 秒内没起来。看日志："
    echo "    tail -30 \"$LOG_DIR/daemon.log\""
    exit 1
    ;;

  uninstall)
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null
    rm -f "$PLIST"
    echo "  已卸载，冰知现在只能手动启动（双击 bingzhi.command）。"
    ;;

  start)
    # bootout 会把这个服务从 launchd 域里摘掉，所以启动必须重新 bootstrap，
    # 不能只 kickstart（那样在 stop 之后会找不到服务）
    [ -f "$PLIST" ] || { echo "  还没装守护进程，先执行：$0 install"; exit 1; }
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null
    launchctl bootstrap "gui/$UID_NUM" "$PLIST" 2>/dev/null || true
    for i in $(seq 1 25); do
      [ -n "$(health)" ] && { echo "  已启动：http://127.0.0.1:$PORT"; exit 0; }
      sleep 0.4
    done
    echo "  没起来，看日志：tail -30 \"$LOG_DIR/daemon.log\""; exit 1
    ;;

  stop)
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null
    echo "  已停止。下次开机或 $0 start 会再起来"
    ;;

  restart)
    [ -f "$PLIST" ] || { echo "  还没装守护进程，先执行：$0 install"; exit 1; }
    launchctl bootout "gui/$UID_NUM/$LABEL" 2>/dev/null
    sleep 0.6
    launchctl bootstrap "gui/$UID_NUM" "$PLIST" 2>/dev/null || true
    for i in $(seq 1 30); do
      [ -n "$(health)" ] && { echo "  已重启：http://127.0.0.1:$PORT"; exit 0; }
      sleep 0.4
    done
    echo "  重启后没起来，看日志：tail -30 \"$LOG_DIR/daemon.log\""; exit 1
    ;;

  status)
    if [ -f "$PLIST" ]; then
      echo "  守护配置：已装（${PLIST}）"
    else
      echo "  守护配置：没装（现在是手动启动模式）"
    fi
    H="$(health)"
    if [ -n "$H" ]; then
      echo "  服务：在线  $H"
    else
      echo "  服务：连不上 http://127.0.0.1:$PORT"
      [ -f "$PLIST" ] && echo "  试一下：$0 start（起不来就看 ${LOG_DIR}/daemon.log）"
    fi
    ;;

  logs)
    echo "== 应用日志 $LOG_FILE =="
    [ -f "$LOG_FILE" ] && tail -40 "$LOG_FILE" || echo "  （今天还没有日志）"
    echo ""
    echo "== 守护进程日志 $LOG_DIR/daemon.log =="
    [ -f "$LOG_DIR/daemon.log" ] && tail -20 "$LOG_DIR/daemon.log" || echo "  （还没有）"
    ;;

  *)
    sed -n '3,16p' "$0" | sed 's/^# \{0,1\}//'
    ;;
esac
