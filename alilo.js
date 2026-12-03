// アリロ エクスプローラー — 通信部分（画面とは分離）
// 解読したプロトコル（HANDOVER.md §4〜§6, §13）の実装。
// ネットにはつながない。外部ライブラリも使わない。

export const SERVICE = '074c0001-9bb8-57a6-da44-edf3fdbe5cd9';
const CH_WRITE = '074c0002-9bb8-57a6-da44-edf3fdbe5cd9';
const CH_NOTIFY = '074c0003-9bb8-57a6-da44-edf3fdbe5cd9';
const CHUNK = 20;
const CHUNK_DELAY = 10;
export const TURN_UNIT = 12900;              // 約90度
export const TURN_STEP = TURN_UNIT / 3;      // 30度ぶん（1めもり）

// キャプチャ原文（alilo_remote.py と同一）
const INIT =
  '0a0c2008224200040000feff0a0e200828400401080000feff0a0e20082a400401080000feff' +
  '0a0c2008244200040000feff0a0c2008264200040000feff0a0e200818400401080000feff' +
  '0a0e20081a400401080000feff0a0e20082c400401080000feff0a0e200818430401080000feff' +
  '0a0e20081a430401080000feff0a0e20081c0a0c2008224200040000feff' +
  '0a0e200828400401080000feff0a0e20082a400401080000feff0a0c2008244200040000feff' +
  '0a0c2008264200040000feff0a0e200818400401080000feff0a0e20081a400401080000feff' +
  '0a0e20082c400401080000feff0a0e200858400401080000feff0a0c2018204200040200feff' +
  '0a0c2018204200040500feff';
// リモコンモードの INIT（キャプチャ原文。alilo_remote.py の INIT_REMOTE と同一）
// INIT 末尾の 0a0c201820420004 XX 00feff の XX がモード番号: 05=プログラム, 04=リモコン, 02=終了/待機。
// プログラムモードだけが ロボットに絶対方位を保持させる（手で回すと自分で戻る）。リモコンは保持しない。
const INIT_REMOTE =
  '0a0c2008224200040000feff0a0e200828400401080000feff0a0e20082a400401080000feff' +
  '0a0c2008244200040000feff0a0c2008264200040000feff0a0e200818400401080000feff' +
  '0a0e20081a400401080000feff0a0e20082c400401080000feff0a0e200818430401080000feff' +
  '0a0e20081a430401080000feff0a0e20081c430401080000feff0a0e20081e430401080000feff' +
  '0a0e200828430401080000feff0a0e20082a430401080000feff0a0e20082c430401080000feff' +
  '0a0e20082e430401080000feff0a0e200858400401080000feff0a0e20085a400401080000feff' +
  '0a0c2018204200040200feff0a0c2018204200040400feff0a0c2018204200040200feff' +
  '0a0c2018204200040400feff';
// START は4パケット。前半2つが「セッション開始」、
// 後半2つは **キャプチャした当時の方位** を目標に持つ同期パケット。
// 後半を送ると、ロボットはその向きへ急に回ってしまう（＝旗を押した瞬間に回る）。
// そのため、ふだんは前半だけ送り、方位目標は「いまの向き」で作り直す。
const START_BEGIN =
  '0a0c2030204200040000feff0a0e20305a400401080000feff';
const START_SYNC_CAPTURED =
  '0a1820305c404a030800401800032819ff' +
  '0a1c20305c404a040804402000636400180000feff';
const START = START_BEGIN + START_SYNC_CAPTURED;
const END0 = '0a1620305c400a0308044028000300feff';
const STOP = '0a0c2030224200040000feff';
const SESSION_END = '0a0c2018204200040200feff';
const DRIVE_TMPL = '0a1820305c404a030804402800032010ff';
const TURN_TMPL = '0a1a20305c400a0408044030004378640100feff';
const EXPR_FIRST = '0a0c2048204200040000feff';
const BUTTON_ID = { 0x04: 1, 0x00: 2, 0x06: 3, 0x02: 4, 0x08: 5 };

const hex = (s) => Uint8Array.from(s.match(/../g).map((b) => parseInt(b, 16)));
const hex2 = (n) => n.toString(16).padStart(2, '0');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 生ログの記録オン/オフ（両ロボット共通）。画面のログ表示とは別で、
// 止めてもテレメトリの解析やイベント検出はそのまま動く
let logRecording = true;
let debugRecording = true;   // デバッグモード連動（オフの間は記録しない）
export function setLogRecording(on) { logRecording = !!on; }
export function setDebugRecording(on) { debugRecording = !!on; }
export function isLogRecording() { return logRecording && debugRecording; }

// --- パケット合成（7bit LSB パッキング / protobuf varint / zigzag）---
function packLsb(data, wireLen) {
  const bits = [];
  for (const b of data) for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
  while (bits.length < wireLen * 7) bits.push(0);
  const out = new Uint8Array(wireLen);
  for (let k = 0; k < wireLen; k++) {
    let v = 0;
    for (let i = 0; i < 7; i++) v |= bits[k * 7 + i] << i;
    out[k] = v;
  }
  return out;
}
function unpackLsb(wire) {
  const bits = [];
  for (const b of wire) for (let i = 0; i < 7; i++) bits.push((b >> i) & 1);
  const n = Math.floor((bits.length - 7) / 8);
  const out = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    let v = 0;
    for (let i = 0; i < 8; i++) v |= bits[k * 8 + i] << i;
    out[k] = v;
  }
  return out;
}
const zz = (n) => (n >= 0 ? n * 2 : -n * 2 - 1);
function varint(v) {
  const out = [];
  for (;;) {
    const b = v & 0x7f;
    v = Math.floor(v / 128);
    if (v) out.push(b | 0x80); else { out.push(b); return out; }
  }
}
function build(tmplHex, subcmd, value, trailerLen) {
  const p = hex(tmplHex);
  const wireLen = p.length - 8 - trailerLen;
  const inner = Uint8Array.from([
    ...varint((1 << 3) | 0), ...varint(2),
    ...varint((2 << 3) | 0), ...varint(subcmd),
    ...varint((3 << 3) | 0), ...varint(zz(value)),
  ]);
  const out = new Uint8Array(p.length);
  out.set(p.slice(0, 8), 0);
  out.set(packLsb(inner, wireLen), 8);
  out.set(p.slice(p.length - trailerLen), 8 + wireLen);
  return out;
}
export const velocityFor = (speed) => Math.round(184.333 * speed + 204.667);

