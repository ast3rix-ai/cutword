"""Generate the README / landing-page SVGs for Cutword.

Run:  python assets/_build/build.py
Writes assets/*.svg, assets/features/*.svg, assets/_build/captions/*.svg and mirrors
everything the landing page needs into docs/assets/.

Text is set in system font stacks (GitHub's image proxy does not load web fonts inside SVG).
Every <text> carries textLength measured from Segoe UI + Arial metrics, so word positions,
strike-throughs and highlights line up on every OS even though the glyphs differ.
Animations are CSS @keyframes inside the SVG (works in <img>, no JS).
"""
from __future__ import annotations

import math
import os
import shutil
from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "assets"
DOCS_ASSETS = ROOT / "docs" / "assets"

# ---------------------------------------------------------------- palette
BG = "#070708"
WIN = "#0E0E11"
PANEL = "#131317"
PANEL2 = "#1A1A1F"
LINE = "#232329"
LINE2 = "#2E2E35"
TEXT = "#EDEDEF"
TEXT2 = "#C4C4CA"
MUTED = "#8A8A93"
DIM = "#5A5A62"
ACCENT = "#FF5B3A"
ACCENT_INK = "#160803"

SANS = "'Segoe UI',-apple-system,BlinkMacSystemFont,'Helvetica Neue',Helvetica,Arial,sans-serif"
MONO = "ui-monospace,'SF Mono','Cascadia Mono',Consolas,Menlo,monospace"
EASE = "cubic-bezier(.22,.8,.24,1)"

# ---------------------------------------------------------------- measuring
FONT_DIR = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
FONT_FILES = {
    400: ["segoeui.ttf", "arial.ttf"],
    600: ["seguisb.ttf", "arialbd.ttf"],
    700: ["segoeuib.ttf", "arialbd.ttf"],
    900: ["seguibl.ttf", "ariblk.ttf"],
    "mono": ["consola.ttf"],
}
_fonts: dict = {}


def _load(key):
    if key not in _fonts:
        out = []
        for name in FONT_FILES[key]:
            f = TTFont(str(FONT_DIR / name), lazy=True)
            out.append((f.getBestCmap(), f["hmtx"].metrics, f["head"].unitsPerEm))
        _fonts[key] = out
    return _fonts[key]


def measure(s: str, size: float, weight=400) -> float:
    widths = []
    for cmap, hmtx, upm in _load(weight):
        w = 0
        for ch in s:
            g = cmap.get(ord(ch)) or cmap.get(ord("?"))
            w += hmtx[g][0]
        widths.append(w / upm * size)
    return sum(widths) / len(widths)


def esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def text(x, y, s, size, weight=400, fill=TEXT, anchor="start", cls="", extra="", mono=False):
    """Return (svg, width). x is the anchor point; width is forced with textLength."""
    w = measure(s, size, "mono" if mono else weight)
    if anchor == "middle":
        x0 = x - w / 2
    elif anchor == "end":
        x0 = x - w
    else:
        x0 = x
    fam = ' class="mono' + (" " + cls if cls else "") + '"' if mono else (f' class="{cls}"' if cls else "")
    svg = (f'<text x="{x0:.1f}" y="{y:.1f}" font-size="{size}" font-weight="{weight}" fill="{fill}" '
           f'textLength="{w:.1f}" lengthAdjust="spacingAndGlyphs"{fam}{extra}>{esc(s)}</text>')
    return svg, w


# ---------------------------------------------------------------- animation helper
class Anim:
    """Collects per-element @keyframes for one SVG. All loops share one duration D."""

    def __init__(self, D: float, prefix: str):
        self.D, self.prefix, self.css, self.n = D, prefix, [], 0

    def add(self, frames, origin="50% 50%", ease=EASE, loop_reset=True):
        frames = sorted(frames, key=lambda f: f[0])
        if frames[0][0] > 0:
            frames.insert(0, (0, frames[0][1]))
        if loop_reset and frames[-1][0] < self.D:
            last = frames[-1][1]
            if frames[-1][0] < self.D - 0.2:
                frames.append((self.D - 0.2, last))
            frames.append((self.D, frames[0][1]))
        elif frames[-1][0] < self.D:
            frames.append((self.D, frames[-1][1]))
        name = f"{self.prefix}{self.n}"
        self.n += 1
        seen = {}
        for t, decl in frames:  # merge duplicate percentages (last wins)
            seen[round(t / self.D * 100, 3)] = decl
        body = "".join(f"{p}%{{{d}}}" for p, d in seen.items())
        self.css.append(f"@keyframes {name}{{{body}}}")
        self.css.append(f".{name}{{animation:{name} {self.D}s {ease} infinite both;"
                        f"transform-box:fill-box;transform-origin:{origin}}}")
        return name

    def style(self, still_at: float):
        reduced = (f"@media (prefers-reduced-motion:reduce){{*{{animation-play-state:paused!important;"
                   f"animation-delay:-{still_at}s!important}}}}")
        return "\n".join(self.css) + "\n" + reduced


def svg_doc(w, h, body, css="", title="", desc=""):
    base = (f"text{{font-family:{SANS};}} .mono{{font-family:{MONO};}}")
    t = f"<title>{esc(title)}</title>" if title else ""
    d = f"<desc>{esc(desc)}</desc>" if desc else ""
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" '
            f'role="img" fill="none">{t}{d}<style>{base}\n{css}</style>{body}</svg>\n')


def write(path: Path, content: str, mirror=True):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    if mirror:
        rel = path.relative_to(ASSETS)
        dst = DOCS_ASSETS / rel
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, dst)


# ---------------------------------------------------------------- logo
SW = 8.5          # stroke width of the wordmark
R_ = SW / 2       # half stroke
BR = 15.75        # bowl radius
BW = 2 * BR       # bowl width (centerline)
YT, YB = R_, 40 - R_


def glyph(ch, x):
    """Monoline geometric lowercase glyphs; x is the outer-left edge.
    Returns (path_d, right_outer_x)."""
    c0 = x + R_
    if ch == "c":
        cx, a = c0 + BR, math.radians(47)
        sx, sy, ey = cx + BR * math.cos(a), 20 - BR * math.sin(a), 20 + BR * math.sin(a)
        return f"M{sx:.2f},{sy:.2f}A{BR} {BR} 0 1 0 {sx:.2f},{ey:.2f}", sx + R_
    if ch == "u":
        return f"M{c0},{YT}V20A{BR} {BR} 0 0 0 {c0+BW},20V{YT}M{c0+BW},20V{YB}", c0 + BW + R_
    if ch == "t":
        sx = c0 + 8
        return f"M{sx},-9V{YB}M{sx-8},{YT}H{sx+10}", sx + 10 + R_
    if ch == "w":
        pts = [(0, YT), (9.9, YB), (19.8, YT), (29.7, YB), (39.6, YT)]
        return "M" + " L".join(f"{c0+a:.2f},{b:.2f}" for a, b in pts), c0 + 39.6 + R_
    if ch == "o":
        cx = c0 + BR
        return f"M{cx+BR},20A{BR} {BR} 0 1 0 {cx-BR},20A{BR} {BR} 0 1 0 {cx+BR},20Z", c0 + BW + R_
    if ch == "r":
        return f"M{c0},{YB}V{YT}M{c0},25C{c0},12 {c0+6},{YT} {c0+17},{YT}", c0 + 17 + R_
    if ch == "d":
        cx = c0 + BR
        return (f"M{cx+BR},20A{BR} {BR} 0 1 0 {cx-BR},20A{BR} {BR} 0 1 0 {cx+BR},20Z"
                f"M{c0+BW},-20V{YB}"), c0 + BW + R_
    raise ValueError(ch)


