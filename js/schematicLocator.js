/* ==========================================================================
   КЛУБ ДЛЯ ЭЛИТЫ 2027 — schematicLocator.js
   Этап 3. Модуль А: векторная Схема-локатор (силуэт пилота + корпус корабля)
   с 14 светящимися гнёздами.

   Контракт:
     вход:  App.state.catalog (координаты гнезд — поле socket в каталоге),
            события 'lot:changed' от Барабана, 'lot:packed' от Этапа 4
     выход: App.emit('lot:select', index) — клик или Enter по гнезду
     правила ТЗ: гнездо связанной позиции подсвечивается и пульсирует при
     ручной прокрутке барабана; после внесения в манифест гнездо меняет цвет
     на статус «Укомплектовано»; на сенсоре — компактный режим без
     горизонтальной прокрутки страницы.

   Гнёзда не размечены в HTML: их координаты живут в data/catalog.json, чтобы
   чертёж и каталог не приходилось синхронизировать вручную (Р-017).
   ========================================================================== */

(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var App = null;
  var group = null;
  var idxEl = null;
  var zoneEl = null;
  var nodes = [];
  var items = [];
  var built = false;
  var current = -1;

  function circle(cls, r) {
    var c = document.createElementNS(NS, 'circle');
    c.setAttribute('class', cls);
    c.setAttribute('r', String(r));
    return c;
  }

  function build(catalog) {
    if (built || !catalog || !catalog.items) return;
    items = catalog.items;
    var frag = document.createDocumentFragment();

    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it.socket) continue;

      var g = document.createElementNS(NS, 'g');
      g.setAttribute('class', 'socket');
      g.setAttribute('data-socket', String(it.lot));
      g.setAttribute('transform', 'translate(' + it.socket.x + ' ' + it.socket.y + ')');
      g.setAttribute('role', 'button');
      g.setAttribute('tabindex', '0');
      g.setAttribute('aria-label', it.name + ' — ' + it.zone);

      g.appendChild(circle('socket__pulse', 9.5));
      g.appendChild(circle('socket__ring', 9.5));
      g.appendChild(circle('socket__dot', 2.6));

      var tick = document.createElementNS(NS, 'path');
      tick.setAttribute('class', 'socket__tick');
      tick.setAttribute('d', 'M-15 0 h5 M10 0 h5 M0 -15 v5 M0 10 v5');
      g.appendChild(tick);

      bind(g, i);
      frag.appendChild(g);
      nodes.push(g);
    }

    group.appendChild(frag);
    built = true;
  }

  function bind(g, index) {
    g.addEventListener('click', function () { pick(index); });
    g.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        pick(index);
      }
    });
  }

  function pick(index) {
    App.emit('lot:select', index);
  }

  /* активное гнездо: подсветка + пульс (ТЗ) и строка зоны под чертежом */
  function mark(index) {
    if (!built || index < 0 || index >= nodes.length || index === current) return;
    if (current >= 0) nodes[current].classList.remove('is-active');
    current = index;
    nodes[index].classList.add('is-active');

    var it = items[index];
    if (idxEl) idxEl.textContent = (it.lot < 10 ? '0' : '') + it.lot;
    if (zoneEl) {
      zoneEl.setAttribute('data-text', it.zone);
      App.decode(zoneEl, { dur: 260, lock: 0.4 });
    }
  }

  /* статус «Укомплектовано» — ставит Этап 4, когда позиция в манифесте */
  function pack(index) {
    if (built && nodes[index]) nodes[index].classList.add('is-packed');
  }

  function init() {
    App = window.App;
    group = document.querySelector('[data-sockets]');
    idxEl = document.querySelector('[data-locator-idx]');
    zoneEl = document.querySelector('[data-locator-zone]');
    if (!App || !group) return;

    App.on('catalog:ready', build);
    App.on('lot:changed', mark);
    App.on('lot:packed', pack);

    if (App.state.catalog) build(App.state.catalog);
  }

  if (window.App) init();
  else window.addEventListener('DOMContentLoaded', init, { once: true });

  window.SchematicLocator = {
    stage: 3,
    ready: true,
    init: init,
    mark: mark,
    pack: pack
  };
}());
