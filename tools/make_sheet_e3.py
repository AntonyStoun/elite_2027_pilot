# -*- coding: utf-8 -*-
"""Лист приёмки Этапа 3: кадры прогона + ключевые проверки.

Запуск из корня проекта:
    python tools/make_sheet_e3.py
Результат: docs/ПРИЁМКА_ЭТАП3.jpg
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SHOTS = os.path.join(ROOT, "docs", "shots_e3final")
OUT = os.path.join(ROOT, "docs", "ПРИЁМКА_ЭТАП3.jpg")

CELL_W, CELL_H = 744, 378          # масштаб кадра 1584x805 -> ~0.47
GAP, PAD = 22, 40

CELLS = [
    ("shot_00.png", "0%   ПРОЛОГ: СЦЕНА 1, СФЕРА-ПРОЯВИТЕЛЬ"),
    ("shot_30.png", "30%  СЦЕНА 2: СМЕНА РАКУРСА, ЗУМ"),
    ("shot_60.png", "60%  СЦЕНА 3 + ВХОД В ШЛЮЗ (ПОДЪЁМ ПАНЕЛЕЙ)"),
    ("shot_74.png", "74%  ШЛЮЗ ОТКРЫТ: 14 ГНЁЗД СХЕМЫ + БАРАБАН"),
    ("shot_84.png", "84%  ШЛЮЗ: БАРАБАН, ОТРАЖЕНИЕ В ПОЛУ, БЛИК ПО СИЛУЭТУ"),
    ("shot_95.png", "95%  КОНЕЦ ПОЛОСЫ: КОМПОЗИЦИЯ ЗАФИКСИРОВАНА (Р-027)"),
]

CHECKS = [
    "КОНСОЛЬ: 0 ОШИБОК / 0 ИСКЛЮЧЕНИЙ  ·  ОТВЕТЫ >=400: НЕТ  ·  404: НЕТ",
    "ЧАСТОТА КАДРОВ (headless, без GPU): 60 / 60 / 60 к/с на 5%, 40%, 80% прокрутки",
    "БАРАБАН: 14 СЛОТОВ · КОЛЕСО МЫШИ МЕНЯЕТ УЗЕЛ, СТРАНИЦА НЕ ПРОКРУЧИВАЕТСЯ (y=2934 до и после)",
    "СХЕМА: 12 ГНЁЗД ПИЛОТА + 2 ГНЕЗДА КОРПУСА; КЛИК ПО ГНЕЗДУ 11 -> EL27-C-11 ГОЛОС; КНОПКА -> EL27-S-12 ОСНОВА",
    "М А Н И Ф Е С Т: 0 ЕД. (СЧЁТЧИК НА ВЕРХНЕЙ ПАНЕЛИ; ЗАПОЛНЕНИЕ - ЭТАП 4)",
    "ПРОВЕРЕНО В ДВУХ РЕЖИМАХ: http://127.0.0.1:8141/  и  file:// (локальное открытие)",
    "file://: БЛИК ПО СИЛУЭТУ ОТКЛЮЧЁН БРАУЗЕРОМ (МАСКА ИЗ ФАЙЛА ЗАПРЕЩЕНА CORS) - СЛОЙ НЕ СОЗДАЁТСЯ, ОШИБОК НЕТ (Р-028)",
    "ПУТИ: 47 ССЫЛОК, ВСЕ ОТНОСИТЕЛЬНЫЕ ./ ; ПЕРЕНОС ПАПКИ НА ДРУГОЙ ДИСК НЕ МЕНЯЕТ НИЧЕГО",
]

f_big = ImageFont.truetype(r"C:\Windows\Fonts\arial.ttf", 34)
f_med = ImageFont.truetype(r"C:\Windows\Fonts\arial.ttf", 20)
f_small = ImageFont.truetype(r"C:\Windows\Fonts\arial.ttf", 17)

cols = 3
rows = (len(CELLS) + cols - 1) // cols
cap_h = 30
title_h = 96
foot_h = 26 * (len(CHECKS) + 1) + 40

W = PAD * 2 + cols * CELL_W + (cols - 1) * GAP
H = title_h + rows * (CELL_H + cap_h) + (rows - 1) * GAP + foot_h + PAD

sheet = Image.new("RGB", (W, H), (12, 14, 18))
d = ImageDraw.Draw(sheet)

d.text((PAD, 26), "ЭТАП 3 - ШЛЮЗ: СХЕМА-ЛОКАТОР + ОРБИТАЛЬНЫЙ БАРАБАН", font=f_big, fill=(226, 222, 210))
d.text((PAD, 66), "КЛУБ ДЛЯ ЭЛИТЫ 2027  ·  КАДРЫ АВТОМАТИЧЕСКОГО ПРОГОНА smoke.js  ·  1584x805", font=f_small, fill=(122, 130, 142))
d.line([(PAD, 88), (W - PAD, 88)], fill=(58, 66, 78), width=2)

for i, (name, caption) in enumerate(CELLS):
    r, c = divmod(i, cols)
    x = PAD + c * (CELL_W + GAP)
    y = title_h + r * (CELL_H + cap_h + GAP)
    src = os.path.join(SHOTS, name)
    im = Image.open(src).convert("RGB")
    im = im.resize((CELL_W, CELL_H), Image.LANCZOS)
    sheet.paste(im, (x, y))
    d.rectangle([x, y, x + CELL_W - 1, y + CELL_H - 1], outline=(70, 80, 94), width=1)
    d.text((x, y + CELL_H + 6), caption, font=f_med, fill=(150, 160, 176))

fy = title_h + rows * (CELL_H + cap_h + GAP) + 8
d.line([(PAD, fy), (W - PAD, fy)], fill=(58, 66, 78), width=2)
fy += 14
for line in CHECKS:
    d.text((PAD, fy), line, font=f_small, fill=(176, 184, 196))
    fy += 26

sheet.save(OUT, "JPEG", quality=90)
print("Записан:", OUT, os.path.getsize(OUT), "байт;", sheet.size)
