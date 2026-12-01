// Эфир — простой сайт для прямых трансляций.
// Вести эфир может только владелец (по паролю), смотреть — все.
// Без внешних зависимостей: нужен только Node.js 18+.

const http = require('http');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const SITE_TITLE = process.env.SITE_TITLE || 'Мой эфир';
let PASSWORD = process.env.STREAM_PASSWORD || '';
if (!PASSWORD) {
  PASSWORD = crypto.randomBytes(6).toString('hex');
  console.log('\n⚠  Переменная STREAM_PASSWORD не задана.');
  console.log('   Временный пароль ведущего: ' + PASSWORD + '\n');
}

// STUN-серверы работают у большинства. Для зрителей за строгими сетями
// можно добавить TURN-сервер через переменные окружения.
const ICE_SERVERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
if (process.env.TURN_URL) {
  ICE_SERVERS.push({
    urls: process.env.TURN_URL.split(',').map(s => s.trim()),
    username: process.env.TURN_USERNAME || '',
    credential: process.env.TURN_CREDENTIAL || '',
  });
}

// Все страницы сайта встроены прямо в этот файл.
const FILES = {"common.js":"// Общие функции для страниц зрителя и ведущего.\nwindow.Efir = (() => {\n  let token = null;\n  let queue = Promise.resolve();\n\n  async function post(url, body) {\n    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });\n    let j = {};\n    try { j = await r.json(); } catch {}\n    return { ok: r.ok, status: r.status, ...j };\n  }\n\n  // Сообщения отправляются строго по очереди, чтобы offer не обогнал кандидатов.\n  function signal(to, data) {\n    const t = token;\n    queue = queue.then(() => post('/api/signal', { token: t, to, data })).catch(() => {});\n    return queue;\n  }\n\n  function connect(params, on) {\n    const es = new EventSource('/api/events?' + new URLSearchParams(params));\n    es.addEventListener('hello', e => { const d = JSON.parse(e.data); token = d.token; on.hello && on.hello(d); });\n    for (const k of ['status', 'signal', 'viewer-joined', 'viewer-left', 'viewers', 'replaced']) {\n      es.addEventListener(k, e => on[k] && on[k](JSON.parse(e.data)));\n    }\n    es.onerror = () => on.error && on.error(es);\n    return es;\n  }\n\n  function duration(since) {\n    if (!since) return '';\n    const s = Math.max(0, Math.floor((Date.now() - since) / 1000));\n    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;\n    const p = n => String(n).padStart(2, '0');\n    return (h ? h + ':' + p(m) : m) + ':' + p(sec);\n  }\n\n  function plural(n, one, few, many) {\n    const a = n % 10, b = n % 100;\n    if (a === 1 && b !== 11) return one;\n    if (a >= 2 && a \u003c= 4 && (b \u003c 12 || b > 14)) return few;\n    return many;\n  }\n\n  return { post, signal, connect, duration, plural, get token() { return token; } };\n})();\n","index.html":"\u003c!DOCTYPE html>\n\u003chtml lang=\"ru\">\n\u003chead>\n\u003cmeta charset=\"utf-8\">\n\u003cmeta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\u003ctitle>{{TITLE}}\u003c/title>\n\u003clink rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n\u003clink href=\"https://fonts.googleapis.com/css2?family=Unbounded:wght@600;700&display=swap\" rel=\"stylesheet\">\n\u003clink rel=\"stylesheet\" href=\"/style.css\">\n\u003c/head>\n\u003cbody>\n\u003cheader class=\"top\">\n  \u003ch1 class=\"brand\">{{TITLE}}\u003c/h1>\n  \u003cspan class=\"spacer\">\u003c/span>\n  \u003cspan class=\"count\" id=\"count\">\u003c/span>\n  \u003cspan class=\"badge\" id=\"badge\">\u003ci>\u003c/i>\u003cspan id=\"badgeText\">Не в эфире\u003c/span>\u003c/span>\n\u003c/header>\n\n\u003cmain>\n  \u003cdiv class=\"stage\" id=\"stage\">\n    \u003cvideo id=\"video\" autoplay playsinline muted>\u003c/video>\n    \u003cdiv class=\"cover\" id=\"cover\">\n      \u003cdiv class=\"beacon\" id=\"beacon\">\u003c/div>\n      \u003ch2 id=\"coverTitle\">Подключаемся…\u003c/h2>\n      \u003cp id=\"coverText\">\u003c/p>\n    \u003c/div>\n    \u003cdiv class=\"overlay\">\n      \u003cbutton class=\"btn glass\" id=\"unmute\" hidden>🔊 Включить звук\u003c/button>\n      \u003cbutton class=\"btn glass\" id=\"full\" hidden aria-label=\"Во весь экран\">⛶\u003c/button>\n    \u003c/div>\n  \u003c/div>\n  \u003cp class=\"note\" id=\"note\">Оставьте страницу открытой — когда начнётся эфир, он включится сам.\u003c/p>\n\u003c/main>\n\n\u003cfooter>\u003ca href=\"/studio\">Для ведущего\u003c/a>\u003c/footer>\n\n\u003cscript src=\"/common.js\">\u003c/script>\n\u003cscript>\n{\n  const $ = id => document.getElementById(id);\n  const video = $('video');\n  let ice = [], pc = null, host = null, pending = [], live = false, since = null, retry = null;\n\n  function cover(title, text, beaconOn) {\n    $('cover').hidden = false;\n    $('coverTitle').textContent = title;\n    $('coverText').textContent = text || '';\n    $('beacon').classList.toggle('on', !!beaconOn);\n    $('unmute').hidden = true; $('full').hidden = true;\n  }\n\n  function closePeer() {\n    if (pc) { pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null; pc.close(); }\n    pc = null; pending = []; clearTimeout(retry);\n    video.srcObject = null;\n  }\n\n  function render() {\n    $('badge').classList.toggle('on', live);\n    $('badgeText').textContent = live ? 'В эфире ' + Efir.duration(since) : 'Не в эфире';\n  }\n  setInterval(render, 1000);\n\n  async function onOffer(from, sdp) {\n    closePeer();\n    host = from;\n    pc = new RTCPeerConnection({ iceServers: ice });\n    pc.ontrack = e => {\n      if (video.srcObject !== e.streams[0]) video.srcObject = e.streams[0];\n      video.play().catch(() => {});\n    };\n    pc.onicecandidate = e => { if (e.candidate) Efir.signal(host, { type: 'candidate', candidate: e.candidate }); };\n    pc.onconnectionstatechange = () => {\n      const s = pc && pc.connectionState;\n      if (s === 'connected') { $('cover').hidden = true; $('unmute').hidden = !video.muted; $('full').hidden = false; }\n      if (s === 'failed' || s === 'disconnected') {\n        clearTimeout(retry);\n        retry = setTimeout(() => { if (live && host) { cover('Переподключаемся…', 'Связь прервалась, пробуем снова.', true); Efir.signal(host, { type: 'request' }); } }, s === 'failed' ? 500 : 4000);\n      }\n    };\n    await pc.setRemoteDescription(sdp);\n    for (const c of pending) await pc.addIceCandidate(c).catch(() => {});\n    pending = [];\n    const answer = await pc.createAnswer();\n    await pc.setLocalDescription(answer);\n    Efir.signal(host, { type: 'answer', sdp: pc.localDescription });\n  }\n\n  Efir.connect({ role: 'viewer' }, {\n    hello(d) { ice = d.iceServers || []; },\n    status(s) {\n      const was = live;\n      live = s.live; since = s.since;\n      const n = s.viewers;\n      $('count').textContent = live ? n + ' ' + Efir.plural(n, 'зритель', 'зрителя', 'зрителей') : '';\n      $('note').hidden = live;\n      if (!live) { closePeer(); cover('Сейчас не в эфире', 'Эфир включится здесь автоматически, как только начнётся.', false); }\n      else if (!was) cover('Эфир начался', 'Подключаем видео…', true);\n      render();\n    },\n    signal({ from, data }) {\n      if (!data) return;\n      if (data.type === 'offer') onOffer(from, data.sdp).catch(err => { console.error(err); cover('Не удалось подключиться', 'Обновите страницу.', false); });\n      else if (data.type === 'candidate') {\n        if (pc && pc.remoteDescription) pc.addIceCandidate(data.candidate).catch(() => {});\n        else pending.push(data.candidate);\n      }\n    },\n    error(es) { if (!live) cover('Нет связи с сайтом', 'Пробуем подключиться снова…', false); },\n  });\n\n  $('unmute').onclick = () => { video.muted = false; video.play().catch(() => {}); $('unmute').hidden = true; };\n  video.addEventListener('volumechange', () => { $('unmute').hidden = !video.muted || !$('cover').hidden; });\n  $('full').onclick = () => {\n    const el = $('stage');\n    if (document.fullscreenElement) document.exitFullscreen();\n    else if (el.requestFullscreen) el.requestFullscreen().catch(() => {});\n    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();\n  };\n}\n\u003c/script>\n\u003c/body>\n\u003c/html>\n","studio.html":"\u003c!DOCTYPE html>\n\u003chtml lang=\"ru\">\n\u003chead>\n\u003cmeta charset=\"utf-8\">\n\u003cmeta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n\u003cmeta name=\"robots\" content=\"noindex\">\n\u003ctitle>Студия — {{TITLE}}\u003c/title>\n\u003clink rel=\"preconnect\" href=\"https://fonts.googleapis.com\">\n\u003clink href=\"https://fonts.googleapis.com/css2?family=Unbounded:wght@600;700&display=swap\" rel=\"stylesheet\">\n\u003clink rel=\"stylesheet\" href=\"/style.css\">\n\u003c/head>\n\u003cbody>\n\u003cheader class=\"top\">\n  \u003ch1 class=\"brand\">Студия\u003c/h1>\n  \u003cspan class=\"spacer\">\u003c/span>\n  \u003cspan class=\"badge\" id=\"badge\">\u003ci>\u003c/i>\u003cspan id=\"badgeText\">Не в эфире\u003c/span>\u003c/span>\n\u003c/header>\n\n\u003cform class=\"login\" id=\"login\" hidden>\n  \u003ch2>Вход для ведущего\u003c/h2>\n  \u003cinput id=\"pass\" type=\"password\" autocomplete=\"current-password\" placeholder=\"Пароль\" required>\n  \u003cbutton class=\"btn red big\" type=\"submit\">Войти\u003c/button>\n  \u003cp class=\"err\" id=\"loginErr\">\u003c/p>\n  \u003ca href=\"/\" class=\"note\">← На страницу эфира\u003c/a>\n\u003c/form>\n\n\u003cmain id=\"app\" hidden>\n  \u003cdiv class=\"studio\">\n    \u003cdiv>\n      \u003cdiv class=\"stage\">\n        \u003cvideo id=\"preview\" autoplay playsinline muted>\u003c/video>\n        \u003cdiv class=\"cover\" id=\"cover\">\n          \u003cdiv class=\"beacon\">\u003c/div>\n          \u003ch2>Камера выключена\u003c/h2>\n          \u003cp id=\"camErr\">Выберите источник справа — вы увидите себя здесь до начала эфира.\u003c/p>\n        \u003c/div>\n      \u003c/div>\n      \u003cp class=\"note\">Зрители видят то же, что и вы здесь. Пока эфир идёт, не закрывайте и не сворачивайте эту вкладку.\u003c/p>\n    \u003c/div>\n\n    \u003caside class=\"panel\">\n      \u003cdiv class=\"row\">\n        \u003ch3>Источник\u003c/h3>\n        \u003cdiv class=\"seg\" id=\"src\">\n          \u003cbutton class=\"btn\" type=\"button\" data-src=\"user\" aria-pressed=\"false\">Камера\u003c/button>\n          \u003cbutton class=\"btn\" type=\"button\" data-src=\"environment\" aria-pressed=\"false\">Задняя\u003c/button>\n          \u003cbutton class=\"btn\" type=\"button\" data-src=\"screen\" aria-pressed=\"false\">Экран\u003c/button>\n        \u003c/div>\n        \u003cbutton class=\"btn\" type=\"button\" id=\"mic\" disabled>🎙 Микрофон включён\u003c/button>\n      \u003c/div>\n\n      \u003cbutton class=\"btn red big\" id=\"go\" disabled>Начать эфир\u003c/button>\n\n      \u003cdiv class=\"row\">\n        \u003cdiv class=\"stat\">\u003cspan>Зрителей сейчас\u003c/span>\u003cb id=\"viewers\">0\u003c/b>\u003c/div>\n        \u003cdiv class=\"stat\">\u003cspan>Подключено к видео\u003c/span>\u003cb id=\"peers\">0\u003c/b>\u003c/div>\n        \u003cdiv class=\"stat\">\u003cspan>В эфире\u003c/span>\u003cb id=\"time\">—\u003c/b>\u003c/div>\n      \u003c/div>\n\n      \u003cdiv class=\"row\">\n        \u003ch3>Ссылка для зрителей\u003c/h3>\n        \u003cdiv class=\"share\">\u003cinput id=\"link\" readonly>\u003cbutton class=\"btn\" type=\"button\" id=\"copy\">Копировать\u003c/button>\u003c/div>\n      \u003c/div>\n      \u003cbutton class=\"btn\" type=\"button\" id=\"logout\">Выйти\u003c/button>\n    \u003c/aside>\n  \u003c/div>\n\u003c/main>\n\u003cdiv class=\"toast\" id=\"toast\">\u003c/div>\n\n\u003cscript src=\"/common.js\">\u003c/script>\n\u003cscript>\n{\n  const $ = id => document.getElementById(id);\n  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };\n  let session = store.get('efir-session');\n  let es = null, ice = [], stream = null, source = null, micOn = true;\n  let wantLive = false, live = false, since = null, wake = null;\n  const peers = new Map(); // viewerId -> { pc, pending }\n\n  $('link').value = location.origin + '/';\n\n  function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2200); }\n\n  // ---------- вход ----------\n  function showLogin(msg) { $('app').hidden = true; $('login').hidden = false; $('loginErr').textContent = msg || ''; $('pass').focus(); }\n  $('login').onsubmit = async e => {\n    e.preventDefault();\n    $('loginErr').textContent = '';\n    const r = await Efir.post('/api/login', { password: $('pass').value }).catch(() => ({ ok: false, error: 'Нет связи с сайтом' }));\n    if (!r.ok) return $('loginErr').textContent = r.error || 'Ошибка';\n    session = r.session; store.set('efir-session', session); $('pass').value = '';\n    start();\n  };\n  $('logout').onclick = () => { stopLive(); if (es) es.close(); stopStream(); store.set('efir-session', null); session = null; showLogin(); };\n\n  async function boot() {\n    if (!session) return showLogin();\n    const r = await Efir.post('/api/check', { session }).catch(() => ({ ok: false }));\n    if (r.ok === true) start(); else { store.set('efir-session', null); session = null; showLogin(); }\n  }\n\n  // ---------- связь с сервером ----------\n  function start() {\n    $('login').hidden = true; $('app').hidden = false;\n    if (es) es.close();\n    es = Efir.connect({ role: 'broadcaster', session }, {\n      hello(d) {\n        ice = d.iceServers || [];\n        closeAllPeers();\n        if (wantLive) Efir.post('/api/live', { token: Efir.token, live: true });\n      },\n      status(s) { live = s.live; since = s.since; $('viewers').textContent = s.viewers; render(); },\n      viewers({ ids }) { closeAllPeers(); ids.forEach(addPeer); },\n      'viewer-joined'({ id }) { if (wantLive) addPeer(id); },\n      'viewer-left'({ id }) { dropPeer(id); },\n      signal({ from, data }) { onSignal(from, data); },\n      replaced() { es.close(); wantLive = false; closeAllPeers(); render(); toast('Студия открыта на другом устройстве'); $('go').disabled = true; },\n      async error(src) {\n        if (src.readyState === EventSource.CLOSED) {\n          const r = await Efir.post('/api/check', { session }).catch(() => null);\n          if (r && r.ok === false) { store.set('efir-session', null); session = null; wantLive = false; closeAllPeers(); showLogin('Сессия закончилась, войдите снова'); }\n          else setTimeout(start, 2000);\n        }\n      },\n    });\n  }\n\n  // ---------- камера / экран ----------\n  function stopStream() { if (stream) stream.getTracks().forEach(t => t.stop()); stream = null; $('preview').srcObject = null; $('cover').hidden = false; }\n\n  async function pick(src) {\n    let next;\n    try {\n      if (src === 'screen') {\n        if (!navigator.mediaDevices.getDisplayMedia) throw new Error('Показ экрана не поддерживается на этом устройстве');\n        const scr = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false });\n        next = scr;\n        try { const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); mic.getAudioTracks().forEach(t => next.addTrack(t)); } catch {}\n        scr.getVideoTracks()[0].addEventListener('ended', () => { if (source === 'screen') pick('user'); });\n      } else {\n        next = await navigator.mediaDevices.getUserMedia({\n          video: { facingMode: src, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },\n          audio: { echoCancellation: true, noiseSuppression: true },\n        });\n      }\n    } catch (err) {\n      $('camErr').textContent = err && err.name === 'NotAllowedError' ? 'Доступ к камере запрещён. Разрешите его в настройках браузера и попробуйте снова.' : 'Не удалось включить: ' + (err.message || err.name);\n      return;\n    }\n    const old = stream;\n    stream = next; source = src;\n    stream.getAudioTracks().forEach(t => t.enabled = micOn);\n    $('preview').srcObject = stream;\n    $('preview').style.transform = src === 'user' ? 'scaleX(-1)' : '';\n    $('cover').hidden = true;\n    for (const { pc } of peers.values()) replaceTracks(pc);\n    if (old) old.getTracks().forEach(t => t.stop());\n    document.querySelectorAll('#src .btn').forEach(b => b.setAttribute('aria-pressed', b.dataset.src === src));\n    $('go').disabled = false; $('mic').disabled = !stream.getAudioTracks().length;\n    renderMic();\n  }\n  document.querySelectorAll('#src .btn').forEach(b => b.onclick = () => pick(b.dataset.src));\n\n  function renderMic() { $('mic').textContent = !stream || !stream.getAudioTracks().length ? '🎙 Нет микрофона' : micOn ? '🎙 Микрофон включён' : '🔇 Микрофон выключен'; }\n  $('mic').onclick = () => { micOn = !micOn; if (stream) stream.getAudioTracks().forEach(t => t.enabled = micOn); renderMic(); };\n\n  function replaceTracks(pc) {\n    for (const kind of ['video', 'audio']) {\n      const track = stream.getTracks().find(t => t.kind === kind) || null;\n      const sender = pc.getSenders().find(s => (s.track && s.track.kind === kind) || s._kind === kind);\n      if (sender) sender.replaceTrack(track).catch(() => {});\n    }\n  }\n\n  // ---------- соединения со зрителями ----------\n  async function addPeer(id) {\n    if (!stream) return;\n    dropPeer(id);\n    const pc = new RTCPeerConnection({ iceServers: ice });\n    const p = { pc, pending: [] };\n    peers.set(id, p);\n    // У зрителя всегда есть видео и звук, даже если микрофона нет.\n    for (const kind of ['video', 'audio']) {\n      const track = stream.getTracks().find(t => t.kind === kind);\n      let sender;\n      if (track) sender = pc.addTrack(track, stream);\n      else sender = pc.addTransceiver(kind, { direction: 'sendonly', streams: [stream] }).sender;\n      sender._kind = kind;\n      if (kind === 'video') {\n        try { const prm = sender.getParameters(); prm.encodings = prm.encodings && prm.encodings.length ? prm.encodings : [{}]; prm.encodings[0].maxBitrate = 1500000; sender.setParameters(prm).catch(() => {}); } catch {}\n      }\n    }\n    pc.onicecandidate = e => { if (e.candidate) Efir.signal(id, { type: 'candidate', candidate: e.candidate }); };\n    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') dropPeer(id); renderPeers(); };\n    const offer = await pc.createOffer();\n    await pc.setLocalDescription(offer);\n    Efir.signal(id, { type: 'offer', sdp: pc.localDescription });\n    renderPeers();\n  }\n\n  function dropPeer(id) { const p = peers.get(id); if (p) { p.pc.onconnectionstatechange = null; p.pc.close(); peers.delete(id); } renderPeers(); }\n  function closeAllPeers() { [...peers.keys()].forEach(dropPeer); }\n\n  async function onSignal(from, data) {\n    if (!data) return;\n    if (data.type === 'request') { if (wantLive) addPeer(from); return; }\n    const p = peers.get(from); if (!p) return;\n    if (data.type === 'answer') {\n      await p.pc.setRemoteDescription(data.sdp).catch(() => {});\n      for (const c of p.pending) await p.pc.addIceCandidate(c).catch(() => {});\n      p.pending = [];\n    } else if (data.type === 'candidate') {\n      if (p.pc.remoteDescription) p.pc.addIceCandidate(data.candidate).catch(() => {});\n      else p.pending.push(data.candidate);\n    }\n  }\n\n  // ---------- эфир ----------\n  async function goLive() {\n    if (!stream) return;\n    wantLive = true; render();\n    const r = await Efir.post('/api/live', { token: Efir.token, live: true }).catch(() => ({ ok: false }));\n    if (!r.ok) { wantLive = false; render(); return toast('Не удалось начать эфир'); }\n    try { wake = await navigator.wakeLock.request('screen'); } catch {}\n  }\n  function stopLive() {\n    wantLive = false; closeAllPeers();\n    if (Efir.token) Efir.post('/api/live', { token: Efir.token, live: false }).catch(() => {});\n    if (wake) { wake.release().catch(() => {}); wake = null; }\n    render();\n  }\n  $('go').onclick = () => {\n    if (!wantLive) return goLive();\n    $('go').dataset.confirm ? (delete $('go').dataset.confirm, stopLive()) : ($('go').dataset.confirm = '1', $('go').textContent = 'Нажмите ещё раз, чтобы завершить', setTimeout(() => { delete $('go').dataset.confirm; render(); }, 3000));\n  };\n  document.addEventListener('visibilitychange', async () => { if (wantLive && document.visibilityState === 'visible') { try { wake = await navigator.wakeLock.request('screen'); } catch {} } });\n  window.addEventListener('beforeunload', e => { if (wantLive) { e.preventDefault(); e.returnValue = ''; } });\n\n  function renderPeers() { $('peers').textContent = [...peers.values()].filter(p => p.pc.connectionState === 'connected').length; }\n  function render() {\n    const on = wantLive && live;\n    $('badge').classList.toggle('on', on);\n    $('badgeText').textContent = on ? 'В эфире ' + Efir.duration(since) : wantLive ? 'Запускаем…' : 'Не в эфире';\n    $('time').textContent = on ? Efir.duration(since) : '—';\n    if (!$('go').dataset.confirm) {\n      $('go').textContent = wantLive ? 'Завершить эфир' : 'Начать эфир';\n      $('go').classList.toggle('red', !wantLive);\n    }\n  }\n  setInterval(() => { render(); renderPeers(); }, 1000);\n\n  $('copy').onclick = async () => { try { await navigator.clipboard.writeText($('link').value); toast('Ссылка скопирована'); } catch { $('link').select(); toast('Выделено — скопируйте вручную'); } };\n\n  boot();\n}\n\u003c/script>\n\u003c/body>\n\u003c/html>\n","style.css":"/*\nVOICE   — тихая телестудия: тёмный зал, один красный сигнал «в эфире».\nIDEA    — экран-монитор в аппаратной: всё внимание на картинке.\nPICTURE — само видео 16:9; без эфира — пульсирующий маяк сигнала.\nCOLOUR  — графит #0c0c10, тёплый белый, сигнальный красный #ff3b30.\nTYPE    — Unbounded для названия, системный шрифт для текста.\n*/\n:root{--bg:#0c0c10;--panel:#16161c;--line:#26262e;--ink:#f3f1ec;--mute:#9a99a3;--red:#ff3b30;--ok:#34c77b;color-scheme:dark}\n*{box-sizing:border-box;min-width:0}\n[hidden]{display:none!important}\nhtml,body{height:100%}\nbody{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif;-webkit-font-smoothing:antialiased}\na{color:inherit}\n.top{display:flex;align-items:center;gap:14px;flex-wrap:wrap;padding:18px max(4vw,16px);border-bottom:1px solid var(--line)}\n.brand{font:700 clamp(20px,3vw,28px)/1.05 Unbounded,system-ui,sans-serif;margin:0;letter-spacing:-.01em}\n.spacer{flex:1}\n.badge{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;font-size:14px;font-weight:600;background:var(--panel);border:1px solid var(--line);color:var(--mute);white-space:nowrap}\n.badge i{width:9px;height:9px;border-radius:50%;background:currentColor}\n.badge.on{background:var(--red);border-color:var(--red);color:#fff}\n.badge.on i{background:#fff;animation:blink 1.4s infinite}\n.count{color:var(--mute);font-size:14px;white-space:nowrap}\nmain{max-width:1180px;margin:0 auto;padding:clamp(16px,3vw,32px) max(4vw,16px)}\n.stage{position:relative;aspect-ratio:16/9;background:#000;border-radius:14px;overflow:hidden;box-shadow:0 30px 80px -30px #000}\n.stage video{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#000}\n.cover{position:absolute;inset:0;display:grid;place-content:center;justify-items:center;text-align:center;gap:14px;padding:24px;background:radial-gradient(circle at 50% 42%,#1b1b23 0,#0a0a0d 70%)}\n.cover[hidden]{display:none}\n.cover h2{margin:0;font:600 clamp(20px,3.4vw,32px)/1.15 Unbounded,system-ui,sans-serif}\n.cover p{margin:0;color:var(--mute);max-width:34ch}\n.beacon{position:relative;width:64px;height:64px;border-radius:50%;background:#2a2a33}\n.beacon::before,.beacon::after{content:\"\";position:absolute;inset:0;border-radius:50%;border:2px solid #3a3a46;animation:ring 2.6s infinite}\n.beacon::after{animation-delay:1.3s}\n.beacon.on{background:var(--red)}\n.beacon.on::before,.beacon.on::after{border-color:var(--red)}\n.overlay{position:absolute;left:12px;bottom:12px;right:12px;display:flex;gap:8px;justify-content:flex-end;pointer-events:none}\n.overlay>*{pointer-events:auto}\n.btn{appearance:none;border:1px solid var(--line);background:var(--panel);color:var(--ink);font:600 15px/1 system-ui,sans-serif;padding:0 18px;min-height:44px;border-radius:10px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:8px;white-space:nowrap}\n.btn:hover{border-color:#3a3a46}\n.btn:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--ink);outline-offset:2px}\n.btn.glass{background:rgba(12,12,16,.72);backdrop-filter:blur(8px);border-color:rgba(255,255,255,.12)}\n.btn.red{background:var(--red);border-color:var(--red);color:#fff}\n.btn.big{min-height:56px;font-size:17px;width:100%}\n.btn[disabled]{opacity:.45;cursor:default}\n.btn[hidden]{display:none}\n.note{color:var(--mute);font-size:14px;margin:14px 2px 0}\nfooter{max-width:1180px;margin:0 auto;padding:8px max(4vw,16px) 32px;color:#5d5c66;font-size:13px}\nfooter a{color:#6f6e78;text-decoration:none}\n/* студия */\n.studio{display:grid;grid-template-columns:minmax(0,1fr) 320px;gap:24px;align-items:start}\n.panel{background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:18px;display:grid;gap:16px}\n.panel h3{margin:0;font-size:13px;color:var(--mute);font-weight:600}\n.row{display:grid;gap:8px}\n.seg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}\n.seg .btn{padding:0 6px;font-size:14px}\n.seg .btn[aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}\n.stat{display:flex;justify-content:space-between;gap:12px;font-size:15px}\n.stat b{font-variant-numeric:tabular-nums}\n.share{display:flex;gap:8px}\n.share input{flex:1;font:15px system-ui,sans-serif;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:0 12px;min-height:44px}\n.login{max-width:380px;margin:8vh auto;display:grid;gap:14px}\n.login input{font:16px system-ui,sans-serif;background:var(--panel);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:0 14px;min-height:50px}\n.login h2{margin:0;font:600 26px/1.15 Unbounded,system-ui,sans-serif}\n.err{color:#ff8a80;font-size:14px;min-height:1.4em;margin:0}\n.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--ink);color:var(--bg);padding:10px 16px;border-radius:10px;font-weight:600;font-size:14px;opacity:0;transition:opacity .2s;pointer-events:none}\n.toast.show{opacity:1}\n@media(max-width:860px){.studio{grid-template-columns:minmax(0,1fr)}}\n@media(max-width:600px){.stage{border-radius:10px;margin-inline:calc(-1 * max(4vw,16px));border-radius:0}.top{padding-block:14px}}\n@keyframes blink{50%{opacity:.25}}\n@keyframes ring{from{transform:scale(1);opacity:.9}to{transform:scale(2.2);opacity:0}}\n@media(prefers-reduced-motion:reduce){*{animation:none!important}}\n"};
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

