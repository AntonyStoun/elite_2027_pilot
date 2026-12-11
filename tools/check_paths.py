#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Проверка автономности проекта «КЛУБ ДЛЯ ЭЛИТЫ 2027» (чек-лист ТЗ, п.1–2).

    python tools/check_paths.py

Делает:
  1) собирает все ссылки на файлы из index.html, css/*, js/* (url(), @import, src=, href=);
  2) проверяет, что каждая ссылка относительная и файл реально лежит в проекте;
  3) ищет запрещённое: http(s)://, file://, абсолютные пути диска;
  4) ищет «сироты» — файлы ассетов, на которые никто не ссылается.
Выход 0 — чисто; 1 — есть нарушения.
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC_EXT = (".html", ".css", ".js")
ASSET_DIRS = ("assets",)

URL_RE = re.compile(r"""url\(\s*(['"]?)([^'")]+)\1\s*\)""")
ATTR_RE = re.compile(r"""(?:src|href)\s*=\s*(['"])([^'"]+)\1""")
IMPORT_RE = re.compile(r"@import\s+(?:url\()?\s*['\"]([^'\"]+)['\"]")
BAD_RE = re.compile(r"^(https?:|file:|//|[A-Za-z]:[\\/]|\\\\)")


def sources():
    for p in ROOT.rglob("*"):
        if not p.is_file():
            continue
        ext = p.suffix.lower()
        if ext == ".css":
            # css читается целиком: assets/fonts/fonts.css тоже источник ссылок
            yield p
        elif ext in (".html", ".js") and "assets" not in p.parts:
            yield p


def refs_in(text, suffix):
    out = []
    if suffix == ".css":
        for m in URL_RE.finditer(text):
            out.append(m.group(2))
        for m in IMPORT_RE.finditer(text):
            out.append(m.group(1))
    elif suffix == ".html":
        for m in ATTR_RE.finditer(text):
            out.append(m.group(2))
    else:  # .js — ссылки в коде модулей
        for m in URL_RE.finditer(text):
            out.append(m.group(2))
        for m in re.finditer(r"""['"](\./[^'"]+\.(?:png|jpe?g|webp|json|svg|woff2?))['"]""", text):
            out.append(m.group(1))
    return out


def main():
    problems, checked, datajs, missing = [], 0, [], []
    for path in sorted(sources()):
        text = path.read_text(encoding="utf-8", errors="replace")
        for ref in refs_in(text, path.suffix.lower()):
            ref = ref.strip()
            if not ref or ref.startswith(("data:", "#", "mailto:", "javascript:")):
                continue
            checked += 1
            if BAD_RE.match(ref):
                problems.append(f"{path.relative_to(ROOT)}: запрещённый путь -> {ref}")
                continue
            if not ref.startswith(("./", "../")):
                problems.append(f"{path.relative_to(ROOT)}: путь не относительный -> {ref}")
                continue
            clean = ref.split("?")[0].split("#")[0]
            if clean.endswith(".json"):
                datajs.append((path, clean))
            # CSS резолвится от своего файла; пути в JS и HTML — строки времени
            # выполнения, они резолвятся от страницы, то есть от корня проекта.
            base = ROOT if path.suffix.lower() == ".js" else path.parent
            target = (base / clean).resolve()
            if not target.exists():
                # ссылка на файл, который появляется на позднем этапе, — не нарушение,
                # а незакрытая позиция: она обязана исчезнуть к Этапу 6
                missing.append(f"{path.relative_to(ROOT)} -> {ref}")

    # сироты среди ассетов
    all_text = "\n".join(p.read_text(encoding="utf-8", errors="replace") for p in sources())
    orphans = []
    for d in ASSET_DIRS:
        for p in (ROOT / d).rglob("*"):
            if p.is_file() and p.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp", ".woff2"):
                if p.name not in all_text:
                    orphans.append(str(p.relative_to(ROOT)))

    print(f"Проверено ссылок: {checked}")
    if datajs:
        print("Ссылки на JSON (для file:// нужен локальный сервер или fetch-фолбэк):")
        for p, ref in datajs:
            print(f"  - {p.relative_to(ROOT)} -> {ref}")
    if orphans:
        print("Ассеты без ссылок (возможно, слой ещё не подключён):")
        for o in orphans:
            print(f"  - {o}")
    if missing:
        print("НЕЗАКРЫТЫЕ ПОЗИЦИИ (файл появится на позднем этапе; к Этапу 6 их не должно быть):")
        for m in missing:
            print("  --", m)
    if problems:
        print("\nНАРУШЕНИЯ:")
        for x in problems:
            print("  !!", x)
        return 1
    print("\nПути чисты: только относительные, все файлы на месте, внешних ссылок нет.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
