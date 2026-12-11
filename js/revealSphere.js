/* ==========================================================================
   КЛУБ ДЛЯ ЭЛИТЫ 2027 — revealSphere.js
   Этап 2. Двухслойная сфера-проявитель на Сцене 1 + режиссура перекрытия
   трёх сцен. Внешних библиотек нет (Р-009): всё на одном rAF-цикле из app.js.

   Как устроена линза (важно для пиксель-в-пиксель совмещения, Р-005)
     Снаружи линзы виден фотослой кадра (.scene__photo).
     Внутри линзы тот же кадр, но как чертёж КБ (scene_01_art). Он НЕ лежит
     отдельным слоем над кадром — его пиксели дорисовываются в холст линзы
     (data-sphere) тем же способом cover и с тем же зумом, что и фотослой.
     Совмещение даёт математика, а не два слоя, поэтому границы «не гуляют».
     Сверху — слой стекла (data-glass) с турбулентным краем: фильтр
     #lens-turb (feTurbulence + feDisplacementMap) + шумовые плитки + обод.

   Стык с остальными модулями
     читает:  App.state.{scroll.p1, pointer, reducedMotion}
     пишет:   App.state.sphereRadius, App.emit('sphere:radius', px)
     правила: радиус ограничен сверху 0.42 меньшей стороны экрана; при уходе
              к Сцене 2 радиус сжимается к 0 (формула ТЗ).
   ========================================================================== */