WORD = "cutword"
STRUCK_FROM = 3   # strike runs through "word"


def wordmark(x0=0.0, gap=9.0):
    """Return (path_d, strike_x0, strike_x1, width) for the wordmark starting at outer-left x0."""
    x, ds, edges = x0, [], []
    kern = {("r", "d"): -1.5, ("t", "w"): -2.0}
    prev = None
    for ch in WORD:
        x += kern.get((prev, ch), 0)
        d, right = glyph(ch, x)
        ds.append(d)
        edges.append((x, right))
        x = right + gap
        prev = ch
    return "".join(ds), edges[STRUCK_FROM][0] - 5, edges[-1][1] + 5, edges[-1][1] - x0


def mark_svg(size=64):
    """App mark: a struck 'w' on a near-black tile."""
    gx, gy = (64 - (39.6 + SW)) / 2, 12
    d, _ = glyph("w", gx)
    body = (f'<rect x="0.5" y="0.5" width="63" height="63" rx="15" fill="#0B0B0D" stroke="#26262C"/>'
            f'<g transform="translate(0,{gy})"><path d="{d}" stroke="{TEXT}" stroke-width="{SW}" stroke-linecap="round" '
            f'stroke-linejoin="round"/><path d="M5,21 H59" stroke="{ACCENT}" stroke-width="5" stroke-linecap="round"/></g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="{size}" height="{size}" '
            f'role="img" fill="none"><title>Cutword</title>{body}</svg>\n')


def mini_mark(x, y, scale):
    d, _ = glyph("w", 0)
    return (f'<g transform="translate({x},{y}) scale({scale})"><path d="{d}" stroke="{TEXT}" stroke-width="{SW}" '
            f'stroke-linecap="round" stroke-linejoin="round"/><path d="M-4,21 H52" stroke="{ACCENT}" stroke-width="5.5" '
            f'stroke-linecap="round"/></g>')


def logo_svg(variant):
    """variant: 'dark' (for dark backgrounds, light ink), 'light' (dark ink), 'auto'."""
    d, s0, s1, w = wordmark(0)
    pad_l, top = 6, 30
    W = int(math.ceil(s1 + 2.5 + pad_l + 6))
    H = 80
    ink = {"dark": TEXT, "light": "#0B0B0D", "auto": "#0B0B0D"}[variant]
    css = f".ink{{stroke:{ink}}}"
    if variant == "auto":
        css += f"@media (prefers-color-scheme:dark){{.ink{{stroke:{TEXT}}}}}"
    body = (f'<g transform="translate({pad_l},{top})">'
            f'<path class="ink" d="{d}" stroke-width="{SW}" stroke-linecap="round" stroke-linejoin="round"/>'
            f'<path d="M{s0:.1f},21 H{s1:.1f}" stroke="{ACCENT}" stroke-width="5" stroke-linecap="round"/>'
            f'</g>')
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" '
            f'role="img" fill="none"><title>Cutword</title><style>{css}</style>{body}</svg>\n')


# ---------------------------------------------------------------- shared bits
def cursor(cls):
    return (f'<g class="{cls}"><path d="M0 0 L0 18 L4.8 13.6 L8 21 L11.2 19.6 L8.1 12.5 L14 12.5 Z" '
            f'fill="#FFFFFF" stroke="#000" stroke-width="1.3" stroke-linejoin="round"/></g>')