/**
 * 汎用パケット合成（検証済みモデル: 実パケット11種をバイト一致で再現）。
 * decoded = ヘッダ 20 18 17 a8 <4·len(pb)> + 2ゼロビット + pb、7ビット再分割。
 */
// 開始同期の原点オフセット（コマンド系 ＝ テレメトリ×16 ＋ この値）。暫定: 実測2件とも約 +49700。
const START_SYNC_OFFSET = 49700;
function startSyncEnabled() {
  try { return localStorage.getItem('alilo-startsync') === '1'; } catch (e) { return false; }
}
// 角度の補正（設定「かくどの ほせい」）。既定はオン。オフのときは回転指令を1回だけ送り、
// 回転後のテレメトリ確認と補正指令の再送をしない
function correctEnabled() {
  try { return localStorage.getItem('alilo-correct') !== '0'; } catch (e) { return true; }
}
// 回転キャリブレーション（機体ごとの倍率 %）。枠番号ではなく BluetoothDevice.id に
// 紐づけて保存する（名前の保存 alilo-names-by-id と同じ考え方）。未保存・範囲外は 100%。
// k（換算係数）・角度補正・左右符号の学習とは独立した、目標方位差への倍率。
const CALIB_KEY = 'alilo-calib-by-id';
export function getCalibRate(id) {
  if (!id) return 100;
  try {
    const m = JSON.parse(localStorage.getItem(CALIB_KEY) || '{}');
    const v = m ? m[id] : undefined;
    return (typeof v === 'number' && v >= 90 && v <= 110) ? v : 100;
  } catch (e) { return 100; }
}
export function setCalibRate(id, pct) {
  if (!id) return;
  const v = Math.min(110, Math.max(90, Math.round(pct * 10) / 10));
  try {
    const m = JSON.parse(localStorage.getItem(CALIB_KEY) || '{}') || {};
    m[id] = v;
    localStorage.setItem(CALIB_KEY, JSON.stringify(m));
  } catch (e) {}
}
// 直進キャリブレーション（機体ごと・まえ／うしろ別）。走行時間への倍率 %。
// 距離を読み取れるテレメトリは無いので、換算式（secondsForSteps: マス→秒）とは別に、
// drive の中で最終的な走行時間へ1回だけ掛ける（二重補正にしない）。未保存は 100%。
const DRIVE_CALIB_KEY = 'alilo-drivecalib-by-id';
const DRIVE_CALIB_MIN = 70, DRIVE_CALIB_MAX = 130;
export function getDriveCalib(id) {
  const out = { f: 100, b: 100 };
  if (!id) return out;
  try {
    const m = JSON.parse(localStorage.getItem(DRIVE_CALIB_KEY) || '{}');
    const e = m ? m[id] : null;
    if (e) {
      if (typeof e.f === 'number' && e.f >= DRIVE_CALIB_MIN && e.f <= DRIVE_CALIB_MAX) out.f = e.f;
      if (typeof e.b === 'number' && e.b >= DRIVE_CALIB_MIN && e.b <= DRIVE_CALIB_MAX) out.b = e.b;
    }
  } catch (e) {}
  return out;
}
export function setDriveCalib(id, back, pct) {
  if (!id) return;
  const v = Math.min(DRIVE_CALIB_MAX, Math.max(DRIVE_CALIB_MIN, Math.round(pct * 10) / 10));
  try {
    const m = JSON.parse(localStorage.getItem(DRIVE_CALIB_KEY) || '{}') || {};
    const e = m[id] || { f: 100, b: 100 };
    if (back) e.b = v; else e.f = v;
    m[id] = e;
    localStorage.setItem(DRIVE_CALIB_KEY, JSON.stringify(m));
  } catch (e) {}
}
function packetFromPb(f2, values, trailer = [0xfe, 0xff]) {
  const pb = [
    ...varint((1 << 3) | 0), ...varint(2),
    ...varint((2 << 3) | 0), ...varint(f2),
  ];
  for (const v of values) pb.push(...varint((3 << 3) | 0), ...varint(zz(v)));
  const bits = [];
  for (const b of [0x20, 0x18, 0x17, 0xa8, 4 * pb.length]) for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
  bits.push(0, 0);
  for (const b of pb) for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
  while (bits.length % 7) bits.push(0);
  const wire = [];
  for (let j = 0; j < bits.length; j += 7) {
    let v = 0;
    for (let i = 0; i < 7; i++) v |= bits[j + i] << i;
    wire.push(v);
  }
  return [0x0a, 2 * (5 + pb.length), ...wire, ...trailer]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
}
/** リモコン（ジョイスティック）駆動グループ: START_BEGIN 2個 + MID + LAST（角度, 速さ）。
 *  公式キャプチャ（2026-11-26 09:04）復号: A=角度（12900/90°、0°=右・CCW+）、B=速さ（全開1228）。
 *  前進=+90°→+12900、後退=−90°→−12900。グループは1回だけ送り、止めるときは STOP。 */
const REMOTE_MID = '0a1820305c404a030804401800032819ff';
function remoterGroup(angleUnits, speedMag) {
  return START_BEGIN + REMOTE_MID + packetFromPb(4, [angleUnits, speedMag]);
}

/**
 * 送信層（トランスポート）。ここだけ差し替えれば、Android の WebView +
 * ネイティブ BLE ブリッジや、Capacitor の BLE プラグインにも載せ替えられる。
 * 上の組み立て・解釈のコードは一切変えなくてよい。
 */
