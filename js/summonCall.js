/* ============================================================
   js/summonCall.js — Призыв Сцены 2 (Р-031)
   ------------------------------------------------------------
   Слова здесь только заказчика (мораторий на тексты исполнителя, Р-019,
   снят для этого блока в Р-031). Задача модуля — не текст, а подача:
   верхняя строка и слово ORION расшифровываются (App.decode), большие
   слова поднимаются из темноты по буквам, весь слой на 1.5% высоты
   уходит вверх против зума фотослоя (параллакс) и гаснет раньше кадра,
   уступая место Сцене 3.

   вход:   App.state.scroll.p2, App.state.reducedMotion;
   выход:  класс .is-on у [data-summon], стили transform/opacity слоя.
   ============================================================ */
(function () {
  'use strict';

  var ON_AT     = 0.10;   /* доля Сцены 2, на которой призыв включается */
  var OFF_AT    = 0.04;   /* ниже этой доли призыв гаснет — откат скроллом */
  var FADE_FROM = 0.74;   /* к концу сцены строки уходят раньше фотослоя */
  var PARALLAX  = 1.5;    /* % высоты слоя против зума кадра 1.0 -> 1.08 */
  var DECODE_MS = 420;

  var LATIN = 'ABCDEFGHIKLMNOPRSTUVXZ#/\\<>=+*0123456789';

  var App = null;
  var root = null, kicker = null, orion = null;
  var on = false;
  var timer = 0;
  var lastTf = '', lastOp = '';

  /* Большие слова раскладываются на буквы: подъём идёт лесенкой по 26 мс
     (css: transition-delay: calc(var(--i) * 26ms)). Без JS span'ов нет,
     и строки остаются видимыми целиком — резерв не ломается. */
  function split(el) {
    var text = el.textContent;
    var frag = document.createDocumentFragment();
    var n = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (ch === ' ') {
        frag.appendChild(document.createTextNode('\u00a0'));
        continue;
      }
      var cell = document.createElement('span');
      cell.className = 'summon__ch';
      cell.textContent = ch;
      cell.style.setProperty('--i', String(n));
      frag.appendChild(cell);
      n++;
    }
    el.textContent = '';
    el.appendChild(frag);
  }

  function reveal() {
    on = true;
    root.classList.add('is-on');
    if (App.state.reducedMotion) return;
    App.decode(kicker, { dur: DECODE_MS, lock: 0.66 });
    window.clearTimeout(timer);
    timer = window.setTimeout(function () {
      App.decode(orion, { dur: 300, lock: 0.2, charset: LATIN });
    }, DECODE_MS);
  }

  function hide() {
    on = false;
    root.classList.remove('is-on');
    window.clearTimeout(timer);
  }

  function frame() {
    var p = App.state.scroll.p2 || 0;

    if (!on && p > ON_AT) reveal();
    else if (on && p < OFF_AT) hide();

    if (App.state.reducedMotion || p <= 0) return;

    /* хвост сцены: строки растворяются, не дожидаясь кроссфейда кадра */
    var tail = p > FADE_FROM ? 1 - (p - FADE_FROM) / (1 - FADE_FROM) : 1;
    var tf = 'translate3d(0,' + (-PARALLAX * p).toFixed(2) + '%,0)';
    var op = tail.toFixed(3);
    /* Пишем стиль только когда значение изменилось. Без этой страховки
       браузер каждый кадр заново прорисовывает буквы с градиентом:
       замер дал 15 к/с вместо 60. Масштаб в параллаксе тоже убрали —
       он даёт ту же перерисовку. */
    if (tf !== lastTf) { lastTf = tf; root.style.transform = tf; }
    if (op !== lastOp) { lastOp = op; root.style.opacity = op; }
  }

  function init() {
    App = window.App;
    root = document.querySelector('[data-summon]');
    if (!App || !root) return;
    kicker = root.querySelector('[data-summon-kicker]');
    orion = root.querySelector('[data-summon-orion]');

    var list = root.querySelectorAll('[data-summon-big]');
    for (var i = 0; i < list.length; i++) split(list[i]);

    /* ослабленное движение: без раскладки и дешифровки, строки просто есть */
    if (App.state.reducedMotion) root.classList.add('is-on');

    App.onFrame(frame);
  }

  if (window.App) init();
  else window.addEventListener('DOMContentLoaded', init, { once: true });

  window.SummonCall = {
    stage: 2,
    ready: true,
    init: init,
    reveal: reveal,
    hide: hide,
    /* диагностика для приёмки (tools/smoke.js) */
    debug: function () {
      return { on: on, p2: App ? +(App.state.scroll.p2 || 0).toFixed(3) : -1 };
    }
  };
}());
