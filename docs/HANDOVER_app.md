# アリロ アプリ 引き継ぎ書（alilo-app）

最終更新: 2026-11-26
対象: `muse/alilo-app/` のオフライン版アプリ。
プロトコルの一次情報は 1つ上の `../HANDOVER.md`（特に §4〜§6 と §13）にある。
**この文書は「アプリをどう作ってあるか」と「何が未解決か」だけを書く。**

---

## 0. まず動かす

```
Mac     : start_mac.command をダブルクリック
Windows : start_windows.bat をダブルクリック
```

黒いウィンドウ（= ローカルの HTTP サーバー）が開き、Chrome で
`http://localhost:8123/index.html` が開く。**閉じるとアプリも止まる。**

- **Chrome か Edge 必須**（Safari は Web Bluetooth 非対応）
- `file://` で直接開くと Bluetooth が使えない。`http://localhost` は
  「安全なコンテキスト」として扱われるので動く。サーバーを建てているのはそのため
- 使う前にタブレット等の Bluetooth は OFF（ロボットが広告状態でないと見つからない）
- 変更したら **⌘+Shift+R**（キャッシュが残りやすい）

## 1. ファイル

| ファイル | 役割 |
|---|---|
| `index.html` | 画面ぜんぶ（CSS・ブロック定義・ドラッグ・実行・ログ欄） |
| `alilo.js` | 通信とプロトコル。画面を一切触らない |
| `assets/scratchjr/` | ScratchJr から流用した絵 + ライセンス全文 |
| `start_mac.command` / `start_windows.bat` | 起動用 |
| `README.md` | 先生に渡す用の説明 |

外部ライブラリ・CDN・ネット接続は **一切使っていない**。

## 2. `alilo.js`（通信レイヤ）

### 2-1. 構造

```
WebBluetoothTransport   open(onNotify, onDisconnect) / write(bytes) / close()
        ↑ ここだけ差し替えれば Android ネイティブ BLE にも載せ替えられる
Alilo extends EventTarget
        パケット組み立て・通知の解釈・動作・ログ
```

`new Alilo()` は既定で Web Bluetooth を使う。`new Alilo(myTransport)` で差し替え可。
**Android の WebView は Web Bluetooth 非対応**なので、APK 化するときは
ここを Capacitor の BLE プラグイン等に置き換える（画面と組み立ては無改造でよい）。

### 2-2. 主なメソッド

| メソッド | 中身 |
|---|---|
| `connect()` | 機器選択 → GATT 接続 → 通知有効化 → **INIT だけ送る**。向きは固定しない |
| `startSession()` | 旗を押したときに呼ぶ。START の**前半2パケットだけ**送る（§4） |
| `endSession()` / `disconnect()` | セッション終了 / 切断 |
| `drive(speed, seconds, backward)` | 速度値を送り、`seconds` 後に終了パケット |
| `turn(left, steps)` | 1めもり30度。**テレメトリを見ながら合わせ込む（§5）** |
| `stop()` | 即時停止。**セッションも閉じるので `sessionStarted=false` に戻す** |
| `face(n)` / `voice(n)` / `volume(n)` | 表情 / 音声 / 音量 |
| `setTravelDistance(pct)` | 本体の「すすむ量」設定（効果は未検証、`../HANDOVER.md` §7） |
| `secondsForSteps(steps, speed, cal)` | マス数 → 走行秒数（§4） |
| `settle(timeout)` | 方位が落ち着くまで待つ。0.3秒変化なしで確定 |
| `logJsonl()` / `clearLog()` / `mark(label)` | ログ（§6） |

### 2-3. イベント（`addEventListener`）

