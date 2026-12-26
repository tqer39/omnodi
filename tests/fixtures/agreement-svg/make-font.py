# /// script
# requires-python = ">=3.12"
# dependencies = ["fonttools==4.62.1"]
# ///
"""SVG の書き出しの比較にだけ使う、幅を決め打ちした字体 fixed.woff を作る。

字面はどれも同じ四角で、半角は 0.5 字、ほかは 1 字の幅にする。字体の配布元や版に左右されず、
どの環境でも文字の幅と高さが同じになる。作り直すときは次を実行する。

    uv run tests/fixtures/agreement-svg/make-font.py
"""

from pathlib import Path

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

HALF = [(0x20, 0x7E), (0xA0, 0xFF)]
FULL = [(0x2010, 0x2BFF), (0x3000, 0x30FF), (0x4E00, 0x9FFF), (0xFF01, 0xFFEF)]


def box(width: int):
    pen = TTGlyphPen(None)
    pen.moveTo((50, 0))
    pen.lineTo((50, 700))
    pen.lineTo((width - 50, 700))
    pen.lineTo((width - 50, 0))
    pen.closePath()
    return pen.glyph()


half = [c for a, b in HALF for c in range(a, b + 1)]
full = [c for a, b in FULL for c in range(a, b + 1)]
order = [".notdef", *(f"u{c:04X}" for c in half + full)]
# 幅の表は、最後と同じ幅の字を省ける。半角を先に並べて小さくする。
glyphs = {name: TTGlyphPen(None).glyph() for name in order}
for c in half:
    if c not in (0x20, 0xA0):
        glyphs[f"u{c:04X}"] = box(500)
metrics = {".notdef": (1000, 0), **{f"u{c:04X}": (500, 50) for c in half}}
metrics |= {f"u{c:04X}": (1000, 50) for c in full}

font = FontBuilder(1000, isTTF=True)
# 日時を固定し、作り直しても同じバイト列にする。
font.font["head"].created = font.font["head"].modified = 3_849_984_000
font.font.recalcTimestamp = False
font.setupGlyphOrder(order)
font.setupCharacterMap({c: f"u{c:04X}" for c in half + full})
font.setupGlyf(glyphs)
font.setupHorizontalMetrics(metrics)
font.setupHorizontalHeader(ascent=880, descent=-120)
font.setupNameTable({"familyName": "Omnodi Test Fixed", "styleName": "Regular"})
font.setupOS2(sTypoAscender=880, sTypoDescender=-120, sTypoLineGap=0, usWinAscent=880, usWinDescent=120)
font.setupPost(keepGlyphNames=False)
# WOFF2 は縮みすぎて、Chromium が不正な字体とみなす。
font.font.flavor = "woff"
font.save(Path(__file__).with_name("fixed.woff"))
