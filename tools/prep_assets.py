#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Конвейер подготовки ассетов «КЛУБ ДЛЯ ЭЛИТЫ 2027».

Запуск из корня проекта:
    python tools/prep_assets.py                — всё
    python tools/prep_assets.py lots           — только лоты
    python tools/prep_assets.py scenes         — только сцены и чертёж
    python tools/prep_assets.py lot_01 lot_06  — отдельные лоты

Создаёт (перезаписывает) производные файлы:
    assets/lots/lot_01.png .. lot_14.png   — автообрезанные по альфе, straight alpha, оптимизированные
    assets/scenes/scene_01.jpg|.webp       — фото-слой Сцены 1
    assets/scenes/scene_02.jpg|.webp       — фон Сцены 2
    assets/scenes/scene_03.jpg|.webp       — фон Сцены 3
    assets/scenes/scene_01_art.jpg|.webp   — процедурный ЧЕРТЁЖ того же кадра (слой-проявитель)
    docs/ОТЧЕТ_АССЕТЫ.md                   — размеры/вес/покрытие по каждому файлу

Основание: docs/ЖУРНАЛ.md — Р-003, Р-012 (лоты уже с альфа-каналом), Р-005, Р-006, Р-011.
Исходники в ../images только читаются.
"""

import sys
import datetime
from pathlib import Path
from collections import deque

from PIL import Image, ImageFilter, ImageChops, ImageDraw, ImageOps, ImageStat

ROOT = Path(__file__).resolve().parent.parent      # club-elite-2027/
SRC_DIR = ROOT.parent / "images"                   # Workspace/images (только чтение)
LOTS_DIR = ROOT / "assets" / "lots"
SCENES_DIR = ROOT / "assets" / "scenes"
DOCS = ROOT / "docs"
REPORT = DOCS / "ОТЧЕТ_АССЕТЫ.md"
CONTACT = DOCS / "КОНТАКТ_ЛОТЫ.jpg"

PAD_RATIO = 0.022        # поля автообрезa по альфе
MAX_LOT_SIDE = 1150      # максимальная длинная сторона лота
ALPHA_FLOOR = 6          # значения альфы ниже — считаем фоном
EDGE_BAND = (16, 240)    # диапазон альфы, который считается «мягким краем»

MAP = [
    ("01_reactor.png",          "lot_01.png"),
    ("02_landing_strut.png",    "lot_02.png"),
    ("03_actuator_alpha.png",   "lot_03.png"),
    ("04_actuator_beta.png",    "lot_04.png"),
    ("05_docking_clamp.png",    "lot_05.png"),
    ("06_helmet_gloves.png",    "lot_06.png"),
    ("07_jacket_angle.png",     "lot_07.png"),
    ("08_jacket_front.png",     "lot_08.png"),
    ("09_trousers.png (2).png", "lot_09.png"),
    ("10_boots.png",            "lot_10.png"),
    ("11_communicator.png",     "lot_11.png"),
    ("12_thermo_briefs.png",    "lot_12.png"),
    ("13_toilet_alpha.png",     "lot_13.png"),
    ("14_toilet_beta.png",      "lot_14.png"),
]
# Р-007: 13 реальных позиций (03/04 и 07/08 — комплекты «2 шт»), lot_14 — слот под файл автора.

SCENES = [
    ("bg_01_arrival.jpg.png",     "scene_01"),
    ("bg_02_hangar_dock.jpg.png", "scene_02"),
    ("bg_03_elite_club.jpg.png",  "scene_03"),
]
ART_SRC = "bg_01_arrival.jpg.png"
ART_STEM = "scene_01_art"
WEBP_Q = 82
JPG_Q = 90
HANGAR = (5, 6, 8)


def log(m):
    print(m, flush=True)


def load_rgba(name):
    p = SRC_DIR / name
    if not p.exists():
        raise FileNotFoundError(f"нет исходника: {p}")
    im = Image.open(p)
    return im.convert("RGBA") if im.mode != "RGBA" else im


def largest_component(mask, min_area):
    w, h = mask.size
    px = mask.load()
    visited = bytearray(w * h)
    best, best_area = None, 0
    for y in range(h):
        base = y * w
        for x in range(w):
            i = base + x
            if visited[i] or px[x, y] <= ALPHA_FLOOR:
                continue
            visited[i] = 1
            q = deque([i])
            comp = []
            while q:
                c = q.popleft()
                comp.append(c)
                cy, cx = divmod(c, w)
                for n in (((cy * w + cx - 1) if cx > 0 else -1),
                          ((cy * w + cx + 1) if cx < w - 1 else -1),
                          (((cy - 1) * w + cx) if cy > 0 else -1),
                          (((cy + 1) * w + cx) if cy < h - 1 else -1)):
                    if n >= 0 and not visited[n] and px[n % w, n // w] > ALPHA_FLOOR:
                        visited[n] = 1
                        q.append(n)
            if len(comp) > best_area:
                best, best_area = comp, len(comp)
    if best is None or best_area < min_area:
        return None
    out = Image.new("L", (w, h), 0)
    op = out.load()
    for c in best:
        op[c % w, c // w] = 255
    return out


def luma_ramp(rgb):
    """Запасной мат для источников без альфы: тёмный фон -> 0, яркий предмет -> 255."""
    g = rgb.convert("L")
    lo, hi = 14, 46
    return g.point(lambda v: 0 if v <= lo else (255 if v >= hi else int((v - lo) * 255 / (hi - lo))))


def process_lot(src, dst, rep):
    im = load_rgba(src)
    W, H = im.size
    a = im.getchannel("A")
    amin, amax = a.getextrema()
    used = "альфа исходника"
    if amin == amax:                                   # альфы нет — собираем мат по яркости
        a = luma_ramp(im)
        used = "мат по яркости (альфы в исходнике не было)"

    cover_all = ImageStat.Stat(a).mean[0] / 255.0
    sil = largest_component(a, int(W * H * 0.0009))    # отбрасываем мелкий мусор вне предмета
    if sil is not None:
        keep = Image.composite(a, Image.new("L", (W, H), 0), sil.filter(ImageFilter.MaxFilter(9)))
        used += " + отсечён мусор вне силуэта"
    else:
        keep = a

    bbox = keep.point(lambda v: 255 if v > ALPHA_FLOOR else 0).getbbox()
    out = im.copy()
    out.putalpha(keep)
    if bbox:
        pw, ph = int(W * PAD_RATIO), int(H * PAD_RATIO)
        l, t, r, b = bbox
        out = out.crop((max(0, l - pw), max(0, t - ph), min(W, r + pw), min(H, b + ph)))
    if max(out.size) > MAX_LOT_SIDE:
        out.thumbnail((MAX_LOT_SIDE, MAX_LOT_SIDE), Image.LANCZOS)

    path = LOTS_DIR / dst
    out.save(path, "PNG", optimize=True)

    oa = out.getchannel("A")
    hist = oa.histogram()
    total = out.size[0] * out.size[1]
    soft = sum(hist[EDGE_BAND[0]:EDGE_BAND[1]]) / total
    cov = ImageStat.Stat(oa).mean[0] / 255.0
    rep.append((dst, src, out.size, path.stat().st_size, cov, soft, used))
    log(f"  -> {dst:<12} {out.size[0]}x{out.size[1]}  {path.stat().st_size/1024:7.0f} КБ  "
        f"покрытие {cov:5.1%}  мягкий край {soft:5.1%}  [{used}]")
    return out


def blueprint(im):
    """Процедурный чертёж кадра: сетка + рёбра в дуотоне «сталь/лёд» + размерные линии (Р-005)."""
    W, H = im.size
    base = Image.new("RGB", (W, H), HANGAR)

    grid = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(grid)
    step = 48
    for x in range(0, W, step):
        d.line([(x, 0), (x, H)], fill=22)
    for y in range(0, H, step):
        d.line([(0, y), (W, y)], fill=22)
    for x in range(0, W, step * 5):
        d.line([(x, 0), (x, H)], fill=44)
    for y in range(0, H, step * 5):
        d.line([(0, y), (W, y)], fill=44)
    grid = grid.filter(ImageFilter.GaussianBlur(0.4))
    base = ImageChops.add(base, Image.merge("RGB", tuple(
        grid.point(lambda v, k=k: int(v * k)) for k in (0.18, 0.38, 0.58))))

    g = im.convert("L")
    edges = ImageOps.autocontrast(g.filter(ImageFilter.FIND_EDGES), cutoff=1)
    edges = edges.point(lambda v: 0 if v < 15 else min(255, int(v * 1.30))).filter(ImageFilter.MaxFilter(3))
    # приглушаем «шум» отражений в нижней зоне кадра: чертёж читается как чертёж, а не как грязь
    y1, y2, floor_gain = int(H * 0.66), int(H * 0.90), 0.18
    grad = Image.new("L", (1, H))
    for y in range(H):
        if y <= y1:
            v = 255
        elif y >= y2:
            v = int(255 * floor_gain)
        else:
            t = (y - y1) / (y2 - y1)
            v = int(255 * (1 - t * (1 - floor_gain)))
        grad.putpixel((0, y), v)
    grad = grad.resize((W, H))
    edges = ImageChops.multiply(edges, grad)
    thin = edges.filter(ImageFilter.GaussianBlur(0.6))
    glow = edges.filter(ImageFilter.GaussianBlur(4))

    steel, ice, chrome = (138, 148, 166), (56, 189, 248), (226, 232, 240)

    def tint(mask, color, gain=1.0):
        m = mask.point(lambda v: int(min(255, v * gain)))
        return Image.merge("RGB", tuple(m.point(lambda v, c=c: int(v * c / 255)) for c in color))

    base = ImageChops.add(base, tint(glow, ice, 0.48))
    base = ImageChops.add(base, tint(thin, steel, 0.95))
    base = ImageChops.add(base, tint(edges, chrome, 0.26))

    ghost = ImageOps.autocontrast(g, cutoff=2).point(lambda v: int(v ** 1.8 / 1500))
    base = ImageChops.add(base, Image.merge("RGB", tuple(
        ghost.point(lambda v, c=c: int(v * c / 255) // 3) for c in steel)))

    d = ImageDraw.Draw(base)
    m = int(W * 0.045)
    y_floor = int(H * 0.78)
    d.line([(m, y_floor), (W - m, y_floor)], fill=ice)
    for x in (m, W // 2, W - m):
        d.line([(x, y_floor - 8), (x, y_floor + 8)], fill=ice)
    y_top = int(H * 0.16)
    d.line([(m, y_top), (W - m, y_top)], fill=steel)
    for x in (m, W - m):
        d.line([(x, y_top - 8), (x, y_top + 8)], fill=steel)
    L = 34
    for cx, cy, sx, sy in ((m, m, 1, 1), (W - m, m, -1, 1), (m, H - m, 1, -1), (W - m, H - m, -1, -1)):
        d.line([(cx, cy), (cx + sx * L, cy)], fill=ice, width=2)
        d.line([(cx, cy), (cx, cy + sy * L)], fill=ice, width=2)
    x0, y0 = W - m - 220, H - m - 26
    for w_ in (3, 1, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 3, 2, 1):
        d.rectangle([x0, y0, x0 + w_, y0 + 20], fill=steel)
        x0 += w_ + 3
    ccx, ccy = W // 2, H // 2
    d.line([(ccx - 26, ccy), (ccx + 26, ccy)], fill=ice)
    d.line([(ccx, ccy - 26), (ccx, ccy + 26)], fill=ice)
    d.ellipse([ccx - 14, ccy - 14, ccx + 14, ccy + 14], outline=ice)
    return base


def save_scene(im, stem, rep):
    jpg, webp = SCENES_DIR / f"{stem}.jpg", SCENES_DIR / f"{stem}.webp"
    im.convert("RGB").save(jpg, "JPEG", quality=JPG_Q, optimize=True, progressive=True)
    im.convert("RGB").save(webp, "WEBP", quality=WEBP_Q, method=6)
    rep.append((stem, im.size, jpg.stat().st_size, webp.stat().st_size))
    log(f"  -> {stem:<14} {im.size[0]}x{im.size[1]}  jpg {jpg.stat().st_size/1024:6.0f} КБ  webp {webp.stat().st_size/1024:6.0f} КБ")


def contact_sheet(lots, W=1920, H=1080):
    """Монтажный лист лотов на штатной среде ангара — визуальная приёмка вырезки."""
    sheet = Image.new("RGBA", (W, H), HANGAR + (255,))
    cols, rows = 5, 3
    cw, ch = W // cols, H // rows
    for i, im in enumerate(lots):
        if im is None:
            continue
        cell_w, cell_h = cw - 24, ch - 24
        sc = min(cell_w / im.size[0], cell_h / im.size[1])
        t = im.copy()
        if sc < 1:
            t.thumbnail((cell_w, cell_h), Image.LANCZOS)
        x = (i % cols) * cw + (cw - t.size[0]) // 2
        y = (i // cols) * ch + (ch - t.size[1]) // 2
        sheet.alpha_composite(t, (x, y))
    sheet.convert("RGB").save(CONTACT, "JPEG", quality=88)
    log(f"  монтажный лист: {CONTACT}")


def main():
    args = [a.lower() for a in sys.argv[1:]]
    do_lots = "scenes" not in args
    do_scenes = "lots" not in args
    sel = {a for a in args if a.startswith("lot_")}

    for d in (LOTS_DIR, SCENES_DIR, DOCS):
        d.mkdir(parents=True, exist_ok=True)
    if not SRC_DIR.exists():
        log(f"Исходники не найдены: {SRC_DIR}")
        return 2

    lots, scenes = [], []
    if do_lots:
        log("ЛОТЫ:")
        cut = []
        for src, dst in MAP:
            if sel and dst.replace(".png", "") not in sel:
                cut.append(None)
                continue
            try:
                cut.append(process_lot(src, dst, lots))
            except Exception as e:
                log(f"  !! {src}: ошибка — {e}")
                cut.append(None)
        contact_sheet(cut)

    if do_scenes:
        log("СЦЕНЫ:")
        for src, stem in SCENES:
            save_scene(load_rgba(src), stem, scenes)
        log("ЧЕРТЁЖ СЦЕНЫ 1:")
        save_scene(blueprint(load_rgba(ART_SRC).convert("RGB")), ART_STEM, scenes)

    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    ln = [f"# ОТЧЕТ ПО АССЕТАМ — сгенерировано {now}", "",
          f"Параметры: PAD={PAD_RATIO} MAX_SIDE={MAX_LOT_SIDE} ALPHA_FLOOR={ALPHA_FLOOR}", "",
          "| лот | исходник | размер | КБ | покрытие | мягкий край | способ |", "|---|---|---|---|---|---|---|"]
    ln += [f"| {a} | {b} | {c[0]}x{c[1]} | {d//1024} | {e:.1%} | {f:.1%} | {g} |" for a, b, c, d, e, f, g in lots]
    ln += ["", "| сцена | размер | jpg КБ | webp КБ |", "|---|---|---|---|"]
    ln += [f"| {a} | {b[0]}x{b[1]} | {c//1024} | {d//1024} |" for a, b, c, d in scenes]
    REPORT.write_text("\n".join(ln) + "\n", encoding="utf-8")
    log(f"Отчёт: {REPORT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