(function () {
  'use strict';

  var LERP_CURSOR = 0.12;   /* формула ТЗ: догон курсора */
  var PAD_FACTOR  = 0.22;   /* запас под турбулентный срез края */
  var R_FACTOR    = 0.42;   /* максимальный радиус от меньшей стороны экрана */
  var R_MIN       = 140;    /* нижняя граница рабочего радиуса */
  var R_MAX       = 430;    /* верхняя граница рабочего радиуса */
  var DPR_CAP     = 1.25;   /* разрешение холстов: мягкий слой + экономия */

  var s = null;             /* App.state */
  var lens = null, cArt = null, gArt = null, cGlass = null, gGlass = null;
  var artEl = null, artImg = null, artReady = false;
  var fOffset = null, fDisp = null;
  var dpr = 1, size = 0, half = 0, rBase = 0;

  var cur = { x: -9999, y: -9999, r: 0 };
  var prevR = -1;
  var tiles = [], tileAt = 0, tileI = 0;
  var offAt = 0, offStep = 0;
  var lastEmit = 0;
  var ready = false;

  /* Зум Сцены 1. Общая функция для фотослоя и для дорисовки чертежа: иначе
     совмещение слоёв поеджает. */
  function zoom1(p) { return 1.02 + 0.055 * p; }

  /* Масштаб прицела: 1 = базовый радиус, 0 = сфера схлопнулась. Пишется в
     переменную --lens-k, которую использует CSS, и только при изменении
     заметном для глаза — меньше перерисовок стилей. */
  var prevK = -1;
  function setK(k) {
    if (Math.abs(k - prevK) < 0.01) return;
    prevK = k;
    lens.style.setProperty('--lens-k', k.toFixed(3));
  }

  /* --------------------------------------------------------------- размеры */
  function measure() {
    var vw = window.innerWidth;
    var vh = s.scroll.vh || window.innerHeight;
    var min = Math.min(vw, vh);
    rBase = Math.max(R_MIN, Math.min(R_MAX, min * R_FACTOR));
    rBase = Math.min(rBase, min * R_FACTOR);
    size = Math.round((rBase * (1 + PAD_FACTOR)) * 2);
    half = size / 2;

    dpr = Math.min(DPR_CAP, window.devicePixelRatio || 1);
    [cArt, cGlass].forEach(function (c) {
      c.width = Math.round(size * dpr);
      c.height = Math.round(size * dpr);
    });
    gArt.setTransform(dpr, 0, 0, dpr, 0, 0);
    gGlass.setTransform(dpr, 0, 0, dpr, 0, 0);

    lens.style.width = size + 'px';
    lens.style.height = size + 'px';
    document.documentElement.style.setProperty('--lens-size', size + 'px');
  }

  /* ------------------------------------------------------ шумовые плитки края */
  function buildTiles() {
    var n = 6, side = 96;
    for (var i = 0; i < n; i++) {
      var c = document.createElement('canvas');
      c.width = side; c.height = side;
      var cx = c.getContext('2d');
      var img = cx.createImageData(side, side);
      var d = img.data;
      for (var p = 0; p < d.length; p += 4) {
        var v = (Math.random() * 255) | 0;
        d[p] = 56; d[p + 1] = 189; d[p + 2] = 248;
        d[p + 3] = v > 190 ? 255 : (v > 120 ? 90 : 0);
      }
      cx.putImageData(img, 0, 0);
      tiles.push(c);
    }
  }

  /* ---------------------------------------------------------- фильтр края */
  function bindFilter() {
    fOffset = document.querySelector('#lens-turb feOffset');
    fDisp = document.querySelector('#lens-turb feDisplacementMap');
  }

  /* ---------------------------------------------------- чертеж внутри линзы */
  function drawArt(r) {
    gArt.clearRect(0, 0, size, size);
    if (!artReady || r < 4) return;

    var vw = window.innerWidth, vh = s.scroll.vh;
    var iw = artImg.naturalWidth || artImg.width;
    var ih = artImg.naturalHeight || artImg.height;
    if (!iw || !ih) return;

    /* то же cover, что у .scene__photo, и тот же зум zoom1(p1) */
    var c = Math.max(vw / iw, vh / ih) * zoom1(s.scroll.p1);
    var dw = iw * c, dh = ih * c;
    var ox = (vw - dw) / 2, oy = (vh - dh) / 2;
    var left = cur.x - half, top = cur.y - half;   /* начало холста в координатах сцены */

    gArt.save();
    gArt.beginPath();
    gArt.arc(half, half, r, 0, Math.PI * 2);
    gArt.clip();
    gArt.drawImage(artImg, ox - left, oy - top, dw, dh);
    gArt.restore();

    /* мягкое растворение к краю: в центре проявлено полностью, к краю — в 0 */
    gArt.globalCompositeOperation = 'destination-in';
    var m = gArt.createRadialGradient(half, half, r * 0.52, half, half, r);
    m.addColorStop(0, 'rgba(255,255,255,1)');
    m.addColorStop(0.78, 'rgba(255,255,255,0.96)');
    m.addColorStop(0.93, 'rgba(255,255,255,0.55)');
    m.addColorStop(1, 'rgba(255,255,255,0)');
    gArt.fillStyle = m;
    gArt.beginPath();
    gArt.arc(half, half, r, 0, Math.PI * 2);
    gArt.fill();
    gArt.globalCompositeOperation = 'source-over';
  }

  /* ------------------------------------------------------- стекло и живой край */
  function drawGlass(r, t) {
    gGlass.clearRect(0, 0, size, size);
    if (r < 4) return;
    var cx = half, cy = half;

    /* 1. поле стекла: почти прозрачное в центре, плотное к краю */
    var g = gGlass.createRadialGradient(cx, cy, r * 0.30, cx, cy, r);
    g.addColorStop(0.00, 'rgba(138,148,166,0.03)');
    g.addColorStop(0.62, 'rgba(138,148,166,0.06)');
    g.addColorStop(0.86, 'rgba(138,148,166,0.20)');
    g.addColorStop(1.00, 'rgba(138,148,166,0)');
    gGlass.fillStyle = g;
    gGlass.beginPath();
    gGlass.arc(cx, cy, r, 0, Math.PI * 2);
    gGlass.fill();

    /* 2. зернистость в полосе края: source-in оставляет её только внутри поля */
    if (tiles.length) {
      gGlass.globalCompositeOperation = 'source-in';
      var ts = r * 2.1;
      gGlass.globalAlpha = 0.30;
      gGlass.drawImage(tiles[tileI], cx - ts / 2, cy - ts / 2, ts, ts);
      gGlass.globalAlpha = 1;
      gGlass.globalCompositeOperation = 'source-over';
    }

    /* 3. обод линзы: оптика, а не граница маски */
    gGlass.globalCompositeOperation = 'source-atop';
    var rim = gGlass.createRadialGradient(cx, cy, r * 0.80, cx, cy, r);
    rim.addColorStop(0, 'rgba(226,232,240,0)');
    rim.addColorStop(0.88, 'rgba(226,232,240,0.05)');
    rim.addColorStop(0.965, 'rgba(226,232,240,0.30)');
    rim.addColorStop(1, 'rgba(226,232,240,0)');
    gGlass.fillStyle = rim;
    gGlass.beginPath();
    gGlass.arc(cx, cy, r, 0, Math.PI * 2);
    gGlass.fill();

    /* 4. линия допуска и сканирующий луч */
    gGlass.lineWidth = 1;
    gGlass.strokeStyle = 'rgba(56,189,248,0.34)';
    gGlass.beginPath();
    gGlass.arc(cx, cy, r * 0.985, 0, Math.PI * 2);
    gGlass.stroke();

    var a = (t * 0.0009) % (Math.PI * 2);
    gGlass.strokeStyle = 'rgba(56,189,248,0.40)';
    gGlass.beginPath();
    gGlass.moveTo(cx + Math.cos(a) * r * 0.30, cy + Math.sin(a) * r * 0.30);
    gGlass.lineTo(cx + Math.cos(a) * r * 0.985, cy + Math.sin(a) * r * 0.985);
    gGlass.stroke();

    gGlass.globalCompositeOperation = 'source-over';
  }

  /* --------------------------------------------------------- живость края */
  function animateFilter(t) {
    if (!fOffset || s.reducedMotion) return;
    if (t - offAt > 110) {
      offAt = t;
      offStep = (offStep + 46) % 900;
      fOffset.setAttribute('dy', String(offStep));
      if (offStep % 180 === 0 && fDisp) {
        fDisp.setAttribute('scale', String(46 + ((Math.random() * 18) | 0)));
      }
    }
    if (t - tileAt > 140) {
      tileAt = t;
      tileI = (tileI + 1) % tiles.length;
    }
  }

  /* ------------------------------------------------------ цель для линзы */
  function targetFor(t) {
    var vw = window.innerWidth, vh = s.scroll.vh;
    /* Пока курсор (или палец) не двигался, линза работает как авто-луч:
       ходит по кадру по фигуре «восьмёрка», оживляя статичный кадр. */
    if (!s.pointer.active) {
      var k = t * 0.00042;
      return {
        x: vw * (0.5 + 0.24 * Math.sin(k)),
        y: vh * (0.5 + 0.20 * Math.sin(k * 1.7)),
        r: 0.72
      };
    }
    var inside = s.pointer.y < vh * 0.98;
    return { x: s.pointer.x, y: s.pointer.y, r: inside ? 1 : 0 };
  }

  /* ------------------------------------------------------- покадровый шаг */
  function frame(t) {
    if (!ready) return;
    var p1 = s.scroll.p1;

    if (p1 >= 0.995) {
      cur.r = 0;
      lens.classList.remove('is-live');
      if (prevR !== 0) {
        prevR = 0; s.sphereRadius = 0;
        setK(0);
        gArt.clearRect(0, 0, size, size);
        gGlass.clearRect(0, 0, size, size);
        App.emit('sphere:radius', 0);
      }
      return;
    }

    var tg = targetFor(t);
    cur.x += (tg.x - cur.x) * LERP_CURSOR;
    cur.y += (tg.y - cur.y) * LERP_CURSOR;

    /* радиус: база * сжатие к нулю по мере ухода к Сцене 2 (ТЗ) */
    var want = rBase * (1 - p1) * tg.r;
    cur.r += (want - cur.r) * (want < cur.r ? 0.18 : 0.12);
    if (cur.r < 2) cur.r = 0;

    lens.style.transform = 'translate3d(' + (cur.x - half) + 'px,' + (cur.y - half) + 'px,0)';
    lens.classList.toggle('is-live', cur.r > 4);
    setK(cur.r / half);

    animateFilter(t);
    drawArt(cur.r);
    drawGlass(cur.r, t);

    s.sphereRadius = cur.r;
    if (Math.abs(cur.r - prevR) > 2 && t - lastEmit > 120) {
      lastEmit = t; prevR = cur.r;
      App.emit('sphere:radius', Math.round(cur.r));
    }
  }

  /* ============================================================ РЕЖИССУРА
     Карта сцен: перекрытие, зум Сцены 2 (1.0 -> 1.08) со сдвигом виньетки,
     приезд Сцены 3. Все значения — только transform/opacity (GPU).
     ============================================================ */
  var scenes = [];

  function cacheScenes() {
    var list = document.querySelectorAll('[data-scene]');
    for (var i = 0; i < list.length; i++) {
      scenes.push({
        el: list[i],
        key: ['p1', 'p2', 'p3'][i],
        photo: list[i].querySelector('[data-photo-layer]'),
        vig: list[i].querySelector('[data-vignette]'),
        on: false
      });
    }
  }

  function act() {
    for (var i = 0; i < scenes.length; i++) {
      var sc = scenes[i], p = s.scroll[sc.key];
      var on = p > 0;
      if (on !== sc.on) { sc.on = on; sc.el.classList.toggle('is-active', on); }
      if (!on) continue;

      if (i === 0) {
        var z1 = zoom1(p);
        if (sc.photo) sc.photo.style.transform = 'scale3d(' + z1 + ',' + z1 + ',1)';
      } else if (i === 1) {
        /* ТЗ: лёгкий зум scale(1.0 -> 1.08) с параллакс-сдвигом виньетки */
        if (s.reducedMotion) continue;
        var z2 = 1 + 0.08 * p;
        if (sc.photo) sc.photo.style.transform = 'scale3d(' + z2 + ',' + z2 + ',1) translate3d(0,' + (-2.2 * p) + '%,0)';
        if (sc.vig) sc.vig.style.transform = 'scale3d(' + (1 + 0.05 * p) + ',' + (1 + 0.05 * p) + ',1) translate3d(0,' + (3.4 * p) + '%,0)';
      } else {
        if (s.reducedMotion) continue;
        var z3 = 1.045 - 0.045 * Math.min(1, p * 2.2);
        if (sc.photo) sc.photo.style.transform = 'scale3d(' + z3 + ',' + z3 + ',1)';
        if (sc.vig) sc.vig.style.transform = 'scale3d(' + (1.06 - 0.06 * p) + ',' + (1.06 - 0.06 * p) + ',1)';
      }
    }
  }

  function tick(t) { frame(t); act(); }

  /* --------------------------------------------------------------- запуск */
  function init() {
    s = App.state;
    lens = document.querySelector('[data-lens]');
    cArt = document.querySelector('[data-sphere]');
    cGlass = document.querySelector('[data-glass]');
    artEl = document.querySelector('[data-art-layer]');
    if (!lens || !cArt || !cGlass || !artEl) return;
    gArt = cArt.getContext('2d', { alpha: true });
    gGlass = cGlass.getContext('2d', { alpha: true });
    if (!gArt || !gGlass) return;

    /* чертёж грузится тем же путём, что указан в разметке, — один источник пути */
    artImg = new Image();
    artImg.onload = function () { artReady = true; };
    artImg.onerror = function () { artReady = false; };
    artImg.src = artEl.getAttribute('src');

    bindFilter();
    buildTiles();
    cacheScenes();
    measure();

    cur.x = window.innerWidth / 2;
    cur.y = (s.scroll.vh || window.innerHeight) * 0.46;

    App.on('app:layout', measure);
    App.onFrame(tick);
    ready = true;
    App.emit('sphere:ready', { size: size, radius: Math.round(rBase) });
  }

  window.RevealSphere = { stage: 2, isReady: function () { return ready; }, init: init };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { init(); }, { once: true });
  } else {
    init();
  }
}());