def waveform(x, w, cy, amp, seed, bar=2.4, step=4.4, color="#6E6E78"):
    out = []
    n = int((w - 6) // step)
    def rnd(k):
        v = math.sin(k * 12.9898 + seed * 78.233) * 43758.5453
        return v - math.floor(v)
    for i in range(n):
        t = i + seed * 9.0
        env = max(0.0, math.sin(t * 0.31 + seed)) ** 0.7 * (0.55 + 0.45 * math.sin(t * 0.083 + seed * 2.1))
        v = 0.12 + env * (0.45 + 0.55 * rnd(i))
        h = max(1.6, v * amp * 2)
        bx = x + 3 + i * step
        out.append(f'<rect x="{bx:.1f}" y="{cy-h/2:.1f}" width="{bar}" height="{h:.1f}" rx="{bar/2}" fill="{color}"/>')
    return "".join(out)


def hatch_def(id_="hatch"):
    return (f'<pattern id="{id_}" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
            f'<rect width="7" height="7" fill="{ACCENT}" fill-opacity=".10"/>'
            f'<rect width="2" height="7" fill="{ACCENT}" fill-opacity=".38"/></pattern>')


# ---------------------------------------------------------------- hero
def build_hero():
    D = 10.0
    A = Anim(D, "h")
    W, H = 1200, 700
    defs = [hatch_def()]
    body = []

    # stage + window
    defs.append('<radialGradient id="glow" cx="50%" cy="0%" r="70%"><stop offset="0" stop-color="#fff" stop-opacity=".07"/>'
                '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>')
    body.append(f'<rect width="{W}" height="{H}" rx="24" fill="{BG}"/>')
    body.append(f'<rect width="{W}" height="{H}" rx="24" fill="url(#glow)"/>')
    body.append(f'<rect x="36.5" y="36.5" width="1127" height="627" rx="16" fill="{WIN}" stroke="{LINE}"/>')
    # title bar
    body.append(f'<path d="M37,84.5H1163" stroke="{LINE}"/>')
    body.append(mini_mark(60, 53, 0.42))
    t, _ = text(90, 66, "Cutword", 14, 600, TEXT)
    body.append(t)
    t, _ = text(600, 66, "interview_take3.mp4", 13, 400, MUTED, anchor="middle")
    body.append(t)
    body.append(f'<rect x="1068" y="50" width="78" height="26" rx="7" fill="{ACCENT}"/>')
    t, _ = text(1107, 67.5, "Export", 13, 600, ACCENT_INK, anchor="middle")
    body.append(t)

    # ---------------- video preview
    vx, vy, vw, vh = 60, 104, 560, 315
    defs.append(f'<clipPath id="vclip"><rect x="{vx}" y="{vy}" width="{vw}" height="{vh}" rx="10"/></clipPath>')
    defs.append('<linearGradient id="scene" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#23232A"/>'
                '<stop offset="1" stop-color="#0D0D10"/></linearGradient>')
    defs.append('<radialGradient id="key" cx="78%" cy="30%" r="55%"><stop offset="0" stop-color="#fff" stop-opacity=".10"/>'
                '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>')
    defs.append('<linearGradient id="person" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34343C"/>'
                '<stop offset="1" stop-color="#1C1C21"/></linearGradient>')
    breath = A.add([(0, "transform:translateY(0)"), (2.5, "transform:translateY(-2.5px)"), (5, "transform:translateY(0)"),
                    (7.5, "transform:translateY(-2.5px)"), (10, "transform:translateY(0)")],
                   ease="cubic-bezier(.45,0,.55,1)", loop_reset=False)
    scene = [f'<rect x="{vx}" y="{vy}" width="{vw}" height="{vh}" fill="url(#scene)"/>',
             f'<rect x="{vx}" y="{vy}" width="{vw}" height="{vh}" fill="url(#key)"/>',
             # shelf + lamp, very low contrast
             f'<rect x="96" y="176" width="120" height="4" rx="2" fill="#2A2A31"/>',
             f'<rect x="106" y="150" width="14" height="26" rx="2" fill="#26262C"/>',
             f'<rect x="124" y="142" width="10" height="34" rx="2" fill="#2C2C33"/>',
             f'<rect x="138" y="156" width="22" height="20" rx="2" fill="#232329"/>',
             f'<rect x="96" y="250" width="120" height="4" rx="2" fill="#26262C"/>',
             f'<circle cx="530" cy="150" r="34" fill="#fff" fill-opacity=".035"/>',
             # person
             f'<g class="{breath}"><circle cx="352" cy="222" r="48" fill="url(#person)"/>'
             f'<path d="M232,{vy+vh+6} C238,330 290,292 352,292 C414,292 466,330 472,{vy+vh+6} Z" fill="url(#person)"/></g>']
    body.append(f'<g clip-path="url(#vclip)">{"".join(scene)}</g>')
    body.append(f'<rect x="{vx+.5}" y="{vy+.5}" width="{vw-1}" height="{vh-1}" rx="10" stroke="{LINE}"/>')

    # ---------------- transcript panel
    px, py, pw, ph = 644, 104, 496, 315
    body.append(f'<rect x="{px+.5}" y="{py+.5}" width="{pw-1}" height="{ph-1}" rx="10" fill="{PANEL}" stroke="{LINE}"/>')
    t, _ = text(664, 134, "Transcript", 14, 600, TEXT)
    body.append(t)
    chip_x, chip_y, chip_w, chip_h = 1004, 116, 120, 27
    chip_flash = A.add([(0, "opacity:0"), (3.35, "opacity:0"), (3.45, "opacity:1"), (4.3, "opacity:1"), (4.8, "opacity:0")])
    body.append(f'<rect x="{chip_x}" y="{chip_y}" width="{chip_w}" height="{chip_h}" rx="7" fill="{PANEL2}" stroke="{LINE2}"/>')
    body.append(f'<rect class="{chip_flash}" x="{chip_x}" y="{chip_y}" width="{chip_w}" height="{chip_h}" rx="7" '
                f'fill="{ACCENT}" fill-opacity=".16" stroke="{ACCENT}"/>')
    t, _ = text(chip_x + chip_w / 2, chip_y + 18, "Remove fillers", 12.5, 600, TEXT2, anchor="middle")
    body.append(t)
    body.append(f'<path d="M{px+1},154.5H{px+pw-1}" stroke="{LINE}"/>')

    FS = 21
    X0 = 664
    lines = [
        [("Um,", "f"), ("the", "a"), ("hardest", "a"), ("part", "a"), ("of", "a"), ("editing", "a")],
        [("is,", "a"), ("uh,", "f"), ("finding", "b"), ("the", "b"), ("cuts.", "b"), ("1.4 s", "p")],
        [("Actually,", "r"), ("wait", "r"), ("—", "r"), ("let", "r"), ("me", "r"), ("redo", "r"), ("that.", "r")],
        [("Now", "c"), ("I", "c"), ("just", "c"), ("delete", "c"), ("the", "c"), ("words.", "c")],
    ]
    baselines = [198, 242, 286, 330]
    space = measure(" ", FS) * 1.05
    word_boxes = []  # (line, x, w, s, kind)
    for li, (ln, by) in enumerate(zip(lines, baselines)):
        x = X0
        for s, kind in ln:
            if kind == "p":
                w = measure(s, 12.5, "mono") + 22
            else:
                w = measure(s, FS)
            word_boxes.append((li, x, w, s, kind, by))
            x += w + space

    # selection over the retake line (line 2)
    r_words = [b for b in word_boxes if b[4] == "r"]
    sel_x0 = r_words[0][1] - 5
    sel_x1 = r_words[-1][1] + r_words[-1][2] + 5
    sel_w = sel_x1 - sel_x0
    sel = A.add([(0, "transform:scaleX(0);opacity:1"), (0.8, "transform:scaleX(0);opacity:1"),
                 (1.5, "transform:scaleX(1);opacity:1"), (1.9, "transform:scaleX(1);opacity:1"),
                 (2.3, "transform:scaleX(1);opacity:0")], origin="0 50%")
    body.append(f'<rect class="{sel}" x="{sel_x0:.1f}" y="{baselines[2]-21}" width="{sel_w:.1f}" height="30" rx="5" '
                f'fill="#3A3A44" fill-opacity=".9"/>')

    # timing of each word deletion
    strike_t = {"r": 1.75, "f": 3.5, "p": 3.62}
    # playback timing (kept words)
    kept = [b for b in word_boxes if b[4] in "abc"]

    # playback: kept segments on the timeline: a=312, b=156, c=190 (sum 658)
    seg_w = {"a": 312, "b": 156, "c": 190}
    seg_off = {"a": 0, "b": 312, "c": 468}
    T0, T1 = 5.0, 9.4
    KEPT_W = 658
    times = []
    for k in "abc":
        ws = [b for b in kept if b[4] == k]
        for i, b in enumerate(ws):
            frac = (seg_off[k] + (i + 0.15) * seg_w[k] / len(ws)) / KEPT_W
            times.append((b, T0 + frac * (T1 - T0)))
    # word highlight in transcript during playback
    for i, (b, t0) in enumerate(times):
        t1 = times[i + 1][1] if i + 1 < len(times) else T1
        li, x, w, s, kind, by = b
        cls = A.add([(0, "opacity:0"), (t0 - 0.02, "opacity:0"), (t0 + 0.04, "opacity:1"),
                     (t1 - 0.02, "opacity:1"), (t1 + 0.06, "opacity:0")])
        body.append(f'<rect class="{cls}" x="{x-4:.1f}" y="{by-20}" width="{w+8:.1f}" height="28" rx="5" '
                    f'fill="{ACCENT}" fill-opacity=".2"/>')

    for li, x, w, s, kind, by in word_boxes:
        if kind == "p":
            # silence token
            fade = A.add([(0, "opacity:1"), (strike_t["p"], "opacity:1"), (strike_t["p"] + .3, "opacity:.32")])
            st = A.add([(0, "transform:scaleX(0)"), (strike_t["p"], "transform:scaleX(0)"),
                        (strike_t["p"] + .3, "transform:scaleX(1)")], origin="0 50%")
            t, _ = text(x + 11, by - 2, s, 12.5, 400, MUTED, mono=True)
            body.append(f'<g class="{fade}"><rect x="{x:.1f}" y="{by-19}" width="{w:.1f}" height="24" rx="6" '
                        f'fill="{PANEL2}" stroke="{LINE2}" stroke-dasharray="3 3"/>{t}</g>')
            body.append(f'<rect class="{st}" x="{x-2:.1f}" y="{by-8.2:.1f}" width="{w+4:.1f}" height="2.6" rx="1.3" fill="{ACCENT}"/>')
            continue
        t, _ = text(x, by, s, FS, 400, TEXT if kind != "f" else TEXT2)
        if kind in "rf":
            st0 = strike_t[kind] + (0.035 * [b for b in word_boxes if b[4] == kind].index(
                next(b for b in word_boxes if b[1] == x and b[5] == by)) if kind == "r" else 0)
            fade = A.add([(0, "opacity:1"), (st0, "opacity:1"), (st0 + .3, "opacity:.32")])
            st = A.add([(0, "transform:scaleX(0)"), (st0, "transform:scaleX(0)"), (st0 + .28, "transform:scaleX(1)")],
                       origin="0 50%")
            under = ""
            if kind == "f":  # detected filler: dotted underline until removed
                under = (f'<path d="M{x:.1f},{by+5.5}H{x+w:.1f}" stroke="{MUTED}" stroke-width="1.6" '
                         f'stroke-dasharray="1.6 3.2" stroke-linecap="round"/>')
            body.append(f'<g class="{fade}">{t}{under}</g>')
            body.append(f'<rect class="{st}" x="{x-2:.1f}" y="{by-7.4:.1f}" width="{w+4:.1f}" height="2.6" rx="1.3" fill="{ACCENT}"/>')
        else:
            body.append(t)

    # keycap near the end of the selection
    kx = min(sel_x1 - 70, 1050)
    ky = baselines[2] + 16
    key = A.add([(0, "opacity:0;transform:translateY(6px) scale(.9)"), (1.5, "opacity:0;transform:translateY(6px) scale(.9)"),
                 (1.68, "opacity:1;transform:translateY(0) scale(1)"), (2.5, "opacity:1;transform:translateY(0) scale(1)"),
                 (2.8, "opacity:0;transform:translateY(0) scale(1)")])
    kt, kw = text(0, 0, "Delete", 12.5, 600, TEXT)
    kbw = kw + 40
    t, _ = text(kx + 28, ky + 18, "Delete", 12.5, 600, TEXT)
    body.append(f'<g class="{key}"><rect x="{kx}" y="{ky}" width="{kbw:.1f}" height="27" rx="6" fill="#202027" stroke="#3A3A43"/>'
                f'<rect x="{kx+.5}" y="{ky+25}" width="{kbw-1:.1f}" height="2" rx="1" fill="#000" fill-opacity=".5"/>'
                f'<path d="M{kx+11},{ky+13.5} l5,-5 h7 v10 h-7 z" stroke="{TEXT2}" stroke-width="1.4" stroke-linejoin="round"/>'
                f'{t}</g>')

    # status line (cross-fading)
    status = [("Select words, press Delete. The video follows.", 0, 1.8),
              ("Retake removed.", 1.95, 3.4),
              ("2 fillers and 1 pause removed.", 3.6, 4.95),
              ("Playing the edited cut.", 5.05, 9.5)]
    for s, a, b in status:
        fr = [(0, "opacity:0"), (a, "opacity:0"), (a + .2, "opacity:1"), (b, "opacity:1"), (b + .15, "opacity:0")]
        if a == 0:
            fr = [(0, "opacity:1"), (b, "opacity:1"), (b + .15, "opacity:0")]
        cls = A.add(fr)
        t, _ = text(664, 402, s, 13, 400, MUTED)
        body.append(f'<g class="{cls}">{t}</g>')

    # ---------------- timeline
    TX, TW = 60, 1080
    v_y, v_h = 496, 58
    a_y, a_h = 562, 64
    # ruler + header
    t, _ = text(60, 474, "Length", 12.5, 400, MUTED)
    body.append(t)
    lengths = [("2:14", 0, 2.75), ("1:42", 2.75, 4.45), ("1:22", 4.45, 9.8)]
    for s, a, b in lengths:
        if a == 0:
            fr = [(0, "opacity:1"), (b - .12, "opacity:1"), (b, "opacity:0")]
        else:
            fr = [(0, "opacity:0"), (a, "opacity:0"), (a + .12, "opacity:1"), (b - .12, "opacity:1"), (b, "opacity:0")]
        cls = A.add(fr)
        t, _ = text(108, 474, s, 13, 600, TEXT, mono=True)
        body.append(f'<g class="{cls}">{t}</g>')
    ticks = []
    for i in range(0, 41):
        x = TX + i * TW / 40
        h = 6 if i % 5 == 0 else 3
        ticks.append(f'<path d="M{x:.1f},{488-h}V488" stroke="{LINE2}"/>')
    body.append("".join(ticks))

    defs.append('<linearGradient id="clip" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#26262D"/>'
                '<stop offset="1" stop-color="#1B1B20"/></linearGradient>')

    def segment(key, x, w, kind):
        """Return svg for one timeline segment (video + audio)."""
        cid = f"sc_{key}"
        defs.append(f'<clipPath id="{cid}"><rect x="{x+1}" y="{v_y}" width="{w-2}" height="{v_h}" rx="6"/></clipPath>')
        frames = []
        cell = 52
        n = int(math.ceil(w / cell))
        for i in range(n):
            cx = x + i * cell
            frames.append(f'<path d="M{cx+cell:.1f},{v_y}V{v_y+v_h}" stroke="#121216" stroke-width="1.5"/>')
            frames.append(f'<circle cx="{cx+cell/2:.1f}" cy="{v_y+23}" r="7" fill="#33333B"/>'
                          f'<path d="M{cx+cell/2-15:.1f},{v_y+v_h} C{cx+cell/2-14:.1f},{v_y+38} {cx+cell/2-8:.1f},{v_y+33} '
                          f'{cx+cell/2:.1f},{v_y+33} C{cx+cell/2+8:.1f},{v_y+33} {cx+cell/2+14:.1f},{v_y+38} '
                          f'{cx+cell/2+15:.1f},{v_y+v_h} Z" fill="#30303717"/>' if kind != "p" else "")
        vid = (f'<rect x="{x+1}" y="{v_y}" width="{w-2}" height="{v_h}" rx="6" fill="url(#clip)"/>'
               f'<g clip-path="url(#{cid})">{"".join(frames)}</g>'
               f'<rect x="{x+1.5}" y="{v_y+.5}" width="{w-3}" height="{v_h-1}" rx="5.5" stroke="#34343C" stroke-opacity=".7"/>')
        amp = 1.6 if kind == "p" else (19 if kind in "rabc" else 15)
        aud = (f'<rect x="{x+1}" y="{a_y}" width="{w-2}" height="{a_h}" rx="6" fill="#141418" stroke="#26262C"/>'
               + waveform(x + 1, w - 2, a_y + a_h / 2, amp, seed=sum(map(ord, key)) % 13))
        return vid + aud

    order = [("um", 42, "f"), ("A", 312, "a"), ("uh", 38, "f"), ("B", 156, "b"), ("pause", 82, "p"),
             ("L3", 260, "r"), ("C", 190, "c")]
    del_t = {"L3": (1.75, 2.3, 2.9), "um": (3.5, 4.0, 4.6), "uh": (3.56, 4.0, 4.6), "pause": (3.62, 4.0, 4.6)}

    # nested: each deletable segment shifts everything after it
    def build_from(idx, x):
        if idx >= len(order):
            return ""
        key, w, kind = order[idx]
        seg = segment(key, x, w, kind)
        if key in del_t:
            mark, c0, c1 = del_t[key]
            ov = A.add([(0, "opacity:0"), (mark, "opacity:0"), (mark + .2, "opacity:1")])
            col = A.add([(0, "transform:scaleX(1)"), (c0, "transform:scaleX(1)"), (c1, "transform:scaleX(0)")],
                        origin="0 50%")
            shift = A.add([(0, "transform:translateX(0)"), (c0, "transform:translateX(0)"),
                           (c1, f"transform:translateX({-w}px)")])
            overlay = (f'<rect class="{ov}" x="{x+1}" y="{v_y-2}" width="{w-2}" height="{a_y+a_h-v_y+4}" rx="7" '
                       f'fill="url(#hatch)" stroke="{ACCENT}" stroke-width="1.5"/>')
            rest = build_from(idx + 1, x + w)
            return f'<g class="{col}">{seg}{overlay}</g><g class="{shift}">{rest}</g>'
        return seg + build_from(idx + 1, x + w)

    body.append(build_from(0, TX))

    # playhead
    ph = A.add([(0, "transform:translateX(0)"), (T0, "transform:translateX(0)"),
                (T1, f"transform:translateX({KEPT_W}px)"), (9.6, f"transform:translateX({KEPT_W}px)")],
               ease="linear")
    body.append(f'<g class="{ph}"><path d="M{TX},{482}V{a_y+a_h+8}" stroke="{ACCENT}" stroke-width="2"/>'
                f'<path d="M{TX-7},476 h14 v5 l-7,7 l-7,-7 z" fill="{ACCENT}"/></g>')

    # ---------------- captions over the video (bold pop preset)
    CF = 34
    cap_cx, cap_y = vx + vw / 2, 380
    pages = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11], [12, 13, 14]]
    cap_sp = measure(" ", CF, 900) * 1.1
    for pi, idxs in enumerate(pages):
        p_t0 = times[idxs[0]][1]
        p_t1 = times[pages[pi + 1][0]][1] if pi + 1 < len(pages) else T1 + .05
        words = [times[i][0][3].upper() for i in idxs]
        ws = [measure(wd, CF, 900) for wd in words]
        total = sum(ws) + cap_sp * (len(ws) - 1)
        x = cap_cx - total / 2
        page_cls = A.add([(0, "opacity:0;transform:scale(.82)"), (p_t0 - .01, "opacity:0;transform:scale(.82)"),
                          (p_t0 + .09, "opacity:1;transform:scale(1.05)"), (p_t0 + .18, "opacity:1;transform:scale(1)"),
                          (p_t1 - .02, "opacity:1;transform:scale(1)"), (p_t1, "opacity:0;transform:scale(1)")])
        parts = []
        for j, (wd, w) in enumerate(zip(words, ws)):
            i = idxs[j]
            t0 = times[i][1]
            t1 = times[i + 1][1] if i + 1 < len(times) else T1 + .05
            pop = A.add([(0, "transform:scale(1)"), (t0 - .01, "transform:scale(1)"),
                         (t0 + .08, "transform:scale(1.12)"), (t0 + .2, "transform:scale(1)")], origin="50% 60%")
            col = A.add([(0, "fill:#FFFFFF"), (t0 - .03, "fill:#FFFFFF"), (t0, f"fill:{ACCENT}"), (t1 - .02, f"fill:{ACCENT}"),
                         (t1 + .04, "fill:#FFFFFF")], ease="linear")
            t, _ = text(x, cap_y, wd, CF, 900, "#FFFFFF", cls=col,
                        extra=' stroke="#000" stroke-width="7" stroke-linejoin="round" paint-order="stroke"')
            parts.append(f'<g class="{pop}">{t}</g>')
            x += w + cap_sp
        body.append(f'<g class="{page_cls}">{"".join(parts)}</g>')

    # play indicator on the video
    play = A.add([(0, "opacity:0"), (T0 - .1, "opacity:0"), (T0 + .1, "opacity:1"), (T1, "opacity:1"), (T1 + .2, "opacity:0")])
    pause_i = A.add([(0, "opacity:1"), (T0 - .1, "opacity:1"), (T0 + .1, "opacity:0"), (T1, "opacity:0"), (T1 + .2, "opacity:1")])
    body.append(f'<g transform="translate(80,124)"><rect width="30" height="24" rx="6" fill="#000" fill-opacity=".45"/>'
                f'<g class="{play}"><path d="M11,6.5 L20,12 L11,17.5 Z" fill="#fff"/></g>'
                f'<g class="{pause_i}"><rect x="10" y="7" width="3.2" height="10" rx="1" fill="#fff"/>'
                f'<rect x="16.8" y="7" width="3.2" height="10" rx="1" fill="#fff"/></g></g>')

    # ---------------- cursor
    r_end = sel_x1 - 3
    cur = A.add([(0, "opacity:0;transform:translate(720px,350px)"), (0.35, "opacity:0;transform:translate(700px,330px)"),
                 (0.55, "opacity:1;transform:translate(690px,316px)"),
                 (0.85, f"opacity:1;transform:translate({sel_x0+4:.0f}px,{baselines[2]-8}px)"),
                 (1.5, f"opacity:1;transform:translate({r_end:.0f}px,{baselines[2]-8}px)"),
                 (2.6, f"opacity:1;transform:translate({r_end:.0f}px,{baselines[2]-8}px)"),
                 (3.25, f"opacity:1;transform:translate({chip_x+chip_w/2-6:.0f}px,{chip_y+10}px)"),
                 (3.35, f"opacity:1;transform:translate({chip_x+chip_w/2-6:.0f}px,{chip_y+12}px) scale(.88)"),
                 (3.5, f"opacity:1;transform:translate({chip_x+chip_w/2-6:.0f}px,{chip_y+10}px) scale(1)"),
                 (3.9, f"opacity:1;transform:translate({chip_x+chip_w/2+10:.0f}px,{chip_y+40}px)"),
                 (4.2, f"opacity:0;transform:translate({chip_x+chip_w/2+16:.0f}px,{chip_y+52}px)")], origin="0 0")
    body.append(cursor(cur))

    # ---------------- loop cover (dip the content, keep the chrome)
    cover = A.add([(0, "opacity:1"), (0.35, "opacity:0"), (9.55, "opacity:0"), (9.95, "opacity:1")], loop_reset=False)
    body.append(f'<rect class="{cover}" x="37" y="85" width="1126" height="578" rx="0" fill="{WIN}"/>')
    body.append(f'<path d="M37,640 V647 a16,16 0 0 0 16,16 H1147 a16,16 0 0 0 16,-16 V640" fill="none"/>')

    svg = svg_doc(W, H, f"<defs>{''.join(defs)}</defs>" + "".join(body), A.style(7.4),
                  title="Cutword: delete words in the transcript, the video cuts itself, captions animate",
                  desc="A transcript line is selected and deleted, fillers and a pause are removed in one click, "
                       "the timeline closes the gaps, then the edited cut plays with animated captions.")
    write(ASSETS / "hero.svg", svg)


