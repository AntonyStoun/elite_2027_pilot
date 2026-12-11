#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Загрузка брендовых шрифтов в проект (Р-010). Сеть нужна один раз при сборке,
дальше проект автономен офлайн.

    python tools/fetch_fonts.py

Manrope        — заголовки (капс, разрядка), 700/800
Inter          — служебный текст, 400/600
JetBrains Mono — цифры, индексы, дешифровка, 400/500/700
Подмножества: latin + cyrillic (кириллица обязательна: весь интерфейс на русском).
"""

import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FDIR = ROOT / "assets" / "fonts"
CSS_OUT = FDIR / "fonts.css"

# (семейство, пакет @fontsource, подмножество, начертание)
SPEC = [
    ("Manrope",        "manrope",        "latin",    800),
    ("Manrope",        "manrope",        "latin",    700),
    ("Manrope",        "manrope",        "cyrillic", 800),
    ("Manrope",        "manrope",        "cyrillic", 700),
    ("Inter",          "inter",          "latin",    400),
    ("Inter",          "inter",          "latin",    600),
    ("Inter",          "inter",          "cyrillic", 400),
    ("Inter",          "inter",          "cyrillic", 600),
    ("JetBrains Mono", "jetbrains-mono", "latin",    400),
    ("JetBrains Mono", "jetbrains-mono", "latin",    500),
    ("JetBrains Mono", "jetbrains-mono", "latin",    700),
    ("JetBrains Mono", "jetbrains-mono", "cyrillic", 400),
    ("JetBrains Mono", "jetbrains-mono", "cyrillic", 500),
    ("JetBrains Mono", "jetbrains-mono", "cyrillic", 700),
]
URL = "https://cdn.jsdelivr.net/npm/@fontsource/{pkg}@5/{subset}-{w}.css"
CDN = "https://cdn.jsdelivr.net/npm/@fontsource/{pkg}@5/files/"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36"}


def fetch(url, binary=True):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
    return data if binary else data.decode("utf-8")


def main():
    FDIR.mkdir(parents=True, exist_ok=True)
    blocks, missing, total = [], [], 0
    for family, pkg, subset, w in SPEC:
        page = f"{subset}-{w}.css"
        url = URL.format(pkg=pkg, subset=subset, w=w)
        try:
            css = fetch(url, binary=False)
        except Exception as e:
            missing.append(f"{family} {subset} {w}: {e}")
            continue
        found = 0
        for block in re.findall(r"@font-face\s*\{[^}]*\}", css, re.S):
            m = re.search(r"url\((['\"]?)([^)'\"]+\.woff2)\1\)", block)
            if not m:
                continue
            fname = m.group(2).split("/")[-1]
            src = CDN.format(pkg=pkg) + fname
            name = f"{family.replace(' ', '')}-{subset}-{w}.woff2"
            dst = FDIR / name
            if not dst.exists():
                try:
                    data = fetch(src)
                except Exception as e:
                    missing.append(f"{name}: {e}")
                    continue
                dst.write_bytes(data)
                total += len(data)
                print(f"  -> {name:<40} {len(data)/1024:6.1f} КБ")
            else:
                print(f"  =  {name:<40} уже на месте")
            b = block
            b = re.sub(r"src:[^;]+;", f"src: url(./{name}) format('woff2');", b)
            b = re.sub(r"\s*\n\s*", " ", b).strip()
            blocks.append(b)
            found += 1
        if found == 0:
            missing.append(f"{family} {subset} {w}: в CSS нет блоков с woff2")

    head = ("/* Брендовые шрифты «КЛУБ ДЛЯ ЭЛИТЫ 2027» — локальные файлы, проект автономен офлайн (Р-010).\n"
            "   Manrope — заголовки капсом; Inter — служебный текст; JetBrains Mono — цифры/индексы/дешифровка.\n"
            "   Пересобрать: python tools/fetch_fonts.py */\n\n")
    CSS_OUT.write_text(head + "\n\n".join(blocks) + "\n", encoding="utf-8")
    print(f"\nCSS: {CSS_OUT} ({CSS_OUT.stat().st_size} байт, блоков {len(blocks)}, скачано {total/1024:.0f} КБ)")
    if missing:
        print("ПРОПУЩЕНО:")
        for m in missing:
            print("  !!", m)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