export class WebBluetoothTransport {
  constructor() { this.device = null; this.chWrite = null; this._discFn = null; this._notifyFn = null; this._notifyChar = null; }
  get connected() {
    return !!(this.device && this.device.gatt && this.device.gatt.connected);
  }
  // ブラウザが割り当てる、この個体の固有ID（BluetoothDevice.id。同じブラウザ・同じ端末では接続のたびに同じ値）
  get deviceId() { return this.device ? (this.device.id || null) : null; }
  static get supported() {
    return typeof navigator !== 'undefined' && !!navigator.bluetooth;
  }
  // 登録したリスナーを外す（再接続のたびに匿名リスナーがたまり、通知が複数回処理されるのを防ぐ）
  // 載せ替え先（ネイティブブリッジ等）で removeEventListener が不完全でも、切断処理が止まらないように守る
  _unbind() {
    try { if (this.device && this._discFn) this.device.removeEventListener('gattserverdisconnected', this._discFn); } catch (e) {}
    try { if (this._notifyChar && this._notifyFn) this._notifyChar.removeEventListener('characteristicvaluechanged', this._notifyFn); } catch (e) {}
    this._discFn = null; this._notifyFn = null; this._notifyChar = null;
  }
  async open(onNotify, onDisconnect) {
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [SERVICE] }] });
    return this.openDevice(device, onNotify, onDisconnect);
  }
  // 選択画面を介さず、すでに許可済みのデバイスへ直接つなぐ（重複選択をそもそも起こさないため）
  // 接続の各待ちには制限時間を付ける（ミライズジュニアの「完了通知が来ずに固まる」事故の流用）。
  // GATT の応答が来ないまま待つと、画面は「接続中」のまま二度と戻らないため。
  // 制限時間は localStorage 'alilo-connect-timeout'（ミリ秒）で変更可、既定 20000。
  async openDevice(device, onNotify, onDisconnect) {
    this._unbind();   // まえの接続のリスナーが残っていたら外してから登録し直す
    this.device = device;
    this._discFn = () => {
      this.chWrite = null;
      this._unbind();
      onDisconnect();
    };
    this.device.addEventListener('gattserverdisconnected', this._discFn);
    const timeoutMs = Number(localStorage.getItem('alilo-connect-timeout')) || 20000;
    let dead = false, timer = null;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('せつぞくが ' + Math.round(timeoutMs / 1000) + ' びょう たっても おわりませんでした')), timeoutMs);
    });
    const chain = (async () => {
      const server = await this.device.gatt.connect();
      const svc = await server.getPrimaryService(SERVICE);
      const write = await svc.getCharacteristic(CH_WRITE);
      const notify = await svc.getCharacteristic(CH_NOTIFY);
      await notify.startNotifications();
      if (dead) throw new Error('せつぞくを やめました');
      this.chWrite = write;
      this._notifyChar = notify;
      this._notifyFn = (e) => {
        onNotify(new Uint8Array(e.target.value.buffer));
      };
      notify.addEventListener('characteristicvaluechanged', this._notifyFn);
      return this.device.name || 'アリロ';
    })();
    try {
      return await Promise.race([chain, timeout]);
    } catch (e) {
      dead = true;
      this.chWrite = null;
      try { if (this.device.gatt && this.device.gatt.connected) this.device.gatt.disconnect(); } catch (e2) { /* 切断の失敗は無視 */ }
      throw e;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  async write(part) {
    if (!this.chWrite) throw new Error('アリロにつながっていません');
    if (this.chWrite.writeValueWithoutResponse) await this.chWrite.writeValueWithoutResponse(part);
    else await this.chWrite.writeValue(part);
  }
  close() { if (this.connected) this.device.gatt.disconnect(); }
  // GATT は切らずに、このトランスポートの紐づけだけを外す。
  // 同じ個体を別のロボット枠も掴んでいるとき、相手の接続を守るために使う
  abandon() {
    this._unbind();
    this.device = null;
    this.chWrite = null;
  }
}

export class Alilo extends EventTarget {
  constructor(transport) {
    super();
    this.tr = transport || new WebBluetoothTransport();
    // ロボットの種類（将来、他の種類のロボットを扱うときは種類ごとにクラス／kind を分ける）
    this.kind = 'alilo-explorer';
    this.kindName = 'アリロ エクスプローラー';
    this.sessionStarted = false;
    // true にすると START をキャプチャ原文のまま送る（当時の方位へ回る）。
    // 前半だけでは走らない個体があった場合の逃げ道。
    this.useCapturedStart = false;
    // 生ログ。alilo_capture.py と同じ JSONL 形式なので alilo_analyze.py で解析できる
    this.log = [];
    this.logLimit = 60000;
    this._t0 = Date.now();
    this.buf = [];
    this.heading = 0;
    this.base = 0;
    this.robotHeading = null;
    this._rawH = null;   // むき（符号付き16bit、±32768で折り返す）の折り返し対策: 前回の生値と、ほどいた連続値
    this._contH = 0;
    this.posture = null;
    this.lastCard = 0;
    this.wall = false;
    this.lastSeen = {};
    // 回転の実測パラメータ
    //   k   : コマンド単位 ÷ テレメトリめもり（HANDOVER の想定では 16 前後）
    //   lastCmd : 直近に送った方位目標（コマンド単位）。
    //             同じセッション内なら「前回の目標 + 差分」で相対的に正確に回せる
    //   telemSign : 回転方向の符号（2026-11-28の左右反転後の初期値は -1。実測で逆なら学習で反転）
    this.mode = localStorage.getItem('alilo-mode') === 'remote' ? 'remote' : 'program';   // 接続モード（設定で切替）
    this.k = Number(localStorage.getItem('alilo-k') || 16);
    // キーは telemsign2: 旧キーには「むきの折り返し」バグで反転を誤学習した符号が残っている場合があるため使わない
    // 2026-11-28: 回転ブロックの左右対応を反転した（左ブロックで実機が右へ回ったため）。
    // 反転に合わせ、保存済みの符号は新しい対応の初期値へ一度だけ置き換える
    // （古い符号が残ると、反転した対応を上書きしてしまうため）
    if (localStorage.getItem('alilo-lr-v2') !== '1') {
      localStorage.setItem('alilo-telemsign2', '-1');
      localStorage.setItem('alilo-lr-v2', '1');
    }
    this.telemSign = Number(localStorage.getItem('alilo-telemsign2') || -1);
    this.lastCmd = null;
    this.sessionGen = 0;   // セッション世代。停止・切断で進み、処理中の回転は補正を送らなくなる
    this._lastErrText = null;   // 直近に記録したエラーの文面（連続重複の抑制用）
    this._firstTurn = true;   // セッション最初の回転は原点ずれを含むので、係数・符号の学習に使わない
  }

