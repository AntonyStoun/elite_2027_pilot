/* tools\smoke.js — автоматическая приёмка Этапа 2 без внешних зависимостей.
   Запускает системный Chrome в режиме headless и по протоколу отладки:
     1) грузит страницу, собирает ошибки консоли, необработанные исключения
        и ответы сервера с кодом >= 400 (в чистом проекте их быть не должно);
     2) прокручивает страницу скриптом и считает кадры requestAnimationFrame
        на трёх участках — это и есть замер FPS;
     3) читает состояние движка (сглаженная прокрутка, радиус линзы), чтобы
        проверить, что сфера действительно сжимается к нулю к Сцене 2.
   Использование:  node tools/smoke.js [http://127.0.0.1:8137/]
*/
'use strict';

const http = require('http');
const crypto = require('crypto');
const net = require('net');
const fs = require('fs');
const pathmod = require('path');

const URL_BASE = process.argv[2] || 'http://127.0.0.1:8137/';
const PORT = Number(process.argv[3] || 9223);
const SHOT_DIR = process.argv[4] || '';

function getJSON(path, method) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path, method: method || 'GET' }, (res) => {
      let b = '';
      res.on('data', (c) => (b += c));
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.end();
  });
}

/* ------------------------------------------- минимальный клиент WebSocket */
class WS {
  constructor(url) {
    const u = new URL(url);
    const port = Number(u.port || 80);
    this.sock = net.connect(port, u.hostname);
    this.key = crypto.randomBytes(16).toString('base64');
    this.buf = Buffer.alloc(0);
    this.handshake = true;
    this.onmessage = null;
    /* Команды нельзя слать раньше ответа 101: браузер ещё не перевёл сокет в
       состояние WebSocket и кадры теряются. Ждём рукопожатие. */
    this.opened = new Promise((res) => { this._onOpen = res; });
    this.sock.setTimeout(8000, () => { console.log('WS: сервер молчит 8 с'); this.sock.destroy(); });
    this.sock.on('data', (d) => { this.sock.setTimeout(0); this._feed(d); });
    this.sock.on('error', (e) => console.log('WS ERROR', e.message));
    /* Запрос на обновление пишем сразу, не дожидаясь события соединения:
       Node поставит его в очередь первым, и кадры команд пойдут уже после
       рукопожатия (иначе сервер видит мусор до HTTP-заголовков). */
    this.sock.write(
      `GET ${u.pathname}${u.search} HTTP/1.1\r\n` +
      `Host: ${u.hostname}:${port}\r\n` +
      `Upgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Origin: http://${u.hostname}:${port}\r\n` +
      `Sec-WebSocket-Key: ${this.key}\r\nSec-WebSocket-Version: 13\r\n\r\n`
    );
  }
  _feed(d) {
    this.buf = Buffer.concat([this.buf, d]);
    if (this.handshake) {
      const i = this.buf.indexOf('\r\n\r\n');
      if (i < 0) return;
      this.handshake = false;
      this.buf = this.buf.slice(i + 4);
      this._onOpen();
    }
    for (;;) {
      const b = this.buf;
      if (b.length < 2) return;
      const op = b[0] & 0x0f;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { len = Number(b.readBigUInt64BE(2)); off = 10; }
      if (b.length < off + len) return;
      const payload = b.slice(off, off + len);
      this.buf = b.slice(off + len);
      if (op === 1 && this.onmessage) this.onmessage(payload.toString('utf8'));
    }
  }
  send(obj) {
    const p = Buffer.from(JSON.stringify(obj));
    const mask = crypto.randomBytes(4);
    let head;
    if (p.length < 126) head = Buffer.from([0x81, 0x80 | p.length]);
    else if (p.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(p.length, 2); }
    else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(p.length), 2); }
    const m = Buffer.from(p);
    for (let i = 0; i < m.length; i++) m[i] ^= mask[i & 3];
    this.sock.write(Buffer.concat([head, mask, m]));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  /* Печать собранного доступна и при досрочном выходе по общему лимиту. */
  let dump = () => console.log('часть замеров не собрана');
  /* Страховка от зависания: не позже чем через 3 минуты печать то, что успели. */
  setTimeout(() => { console.log('\nСРАБОТАЛ ОБЩИЙ ЛИМИТ 170 с — печатаю собранное'); dump(); process.exit(3); }, 170000);
  const step = (m) => console.log('… ' + m);

  /* Отладчик Chrome разрешает только одно подключение к цели, поэтому берём
     свежую (никем не занятую) вкладку, а не первую попавшуюся. */
  step('новая вкладка отладчика');
  let page = null;
  try {
    page = await getJSON('/json/new?' + encodeURIComponent(URL_BASE), 'PUT');
  } catch (e) { step(' /json/new недоступен: ' + e.message); }
  if (!page || !page.webSocketDebuggerUrl) {
    const list = await getJSON('/json');
    page = list.find((t) => t.type === 'page');
  }
  if (!page) throw new Error('нет страницы');
  step('соединение: ' + page.webSocketDebuggerUrl);

  const ws = new WS(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  const badResponses = [];

  ws.onmessage = (txt) => {
    const m = JSON.parse(txt);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Log.entryAdded') {
      const e = m.params.entry;
      if (e.level === 'error' || e.level === 'warning') errors.push(`[log:${e.level}] ${e.text}` + (e.url ? ` @ ${e.url}` : ''));
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      errors.push('[exception] ' + ((d.exception && d.exception.description) || d.text));
    } else if (m.method === 'Network.responseReceived') {
      const r = m.params.response;
      if (r.status >= 400) badResponses.push(`${r.status} ${r.url}`);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push('[console.error] ' + (m.params.args || []).map((a) => a.value || a.description || '').join(' '));
    }
  };

  const cmd = async (method, params, ms) => {
    await ws.opened;
    return new Promise((res) => {
      const i = ++id;
      const guard = setTimeout(() => res({ id: i, error: { message: 'таймаут команды ' + method } }), ms || 8000);
      pending.set(i, (m) => { clearTimeout(guard); res(m); });
      ws.send({ id: i, method, params: params || {} });
    });
  };

  step('включаем сетевой журнал и консоль');
  for (const m of ['Network.enable', 'Log.enable', 'Runtime.enable', 'Page.enable']) {
    const r = await cmd(m);
    if (r.error) step('  ' + m + ' -> ' + r.error.message);
  }
  /* Вкладка, созданная через /json/new, могла уйти в фон: без вывода на экран
     браузер не отдаёт кадры requestAnimationFrame, и замер FPS был бы неверным. */
  await cmd('Page.bringToFront');
  step('ожидаем загрузку и старт движка');
  await sleep(3000);

  const ev = async (expr) => {
    const r = await cmd('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.error) return 'ERR ' + r.error.message;
    if (r.result && r.result.exceptionDetails) return 'ERR ' + r.result.exceptionDetails.text;
    return r.result && r.result.result ? r.result.result.value : null;
  };

  step('проверка моста: 2+2 = ' + await ev('2+2'));
  step('движок: ' + await ev('JSON.stringify({app:!!window.App, sphere:!!(window.RevealSphere&&window.RevealSphere.isReady&&window.RevealSphere.isReady()), vh:window.App&&App.state.scroll.vh, docH:document.documentElement.scrollHeight})'));

  /* --------------------------------------------- замер кадров на трёх участках */
  /* Страховка: если rAF не отдаёт кадры (headless без поверхности рендера),
     не висеть вечно, а вернуть -1 — это тоже результат проверки. */
  const measure = `
    new Promise(function (resolve) {
      var n = 0, t0 = performance.now(), done = false;
      var guard = setTimeout(function(){ if(!done){done=true; resolve(-1);} }, 2500);
      function f() {
        if (done) return;
        n++;
        var dt = performance.now() - t0;
        if (dt < 1800) requestAnimationFrame(f);
        else { done = true; clearTimeout(guard); resolve(Math.round(n / (dt / 1000))); }
      }
      requestAnimationFrame(f);
    })
  `;
  const scrollSet = (frac) => `new Promise(function(r){ window.scrollTo(0, Math.round((document.documentElement.scrollHeight - window.innerHeight) * ${frac})); setTimeout(r, 700); })`;

  const fps = [];
  /* 5% — Сцена 1 (линза), 40% — Сцены 2/3, 80% — Шлюз с барабаном. */
  for (const frac of [0.05, 0.40, 0.80]) {
    step(`замер кадров: прокрутка ${(frac * 100) | 0}%`);
    await ev(scrollSet(frac));
    fps.push({ at: frac, fps: await ev(measure) });
  }

  /* Цена текстового призыва Сцены 2: те же кадры со слоем и без него.
     Порядок меняем местами и берём максимум каждого условия: посторонний
     процесс может только украсть кадры, поэтому максимум — честная оценка,
     а одиночное значение в загруженной машине недостоверно (Р-032). */
  step('замер кадров: Сцена 2, призыв со слоем / без слоя (дважды, порядок разный)');
  await ev(scrollSet(0.40));
  const hideSummon = `(function(){var r=document.querySelector('[data-summon]'); if(r) r.style.display='none'; return null;})()`;
  const showSummon = `(function(){var r=document.querySelector('[data-summon]'); if(r) r.style.display=''; return null;})()`;
  let withSummon = -1, withoutSummon = -1;
  for (let round = 0; round < 2; round++) {
    if (round === 0) {
      withSummon = Math.max(withSummon, await ev(measure));
      await ev(hideSummon);
      withoutSummon = Math.max(withoutSummon, await ev(measure));
    } else {
      await ev(hideSummon);
      withoutSummon = Math.max(withoutSummon, await ev(measure));
      await ev(showSummon);
      withSummon = Math.max(withSummon, await ev(measure));
    }
  }
  await ev(showSummon);
  fps.push({ at: 0.401, fps: withSummon, note: 'призыв виден' });
  fps.push({ at: 0.402, fps: withoutSummon, note: 'призыв скрыт' });

  /* Цена уточнения чертежа в Шлюзе (Р-033): те же кадры с шпангоутами,
     лонжеронами и размерными цепями и без них. Пара, максимум каждого условия. */
  step('замер кадров: Шлюз, чертёж с уточнением / без уточнения');
  await ev(scrollSet(0.80));
  const hideSch = `(function(){var n=document.querySelectorAll('.sch-detail,.sch-dimgrp'); for(var i=0;i<n.length;i++) n[i].style.display='none'; return n.length;})()`;
  const showSch = `(function(){var n=document.querySelectorAll('.sch-detail,.sch-dimgrp'); for(var i=0;i<n.length;i++) n[i].style.display=''; return n.length;})()`;
  let withSch = -1, withoutSch = -1;
  for (let round = 0; round < 2; round++) {
    if (round === 0) {
      withSch = Math.max(withSch, await ev(measure));
      await ev(hideSch);
      withoutSch = Math.max(withoutSch, await ev(measure));
    } else {
      await ev(hideSch);
      withoutSch = Math.max(withoutSch, await ev(measure));
      await ev(showSch);
      withSch = Math.max(withSch, await ev(measure));
    }
  }
  await ev(showSch);
  fps.push({ at: 0.801, fps: withSch, note: 'чертёж целый' });
  fps.push({ at: 0.802, fps: withoutSch, note: 'уточнение скрыто' });

  /* ------------------------------------- состояние движка на разных позициях */
  const probe = (frac) => `(function(){
      window.scrollTo(0, Math.round((document.documentElement.scrollHeight - window.innerHeight) * ${frac}));
      return null; })()`;

  const readings = [];
  for (const frac of [0, 0.30, 0.60, 0.70, 0.80, 0.90, 0.97, 1]) {
    step(`состояние движка: прокрутка ${(frac * 100) | 0}%`);
    await ev(probe(frac));
    await sleep(1400);
    readings.push(await ev(`(function(){
      var s = window.App && window.App.state;
      if (!s) return 'НЕТ ДВИЖКА';
      var g = document.querySelector('.gateway');
      var v = document.querySelector('[data-gateway-view]');
      return JSON.stringify({
        scene: s.scene, p1: +s.scroll.p1.toFixed(3), p2: +s.scroll.p2.toFixed(3), p3: +s.scroll.p3.toFixed(3),
        pg: +s.scroll.pg.toFixed(3),
        y: Math.round(window.scrollY),
        viewTop: v ? Math.round(v.getBoundingClientRect().top) : null,
        gateTop: g ? Math.round(g.getBoundingClientRect().top) : null,
        gate: g ? (g.classList.contains('is-open') ? 'открыт' : 'закрыт') + '/' + (g.classList.contains('is-armed') ? 'готов' : 'ожид.') : 'нет',
        lensR: Math.round(s.sphereRadius || 0),
        live: !!document.querySelector('.lens.is-live'),
        lensSize: document.querySelector('[data-lens]').style.width,
        active: [].slice.call(document.querySelectorAll('.scene.is-active')).map(function(e){return e.getAttribute('data-scene');}),
        /* Призыв Сцены 2: включён ли, и где реально стоят строки (рамки),
           чтобы сравнить с тёмными зонами кадра из tools/plan_text_zone.py. */
        summon: (function () {
          var q = document.querySelector.bind(document);
          var root = q('[data-summon]');
          if (!root) return 'НЕТ БЛОКА';
          var box = function (sel) {
            var e = q(sel);
            if (!e) return null;
            var b = e.getBoundingClientRect();
            return [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)];
          };
          return {
            on: root.classList.contains('is-on'),
            op: +getComputedStyle(root).opacity,
            chars: document.querySelectorAll('.summon__ch').length,
            kick: box('[data-summon-kicker]'),
            bigL: box('[data-summon-big="0"]'),
            bigR: box('[data-summon-big="1"]'),
            mark: box('[data-summon-mark]')
          };
        })(),
        docH: document.documentElement.scrollHeight
      });
    })()`));
  }

  /* ------------------------------------------------------------- снимки ---
     Если задана папка, делаем кадры-снимки на разных точках прокрутки, чтобы
     увидеть оптику глазами, а не только цифрами. Курсор ставим в известную
     точку: линза идёт за ним, и снимок становится повторяемым. */
  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    for (const frac of [0, 0.16, 0.30, 0.44, 0.60, 0.74, 0.84, 0.95]) {
      step(`снимок: прокрутка ${(frac * 100) | 0}%`);
      await ev(probe(frac));
      await sleep(1500);
      await cmd('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 540, y: 380 });
      await sleep(900);
      const r = await cmd('Page.captureScreenshot', { format: 'png' }, 20000);
      if (r.result && r.result.data) {
        const file = pathmod.join(SHOT_DIR, 'shot_' + String(Math.round(frac * 100)).padStart(2, '0') + '.png');
        fs.writeFileSync(file, Buffer.from(r.result.data, 'base64'));
        console.log('   сохранено: ' + file);
      } else {
        console.log('   снимок не получен: ' + JSON.stringify(r.error || {}));
      }
    }
  }

  /* ------------------------------------------------- ШЛЮЗ: жизнь барабана ---
      Проверяем не картинкой, а поведением: колесо мыши внутри зоны барабана
      меняет активный узел и НЕ прокручивает страницу; выбор гнезда на Схеме
      подводит барабан к нужному лоту кратчайшим ходом; кнопки шагают на узел. */
  const gate = { at: 0.90, log: [] };
  const gateState = () => ev(`(function(){
      var q = document.querySelector.bind(document);
      var g = q('.gateway'), s = window.App && window.App.state;
      var v = q('[data-gateway-view]');
      return JSON.stringify({
        pg: s ? +s.scroll.pg.toFixed(3) : null,
        y: Math.round(window.scrollY),
        viewTop: v ? Math.round(v.getBoundingClientRect().top) : null,
        gateTop: g ? Math.round(g.getBoundingClientRect().top) : null,
        open: g && g.classList.contains('is-open'),
        armed: g && g.classList.contains('is-armed'),
        slots: document.querySelectorAll('.drum__slot').length,
        sockets: document.querySelectorAll('.socket').length,
        idx: q('[data-locator-idx]') ? q('[data-locator-idx]').textContent : null,
        zone: q('[data-locator-zone]') ? q('[data-locator-zone]').textContent : null,
        active: document.querySelectorAll('.socket.is-active').length,
        code: q('[data-drum-code]') ? q('[data-drum-code]').textContent : null,
        name: q('[data-drum-name]') ? q('[data-drum-name]').textContent : null,
        meta: q('[data-drum-meta]') ? q('[data-drum-meta]').textContent : null,
        shown: window.OrbitalDrum && window.OrbitalDrum.debug ? window.OrbitalDrum.debug().shown : null,
        ranks: window.OrbitalDrum && window.OrbitalDrum.debug ? window.OrbitalDrum.debug().ranks : null,
        y: Math.round(window.scrollY)
      });
    })()`);
  step(`шлюз: прокрутка ${(gate.at * 100) | 0}%`);
  await ev(probe(gate.at));
  await sleep(2600);
  gate.log.push('до жеста:      ' + await gateState());
  /* Диагностика стоимости эффектов шлюза: кадры в покое и кадры без блика. */
  gate.log.push('кадры, покой:        ' + await ev(measure) + ' к/с');
  await ev(`[].forEach.call(document.querySelectorAll('.drum__gloss__band'), function (b) { b.style.animation = 'none'; })`);
  gate.log.push('кадры, без блика:    ' + await ev(measure) + ' к/с');
  await ev(`[].forEach.call(document.querySelectorAll('.drum__gloss__band'), function (b) { b.style.animation = ''; })`);
  gate.log.push('кадры, блик включён: ' + await ev(measure) + ' к/с');

  let center = null;
  try {
    center = JSON.parse(await ev(`(function(){
        var r = document.querySelector('[data-drum]').getBoundingClientRect();
        return JSON.stringify({ x: Math.round(r.left + r.width * 0.55), y: Math.round(r.top + r.height * 0.46) });
      })()`));
  } catch (e) { step('  нет зоны барабана: ' + e.message); }

  if (center) {
    step(`шлюз: колесо мыши в (${center.x}, ${center.y}) — три тика`);
    for (let i = 0; i < 3; i++) {
      await cmd('Input.dispatchMouseEvent', { type: 'mouseWheel', x: center.x, y: center.y, deltaX: 0, deltaY: 120 });
      await sleep(300);
    }
    await sleep(1800);
    gate.log.push('после колеса:  ' + await gateState());

    step('шлюз: клик по гнезду 11 на Схеме');
    gate.log.push('клик по гнезду 11: ' + await ev(`(function(){
        var g = document.querySelector('[data-socket="11"]');
        if (!g) return 'НЕТ ГНЕЗДА 11';
        g.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return 'передан';
      })()`) + ' / ' + (await sleep(2000), await gateState()));

    step('шлюз: кнопка «Следующий узел»');
    await ev(`document.querySelector('[data-drum-next]').click()`);
    await sleep(1400);
    gate.log.push('кнопка «дальше»: ' + await gateState());
  }


  const dom = await ev(`JSON.stringify({
    scenes: document.querySelectorAll('[data-scene]').length,
    lens: !!document.querySelector('[data-lens]'),
    filter: !!document.querySelector('#lens-turb'),
    canvasW: document.querySelector('[data-sphere]').width,
    fontsLoaded: document.fonts.status,
    textsInPage: (function(){
      var t = document.body.innerText.replace(/\\s+/g,' ').trim();
      return t.length ? t : '(текста нет — так и задумано)';
    })(),
    jsJournal: (window.App && App.debug) ? App.debug().slice(0,4) : []
  })`);

  dump = function () {
    console.log('\n=== ЗАГРУЗКА ===');
    console.log('ошибки консоли/исключения:', errors.length ? errors : 'нет');
    console.log('ответы сервера >= 400:', badResponses.length ? badResponses : 'нет');

    console.log('\n=== ЧАСТОТА КАДРОВ ===');
    fps.forEach((f) => console.log(`  прокрутка ${(f.at * 100) | 0}%${f.note ? ' [' + f.note + ']' : ''} -> ${f.fps} к/с`));

    console.log('\n=== СОСТОЯНИЕ ДВИЖКА (сглаженная прокрутка, радиус линзы) ===');
    readings.forEach((r) => console.log('  ' + r));

    console.log('\n=== ШЛЮЗ: СХЕМА + БАРАБАН (поведение) ===');
    gate.log.forEach((r) => console.log('  ' + r));

    console.log('\n=== РАЗМЕТКА / ШРИФТЫ / ВНУТРЕННЯЯ ДИАГНОСТИКА ===');
    console.log('  ' + dom);
  };
  dump();

  /* Вкладку закрываем за собой. Иначе прогоны копятся в одном браузере и
     отнимают процессор друг у друга: показания кадров начинают скакать
     (замерено: 28…60 к/с на одном и том же участке). */
  if (page && page.id) {
    try { await cmd('Target.closeTarget', { targetId: page.id }, 3000); } catch (e) { /* вкладка уже закрыта */ }
  }

  ws.sock.end();
  process.exit(errors.length || badResponses.length ? 1 : 0);
})().catch((e) => { console.log('СБОЙ ПРОВЕРКИ:', e.message); process.exit(2); });