# ---------------------------------------------------------------- feature cards
CW, CH = 520, 320


def card_frame(title, sub):
    t1, _ = text(32, 262, title, 19, 600, TEXT)
    t2, _ = text(32, 290, sub, 14, 400, MUTED)
    bg = (f'<rect x=".5" y=".5" width="{CW-1}" height="{CH-1}" rx="18" fill="#0C0C0F" stroke="{LINE}"/>')
    return bg, t1 + t2


def feat_cut():
    D = 5.0
    A = Anim(D, "c")
    bg, cap = card_frame("Delete a word, cut the video", "Strike text in the transcript. The video follows, frame-accurate.")
    body = [bg]
    FS = 22
    words = ["This", "part", "is", "really,", "really", "good."]
    sp = measure(" ", FS) * 1.05
    ws = [measure(w, FS) for w in words]
    total = sum(ws) + sp * (len(ws) - 1)
    x = (CW - total) / 2
    by = 84
    boxes = []
    for w, ww in zip(words, ws):
        boxes.append((x, ww, w))
        x += ww + sp
    # selection + strike on "really," (index 3)
    sx, sw_, s = boxes[3]
    sel = A.add([(0, "transform:scaleX(0);opacity:1"), (0.6, "transform:scaleX(0);opacity:1"),
                 (1.1, "transform:scaleX(1);opacity:1"), (1.5, "transform:scaleX(1);opacity:1"), (1.8, "transform:scaleX(1);opacity:0")],
                origin="0 50%")
    body.append(f'<rect class="{sel}" x="{sx-5:.1f}" y="{by-22}" width="{sw_+10:.1f}" height="31" rx="5" fill="#3A3A44"/>')
    for i, (x, ww, w) in enumerate(boxes):
        t, _ = text(x, by, w, FS, 400, TEXT)
        if i == 3:
            fade = A.add([(0, "opacity:1"), (1.35, "opacity:1"), (1.65, "opacity:.3")])
            st = A.add([(0, "transform:scaleX(0)"), (1.35, "transform:scaleX(0)"), (1.62, "transform:scaleX(1)")], origin="0 50%")
            body.append(f'<g class="{fade}">{t}</g><rect class="{st}" x="{x-2:.1f}" y="{by-7.8:.1f}" width="{ww+4:.1f}" height="2.6" rx="1.3" fill="{ACCENT}"/>')
        else:
            body.append(t)
    # mini timeline: map words proportionally
    TX, TW, ty, th = 40, 440, 128, 64
    seg_ws = [52, 60, 34, 88, 92, 114]
    scale = TW / sum(seg_ws)
    seg_ws = [w * scale for w in seg_ws]
    defs = [hatch_def("hatchc")]

    def seg(x, w, i):
        return (f'<rect x="{x+1:.1f}" y="{ty}" width="{w-2:.1f}" height="{th/2-3}" rx="5" fill="#222228" stroke="#30303A"/>'
                f'<rect x="{x+1:.1f}" y="{ty+th/2+1}" width="{w-2:.1f}" height="{th/2-1}" rx="5" fill="#141418" stroke="#26262C"/>'
                + waveform(x + 1, w - 2, ty + th * .75 + .5, 10, seed=i, bar=2, step=4))

    x = TX
    pre = ""
    for i in range(3):
        pre += seg(x, seg_ws[i], i)
        x += seg_ws[i]
    dx, dw = x, seg_ws[3]
    ov = A.add([(0, "opacity:0"), (1.35, "opacity:0"), (1.55, "opacity:1")])
    col = A.add([(0, "transform:scaleX(1)"), (1.9, "transform:scaleX(1)"), (2.5, "transform:scaleX(0)")], origin="0 50%")
    shift = A.add([(0, "transform:translateX(0)"), (1.9, "transform:translateX(0)"), (2.5, f"transform:translateX({-dw:.1f}px)")])
    rest = ""
    x2 = x + dw
    for i in range(4, 6):
        rest += seg(x2, seg_ws[i], i)
        x2 += seg_ws[i]
    body.append(pre)
    body.append(f'<g class="{col}">{seg(dx, dw, 3)}<rect class="{ov}" x="{dx+1:.1f}" y="{ty-2}" width="{dw-2:.1f}" '
                f'height="{th+4}" rx="6" fill="url(#hatchc)" stroke="{ACCENT}" stroke-width="1.5"/></g>')
    body.append(f'<g class="{shift}">{rest}</g>')
    # cut marker flash at the join
    flash = A.add([(0, "opacity:0"), (2.45, "opacity:0"), (2.55, "opacity:1"), (3.6, "opacity:1"), (3.9, "opacity:0")])
    body.append(f'<g class="{flash}"><path d="M{dx:.1f},{ty-10}V{ty+th+10}" stroke="{ACCENT}" stroke-width="2"/>'
                f'<circle cx="{dx:.1f}" cy="{ty-12}" r="3.5" fill="{ACCENT}"/></g>')
    body.append(cap)
    return svg_doc(CW, CH, f"<defs>{''.join(defs)}</defs>" + "".join(body), A.style(3.0),
                   title="Delete a word, cut the video")