  get connected() { return this.tr.connected; }
  get deviceId() { return this.tr.deviceId; }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  /** 生ログに1行足す（t は接続からの秒）。記録停止中は何も足さない */
  rec(obj) {
    if (!logRecording || !debugRecording) return;
    obj.t = Math.round((Date.now() - this._t0) * 10) / 10000;
    this.log.push(obj);
    if (this.log.length > this.logLimit) this.log.shift();
  }
  /** 操作の目印を入れる（解析のときの区切りになる） */
  mark(label) { this.rec({ type:'mark', label }); this.emit('log', { text: '— ' + label + ' —' }); }
  /** エラーを生ログに残す（GATTエラーなどは今まで画面にしか出ず、保存ログに残らなかった）。
      画面表示は呼び出し側の既存処理に任せる。同じ文面が続く場合は1回だけ
      （切断後に送信が何度も失敗しても記録が膨らまないように） */
  recError(text) {
    if (this._lastErrText === text) return;
    this._lastErrText = text;
    this.rec({ type: 'error', text });
  }
  /** alilo_capture.py と同じ JSONL にして返す */
  logJsonl() { return this.log.map((o) => JSON.stringify(o)).join('\n') + '\n'; }
  clearLog() { this.log = []; this._t0 = Date.now(); }

  static get supported() { return WebBluetoothTransport.supported; }

  /**
   * つなぐだけ。**向きの固定（絶対方位の保持）はここではしない。**
   * INIT だけ送ると通知（センサー）は流れ始めるが、ロボットは向きを保持しない。
   * 保持が始まるのは START グループを送ってから＝旗を押したとき（startSession）。
   */
  async connect() { return this._doConnect(null); }
  // 許可済みデバイスへの直接接続（選択画面なし）。重複選択そのものを起こさない経路
  async connectTo(device) { return this._doConnect(device); }
  async _doConnect(device) {
    if (this.connected) return;
    if (!Alilo.supported) {
      throw new Error('このブラウザは Web Bluetooth に対応していません。Chrome か Edge を使ってください。');
    }
    try {
      const onNotify = (data) => this.onNotify(data);
      const onDisc = () => { this.recError('つながりが きれました'); this.sessionStarted = false; this.sessionGen++; this.emit('status', { connected: false }); };
      const name = device ? await this.tr.openDevice(device, onNotify, onDisc)
                          : await this.tr.open(onNotify, onDisc);
      this.clearLog();
      this._rawH = null;   // つなぎ直したら むきの連続値は 最初の実測から数え直す
      await this.send(hex(this.mode === 'remote' ? INIT_REMOTE : INIT), 'INIT');
      await sleep(400);
      this.sessionStarted = false;
      this.emit('status', { connected: true, name });
    } catch (e) {
      this.recError('せつぞく: ' + (e && e.message ? e.message : String(e)));
      throw e;
    }
  }
  // 同じ個体を二重に掴んだとき用: GATT はもう一方の枠が使っているので切らず、
  // 自分の紐づけだけを外して未接続に戻す（相手の接続とセッションはそのまま残る）
  detach() {
    this.sessionStarted = false;
    this.sessionGen++;
    this.tr.abandon();
    this.emit('status', { connected: false });
  }

  /**
   * 旗を押したときに呼ぶ。**いま向いている方向を「正面」にする。**
   *
   * キャプチャ原文の START をそのまま送ると、録画した当時の方位が目標として
   * 入っているので、ロボットが急にその向きへ回ってしまう。そこで
   *   1. セッション開始の2パケットだけ送る
   *   2. テレメトリから「いまの方位」を読む
   *   3. その方位を目標として送る（＝回らない。そこが 0度 になる）
   * という順にしている。
   */
  async startSession() {
    if (this.sessionStarted) return;
    if (this.mode === 'remote') { this.sessionStarted = true; return; }   // リモコンでは START を送らない（START はプログラム用で、方位保持を有効化してしまうため）
    const gen = this.sessionGen;
    await this.send(hex(this.useCapturedStart ? START : START_BEGIN), 'START');
    // 実験（設定「はたをおした むきを まえにする」が ON のとき）:
    // 開始同期パケット（f2=4）を、キャプチャ原文の [-74, 0] ではなく「いまの方位」から作り直して送る。
    // 換算は robotHeading（テレメトリ×16）＋ 原点オフセット（暫定値。2026-11-26 の実測2件からの推定）。
    if (!this.useCapturedStart && startSyncEnabled()) {
      const cur = this.robotHeading === null ? 0 : this.robotHeading;
      const target = Math.round(cur + START_SYNC_OFFSET);
      await this.send(hex(packetFromPb(4, [target, 0])),
        'STARTSYNC telem ' + Math.round(cur / 16) + ' (x16=' + Math.round(cur) + ') -> target ' + target);
      this.emit('log', { text: 'じっけん: はたの むきを まえに しました（ほうい ' + target + '）' });
    }
    // セッションが替わったので、前セッションの絶対目標アンカー（lastCmd）と学習の
    // 基準点は捨てる。コマンド系の原点はセッションごとにずれるため、前回の lastCmd を
    // 引き継ぐと最初の回転だけ大きくずれる（2026-11-28 の実機ログで確認）
    this.lastCmd = null;
    this.prevPoint = null;
    this._firstTurn = true;
    // START直後は、方位テレメトリが落ち着いてから最初の回転指令を送る。
    // 途中で停止・切断されたら開始自体を打ち切る（回転指令は送らない）
    const stable = await this.waitHeadingStable(gen);
    if (!stable) throw new Error('とめられたので はじめられませんでした');
    // ここで方位目標（field2=6）を送ると、実機では別の向きへ回ってしまった
    // （2026-11-26 のログで確認。コマンド系とテレメトリの原点がずれている疑い）。
    // そのため開始時は目標を送らない。回るときに、そのつど
    // 「いまのテレメトリ方位 ± 12900」を目標にする（turn() 参照）。
    const h = this.robotHeading === null ? 0 : this.robotHeading;
    this.heading = h;
    this.base = h;
    this.sessionStarted = true;
    this.emit('session', { started: true, heading: h });
  }

