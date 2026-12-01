// Offline app shell. Bump CACHE_NAME when changing the asset list or cache behavior.
// いまは開発中なので「ネット優先」（オンライン時は常に最新、オフライン時はキャッシュ）。
// 安定したら、install 済みファイルは「キャッシュ優先」に切り替える予定（2026-11-28 本人指示）。
const CACHE_NAME = 'alilo-offline-v28';
const APP_BASE = new URL('./', self.location.href);
const FILES = [
  './',
  'index.html',
  'alilo.js?v=20261130-1400',
  'manifest.webmanifest',
  'assets/body_start.svg',
  'assets/icon_button.svg',
  'assets/icon_card.svg',
  'assets/icon_expr1.svg',
  'assets/icon_expr2.svg',
  'assets/icon_expr3.svg',
  'assets/icon_expr4.svg',
  'assets/icon_expr5.svg',
  'assets/icon_expr6.svg',
  'assets/icon_expr7.svg',
  'assets/icon_expr8.svg',
  'assets/icon_expr9.svg',
  'assets/icon_face.svg',
  'assets/icon_up.svg',
  'assets/icon_wifi_on.svg',
  'assets/pwa-icon-192.png',
  'assets/pwa-icon-512.png',
  'assets/scratchjr/LetterGet_Yellow.svg',
  'assets/scratchjr/LetterSend_Yellow.svg',
  'assets/scratchjr/Repeat.svg',
  'assets/scratchjr/airdrop-shadow.svg',
  'assets/scratchjr/gearOff.svg',
  'assets/icon_eraser.svg',
  'assets/icon_floppy.svg',
  'assets/icon_note.svg',
  'assets/scratchjr/backgrounds.png',
  'assets/scratchjr/blueCmd.svg',
  'assets/scratchjr/cat_FlowOff.svg',
  'assets/scratchjr/cat_FlowOn.svg',
  'assets/scratchjr/cat_LooksOff.svg',
  'assets/scratchjr/cat_LooksOn.svg',
  'assets/scratchjr/cat_MotionOff.svg',
  'assets/scratchjr/cat_MotionOn.svg',
  'assets/scratchjr/cat_SoundOff.svg',
  'assets/scratchjr/cat_SoundOn.svg',
  'assets/scratchjr/cat_StartOff.svg',
  'assets/scratchjr/cat_StartOn.svg',
  'assets/scratchjr/cat_StopOff.svg',
  'assets/scratchjr/cat_StopOn.svg',
  'assets/scratchjr/eh/blueCmdH.png',
  'assets/scratchjr/eh/flowH.png',
  'assets/scratchjr/eh/looksH.png',
  'assets/scratchjr/eh/repeatH.png',
  'assets/scratchjr/eh/soundsH.png',
  'assets/scratchjr/eh/startH.png',
  'assets/scratchjr/eh/stopH.png',
  'assets/scratchjr/eh/stoplongH.png',
  'assets/scratchjr/eh/yellowCmdH.png',
  'assets/scratchjr/endlong.svg',
  'assets/scratchjr/endshort.svg',
  'assets/scratchjr/flow.svg',
  'assets/scratchjr/go.svg',
  'assets/scratchjr/icon_Back.svg',
  'assets/scratchjr/icon_Bump.svg',
  'assets/scratchjr/icon_Down.svg',
  'assets/scratchjr/icon_Forever.svg',
  'assets/scratchjr/icon_Foward.svg',
  'assets/scratchjr/icon_Left.svg',
  'assets/scratchjr/icon_OnTouch.svg',
  'assets/scratchjr/icon_Repeat.svg',
  'assets/scratchjr/icon_Reset.svg',
  'assets/scratchjr/icon_Right.svg',
  'assets/scratchjr/icon_Say.svg',
  'assets/scratchjr/icon_Speaker.svg',
  'assets/scratchjr/icon_Stop.svg',
  'assets/scratchjr/icon_Up.svg',
  'assets/scratchjr/icon_Wait.svg',
  'assets/scratchjr/icon_greenFlag.svg',
  'assets/scratchjr/icon_speed0.svg',
  'assets/scratchjr/icon_speed1.svg',
  'assets/scratchjr/icon_speed2.svg',
  'assets/scratchjr/looks.svg',
  'assets/scratchjr/pushbutton-01.svg',
  'assets/scratchjr/pushbutton.svg',
  'assets/scratchjr/repeat.png',
  'assets/scratchjr/papercut.png',
  'assets/scratchjr/repeatM.png',
  'assets/scratchjr/shadowCmd.svg',
  'assets/scratchjr/sounds.svg',
  'assets/scratchjr/start.svg',
  'assets/scratchjr/stop1.svg',
  'assets/scratchjr/ui_newpage.png',
  'assets/scratchjr/ui_plus.png',
  'assets/scratchjr/ui_redo.svg',
  'assets/scratchjr/ui_redoOff.svg',
  'assets/scratchjr/ui_undo.svg',
  'assets/scratchjr/ui_undoOff.svg',
  'assets/scratchjr/yellowCmd.svg'
];
const PRECACHE_URLS = FILES.map((path) => new URL(path, APP_BASE).href);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(PRECACHE_URLS);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith('alilo-offline-') && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(APP_BASE.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(request, response.clone());
        }
        return response;
      } catch (_) {
        return (await caches.match(request)) ||
          (await caches.match(new URL('index.html', APP_BASE).href));
      }
    })());
    return;
  }

  // ネット優先: 取れたらキャッシュも更新する。オフラインのときだけキャッシュを使う。
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
      return response;
    } catch (_) {
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) return cached;
      return new Response('オフラインのため、このファイルはまだ保存されていません。', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })());
});