def feat_clean():
    D = 6.0
    A = Anim(D, "k")
    bg, cap = card_frame("Ums and silences, one click", "Remove fillers, long pauses and repeated takes at once.")
    body = [bg]
    FS = 19
    lines = [[("So", 0), ("um,", 1), ("we", 0), ("tested", 0), ("it", 0), ("0.9 s", 2)],
             [("and,", 0), ("uh,", 1), ("like,", 1), ("it", 0), ("just", 0), ("worked.", 0)]]
    sp = measure(" ", FS) * 1.05
    bys = [70, 110]
    n_del = 0
    for li, ln in enumerate(lines):
        ws = []
        for s, k in ln:
            ws.append(measure(s, 12, "mono") + 20 if k == 2 else measure(s, FS))
        total = sum(ws) + sp * (len(ws) - 1)
        x = 40
        for (s, k), w in zip(ln, ws):
            by = bys[li]
            if k == 0:
                t, _ = text(x, by, s, FS, 400, TEXT)
                body.append(t)
            else:
                t0 = 1.5 + 0.12 * n_del
                n_del += 1
                fade = A.add([(0, "opacity:1"), (t0, "opacity:1"), (t0 + .3, "opacity:.3")])
                st = A.add([(0, "transform:scaleX(0)"), (t0, "transform:scaleX(0)"), (t0 + .26, "transform:scaleX(1)")],
                           origin="0 50%")
                if k == 1:
                    t, _ = text(x, by, s, FS, 400, TEXT2)
                    inner = t + (f'<path d="M{x:.1f},{by+5}H{x+w:.1f}" stroke="{MUTED}" stroke-width="1.5" '
                                 f'stroke-dasharray="1.5 3" stroke-linecap="round"/>')
                else:
                    t, _ = text(x + 10, by - 2, s, 12, 400, MUTED, mono=True)
                    inner = (f'<rect x="{x:.1f}" y="{by-17}" width="{w:.1f}" height="22" rx="6" fill="{PANEL2}" '
                             f'stroke="{LINE2}" stroke-dasharray="3 3"/>' + t)
                body.append(f'<g class="{fade}">{inner}</g>')
                body.append(f'<rect class="{st}" x="{x-2:.1f}" y="{by-(7 if k == 1 else 7.6):.1f}" width="{w+4:.1f}" '
                            f'height="2.4" rx="1.2" fill="{ACCENT}"/>')
            x += w + sp
    # button
    bx, by_, bw, bh = 40, 150, 168, 38
    press = A.add([(0, "transform:scale(1)"), (1.1, "transform:scale(1)"), (1.2, "transform:scale(.95)"),
                   (1.35, "transform:scale(1)")])
    glow = A.add([(0, "opacity:0"), (1.15, "opacity:0"), (1.25, "opacity:1"), (2.6, "opacity:1"), (3.1, "opacity:0")])
    t, _ = text(bx + bw / 2 + 9, by_ + 24.5, "Clean up", 14, 600, ACCENT_INK, anchor="middle")
    body.append(f'<g class="{press}"><rect x="{bx}" y="{by_}" width="{bw}" height="{bh}" rx="9" fill="{ACCENT}"/>'
                f'<rect class="{glow}" x="{bx-4}" y="{by_-4}" width="{bw+8}" height="{bh+8}" rx="12" stroke="{ACCENT}" stroke-opacity=".45" stroke-width="2"/>'
                f'<path d="M{bx+26},{by_+12} l1.8,4.6 4.6,1.8 -4.6,1.8 -1.8,4.6 -1.8,-4.6 -4.6,-1.8 4.6,-1.8z" fill="{ACCENT_INK}"/>'
                f'{t}</g>')
    # counters
    c1 = A.add([(0, "opacity:1"), (2.2, "opacity:1"), (2.4, "opacity:0")])
    c2 = A.add([(0, "opacity:0"), (2.3, "opacity:0"), (2.55, "opacity:1")])
    t1, _ = text(232, by_ + 24.5, "3 fillers · 1 pause found", 14, 400, MUTED)
    t2, _ = text(232, by_ + 24.5, "4 cuts made · 2.6 s saved", 14, 600, TEXT)
    body.append(f'<g class="{c1}">{t1}</g><g class="{c2}">{t2}</g>')
    body.append(cap)
    return svg_doc(CW, CH, "".join(body), A.style(3.4), title="Remove fillers and silences in one click")


