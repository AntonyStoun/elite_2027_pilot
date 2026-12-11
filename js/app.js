/* ==========================================================================
   КЛУБ ДЛЯ ЭЛИТЫ 2027 — app.js
   Главный контроллер: единое состояние, шина событий, ЕДИНСТВЕННЫЙ цикл
   requestAnimationFrame, карта сцен и утилита дешифровки текста.

   Порядок слоёв: app.js не знает ничего о конкретике модулей; модули
   регистрируют свои покадровые функции через App.onFrame(fn) и обмениваются
   событиями через App.emit / App.on. Лишних rAF-циклов в проекте нет.
   ========================================================================== */

(function () {
  'use strict';

  /* ---------------------------------------------------------------- шина */
  var listeners = Object.create(null);

  function on(name, fn) {
    (listeners[name] || (listeners[name] = [])).push(fn);
    return function off() {
      var a = listeners[name];
      var i = a ? a.indexOf(fn) : -1;
      if (i > -1) a.splice(i, 1);
    };
  }

  function emit(name, payload) {
    var a = listeners[name];
    if (!a) return;
    for (var i = 0; i < a.length; i++) {
      try { a[i](payload); } catch (e) { report('шина:' + name, e); }
    }
  }

  /* ------------------------------------------------------------- состояние */
  var state = {
    scene: 0,             // 0 = Сцена 1, 1 = Сцена 2, 2 = Сцена 3, 3 = Шлюз
    scroll: {             // прокрутка в долях экрана: raw — реальная, p — сглаженная
      raw: 0, p: 0, vh: 800, max: 1,
      p1: 0, p2: 0, p3: 0,  // прогресс внутри каждой из трёх сцен, 0..1
      pg: 0                 // прогресс полосы Шлюза, 0..1
    },
    pointer: { x: 0, y: 0, vx: 0, vy: 0, active: false, inScene1: true },
    activeLot: 0,
    manifest: [],
    catalog: null,
    coarse: false,
    reducedMotion: false,
    localFile: false,      // страница открыта как файл (file://), без сервера
    now: 0, dt: 16
  };

  /* ------------------------------------------------------ диагностика проекта
     В консоль не пишется ничего: чек-лист ТЗ требует абсолютно чистую консоль.
     Сбор только для отладки: App.debug() из консоли разработчика. */
  var journal = [];
  function report(where, err) {
    journal.push({ t: Date.now(), where: where, msg: (err && err.message) || String(err) });
    if (journal.length > 200) journal.shift();
  }

  /* --------------------------------------------------------------- карта сцен
     Высота сцены задаётся в долях экрана через CSS-переменную --panel-h,
     чтобы геометрия CSS и логика JS всегда совпадали. */
  var PANELS = [
    { key: 'p1', h: 1.35 },   // Сцена 1: вход + сфера-проявитель
    { key: 'p2', h: 1.00 },   // Сцена 2: смена ракурса, зум
    { key: 'p3', h: 1.00 },   // Сцена 3: кульминация
    { key: 'pg', h: 1.70 }    // Шлюз: схема-локатор + орбитальный барабан
  ];
  var SCENE_H = 1.35 + 1 + 1;   // три сцены, в долях экрана
  var GATE_H = 1.70;            // полоса Шлюза: 1 экран липкой сцены + 0,70 на вход
  var STAGE_H = SCENE_H + GATE_H;
  /* Три сцены лежат в потоке по одному экрану каждая (position:sticky), то есть
     занимают 3,00 экрана высоты. Полоса Шлюза в CSS обязана занять весь остаток
     сцены: иначе её липкий слой отрабатывает фиксацию раньше конца полосы и
     композиция шлюза уезжает вверх на последних процентах прокрутки (Р-027). */
  var FLOW_SCENES = 3.00;
  var GATE_FLOW = STAGE_H - FLOW_SCENES;

  var root = null;
  function layout() {
    state.scroll.vh = window.innerHeight;
    if (root) root.style.setProperty('--panel-h', state.scroll.vh + 'px');
    state.scroll.max = Math.max(1, document.documentElement.scrollHeight - state.scroll.vh);
    emit('app:layout', state.scroll);
  }

  /* --------------------------------------------------------- единственный цикл */
  var handlers = [];
  var lastT = 0;

  function loop(t) {
    state.now = t;
    state.dt = lastT ? Math.min(50, t - lastT) : 16;
    lastT = t;

    /* инерционный скролл: сглаженное значение догоняет реальное
       (формула ТЗ: current += (target - current) * k) */
    var s = state.scroll;
    s.raw = Math.min(1, Math.max(0, window.scrollY / s.max));
    var k = state.reducedMotion ? 1 : 0.085;
    s.p += (s.raw - s.p) * k;
    if (Math.abs(s.raw - s.p) < 0.00015) s.p = s.raw;

    /* прогресс внутри каждой сцены и полосы Шлюза, в долях экрана.
       Знаменатель — полная высота сцены (STAGE_H): относительные веса сцен при
       добавлении Шлюза не меняются, поэтому уже принятые акты 1–3 идут ровно
       в тех же таймингах, что и на Этапе 2. */
    var units = s.p * STAGE_H;
    var acc = 0;
    for (var i = 0; i < PANELS.length; i++) {
      var h = PANELS[i].h;
      state.scroll[PANELS[i].key] = Math.min(1, Math.max(0, (units - acc) / h));
      acc += h;
    }
    state.scene = units >= SCENE_H ? 3 : (units < PANELS[0].h ? 0 : (units < PANELS[0].h + PANELS[1].h ? 1 : 2));

    for (var j = 0; j < handlers.length; j++) {
      try { handlers[j](t, state); } catch (e) { report('кадр', e); }
    }
    window.requestAnimationFrame(loop);
  }

  /* --------------------------------------------------------- загрузка данных
     Каталог грузится не при старте, а в момент сборки Шлюза (Этап 3): файл
     каталога появляется вместе с лотами, и лишнего запроса (а значит и 404 в
     консоли) на более раннем этапе нет. Повторный вызов игнорируется.

     Два режима (Р-013, Р-015):
       http(s)  — fetch('./data/catalog.json'), единый источник данных;
       file://  — запрос не делается вовсе (браузер всё равно отказал бы и
                  выдал ошибку в консоль), берётся data/catalog.js — он
                  генерируется из того же JSON командой
                  `python tools/build_data_js.py`. */
  var catalogRequested = false;
  function useCatalog(data) {
    state.catalog = data || null;
    emit('catalog:ready', state.catalog);
    return state.catalog;
  }
  function loadCatalog() {
    if (catalogRequested) return Promise.resolve(state.catalog);
    catalogRequested = true;
    if (location.protocol === 'file:' || !window.fetch) {
      return Promise.resolve(useCatalog(window.CATALOG));
    }
    // Относительный путь: работает и на хостинге, и в подпапке репозитория.
    return fetch('./data/catalog.json')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(useCatalog)
      .catch(function () { return useCatalog(window.CATALOG); });
  }

  /* --------------------------------------------------------------- среда */
  function detectEnvironment() {
    state.coarse = window.matchMedia('(pointer: coarse)').matches || !('onmousemove' in window);
    state.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    /* Открытие страницы как файла (file://) — особая среда: браузер считает её
       «чужим» источником, поэтому mask-image по PNG-файлу запрещён (CORS), а
       fetch к локальным файлам не работает. Всё, что требует таких запросов,
       отключается здесь, а не молча падает с ошибкой в консоли. */
    state.localFile = location.protocol === 'file:';

    window.addEventListener('mousemove', function (e) {
      var p = state.pointer;
      p.vx = e.clientX - p.x; p.vy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY; p.active = true;
    }, { passive: true });

    window.addEventListener('touchmove', function (e) {
      var t0 = e.touches && e.touches[0];
      if (!t0) return;
      var p = state.pointer;
      p.vx = t0.clientX - p.x; p.vy = t0.clientY - p.y;
      p.x = t0.clientX; p.y = t0.clientY; p.active = true;
    }, { passive: true });
  }

  /* --------------------------------------------------------- счётчик манифеста */
  function paintHud() {
    var el = document.querySelector('[data-manifest-count]');
    if (el) el.textContent = String(state.manifest.length);
    var cta = document.querySelector('[data-cabinet-open]');
    if (cta) cta.hidden = state.manifest.length === 0;
  }

  /* ================================================================
     ДЕШИФРОВКА ТЕКСТА (крипто-раскрытие) — общая утилита для Сцены 3 и
     формуляра допуска. Ширина каждой буквы резервируется до начала
     анимации, поэтому строки не «прыгают».

       App.decode(el, { dur, charset, lock, jitter, done })
         dur     — общая длительность, мс
         charset — алфавит подмены
         lock    — 0..1: доля букв, раскрывающихся по порядку (1 = строго слева
                   направо), остальное — с джиттером по таймингу
   ================================================================ */
  var GLYPHS = 'ДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ#/\\<>=+*0123456789';
  var GLYPHS_DIGITS = '0123456789#/\\<>+=*';

  function decode(el, opt) {
    if (!el) return;
    opt = opt || {};
    var text = el.getAttribute('data-text') || el.textContent;
    el.setAttribute('data-text', text);
    if (state.reducedMotion) { el.textContent = text; if (opt.done) opt.done(); return; }

    var dur = opt.dur || 350;
    var charset = opt.charset || GLYPHS;
    var lockRatio = typeof opt.lock === 'number' ? opt.lock : 0.55;
    var frag = document.createDocumentFragment();
    var cells = [];

    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === ' ') { frag.appendChild(document.createTextNode(' ')); continue; }
      var cell = document.createElement('span');
      cell.className = 'dc';
      cell.textContent = ch;
      frag.appendChild(cell);
      cells.push({ el: cell, ch: ch, order: i / Math.max(1, text.length - 1) });
    }
    el.textContent = '';
    el.appendChild(frag);

    /* резерв ширины: фиксируем измеренную ширину каждой клетки */
    for (var m = 0; m < cells.length; m++) {
      var w = cells[m].el.offsetWidth;
      cells[m].el.style.width = w + 'px';
    }

    var t0 = state.now || performance.now();
    var n = cells.length;
    function tick() {
      var e = Math.min(1, (performance.now() - t0) / dur);
      for (var i2 = 0; i2 < n; i2++) {
        var c = cells[i2];
        var revealAt = c.order * lockRatio + (1 - lockRatio) * pseudo(i2);
        if (e >= revealAt + 0.06) { if (c.el.textContent !== c.ch) c.el.textContent = c.ch; }
        else if (e >= revealAt) {
          c.el.classList.add('dc--hot');
          c.el.textContent = charset.charAt((Math.random() * charset.length) | 0);
        } else { c.el.classList.remove('dc--hot'); }
      }
      if (e < 1) { window.requestAnimationFrame(tick); }
      else {
        for (var f = 0; f < n; f++) { cells[f].el.textContent = cells[f].ch; cells[f].el.classList.remove('dc--hot'); }
        if (opt.done) opt.done();
      }
    }
    window.requestAnimationFrame(tick);
  }

  /* детерминированный псевдослучайный порядок (0..1) по индексу буквы */
  function pseudo(i) {
    var x = Math.sin((i + 1) * 12.9898) * 43758.5453;
    return x - Math.floor(x);
  }

  /* -------------------------------------------------------------- запуск */
  function boot() {
    root = document.documentElement;
    root.style.setProperty('--stage-units', String(STAGE_H));
    root.style.setProperty('--gate-units', String(GATE_FLOW));
    detectEnvironment();
    layout();
    paintHud();
    /* Каталог не грузим: он нужен Шлюзу (Этап 3), см. loadCatalog(). */

    var rt = 0;
    window.addEventListener('resize', function () {
      window.clearTimeout(rt);
      rt = window.setTimeout(layout, 120);
    }, { passive: true });

    emit('app:boot', state);
    window.requestAnimationFrame(loop);
  }

  var App = {
    state: state,
    panels: PANELS,
    sceneUnits: SCENE_H,
    gateUnits: GATE_H,
    gateFlowUnits: GATE_FLOW,
    stageUnits: STAGE_H,
    on: on,
    emit: emit,
    onFrame: function (fn) { handlers.push(fn); return function () { var i = handlers.indexOf(fn); if (i > -1) handlers.splice(i, 1); }; },
    decode: decode,
    decodeDigits: function (el, opt) {
      opt = opt || {}; opt.charset = GLYPHS_DIGITS; return decode(el, opt);
    },
    loadCatalog: loadCatalog,
    paintHud: paintHud,
    layout: layout,
    report: report,
    debug: function () { return journal.slice(); }
  };

  window.App = App;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}());