| 名前 | detail | いつ |
|---|---|---|
| `status` | `{connected, name}` | 接続/切断 |
| `session` | `{started, heading}` | セッションを開いた/閉じた |
| `card` | `{code}` | 床カードを読んだ（`code>>10` が種類らしい） |
| `cardoff` | — | カードが外れた |
| `wall` | `{wall}` | 壁センサーが変化 |
| `button` | `{number}` | 本体ボタン 1〜5 |
| `posture` | `{value, upside}` | 姿勢が変化（14=水平 15=逆さま） |
| `log` | `{text}` | 画面のログ欄に出したい文字列 |

判定のバイト列は `../HANDOVER.md` §13-1〜13-7 と、`packet()` / `telemetry()` の
コメントに書いてある。

## 3. 画面（`index.html`）

### 3-1. データ構造

```js
scripts = [ { hat:'flag'|'oncard'|'onbtn'|'onwall'|'onup'|null,
              hatNum: 1..5,            // onbtn のときだけ使う
              blocks: [ {type, num}, … ],
              x, y } , … ]             // ステージ上の自由な位置
```

- ブロックの種類は `TYPES` に1か所でまとめてある
  （`cat` カテゴリ / `hat` ハットか / `w` 原寸の幅 / `body` 本体の絵 /
  `icon` 重ねる絵 / `emo` 絵文字で代用 / `num,min,max` 数字 / `pick` 選択肢の数）
- ブロックを増やすときは `TYPES` に1行足し、`runOne()` に動作を1行足すだけ

### 3-2. 見た目の決めごと（ここを崩すと継ぎ目がズレる）

- **原寸 76×66 の SVG をちょうど1.5倍（114×99）で描く**。
  中途半端な倍率だと拡大のにじみで継ぎ目に線が出る
- 幅が違う絵は `TYPES.w` に原寸を書く（ハット85 / endlong 86）。
  `makeBlock()` が 1.5倍して `width` と `background-size` を設定する
- タブ（凸）は原寸10px＝15px。重ねは `--tab: 16.5px`（1px 余分に食い込ませている）
- 数字タグは `.blk .num`。ブロックの下辺に15px かぶせる位置、48×33、角丸35px
- パレットの帯の色は `--catcolor` をカテゴリごとに差し替えている

### 3-3. ドラッグ

pointer イベントで自前実装（マウスもタッチも同じ経路）。
- パレットから: ドラッグで好きな位置に挿入。**押すだけ**なら
  いちばん下のスクリプトの末尾に足す（ハットを押すと新しいスクリプトが下にできる）
- スクリプト上のブロック: つかんで移動、ステージの外に出すと削除
- **ハットをつかむとスクリプトごと移動**（`movingScript`）
- 落とし先のスクリプトは `rowAt(x, y)` が決める（右に140pxまで継ぎ足し可とみなす）
- 空き場所に置くと新しいスクリプトになる

### 3-4. 実行

`fire(hatType, detailNum)` → そのハットを持つスクリプトだけ動かす。
`runOne(si)` がブロックを順に実行。`forever` は `i = -1` で先頭に戻る。
`halt`（オレンジの手）は `robot.stop()` してそのスクリプトを終了。

## 4. 「1マス」の距離

ブロックの数字は **マス数**。走行秒数は

```
秒 = マス数 × 1マスの長さ(cm) ÷ ( 1秒に進む長さ(cm) × V(速さ)/V(5) )
V(s) = 184.333 s + 204.667     （HANDOVER §5 の実測式）
```

「1マスの長さ」「1秒に進む長さ」は **せってい画面**で変える。`localStorage` の
`alilo-cal` に保存。速さを変えても距離が変わらないよう、速度比で時間を補正している。

## 5. 方位（いちばん厄介なところ）

### 5-1. 分かっていること

- 回転コマンドは **絶対方位の目標**（field2=6）。テンプレートの実測値は 90度 ≒ 12900
- テレメトリの現在方位は 25バイト周期パケットの展開後 bytes 11-12（int16 LE）。
  90度 ≒ 800 めもり
- **しかし「テレメトリ×16 = コマンドの絶対目標」ではない。**
  実機ログ（`../HANDOVER.md` §13-15）で、現在方位と同じ値を送ったのに
  約110度ずれた向きへ回った。原点がずれている疑いが濃い