def feat_captions():
    D = 7.2
    A = Anim(D, "p")
    bg, cap = card_frame("Animated captions", "Animated presets, live preview, burned into the export.")
    body = [bg]
    # 9:16 phone frame
    fx, fy, fw, fh = 180, 12, 160, 194
    body.append('<defs><linearGradient id="ps" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#26262D"/>'
                '<stop offset="1" stop-color="#0E0E11"/></linearGradient>'
                f'<clipPath id="pc"><rect x="{fx}" y="{fy}" width="{fw}" height="{fh}" rx="14"/></clipPath></defs>')
    body.append(f'<g clip-path="url(#pc)"><rect x="{fx}" y="{fy}" width="{fw}" height="{fh}" fill="url(#ps)"/>'
                f'<circle cx="{fx+fw/2}" cy="{fy+82}" r="26" fill="#30303A"/>'
                f'<path d="M{fx+20},{fy+fh} C{fx+22},{fy+130} {fx+44},{fy+114} {fx+fw/2},{fy+114} C{fx+fw-44},{fy+114} '
                f'{fx+fw-22},{fy+130} {fx+fw-20},{fy+fh} Z" fill="#2B2B33"/></g>')
    body.append(f'<rect x="{fx+.5}" y="{fy+.5}" width="{fw-1}" height="{fh-1}" rx="14" stroke="{LINE2}"/>')
    styles = [("Word pop", 0.0), ("Karaoke", 2.4), ("Neon", 4.8)]
    words = ["DELETE", "THE", "UMS"]
    cy = fy + 150
    for si, (name, s0) in enumerate(styles):
        s1 = s0 + 2.4
        grp = A.add([(0, "opacity:0"), (max(s0 - .01, 0), "opacity:0"), (s0, "opacity:1"), (s1 - .15, "opacity:1"),
                     (s1, "opacity:0")] if s0 > 0 else
                    [(0, "opacity:1"), (s1 - .15, "opacity:1"), (s1, "opacity:0")], ease="linear")
        lab_t, _ = text(CW / 2, 226, name, 13, 600, TEXT2, anchor="middle")
        parts = []
        if name == "Word pop":
            FSz = 14
            ws = [measure(w, FSz, 900) for w in words]
            sp = measure(" ", FSz, 900)
            x = fx + fw / 2 - (sum(ws) + sp * 2) / 2
            for i, (w, ww) in enumerate(zip(words, ws)):
                t0 = s0 + .25 + i * .5
                pop = A.add([(0, "opacity:0;transform:scale(.5)"), (t0, "opacity:0;transform:scale(.5)"),
                             (t0 + .1, "opacity:1;transform:scale(1.18)"), (t0 + .2, "opacity:1;transform:scale(1)")],
                            origin="50% 60%")
                colr = A.add([(0, "fill:#fff"), (t0 - .02, "fill:#fff"), (t0, f"fill:{ACCENT}"), (t0 + .48, f"fill:{ACCENT}"), (t0 + .52, "fill:#fff")],
                             ease="linear")
                t, _ = text(x, cy, w, FSz, 900, "#fff", cls=colr,
                            extra=' stroke="#000" stroke-width="4" stroke-linejoin="round" paint-order="stroke"')
                parts.append(f'<g class="{pop}">{t}</g>')
                x += ww + sp
        elif name == "Karaoke":
            FSz = 14
            line = "delete the ums"
            w = measure(line, FSz, 700)
            x = fx + fw / 2 - w / 2
            t_base, _ = text(x, cy, line, FSz, 700, "#ffffff")
            t_hi, _ = text(x, cy, line, FSz, 700, ACCENT)
            cid = f"kc{si}"
            wipe = A.add([(0, "transform:scaleX(0)"), (s0 + .2, "transform:scaleX(0)"), (s1 - .4, "transform:scaleX(1)")],
                         origin="0 50%", ease="linear")
            parts.append(f'<rect x="{x-8:.1f}" y="{cy-17}" width="{w+16:.1f}" height="24" rx="6" fill="#000" fill-opacity=".55"/>'
                         f'{t_base}<clipPath id="{cid}"><rect class="{wipe}" x="{x:.1f}" y="{cy-18}" width="{w:.1f}" height="26"/></clipPath>'
                         f'<g clip-path="url(#{cid})">{t_hi}</g>')
        else:
            FSz = 14
            line = "DELETE THE UMS"
            w = measure(line, FSz, 700)
            x = fx + fw / 2 - w / 2
            flick = A.add([(0, "opacity:0"), (s0 + .15, "opacity:0"), (s0 + .25, "opacity:1"), (s0 + .3, "opacity:.4"),
                           (s0 + .38, "opacity:1")], ease="linear")
            t_glow, _ = text(x, cy, line, FSz, 700, "none",
                             extra=f' stroke="{ACCENT}" stroke-width="5" stroke-opacity=".35" stroke-linejoin="round"')
            t_core, _ = text(x, cy, line, FSz, 700, "#FFE9E3",
                             extra=f' stroke="{ACCENT}" stroke-width="1.2" paint-order="stroke"')
            parts.append(f'<g class="{flick}">{t_glow}{t_core}</g>')
        body.append(f'<g class="{grp}">{"".join(parts)}{lab_t}</g>')
    # preset dots
    for i in range(3):
        on = A.add([(0, "opacity:1" if i == 0 else "opacity:.25"),
                    (i * 2.4 - .01 if i else 0, "opacity:1" if i == 0 else "opacity:.25"),
                    (i * 2.4, "opacity:1"), (i * 2.4 + 2.39, "opacity:1"), (i * 2.4 + 2.4, "opacity:.25")], ease="linear")
        body.append(f'<rect class="{on}" x="{CW/2-28+i*20}" y="{CH-86}" width="16" height="3" rx="1.5" fill="{TEXT}"/>')
    body.append(cap)
    return svg_doc(CW, CH, "".join(body), A.style(0.9), title="Animated caption presets")


