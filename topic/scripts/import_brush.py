#!/usr/bin/env python3
"""The brush characters behind the rows of the eight great cuisines, as outlines from the font Ma Shan Zheng.

Reads research/downloads/ma-shan-zheng/MaShanZheng-Regular.ttf and writes topic/data/brush.json: for each
character the `d` of an SVG path, in a square of 1000 units a side with y downwards, as a browser would
set the character in a line as high as the font's size. The font holds no 魯, 粵, 揚 or 閩, so the
characters are the Simplified ones in every language of the page.
"""
import os
import struct
import sys

sys.path[:0] = [os.path.join(os.path.dirname(os.path.abspath(__file__)), one) for one in ("", "../../core/scripts")]
from common import DOWNLOADS_DIR, TOPIC_DATA, write_json  # noqa: E402

FONT = os.path.join(DOWNLOADS_DIR, "ma-shan-zheng", "MaShanZheng-Regular.ttf")
CHARACTERS = "鲁川粤淮扬闽浙湘徽"
# The middle of the ink of these characters is a little below that of the square; they are moved up by this.
RAISE = 27


class Font:
    def __init__(self, path):
        with open(path, "rb") as f:
            self.data = f.read()
        self.tables = {}
        for i in range(self.u16(4)):
            tag, _, offset, _ = struct.unpack(">4sIII", self.data[12 + 16 * i:28 + 16 * i])
            self.tables[tag.decode("ascii")] = offset
        self.units = self.u16(self.tables["head"] + 18)
        self.long_offsets = self.i16(self.tables["head"] + 50)
        self.ascent = self.i16(self.tables["hhea"] + 4)
        self.descent = -self.i16(self.tables["hhea"] + 6)
        self.glyphs = self.read_cmap()

    def u16(self, at):
        return struct.unpack_from(">H", self.data, at)[0]

    def i16(self, at):
        return struct.unpack_from(">h", self.data, at)[0]

    def u32(self, at):
        return struct.unpack_from(">I", self.data, at)[0]

    def read_cmap(self):
        """The glyph of each character, from the first table of format 4 (the basic plane)."""
        base = self.tables["cmap"]
        for i in range(self.u16(base + 2)):
            at = base + self.u32(base + 8 + 8 * i)
            if self.u16(at) != 4:
                continue
            count, found = self.u16(at + 6) // 2, {}
            ends, starts = at + 14, at + 16 + 2 * count
            deltas, ranges = starts + 2 * count, starts + 4 * count
            for k in range(count):
                offset = self.u16(ranges + 2 * k)
                for code in range(self.u16(starts + 2 * k), self.u16(ends + 2 * k) + 1):
                    if code == 0xFFFF:
                        continue
                    glyph = self.u16(ranges + 2 * k + offset + 2 * (code - self.u16(starts + 2 * k))) if offset else code
                    if glyph:
                        found[code] = (glyph + self.u16(deltas + 2 * k)) & 0xFFFF
            return found
        raise SystemExit("no character table of format 4 in the font")

    def contours(self, glyph):
        """The contours of a glyph: lists of (x, y, on the curve)."""
        loca = self.tables["loca"]
        start, end = ((self.u32(loca + 4 * glyph), self.u32(loca + 4 * glyph + 4)) if self.long_offsets
                      else (2 * self.u16(loca + 2 * glyph), 2 * self.u16(loca + 2 * glyph + 2)))
        if start == end:
            return []
        at = self.tables["glyf"] + start
        count = self.i16(at)
        if count < 0:
            raise SystemExit("glyph %d is made of others, which this script does not read" % glyph)
        ends = [self.u16(at + 10 + 2 * i) for i in range(count)]
        pos = at + 10 + 2 * count
        pos += 2 + self.u16(pos)
        flags = []
        while len(flags) <= ends[-1]:
            flag = self.data[pos]
            pos += 1
            times = 1
            if flag & 8:
                times += self.data[pos]
                pos += 1
            flags += [flag] * times
        axes = []
        for short, same in ((2, 16), (4, 32)):
            value, values = 0, []
            for flag in flags:
                if flag & short:
                    value += self.data[pos] if flag & same else -self.data[pos]
                    pos += 1
                elif not flag & same:
                    value += self.i16(pos)
                    pos += 2
                values.append(value)
            axes.append(values)
        points = [(x, y, bool(flag & 1)) for x, y, flag in zip(axes[0], axes[1], flags)]
        return [points[a:b + 1] for a, b in zip([0] + [e + 1 for e in ends], ends)]


def path(font, character):
    glyph = font.glyphs.get(ord(character))
    if glyph is None:
        raise SystemExit("the font has no %s" % character)
    # The line's height is the size of the font; what the ascent and descent leave over is shared above and below.
    top = font.ascent + (font.units - font.ascent - font.descent) / 2

    def put(x, y):
        return "%d %d" % (round(x * 1000 / font.units), round((top - y) * 1000 / font.units) - RAISE)

    parts = []
    for points in font.contours(glyph):
        # Two points off the curve in a row have one on it halfway between them.
        full = []
        for i, point in enumerate(points):
            full.append(point)
            after = points[(i + 1) % len(points)]
            if not point[2] and not after[2]:
                full.append(((point[0] + after[0]) / 2, (point[1] + after[1]) / 2, True))
        first = next(i for i, point in enumerate(full) if point[2])
        full = full[first:] + full[:first + 1]
        d, i = "M" + put(*full[0][:2]), 1
        while i < len(full):
            if full[i][2]:
                d += "L" + put(*full[i][:2])
                i += 1
            else:
                d += "Q" + put(*full[i][:2]) + " " + put(*full[i + 1][:2])
                i += 2
        parts.append(d + "Z")
    return "".join(parts)


def main():
    font = Font(FONT)
    write_json(os.path.join(TOPIC_DATA, "brush.json"), {
        "note": "Brush characters drawn from the font Ma Shan Zheng (https://github.com/googlefonts/mashanzheng), which is under "
                "the SIL Open Font License 1.1 (https://openfontlicense.org/open-font-license-official-text/). Each is the d of "
                "an SVG path in a square of 1000 units. Written by topic/scripts/import_brush.py; do not edit.",
        "characters": {character: path(font, character) for character in CHARACTERS},
    })


if __name__ == "__main__":
    main()
