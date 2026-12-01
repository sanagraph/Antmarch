# アリロ であそぼう

アリロ エクスプローラー用の小さなアプリです。
外部のライブラリもCDNも使っていません。

## つかいかた

Chrome か Edge で、このページを開くだけです。

**https://sanagraph.github.io/Antmarch/**

そのあと画面の「アリロにつなぐ」を押して、出てきた一覧から「アリロ」を選びます。
※ タブレットなど他の機器の Bluetooth は切っておいてください。

## 必要なもの

- **Chrome か Edge**（Safari は Bluetooth が使えません）
- 一度開けば、次からはネットにつながっていなくても開けます
  （アプリがブラウザに保存されるため）

## ネットが使えないとき

まだ一度も開いたことのない機器で、ネットも使えないときは、このフォルダを
機器にコピーして、ローカルサーバー経由で開く方法があります。

**Mac**: `start_mac.command` をダブルクリック
**Windows**: `start_windows.bat` をダブルクリック

黒いウィンドウが開いて、Chrome でアプリが開きます。
**この黒いウィンドウを閉じるとアプリが止まります**（終わるときに閉じてください）。

**Python 3 が必要です**（Mac は最初から入っています。Windows は python.org から）。

### なぜサーバーを建てるのか

ブラウザの Bluetooth 機能は「安全な場所から開いたページ」でしか動きません。
`file://` で直接開くと使えませんが、`http://localhost` は安全な場所として
扱われるので動きます。起動スクリプトはそのために小さなサーバーを建てています。

## ファイル

| ファイル | 中身 |
|---|---|
| `index.html` | 画面（ブロックを並べて動かす） |
| `alilo.js` | 通信（パケットの組み立て・通知の解釈） |
| `sw.js` / `manifest.webmanifest` | オフラインでも開けるようにする仕組み |
| `start_mac.command` / `start_windows.bat` | ネットが使えないときの起動用 |

プロトコルの詳細と引き継ぎ資料は [docs/HANDOVER.md](docs/HANDOVER.md) と [docs/HANDOVER_app.md](docs/HANDOVER_app.md) にあります。

## ブロックの絵について

ブロックの画像は **ScratchJr**（https://github.com/scratchfoundation/scratchjr）の
アセットを流用しています。ライセンスは BSD-3-Clause（Copyright (c) 2016,
Massachusetts Institute of Technology）で、全文を
`assets/scratchjr/LICENSE-ScratchJr.txt` に置いてあります。

使っているファイル:

| 用途 | ファイル |
|---|---|
| ブロックの本体 | `blueCmd.svg`（動き）, `looks.svg`（見た目）, `sounds.svg`（音）, `flow.svg`（待つ） |
| はじまり・おわり | `start.svg`, `endshort.svg` |
| アイコン | `icon_Foward.svg`, `icon_Back.svg`, `icon_Left.svg`, `icon_Right.svg`, `icon_Speaker.svg`, `icon_Wait.svg`, `icon_greenFlag.svg` |
| はやさ | `icon_speed0〜2.svg` |

配布するときの注意:

- 上の著作権表示とライセンス全文を一緒に配ること（BSD-3-Clause の条件）
- **ScratchJr の名前やロゴをこのアプリの名前・ロゴに使わないこと**（商標のため）。
  「ScratchJr 公式」「ScratchJr 製」と誤解される表示も避けること。
- 「かおを かえる」ブロックの顔だけは ScratchJr に対応する絵が無いので、
  とりあえず絵文字を置いています。自作の絵に差し替えるのが望ましい。