// ---------- состояние ----------
const clients = new Map();   // id -> { id, token, role, res }
const byToken = new Map();   // token -> client
const sessions = new Set();  // сессии ведущего после входа
let broadcasterId = null;
let live = false;
let liveSince = null;
const failures = new Map();  // ip -> { n, until }

const rid = (n = 16) => crypto.randomBytes(n).toString('hex');

function send(client, event, data) {
  if (!client || client.res.writableEnded) return;
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
const viewers = () => [...clients.values()].filter(c => c.role === 'viewer');
const broadcaster = () => (broadcasterId ? clients.get(broadcasterId) : null);

function pushStatus() {
  const st = { live, since: liveSince, viewers: viewers().length };
  for (const c of clients.values()) send(c, 'status', st);
}

function samePassword(a) {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(PASSWORD));
}

function readJSON(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('too big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

function json(res, code, data) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function ipOf(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
}

// ---------- SSE ----------
function openEvents(req, res, url) {
  const role = url.searchParams.get('role') === 'broadcaster' ? 'broadcaster' : 'viewer';
  if (role === 'broadcaster' && !sessions.has(url.searchParams.get('session') || '')) {
    return json(res, 401, { error: 'unauthorized' });
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('retry: 2000\n\n');

  const client = { id: rid(8), token: rid(), role, res };
  clients.set(client.id, client);
  byToken.set(client.token, client);

  if (role === 'broadcaster') {
    const old = broadcaster();
    if (old) { send(old, 'replaced', {}); old.res.end(); }
    broadcasterId = client.id;
  }
  send(client, 'hello', { id: client.id, token: client.token, iceServers: ICE_SERVERS });

  if (role === 'viewer' && live) send(broadcaster(), 'viewer-joined', { id: client.id });
  pushStatus();

  const ping = setInterval(() => { if (!res.writableEnded) res.write(': ping\n\n'); }, 15000);
  req.on('close', () => {
    clearInterval(ping);
    clients.delete(client.id);
    byToken.delete(client.token);
    if (role === 'viewer') {
      send(broadcaster(), 'viewer-left', { id: client.id });
    } else if (broadcasterId === client.id) {
      broadcasterId = null;
      live = false; liveSince = null;
    }
    pushStatus();
  });
}

// ---------- API ----------
async function api(req, res, url) {
  const p = url.pathname;

  if (p === '/api/events' && req.method === 'GET') return openEvents(req, res, url);

  if (req.method !== 'POST') return json(res, 405, { error: 'method' });
  let body;
  try { body = await readJSON(req); } catch { return json(res, 400, { error: 'bad request' }); }

  if (p === '/api/login') {
    const ip = ipOf(req); const f = failures.get(ip);
    if (f && f.until > Date.now()) return json(res, 429, { error: 'Слишком много попыток. Подождите 10 минут.' });
    if (typeof body.password === 'string' && samePassword(body.password)) {
      failures.delete(ip);
      const s = rid(); sessions.add(s);
      return json(res, 200, { session: s });
    }
    const n = (f && f.until <= Date.now() && f.n >= 5 ? 0 : (f ? f.n : 0)) + 1;
    failures.set(ip, { n, until: n >= 5 ? Date.now() + 10 * 60 * 1000 : 0 });
    await new Promise(r => setTimeout(r, 800));
    return json(res, 403, { error: 'Неверный пароль' });
  }

  if (p === '/api/check') return json(res, 200, { ok: sessions.has(body.session || '') });

  const me = byToken.get(body.token || '');
  if (!me) return json(res, 401, { error: 'unknown client' });

  if (p === '/api/signal') {
    const target = clients.get(String(body.to || ''));
    if (!target) return json(res, 404, { error: 'gone' });
    // Зритель может писать только ведущему; ведущий — только зрителям.
    const allowed = me.role === 'viewer' ? target.id === broadcasterId : target.role === 'viewer';
    if (!allowed) return json(res, 403, { error: 'forbidden' });
    send(target, 'signal', { from: me.id, data: body.data });
    return json(res, 200, { ok: true });
  }

  if (p === '/api/live') {
    if (me.id !== broadcasterId) return json(res, 403, { error: 'forbidden' });
    const on = !!body.live;
    if (on && !live) liveSince = Date.now();
    live = on;
    if (!on) liveSince = null;
    if (on) send(me, 'viewers', { ids: viewers().map(v => v.id) });
    pushStatus();
    return json(res, 200, { ok: true });
  }

  json(res, 404, { error: 'not found' });
}

// ---------- статика ----------
function serveStatic(res, file) {
  if (!Object.prototype.hasOwnProperty.call(FILES, file)) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Не найдено'); }
  const ext = path.extname(file);
  let out = FILES[file];
  if (ext === '.html') {
    const safe = SITE_TITLE.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    out = out.replaceAll('{{TITLE}}', safe);
  }
  res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  res.end(out);
}

http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname.startsWith('/api/')) {
    return api(req, res, url).catch(e => { console.error(e); if (!res.headersSent) json(res, 500, { error: 'server' }); });
  }
  if (url.pathname === '/') return serveStatic(res, 'index.html');
  if (url.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (url.pathname === '/studio') return serveStatic(res, 'studio.html');
  if (/^\/[\w.-]+\.(css|js|svg)$/.test(url.pathname)) return serveStatic(res, url.pathname.slice(1));
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Не найдено');
}).listen(PORT, () => {
  console.log(`Эфир запущен: http://localhost:${PORT}  (студия: /studio)`);
});