  /** 旗を押すまでの状態に戻す（向きの保持をやめる） */
  async endSession() {
    if (!this.sessionStarted) return;
    try { await this.sendHex(SESSION_END); } catch (e) { /* 切断ずみ */ }
    this.sessionStarted = false;
    this.sessionGen++;
    this.emit('session', { started: false });
  }

  async disconnect() {
    if (!this.connected) return;
    await this.endSession();
    this.tr.close();
  }

  async send(bytes, label = '') {
    this.rec({ type:'tx', hex: [...bytes].map(hex2).join(''), label });
    try {
      for (let off = 0; off < bytes.length; off += CHUNK) {
        await this.tr.write(bytes.slice(off, off + CHUNK));
        await sleep(CHUNK_DELAY);
      }
      this._lastErrText = null;   // 送れたらエラー抑制を解除する
    } catch (e) {
      this.recError('そうしん' + (label ? '（' + label + '）' : '') + ': ' + (e && e.message ? e.message : String(e)));
      throw e;
    }
  }
  sendHex(s, label = '') { return this.send(hex(s), label); }

  // --- 進む量の換算 ---
  // 「1マス」を何秒走るかは、設定した「1マスの長さ」と
  // 「ふつうの速さで1秒に進む長さ」から計算する。
  // 速さを変えたぶんは、速度値の比（V(s)/V(5)）で割って時間を補正する。
  secondsForSteps(steps, speed, cal) {
    const cellCm = cal.cellCm > 0 ? cal.cellCm : 15;
    const cmPerSec = cal.cmPerSec > 0 ? cal.cmPerSec : 10;
    const ratio = velocityFor(speed) / velocityFor(5);
    return (steps * cellCm) / (cmPerSec * ratio);
  }

  /** ロボット本体の「進む距離」設定（0〜100%）。パスモード等の1ステップ長 */
  async setTravelDistance(percent) {
    const DIST_MIN = 11468, DIST_MAX = 21299;
    const value = Math.round(DIST_MIN + (DIST_MAX - DIST_MIN) * Math.max(0, Math.min(100, percent)) / 100);
    const p = hex('0a1a20305e420a040800400000036f400200feff');
    const inner = Uint8Array.from([
      ...varint((1 << 3) | 0), ...varint(0),
      ...varint((2 << 3) | 0), ...varint(0),
      ...varint((3 << 3) | 0), ...varint(zz(value)),
    ]);
    const out = new Uint8Array(p.length);
    out.set(p.slice(0, 8), 0);
    out.set(packLsb(inner, p.length - 10), 8);
    out.set(p.slice(p.length - 2), p.length - 2);
    await this.send(out);
  }

  // --- 動作 ---
  // 動き（drive / turn）だけを ロボットごとに直列化する。
  // かお・こえ等は並行のまま。片方の END0 が もう片方の走行を途中で止めるのを防ぐ。
  async _motion(fn) {
    const prev = this._motionTail || Promise.resolve();
    let release;
    this._motionTail = new Promise((r) => { release = r; });
    await prev;
    try { return await fn(); } finally { release(); }
  }
  async drive(speed, seconds, backward = false, raw = false) {
    return this._motion(() => this._drive(speed, seconds, backward, raw));
  }
  async _drive(speed, seconds, backward = false, raw = false) {
    // 直進キャリブレーション: 最終的な走行時間へ機体ごとの倍率を1回だけ掛ける。
    // secondsForSteps は単位換算（マス→秒）だけを担当し、機体差はここで初めて入る。
    // 100% では従来と同一。raw（測定テスト）では掛けない
    if (!raw) {
      const pct = this.driveCalibPct(backward);
      if (pct !== 100) {
        const adj = seconds * pct / 100;
        this.emit('log', { text: '直進キャリブレーション（' + this.calibName() + '）: ' +
                                 (backward ? 'うしろ' : 'まえ') + ' 倍率 ' + pct + '% / 走行時間 ' +
                                 seconds.toFixed(2) + ' → ' + adj.toFixed(2) + ' 秒' });
        seconds = adj;
      }
    }
    if (this.mode === 'remote') {
      // リモコンでは Blockly の駆動ステップ（f2=5）は効かない。公式ジョイスティックの
      // グループ（f2=4）を1回送り、時間たったら STOP で止める。B は全開1228を速さに比例（暫定）。
      const mag = Math.round(1228 * Math.max(1, Math.min(10, speed)) / 10);
      await this.send(hex(remoterGroup(backward ? -12900 : 12900, mag)), 'RDRIVE');
      await sleep(seconds * 1000);
      await this.sendHex(STOP);
      return;
    }
    if (!this.sessionStarted) await this.startSession();
    const v = velocityFor(Math.max(1, Math.min(10, speed))) * (backward ? -1 : 1);
    await this.send(build(DRIVE_TMPL, 5, v, 1));
    await sleep(seconds * 1000);
    await this.sendHex(END0);
  }
  /**
   * 90度まわる。**そのときのテレメトリ方位を基準に ±12900**（公式アプリと同じやり方）。
   * 内部に角度をためこまないので、ずれても次の回転で引きずらない。
   */
  /** テレメトリの生めもり（コマンド単位ではない） */
  get telem() { return this.robotHeading === null ? null : this.robotHeading / 16; }