- テレメトリの中に「ロボット自身の目標」を表す値は**見つからなかった**

### 5-2. いまの実装

1. 旗を押したとき（`startSession`）は **方位目標を送らない**（だから回らない）
2. `turn()` は閉ループ:
   - 1回目は「前回送った目標 + 差分」（セッション内2回目以降は相対なので正確）。
     初回だけ 16×テレメトリ から出す（ここがズレる）
   - `settle()` で落ち着くのを待ち、ねらいとのズレが25めもり（≒2.8度）より
     大きければ **もう一度だけ補正**
   - 送った目標と落ち着いた方位の2点から **k（コマンド単位÷めもり）を実測**し
     `localStorage.alilo-k` に保存。左右の符号も自動反転して `alilo-telemsign` に保存

### 5-3. 未解決（ここを引き継いでほしい）

- **k の実測値がまだ取れていない**。「ひだり3」を1つ置いて旗を押したログを取れば、
  `TURN …` の行とテレメトリの変化から k が確定する。
  k が出れば「90度 = 800×k コマンド単位」になり、1回目から正確に回せる
- START 後半2パケット（キャプチャ原文）の中身は
  `f1=0, f2=3, f3=3216` と `f1=2, f2=4, f3=-74`。**field2=4 が「開始同期」**なので、
  ここを現在方位で作り直せれば「いまの向き＝正面」が正攻法で実現できるはず。
  3216 と -74 の意味（単位・役割）が分かれば解決する
- 逃げ道として `robot.useCapturedStart = true` にするとキャプチャ原文の START を
  送る（＝当時の向きへ回るが、方位の基準は確実に立つ）

## 6. ログ

画面下に開閉できるログ欄。人が読む行（`L()`）と、**生の送受信**の両方を持つ。

- 「ログを ほぞん」で `.jsonl` を書き出す。形式は `alilo_capture.py` と同じ
  （`{t, type:'tx'|'notify'|'mark', hex, label}`）なので、**そのまま
  `python3 ../alilo_analyze.py ログ.jsonl` や `../alilo_events.py --replay ログ.jsonl`
  で解析できる**
- 送信にはラベルを付けてある（`INIT` / `START` / `TURN L 90度 pass1 …`）。
  解析のとき `--timeline` と突き合わせると何が起きたか追える
- 不具合の報告は、この `.jsonl` を一緒に送ってもらうのが一番早い

## 7. ScratchJr の絵について（配布時の注意）

`assets/scratchjr/` の画像は ScratchJr（https://github.com/scratchfoundation/scratchjr）
から流用。**BSD-3-Clause / Copyright (c) 2016, Massachusetts Institute of Technology**。
全文は `assets/scratchjr/LICENSE-ScratchJr.txt`。

- 配布するときは著作権表示とライセンス全文を一緒に配ること
- **ScratchJr の名前・ロゴをアプリの名前やロゴに使わないこと**（商標）。
  「ScratchJr 公式」と誤解される表示も避ける
- 画面下部に帰属表示を入れてある。消さないこと
- 「かお」ブロックだけ対応する絵が無いので絵文字で代用。差し替え候補

## 8. 残っている課題（アプリ側）

1. **回転の係数 k の実測**（§5-3）。最優先
2. 「1マス」の校正値を実機で詰める（§4）
3. オフライン版の**実機接続は未確認**（オンラインの TurboWarp 拡張では成功済み）
4. Windows での動作は未検証
5. カードの種類と絵柄の対応表が無い（`oncard` は「どれでも」でしか使えない）
6. 叩き・振るは BLE に出ないので使えない（`../HANDOVER.md` §13-4）
7. ハットの `oncard` / `onup` に条件（カード番号など）を付けるかは未定。
   仕組みは `onbtn` の `pick` と同じものが使える
8. プログラムの保存・読み込みが無い（いまは閉じると消える）
