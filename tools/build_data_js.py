# -*- coding: utf-8 -*-
"""
КЛУБ ДЛЯ ЭЛИТЫ 2027 — tools/build_data_js.py (Этап 3, Р-015)

Назначение. Каталог грузится через fetch('./data/catalog.json'), что не работает
при запуске страницы двойным щелчком по file:// (Chrome блокирует чтение
локальных JSON). Поэтому из JSON генерируется data/catalog.js — тот же каталог в
виде window.CATALOG. Страница подключает его как резерв, и путь к каталогу
остаётся относительным в обоих режимах.

Запуск из корня проекта:  python tools/build_data_js.py

Проверки, которые выполняет генератор (цифры берутся из docs/КОПИЯ_БУТИКА.md):
  * ровно 14 позиций, номера лотов 1..14 без пропусков и повторов;
  * каждый файл лота лежит на месте;
  * 14 уникальных гнёзд схемы, обе группы (pilot / ship) заполнены;
  * сумма допусков = 9 500 000 CR, суммарная масса = 159,18 кг.
Любое несовпадение — ненулевой выход процесса, файл не перезаписывается.
"""

import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "catalog.json")
DST = os.path.join(ROOT, "data", "catalog.js")

SUM_PRICE = 9_500_000
SUM_MASS = 159.18


def fail(msg):
    print("ОШИБКА: " + msg)
    sys.exit(1)


def main():
    if not os.path.isfile(SRC):
        fail("нет источника: " + SRC)

    with open(SRC, "r", encoding="utf-8") as fh:
        data = json.load(fh)

    items = data.get("items") or []
    if len(items) != 14:
        fail("позиций должно быть ровно 14, найдено %d" % len(items))

    lots = [it.get("lot") for it in items]
    if sorted(lots) != list(range(1, 15)):
        fail("номера лотов не образуют ряд 1..14: %r" % lots)

    missing = []
    for it in items:
        rel = (it.get("file") or "").replace("./", "").replace("/", os.sep)
        if not os.path.isfile(os.path.join(ROOT, rel)):
            missing.append("лот %s -> %s" % (it.get("lot"), it.get("file")))
    if missing:
        fail("нет файлов лотов: " + ", ".join(missing))

    sockets = [(it.get("contour"), tuple(sorted((it.get("socket") or {}).items()))) for it in items]
    if len(set(sockets)) != 14:
        fail("гнёзда схемы не уникальны (14 гнезд — правило Р-007/Р-017)")
    contours = {}
    for it in items:
        contours[it.get("contour")] = contours.get(it.get("contour"), 0) + 1
    if contours.get("pilot") != 7 or contours.get("ship") != 7:
        fail("распределение гнёзд по контурам должно быть 7 + 7, получено %r" % contours)

    price = sum(int(it["price"]) for it in items)
    mass = round(sum(float(it["mass"]) for it in items), 2)
    if price != SUM_PRICE:
        fail("сумма допусков %d CR, ожидалось %d CR" % (price, SUM_PRICE))
    if mass != SUM_MASS:
        fail("суммарная масса %s кг, ожидалось %s кг" % (mass, SUM_MASS))

    body = json.dumps(data, ensure_ascii=False, indent=2)
    head = (
        "/* data/catalog.js — резерв каталога для запуска по file:// (Р-015).\n"
        "   НЕ РЕДАКТИРУЕТСЯ ВРУЧНУЮ: источник — data/catalog.json,\n"
        "   а тексты и цены — docs/КОПИЯ_БУТИКА.md (Р-024).\n"
        "   Построен: python tools/build_data_js.py */\n"
        "window.CATALOG = "
    )
    with open(DST, "w", encoding="utf-8") as fh:
        fh.write(head + body + ";\n")

    print("Каталог: %d позиций, %d гнёзд схемы (пилот %d / корабль %d)."
          % (len(items), len(sockets), contours["pilot"], contours["ship"]))
    print("Сумма допусков: %d CR. Суммарная масса: %s кг." % (price, mass))
    print("Записан: data/catalog.js (%d байт)" % os.path.getsize(DST))


if __name__ == "__main__":
    main()