  /** この機体の回転キャリブレーション倍率（%）。id 未確定・未保存なら 100 */
  calibRatePct() { return getCalibRate(this.deviceId); }
  /** この機体の直進キャリブレーション倍率（%、まえ／うしろ別） */
  driveCalibPct(back) { const c = getDriveCalib(this.deviceId); return back ? c.b : c.f; }
  /** ログ表示用の機体名（名前保存 → デバイス名 → アリロ） */
  calibName() {
    try {
      const m = JSON.parse(localStorage.getItem('alilo-names-by-id') || '{}');
      const n = m && this.deviceId ? m[this.deviceId] : null;
      if (n) return n;
    } catch (e) {}
    return this.device ? (this.device.name || 'アリロ') : 'アリロ';
  }

  /** START後に方位テレメトリが落ち着くまで待つ（最初の回転を安定した値で計算するため）。
      安定 = 250msのあいだ変化が8めもり以内。最大1.2秒でタイムアウトし、
      テレメトリ自体が来ない場合は600msで見切って先へ進む。
      途中で停止・切断されたら false（呼び出し側は開始を打ち切る） */
  async waitHeadingStable(gen) {
    const t0 = Date.now();
    let anchor = null, since = 0;
    while (Date.now() - t0 < 1200) {
      if (gen !== this.sessionGen || !this.connected) return false;
      const h = this.telem;
      if (h === null) { if (Date.now() - t0 > 600) return true; }
      else if (anchor === null || Math.abs(h - anchor) > 8) { anchor = h; since = Date.now(); }
      else if (Date.now() - since >= 250) return true;
      await sleep(50);
    }
    return gen === this.sessionGen;
  }

  /** 方位が落ち着くまで待つ（動きが止まるか、timeout まで）。
      送信直後はロボットが動き出す前の静けさがあるため、最低 0.7 秒は観察し、
      0.4 秒 変化なしで「止まった」とみなす（旧: 0.3 秒で見切って未動作の値を
      実測としてしまうことがあった。2026-11-30 の実機結果を受けて修正） */
  async settle(timeout = 4000) {
    const t0 = Date.now();
    let last = this.telem, still = 0;
    for (let i = 0; i < timeout / 100; i++) {
      await sleep(100);
      const now = this.telem;
      if (now === null) continue;
      still = (last !== null && Math.abs(now - last) < 4) ? still + 1 : 0;
      last = now;
      if (still >= 4 && Date.now() - t0 >= 700) break;   // 0.4秒 変化なし かつ 最低観察時間を過ぎた
    }
    return this.telem;
  }

