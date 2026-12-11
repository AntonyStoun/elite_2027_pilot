/* ==========================================================================
   КЛУБ ДЛЯ ЭЛИТЫ 2027 — orbitalDrum.js
   Этап 3. Модуль Б: 360° орбитальный револьверный барабан, 14 лотов.

   Контракт:
     вход:  App.state.catalog (14 лотов), событие 'lot:select' от Схемы А,
            колесо мыши в зоне шлюза, свайп, кнопки «Предыдущий / Следующий
            узел», клик по соседнему лоту
     выход: App.emit('lot:changed', index) — новый активный лот (его слушает
            Схема-локатор, а позже — формуляр Этапа 4)
     оптика ТЗ: центральный лот scale 1 / blur 0; сосед (scale .65) blur(3px)
            и пониженная яркость; под центральным — перевёрнутая копия
            scaleY(-1) с затуханием и размытием (глянец пола ангара);
            наведение — наклон rotateX/rotateY за курсором + узкий блик.

   Управление колесом работает ТОЛЬКО внутри зоны барабана: колонка Схемы А и
   поля по краям кадра остаются свободны для обычной прокрутки страницы, иначе
   в конце полосы Шлюза не осталось бы выхода вверх (Р-026).
   ========================================================================== */

(function () {
  'use strict';

  var N = 14;                  // ровно 14 лотов (ТЗ, Р-007)
  var PI2 = Math.PI * 2;
  var STEP = PI2 / N;
  var S_BACK = 0.40;           // масштаб дальних лотов
  var K_SCALE = 0.85;          // сход масштаба по рангу: сосед => 0.655 (ТЗ .65)
  var LERP = 0.12;             // доворот барабана (тот же коэффициент, что и у курсора)

  var App = null;
  var section = null, view = null, orbit = null, drum = null;
  var mirrorBox = null, mirrorImg = null;
  var codeEl = null, nameEl = null, metaEl = null;
  var items = [], slots = [];
  var aspect = [];             // натуральные пропорции лота для точной посадки отражения
  var built = false, requested = false;
  var pos = 0, target = 0, shown = -1;
  var W = 0, H = 0, RX = 320, RY = 110, LOT = 400;
  var rect = null, rectReady = false;
  var drag = null;
  var tiltX = 0, tiltY = 0;
  var openFlag = false, armedFlag = false, dinLast = -1;

  /* рабочие массивы на кадр, чтобы не создавать объекты в цикле */
  var xs = new Array(N), ys = new Array(N), ss = new Array(N);

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* разбор числа в приборном формате: 2 400 000 / 12,40 */
  function num(v, dec) {
    var p = Math.abs(v).toFixed(dec).split('.');
    p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '\u00A0');
    return (v < 0 ? '-' : '') + p.join(',');
  }

  /* --------------------------------------------------------------- сборка */
  function build(catalog) {
    if (built) return;
    var list = (catalog && catalog.items) || [];
    if (list.length !== N) return;      // ровно 14 лотов — правило ТЗ (Р-007)
    items = list;

    var frag = document.createDocumentFragment();
    for (var i = 0; i < N; i++) {
      var it = items[i];
      var box = document.createElement('div');
      box.className = 'drum__slot r-3';
      box._rank = 3;

      var img = document.createElement('img');
      img.src = it.file;
      img.alt = it.type;
      img.draggable = false;
      img.decoding = 'async';
      (function (index, el) {
        el.addEventListener('load', function () {
          if (el.naturalWidth) aspect[index] = el.naturalWidth / el.naturalHeight;
        });
      })(i, img);

      /* Блик по силуэту: маской служит сам PNG лота. Маска из файла разрешена не
         везде: при открытии страницы как файла (file://) браузер считает папку
         чужим источником и запрещает такую маску (CORS). Поэтому слой просто не
         создаётся в этом режиме — композиция та же, консоль чистая. На сервере и
         в GitHub Pages блик работает полностью. */
      var gloss = null;
      if (!App.state.localFile) {
        gloss = document.createElement('span');
        gloss.className = 'drum__gloss';
        var band = document.createElement('span');
        band.className = 'drum__gloss__band';
        gloss.appendChild(band);
        /* Маска пишется прямо в стиль элемента: url() внутри custom-переменной
           браузер отсчитывает от файла стилей, и путь уходит в /css/... (404).
           В inline-стиле путь отсчитывается от страницы. */
        gloss.style.setProperty('-webkit-mask-image', 'url("' + it.file + '")');
        gloss.style.setProperty('mask-image', 'url("' + it.file + '")');
      }

      var hit = document.createElement('button');
      hit.className = 'drum__hit';
      hit.type = 'button';
      hit.setAttribute('aria-label', it.name + ' — ' + it.code);
      (function (index) {
        hit.addEventListener('click', function () { goTo(index); });
      })(i);

      box.appendChild(img);
      if (gloss) box.appendChild(gloss);
      box.appendChild(hit);
      frag.appendChild(box);
      slots.push(box);
    }
    orbit.appendChild(frag);

    mirrorBox = document.createElement('div');
    mirrorBox.className = 'drum__mirror';
    mirrorBox.setAttribute('aria-hidden', 'true');
    mirrorImg = document.createElement('img');
    mirrorImg.alt = '';
    mirrorImg.draggable = false;
    mirrorBox.appendChild(mirrorImg);
    orbit.appendChild(mirrorBox);

    measure();

    /* вход: барабан доворачивает колесо к первому узлу */
    pos = -2.4;
    target = 0;
    show(0);
    built = true;

    var hud = document.querySelector('.hud__count');
    if (hud) hud.hidden = false;
    App.paintHud();
  }

  function measure() {
    if (!orbit) return;
    var r = orbit.getBoundingClientRect();
    W = r.width || window.innerWidth;
    H = r.height || window.innerHeight;
    RX = Math.max(90, Math.min(W * 0.30, H * 0.42));
    RY = Math.max(40, Math.min(H * 0.11, 132));
    LOT = slots.length ? (slots[0].offsetWidth || 400) : 400;
    rectReady = false;
  }

  function grabRect() {
    if (!drum) return;
    rect = drum.getBoundingClientRect();
    rectReady = true;
  }

  /* видимая высота лота в кадре: object-fit: contain в квадратной ячейке */
  function visibleH(i) {
    var ar = aspect[i] || 1;
    return ar >= 1 ? LOT / ar : LOT;
  }

  /* ------------------------------------------------------- смена активного */
  function show(index) {
    if (index === shown) return;
    shown = index;
    var it = items[index];

    if (mirrorImg) mirrorImg.src = it.file;

    if (codeEl) {
      codeEl.setAttribute('data-text', it.code);
      App.decode(codeEl, { dur: 300, lock: 0.5, charset: '0123456789#/\\<>+=*АБВГДЕЖЗИКЛМНОПРСТУФ' });
    }
    if (nameEl) {
      nameEl.setAttribute('data-text', it.name);
      App.decode(nameEl, { dur: 340, lock: 0.45 });
    }
    if (metaEl) {
      metaEl.setAttribute('data-text', num(it.mass, 2) + ' КГ · ' + num(it.price, 0) + ' CR');
      App.decode(metaEl, { dur: 300, lock: 0.6, charset: '0123456789#/\\<>+=*' });
    }

    App.state.activeLot = index;
    App.emit('lot:changed', index);
  }

  /* перевод барабана к лоту кратчайшим ходом */
  function goTo(index) {
    if (!built) return;
    target = index + Math.round((pos - index) / N) * N;
  }

  function step(dir) {
    if (!built) return;
    target = Math.round(target) + dir;
  }

  /* --------------------------------------------------------- ввод пользователя */
  function bindInput() {
    var prev = document.querySelector('[data-drum-prev]');
    var next = document.querySelector('[data-drum-next]');
    if (prev) prev.addEventListener('click', function () { step(-1); });
    if (next) next.addEventListener('click', function () { step(1); });

    /* колесо: только в зоне барабана, с магнитным доворотом до узла */
    drum.addEventListener('wheel', function (e) {
      if (!built) return;
      e.preventDefault();
      var d = e.deltaY;
      if (e.deltaMode === 1) d *= 16;
      else if (e.deltaMode === 2) d *= window.innerHeight;
      target = Math.round(target + clamp(d / 120, -1.5, 1.5) * 0.5);
    }, { passive: false });

    drum.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    });

    /* свайп: горизонтальный жест ведёт барабан, вертикальный остаётся странице */
    drum.addEventListener('touchstart', function (e) {
      var t = e.touches && e.touches[0];
      if (!t || !built) return;
      drag = {
        x: t.clientX, y: t.clientY, x0: t.clientX, y0: t.clientY,
        p0: target, axis: 0, v: 0, tprev: (e.timeStamp || performance.now())
      };
    }, { passive: true });

    drum.addEventListener('touchmove', function (e) {
      if (!drag) return;
      var t = e.touches && e.touches[0];
      if (!t) return;
      var dx = t.clientX - drag.x0;
      var dy = t.clientY - drag.y0;
      if (!drag.axis) {
        if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
        drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      }
      if (drag.axis !== 'x') return;
      var now = e.timeStamp || performance.now();
      var dt = Math.max(8, now - drag.tprev);
      drag.v = (t.clientX - drag.x) / dt;
      drag.x = t.clientX;
      drag.tprev = now;
      var w = Math.max(240, W);
      target = drag.p0 - (dx / w) * (N * 0.40);
      pos = target;                    // палец ведёт колесо без запаздывания
    }, { passive: true });

    function release() {
      if (!drag) return;
      var coast = clamp(-drag.v * 240, -3.2, 3.2);
      target = Math.round(pos + coast);
      drag = null;
    }
    drum.addEventListener('touchend', release, { passive: true });
    drum.addEventListener('touchcancel', release, { passive: true });
  }

  /* --------------------------------------------------------------- кадр */
  function frame(t, state) {
    var pg = state.scroll.pg;

    /* каталог просим заранее — пока идёт Сцена 3, лоты уже подгружаются */
    if (!requested && (state.scroll.p3 > 0.30 || pg > 0)) {
      requested = true;
      App.loadCatalog().then(function (cat) { build(cat); });
    }

    if (!built) return;

    var open = pg > 0.004;
    if (open !== openFlag) {
      section.classList.toggle('is-open', open);
      openFlag = open;
    }
    if (!armedFlag && pg > 0.05) {
      section.classList.add('is-armed');
      armedFlag = true;
    }

    var din = Math.round(clamp(pg / 0.34, 0, 1) * 1000) / 1000;
    if (din !== dinLast) {
      view.style.setProperty('--drum-in', String(din));
      dinLast = din;
    }

    if (pg <= 0 && !drag) return;      // до шлюза барабан не пересчитывается вовсе
    if (pg > 0.5 && !rectReady) grabRect();

    if (!drag) {
      var k = state.reducedMotion ? 1 : LERP;
      pos += (target - pos) * k;
      if (Math.abs(target - pos) < 0.0009) pos = target;
    }

    /* наклон центрального лота за курсором (ТЗ) */
    var near = -1, nearD = 9;
    var wantX = 0, wantY = 0;
    if (rect && state.pointer.active && !state.coarse) {
      var p = state.pointer;
      if (p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom) {
        var cx = rect.left + rect.width * 0.5;
        var cy = rect.top + rect.height * 0.46;
        var half = Math.max(120, LOT * 0.5);
        wantY = clamp((p.x - cx) / half, -1, 1) * 9.5;
        wantX = clamp((p.y - cy) / half, -1, 1) * -7.5;
      }
    }
    var kt = state.reducedMotion ? 1 : 0.12;
    tiltX += (wantX - tiltX) * kt;
    tiltY += (wantY - tiltY) * kt;

    for (var i = 0; i < N; i++) {
      var d = (i - pos) % N;
      if (d > N / 2) d -= N;
      else if (d < -N / 2) d += N;
      var ad = d < 0 ? -d : d;
      if (ad < nearD) { nearD = ad; near = i; }

      var a = d * STEP;
      var ca = Math.cos(a);
      var sa = Math.sin(a);
      var s = S_BACK + (1 - S_BACK) * Math.exp(-ad * K_SCALE);
      var x = sa * RX;
      var y = -(1 - ca) * RY;
      xs[i] = x; ys[i] = y; ss[i] = s;

      var slot = slots[i];
      var rank = ad <= 0.75 ? 0 : (ad <= 1.75 ? 1 : (ad <= 2.75 ? 2 : 3));
      if (slot._rank !== rank) {
        slot.classList.remove('r-' + slot._rank);
        slot.classList.add('r-' + rank);
        slot._rank = rank;
      }
      var z = 60 - Math.round(ad * 6);
      if (slot._z !== z) { slot.style.zIndex = String(z); slot._z = z; }

      var tr = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0) scale(' + s.toFixed(3) + ')';
      if (rank === 0 && (tiltX || tiltY)) {
        tr += ' rotateX(' + tiltX.toFixed(2) + 'deg) rotateY(' + tiltY.toFixed(2) + 'deg)';
      }
      slot.style.transform = tr;
    }

    if (near >= 0) show(near);

    /* отражение: перевёрнутая копия центрального лота в глянце пола */
    if (near >= 0) {
      var sn = ss[near];
      var my = ys[near] + visibleH(near) * sn;
      mirrorBox.style.transform =
        'translate3d(' + xs[near].toFixed(1) + 'px,' + my.toFixed(1) + 'px,0) scaleY(-1) scale(' + sn.toFixed(3) + ')';
    }
  }

  /* ------------------------------------------------------------ запуск */
  function init() {
    App = window.App;
    section = document.querySelector('[data-gateway]');
    view = document.querySelector('[data-gateway-view]');
    orbit = document.querySelector('[data-drum-orbit]');
    drum = document.querySelector('[data-drum]');
    codeEl = document.querySelector('[data-drum-code]');
    nameEl = document.querySelector('[data-drum-name]');
    metaEl = document.querySelector('[data-drum-meta]');
    if (!App || !section || !view || !orbit || !drum) return;

    App.on('app:layout', measure);
    App.on('lot:select', goTo);
    bindInput();
    App.onFrame(frame);
    measure();
  }

  if (window.App) init();
  else window.addEventListener('DOMContentLoaded', init, { once: true });

  window.OrbitalDrum = {
    stage: 3,
    ready: true,
    init: init,
    goTo: goTo,
    step: step,
    /* диагностика для приёмки (tools/smoke.js) */
    debug: function () {
      return {
        built: built,
        shown: shown,
        pos: +pos.toFixed(3),
        target: target,
        rx: Math.round(RX),
        ry: Math.round(RY),
        lot: Math.round(LOT),
        ranks: slots.reduce(function (acc, s) { acc[s._rank] = (acc[s._rank] || 0) + 1; return acc; }, {})
      };
    }
  };
}());