def feat_offline():
    D = 6.0
    A = Anim(D, "o")
    bg, cap = card_frame("Offline, private, GPU-fast", "whisper.cpp and FFmpeg run on your machine. No account.")
    body = [bg]
    rows = [("Transcribing on GPU", "whisper.cpp", 0.3, 2.6), ("Exporting MP4", "FFmpeg · NVENC", 2.7, 4.6)]
    y = 40
    for name, tool, t0, t1 in rows:
        t, _ = text(40, y + 14, name, 15, 600, TEXT)
        t2, _ = text(480, y + 14, tool, 13, 400, MUTED, anchor="end", mono=True)
        bar = A.add([(0, "transform:scaleX(0)"), (t0, "transform:scaleX(0)"), (t1, "transform:scaleX(1)")],
                    origin="0 50%", ease="cubic-bezier(.4,.1,.3,1)")
        body.append(t + t2 + f'<rect x="40" y="{y+28}" width="440" height="6" rx="3" fill="{PANEL2}"/>'
                    f'<rect class="{bar}" x="40" y="{y+28}" width="440" height="6" rx="3" fill="{ACCENT}"/>')
        y += 62
    # network row: static facts
    t, _ = text(40, y + 14, "Uploaded", 15, 600, TEXT)
    t2, _ = text(480, y + 14, "0 bytes", 13, 400, TEXT2, anchor="end", mono=True)
    body.append(t + t2)
    body.append(f'<path d="M40,{y+30}H480" stroke="{LINE}"/>')
    # small offline glyph next to "Uploaded"
    gx = 40 + measure("Uploaded", 15, 600) + 12
    body.append(f'<g transform="translate({gx:.1f},{y+1})" stroke="{MUTED}" stroke-width="1.6" stroke-linecap="round" fill="none">'
                f'<path d="M1,6 a12,12 0 0 1 16,0"/><path d="M4,9.5 a7,7 0 0 1 10,0"/><circle cx="9" cy="13" r="1" fill="{MUTED}"/>'
                f'<path d="M2,1 L16,15" stroke="{ACCENT}"/></g>')
    body.append(cap)
    return svg_doc(CW, CH, "".join(body), A.style(5.0), title="Offline, private and GPU accelerated")