  /**
   * まわる。1めもり30度。
   *
   * 実機では「テレメトリ方位×16 を目標に送る」とズレることが分かったので、
   * **テレメトリを見ながら合わせ込む（閉ループ）**。
   *   - 同じセッションで2回目以降は「前回送った目標 + 差分」で出す（相対なら正確）
   *   - 送ったあと落ち着くのを待ち、ねらいとズレていたら残差ぶんを補正する（最大2回）
   *   - そのとき コマンド単位÷めもり（k）を実測して覚える
   *
   * 2026-11-30 の実機切り分け（Python 実験）で確定したこと:
   *   - コマンド系の原点ずれはセッションごとに変わる（この回は −19161 単位。
   *     +49700 は普遍値ではない）。初回ターゲット = テレメトリ×16 − 13015（右90°）は
   *     ねらい −800 めもりに対し +388 めもりに着地した（原点ずれ ÷ k の分だけずれる）。
   *   - 差分応答は素直: 目標を −6208 単位変えると方位は −392 めもり動いた（k ≈ 15.8）。
   *     つまり補正は「実測残差 × k」をそのまま足せばよい（行き過ぎ分も残差に含める）。
   *   - 同期パケット（f2=4）はオフセット 0 でも +49700 でも大きく回転した。
   *     「無移動で基準にする」手段としては使えない。
   */
  async turn(left, steps = 3) {
    return this._motion(() => this._turn(left, steps));
  }
  async _turn(left, steps = 3) {
    if (!this.sessionStarted) await this.startSession();
    const gen = this.sessionGen;             // 停止されたら世代が変わり、補正を送らない
    const correct = correctEnabled();
    const dir = left ? -1 : 1;   // 2026-11-28 左右の対応を反転（左ブロックで実機が右へ回っていた）
    // 回転キャリブレーション: 目標の方位差に機体ごとの倍率を掛ける（100% では従来と同一）
    const ratePct = this.calibRatePct();
    const rate = ratePct / 100;
    const wantTelemRaw = dir * this.telemSign * steps * 30 * (800 / 90);  // 90度=800めもり
    const wantTelem = wantTelemRaw * rate;
    const t0 = this.telem;
    this.emit('log', { text: 'まわります: ' + (left ? 'ひだり' : 'みぎ') + ' ' + (steps * 30) +
                             'ど（かくどの ほせい: ' + (correct ? 'オン' : 'オフ') + '）' });
    if (t0 === null) {                       // テレメトリが無ければ従来どおり（倍率だけは同じに掛ける）
      this.lastCmd = (this.lastCmd === null ? 0 : this.lastCmd) + Math.round(dir * TURN_STEP * steps * rate);
      await this.send(build(TURN_TMPL, 6, this.lastCmd, 2), 'TURN(no telem)');
      await sleep(400 + steps * 180);
      return;
    }
    const target = t0 + wantTelem;
    if (ratePct !== 100) {
      this.emit('log', { text: '回転キャリブレーション（' + this.calibName() + '）: 倍率 ' + ratePct +
                               '% / ねらい ' + Math.round(t0 + wantTelemRaw) + ' → ' +
                               Math.round(target) + ' めもり' });
    }
    // セッション最初の回転は、コマンド系の原点ずれ（セッションごとに変わる。
    // 2026-11-30 実機では −19161 コマンド単位だった）を含んだ着地になるため、
    // 符号・係数の学習には一切使わない（全パス共通で判定できるよう先に控える）
    const firstTurn = this._firstTurn;
    // 100% のときは従来の計算式そのまま（指令値を1つも変えない）。倍率ありのときだけ調整後の方位差から出す
    const stepCmd = rate === 1
      ? Math.round(dir * this.k * steps * 30 * (800 / 90) * this.telemSign)
      : Math.round(this.k * wantTelem);
    let x = (this.lastCmd === null ? Math.round(16 * t0) : this.lastCmd) + stepCmd;
    this.emit('log', { text: 'まわり はじめ: いまの ほうい ' + Math.round(t0) + ' めもり → ねらい ' +
                             Math.round(target) + ' めもり（' + (wantTelem / 800 * 90).toFixed(0) + '度）' +
                             (firstTurn ? '［セッションで はじめての 回転］' : '') });
    let finalErr = null;
    for (let pass = 0; pass < 3; pass++) {
      if (pass > 0) {
        // 補正を送る直前の確認: 途中で停止されていたら補正は送らない
        if (gen !== this.sessionGen || !this.sessionStarted) {
          this.emit('log', { text: 'とまったので ほせいは しません' });
          return;
        }
        this.emit('log', { text: 'ほせいを 送ります: のこり ' + Math.round(finalErr) + ' めもり × けいすう ' +
                                 this.k.toFixed(2) + ' → cmd ' + x });
      }
      this.lastCmd = x;
      await this.send(build(TURN_TMPL, 6, x, 2),
        'TURN ' + (left ? 'L' : 'R') + ' ' + (steps * 30) + '度 pass' + (pass + 1) +
        ' telem ' + Math.round(t0) + '→ねらい ' + Math.round(target) + ' / cmd ' + x);
      const before = this.telem;
      const after = await this.settle(3000 + steps * 400);
      if (!correct) {
        // 補正オフ: 指令は1回だけ。回転後の確認と補正の再送はしない。
        // 初回の着地にはセッションごとの原点ずれがそのまま残り得る（2026-11-30 実機:
        // 右90度のねらい −800 に対し +388 に着地した例）ため、その旨を明示する
        this.emit('log', { text: 'ほせい オフのため、かくにんと ほせいは しません' +
                                 '（はじめての 回転では、セッションごとの ずれが そのまま 残ることが あります）' });
        break;
      }
      const moved = after - before;
      const err = target - after;
      finalErr = err;
      this.emit('log', { text: 'まわりました: ' + Math.round(moved) + ' めもり（じっそく ほうい ' +
                               Math.round(after) + '）/ のこり ' + Math.round(err) +
                               ' めもり（' + (err / 800 * 90).toFixed(1) + '度）' });
      // k（コマンド単位 ÷ めもり）を実測する。
      // 直前に「目標を送って落ち着いた点」があれば、その2点の差から求まる。
      // 初回ターンは全パス学習しない。測定区間が小さいと方位ノイズ（実測で ±200 めもり級）を
      // 拾ってしまうため、下限は 240 めもり（27度）未満の変化では学習しない
      if (!firstTurn && this.prevPoint && Math.abs(after - this.prevPoint.t) >= 240 && Math.abs(after - this.prevPoint.t) <= 4800) {   // 4800めもり（540度分）を超える変化は異常値として学習しない
        const kNew = Math.abs((x - this.prevPoint.x) / (after - this.prevPoint.t));
        if (kNew > 2 && kNew < 60) {
          this.k = kNew;
          localStorage.setItem('alilo-k', String(kNew));
          this.emit('log', { text: '回転の係数を おぼえました: 1めもり = ' + kNew.toFixed(2) +
                                   ' コマンド単位（90度 = ' + Math.round(kNew * 800) + '）' });
        }
      }
      this.prevPoint = { x, t: after };
      // 符号の反転は「ねらいの半分以上の大きさで逆向きに動いた」ときだけ。
      // 小さな逆向きの揺れ（方位ノイズ）では反転しない・保存しない
      if (pass === 0 && !firstTurn && Math.abs(moved) >= Math.abs(wantTelem) / 2 && Math.abs(moved) <= 4800 && Math.sign(moved) !== Math.sign(wantTelem)) {
        this.telemSign = -this.telemSign;
        localStorage.setItem('alilo-telemsign2', String(this.telemSign));
        this.emit('log', { text: 'まわる向きが逆だったので 符号を反転して おぼえました' });
      }
      if (Math.abs(err) < 25) break;         // 25めもり ≒ 2.8度 で合格
      x = Math.round(x + this.k * err);       // 残差（行き過ぎ分も含む全量）を係数でコマンド単位に直して もう一度
    }
    if (firstTurn) this._firstTurn = false;   // 初回ターンの観察はここまで。以後の回転は学習してよい
    if (correct && finalErr !== null) {
      this.emit('log', { text: Math.abs(finalErr) < 25
        ? 'まわり おわり: ねらいに つきました（のこり ' + Math.round(finalErr) + ' めもり）'
        : 'まわり おわり: ねらいに とどきませんでした（のこり ' + Math.round(finalErr) +
          ' めもり = ' + (finalErr / 800 * 90).toFixed(1) + '度）' });
    }
  }
  /**
   * キャリブレーション測定: 補正もキャリブレーション倍率も使わず、30度ぶんの
   * 相対ステップを count+1 回送る。セッションごとの原点ずれは最初の1回の着地に
   * だけ乗るので、測定値は「1回目の着地 → 最後の着地」の差分（count 回ぶん）。
   * これでコマンド↔テレメトリ換算の系統誤差（まわりすぎ／たりなさ）だけを測る。
   * 止められた・測れなかったときは null。同期パケットは基準化に使わない
   * （無移動で基準にできないことが 2026-11-30 の実測で判明している）。
   */
  async calibSpin(left, count = 11, onProgress = null) {
    return this._motion(async () => {
      if (!this.sessionStarted) await this.startSession();
      const gen = this.sessionGen;
      if (this.telem === null) return null;
      const dir = left ? -1 : 1;
      const wantEach = dir * this.telemSign * 30 * (800 / 90);   // 30度ぶん（めもり）
      let markTelem = null;   // 1回目の着地（原点ずれはここにだけ乗る。測定はここから）
      // 目標は _turn と同じく lastCmd からの累積（位置レジスタは絶対値で、
      // テレメトリ×k とはセッション原点のぶんずれているため、絶対計算は使えない）
      let base = this.lastCmd === null ? Math.round(16 * this.telem) : this.lastCmd;
      for (let i = 0; i <= count; i++) {
        if (gen !== this.sessionGen || !this.sessionStarted) return null;
        base += Math.round(this.k * wantEach);
        const x = base;
        this.lastCmd = x;
        await this.send(build(TURN_TMPL, 6, x, 2),
          'CALIB ' + (left ? 'L' : 'R') + ' ' + (i + 1) + '/' + (count + 1) + ' / cmd ' + x);
        await this.settle(3000);
        if (i === 0) markTelem = this.telem;
        if (onProgress && i >= 1) onProgress(i, count);
        if (gen !== this.sessionGen || !this.sessionStarted) return null;
      }
      return this.telem - markTelem;
    });
  }
  /**
   * 即時停止。STOP（`0a0c203022…`）を送るとプログラムのセッションも閉じるらしく、
   * そのあと駆動パケットを送っても動かなくなる（実機で確認）。
   * なので「セッション未開始」に戻し、次に走らせるとき START から送り直す。
   */
  async stop() {
    await this.sendHex(END0, 'END0');
    await this.sendHex(STOP, 'STOP');
    this.sessionStarted = false;
    this.sessionGen++;
    this.emit('session', { started: false });
  }
  async resetHeading() {
    if (this.robotHeading === null) return;
    this.base = this.robotHeading;
    this.heading = this.robotHeading;
    await this.send(build(TURN_TMPL, 6, this.heading, 2));
  }
  async face(n) {
    await this.sendHex(EXPR_FIRST);
    await this.sendHex('0a0c204824420004' + hex2(n & 0xff) + '00feff');
  }
  async voice(n) { await this.sendHex('0a0e203822620004' + hex2(n & 0xff) + '0500feff'); }
  async volume(n) { await this.sendHex('0a0c203820420004' + hex2(n & 0xff) + '00feff'); }

