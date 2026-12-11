# -*- coding: utf-8 -*-
"""Планировщик зоны надписи в Сцене 2.

Кадр bg_02 (1920x944) шире, чем 16:9, поэтому object-fit:cover обрезает
края по бокам: в кадр 16:9 попадает полоса x = 121..1799.
Скрипт ищет горизонтальные пробеги тёмных пикселей (L < ПОРОГ) высотой
под строку текста и печатает самые широкие: по ним и ставим строки.
Ничего не пишет в поставку, только печатает.
"""
from PIL import Image

SRC = "../images/bg_02_hangar_dock.jpg.png"
ПОРОГ = 58            # яркость, ниже которой пиксель считаем тёмным
ДОЛЯ_СВЕТЛЫХ = 0.02   # допускаем 2% светлых пикселей в полосе строки
VIEW_H = 900.0        # высота окна для пересчёта в экранные пиксели


def main():
    im = Image.open(SRC).convert("L")
    w, h = im.size
    scale = h / VIEW_H                      # cover по высоте для 16:9
    crop_w = int(round(VIEW_H * 16 / 9 / scale))
    x0 = (w - crop_w) // 2
    x1 = x0 + crop_w
    px = im.load()

    print("кадр %dx%d, в 16:9 видно x %d..%d, масштаб %.3f" % (w, h, x0, x1, scale))

    for band_h in (90, 70, 50, 40, 30):
        rows = int(round(band_h / scale))
        best = []
        y = 0
        while y + rows <= h:
            # для каждой колонки: доля светлых в полосе высотой rows
            dark_cols = []
            for x in range(x0, x1):
                light = 0
                for dy in range(0, rows, 2):
                    if px[x, y + dy] > ПОРОГ:
                        light += 1
                dark_cols.append(light / max(1, (rows + 1) // 2) <= ДОЛЯ_СВЕТЛЫХ)
            run_start = None
            for i in range(len(dark_cols) + 1):
                on = dark_cols[i] if i < len(dark_cols) else False
                if on and run_start is None:
                    run_start = i
                elif not on and run_start is not None:
                    if i - run_start > 300:
                        best.append((i - run_start, y, x0 + run_start, x0 + i - 1))
                    run_start = None
            y += max(4, rows // 3)

        best.sort(reverse=True)
        print("\n=== полоса под строку высотой %d экран. px ===" % band_h)
        seen = []
        for wide, y, xa, xb in best:
            if any(abs(y - s) < rows and not (xb < sa - 40 or xa > sb + 40) for s, sa, sb in seen):
                continue
            seen.append((y, xa, xb))
            print("  y_изобр %4d..%4d -> экран y %5.0f..%5.0f | x_изобр %4d..%4d -> экран x %5.0f..%5.0f | ширина экрана %5.0f"
                  % (y, y + rows, y * scale, (y + rows) * scale,
                     xa, xb, (xa - x0) * scale, (xb - x0) * scale, (xb - xa) * scale))
            if len(seen) >= 6:
                break


if __name__ == "__main__":
    main()