# ---------------------------------------------------------------- download buttons
def button(label, sub, primary, icon):
    h = 52
    tw = measure(label, 16, 600)
    sw_ = measure(sub, 11.5, 400)
    w = int(56 + max(tw, sw_) + 24)
    fill = ACCENT if primary else "#111114"
    ink = ACCENT_INK if primary else TEXT
    ink2 = "#4A1508" if primary else MUTED
    stroke = "" if primary else f' stroke="{LINE2}"'
    t1, _ = text(56, 24, label, 16, 600, ink)
    t2, _ = text(56, 40, sub, 11.5, 400, ink2)
    ic = icon.replace("INK", ink)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img" fill="none">'
            f'<title>{esc(label)} {esc(sub)}</title><style>text{{font-family:{SANS};}}</style>'
            f'<rect x=".5" y=".5" width="{w-1}" height="{h-1}" rx="11" fill="{fill}"{stroke}/>{ic}{t1}{t2}</svg>\n')


DL_ICON = ('<g transform="translate(20,14)" stroke="INK" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'
           '<path d="M12,2 V16 M6,10.5 L12,16.5 L18,10.5 M3,22 H21"/></g>')
LAPTOP_ICON = ('<g transform="translate(18,16)" stroke="INK" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
               '<rect x="4" y="1" width="20" height="14" rx="2"/><path d="M1,20 H27"/></g>')


# ---------------------------------------------------------------- caption preset placeholders
def caption_placeholder(name, style):
    """Stand-in frame for one captions-engine preset (colours from src/captions/presets.ts)."""
    W, H = 640, 360
    defs = ('<defs><linearGradient id="s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#25252C"/>'
            '<stop offset="1" stop-color="#0C0C0F"/></linearGradient>'
            '<radialGradient id="k" cx="75%" cy="25%" r="60%"><stop offset="0" stop-color="#fff" stop-opacity=".09"/>'
            '<stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>')
    scene = (f'<rect width="{W}" height="{H}" fill="url(#s)"/><rect width="{W}" height="{H}" fill="url(#k)"/>'
             f'<circle cx="320" cy="150" r="56" fill="#30303A"/>'
             f'<path d="M190,{H} C196,260 254,222 320,222 C386,222 444,260 450,{H} Z" fill="#2A2A32"/>')
    words = ["one", "click", "clean"]
    active = 1
    upper = style in ("pop", "bold", "neon", "box")
    if upper:
        words = [w.upper() for w in words]
    size = {"pop": 42, "karaoke": 34, "bold": 50, "minimal": 24, "neon": 40, "box": 40, "clean": 32}[style]
    weight = {"minimal": 600, "clean": 600, "karaoke": 700, "neon": 700}.get(style, 900)
    y = 300 if style != "minimal" else 306
    sp = measure(" ", size, weight) * (1.25 if style == "box" else 1.0)
    ws = [measure(w, size, weight) for w in words]
    total = sum(ws) + sp * (len(ws) - 1)
    x = W / 2 - total / 2
    cap = ""
    if style == "minimal":
        cap += (f'<rect x="{x-14:.1f}" y="{y-28}" width="{total+28:.1f}" height="40" rx="9" fill="#0B0B10" fill-opacity=".62"/>')
    outline = ' stroke="#000" stroke-width="{w}" stroke-linejoin="round" paint-order="stroke"'
    for i, (wd, ww) in enumerate(zip(words, ws)):
        on = i == active
        spoken = i <= active
        if style == "pop":
            yy = y - (6 if on else 0)
            t, _ = text(x, yy, wd, size + (4 if on else 0) if False else size, weight, "#3DF56F" if on else "#FFFFFF",
                        extra=outline.format(w=9))
            cap += t
        elif style == "karaoke":
            t, _ = text(x, y, wd, size, weight, "#FFD60A" if spoken else "#FFFFFF", extra=outline.format(w=6))
            cap += t
        elif style == "bold":
            sh, _ = text(x + 5, y + 5, wd, size, weight, "#000")
            t, _ = text(x, y, wd, size, weight, "#FFE500" if on else "#FFFFFF", extra=outline.format(w=10))
            cap += sh + t
        elif style == "minimal":
            t, _ = text(x, y, wd, size, weight, "#FFFFFF", extra='' if spoken else ' fill-opacity=".5"')
            cap += t
        elif style == "neon":
            glow = "#FF2BD6" if on else "#00E5FF"
            g1, _ = text(x, y, wd, size, weight, "none",
                         extra=f' stroke="{glow}" stroke-width="10" stroke-opacity=".25" stroke-linejoin="round"')
            g2, _ = text(x, y, wd, size, weight, "none",
                         extra=f' stroke="{glow}" stroke-width="4" stroke-opacity=".7" stroke-linejoin="round"')
            c, _ = text(x, y, wd, size, weight, "#FFF2FD" if on else "#E9FDFF")
            cap += g1 + g2 + c
        elif style == "box":
            if on:
                cap += f'<rect x="{x-8:.1f}" y="{y-size*.8:.1f}" width="{ww+16:.1f}" height="{size*1.02:.1f}" rx="{size*.2:.1f}" fill="#7C3AED"/>'
            t, _ = text(x, y, wd, size, weight, "#FFFFFF", extra='' if on else outline.format(w=8))
            cap += t
        elif style == "clean":
            sh, _ = text(x + 1.5, y + 2.5, wd, size, weight, "#000", extra=' fill-opacity=".45"')
            t, _ = text(x, y, wd, size, weight, "#FFE27A" if on else "#FFFFFF")
            cap += sh + t
        x += ww + sp
    lab, _ = text(24, 40, name, 15, 600, TEXT2)
    tag, _ = text(W - 24, 40, "placeholder", 12, 400, DIM, anchor="end", mono=True)
    return svg_doc(W, H, defs + scene + cap + lab + tag, title=f"{name} caption preset (placeholder)")


# ids and names follow src/captions/presets.ts
CAPTION_PRESETS = [("pop", "Pop", "pop"), ("karaoke", "Karaoke", "karaoke"), ("bold", "Bold Impact", "bold"),
                   ("minimal", "Minimal", "minimal"), ("neon", "Neon", "neon"), ("box", "Box Highlight", "box"),
                   ("clean", "Clean", "clean")]


def main():
    write(ASSETS / "logo-mark.svg", mark_svg())
    write(ASSETS / "logo.svg", logo_svg("auto"))
    write(ASSETS / "logo-dark.svg", logo_svg("dark"))
    write(ASSETS / "logo-light.svg", logo_svg("light"))
    build_hero()
    write(ASSETS / "features" / "cut.svg", feat_cut())
    write(ASSETS / "features" / "cleanup.svg", feat_clean())
    write(ASSETS / "features" / "captions.svg", feat_captions())
    write(ASSETS / "features" / "offline.svg", feat_offline())
    write(ASSETS / "download-windows.svg", button("Download for Windows", "Free · GitHub Releases", True, DL_ICON))
    write(ASSETS / "download-macos.svg", button("Download for macOS", "Free · GitHub Releases", False, DL_ICON))
    for slug, name, style in CAPTION_PRESETS:
        write(ASSETS / "_build" / "captions" / f"{slug}.svg", caption_placeholder(name, style), mirror=False)
    print("ok")


if __name__ == "__main__":
    main()