  // --- 通知の解釈（alilo_events.py と同じ判定）---
  onNotify(data) {
    this.rec({ type:'notify', hex: [...data].map(hex2).join('') });
    for (const b of data) this.buf.push(b);
    for (;;) {
      if (this.buf[0] === 0x0a && this.buf[1] === 0x26) {
        if (this.buf.length < 25) break;
        this.telemetry(this.buf.splice(0, 25));
        continue;
      }
      let j = -1;
      for (let i = 0; i + 1 < this.buf.length; i++) {
        if (this.buf[i] === 0xfe && this.buf[i + 1] === 0xff) { j = i; break; }
      }
      if (j >= 0) { this.packet(this.buf.splice(0, j + 2)); continue; }
      if (this.buf.length && this.buf[0] !== 0x0a) { this.buf.shift(); continue; }
      break;
    }
  }
  fresh(key, ms = 600) {
    const now = Date.now();
    const prev = this.lastSeen[key];
    this.lastSeen[key] = now;
    return prev === undefined || now - prev > ms;
  }
  telemetry(unit) {
    const dec = unpackLsb(Uint8Array.from(unit.slice(9)));
    if (dec.length >= 13) {
      const raw = ((dec[11] | (dec[12] << 8)) << 16) >> 16;   // 符号付き16bit: ±32768 で折り返す
      if (this._rawH === null) { this._rawH = raw; this._contH = raw; }
      else {
        let d = raw - this._rawH;
        if (d < -32768) d += 65536; else if (d > 32768) d -= 65536;   // 折り返しを ほどく
        this._contH += d; this._rawH = raw;
      }
      this.robotHeading = this._contH * 16;
    }
    const bits = [];
    for (const b of dec) for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
    if (bits.length >= 65) {
      let v = 0;
      for (let i = 0; i < 4; i++) v |= bits[61 + i] << i;
      if (v !== this.posture) {
        const prev = this.posture;
        this.posture = v;
        if (prev !== null) this.emit('posture', { value: v, upside: v === 15 });
      }
    }
  }
  packet(p) {
    if (p.length < 9 || p[0] !== 0x0a) return;
    const sub = [p[2], p[3], p[4], p[5]].map(hex2).join('');
    if (sub === '20283840') {
      if (p[6] === 0x44 && p.length >= 12 && this.fresh('card')) {
        this.lastCard = p[9] | (p[10] << 8);
        this.emit('card', { code: this.lastCard });
      } else if (p[6] === 0x04 && this.fresh('cardoff')) {
        this.emit('cardoff', {});
      }
    } else if (sub === '20304c40' && p.length >= 11 && p[9] === 0x66) {
      this.wall = p[10] === 1;
      this.emit('wall', { wall: this.wall });
    } else if (sub === '20282e40' && p.length >= 11) {
      const n = BUTTON_ID[p[9]];
      if (n && this.fresh('btn' + n)) this.emit('button', { number: n });
    }
  }
}
