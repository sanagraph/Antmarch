#!/bin/bash
# アリロのアプリを起動する（ダブルクリックで実行）
# ローカルのサーバーを建てて Chrome で開く。ネットにはつながない。
cd "$(dirname "$0")" || exit 1
PORT=8123
echo "アリロのアプリを じゅんびしています..."
# すでに動いていたら止める
lsof -ti tcp:$PORT 2>/dev/null | xargs kill 2>/dev/null
python3 -m http.server $PORT --bind 127.0.0.1 >/dev/null 2>&1 &
SERVER=$!
sleep 1
URL="http://localhost:$PORT/index.html"
if open -a "Google Chrome" "$URL" 2>/dev/null; then
  echo "Chrome でひらきました"
elif open -a "Microsoft Edge" "$URL" 2>/dev/null; then
  echo "Edge でひらきました"
else
  echo "Chrome も Edge も みつかりませんでした。"
  echo "Chrome をひらいて、つぎのアドレスを ひらいてください:"
  echo "   $URL"
fi
echo ""
echo "============================================"
echo " このウィンドウを とじると アプリが とまります"
echo " おわるときは このウィンドウを とじてください"
echo "============================================"
trap "kill $SERVER 2>/dev/null" EXIT
wait $SERVER
