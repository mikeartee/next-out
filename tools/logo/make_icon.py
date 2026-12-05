# Square app icon: stacked NEXT / OUT with speed lines, on navy. Safe zone kept for maskable icons.
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

font = TTFont(sys.argv[1]); gs = font.getGlyphSet(); cmap = font.getBestCmap()
upm = font['head'].unitsPerEm; hmtx = font['hmtx']

def text_path(text, size, tracking=0):
    s = size / upm; x = 0; pen = SVGPathPen(gs); bp = BoundsPen(gs)
    for ch in text:
        g = cmap[ord(ch)]; t = (s, 0, 0, -s, x, 0)
        gs[g].draw(TransformPen(pen, t)); gs[g].draw(TransformPen(bp, t))
        x += hmtx[g][0] * s + tracking
    return pen.getCommands(), bp.bounds

NAVY, YEL, BLUE, WHITE = '#0a3a66', '#f5b400', '#0e6fbf', '#ffffff'
S = 512
d1, b1 = text_path('NEXT', 122, -2)
d2, b2 = text_path('OUT', 122, -2)
w1, h1 = b1[2] - b1[0], b1[3] - b1[1]
w2 = b2[2] - b2[0]
gap = 22
block_h = h1 * 2 + gap
top = (S - block_h) / 2
x1 = (S - w1) / 2 - b1[0] + 30          # nudge right to leave room for streaks
x2 = (S - w2) / 2 - b2[0] + 52          # second line further right: reads as forward motion
y1 = top - b1[1]; y2 = top + h1 + gap - b2[1]

def word(d, x, y):
    return (f'<g transform="translate({x+8:.1f} {y+8:.1f})"><path d="{d}" fill="#041d36" stroke="#041d36" stroke-width="16" stroke-linejoin="round"/></g>'
            f'<g transform="translate({x:.1f} {y:.1f})"><path d="{d}" fill="{YEL}" stroke="{WHITE}" stroke-width="16" stroke-linejoin="round" paint-order="stroke"/></g>')

streaks = []
for (yy, x0, x1e, th, col) in [
    (top + h1 * 0.28, 44, x1 + b1[0] - 4, 13, YEL), (top + h1 * 0.66, 70, x1 + b1[0] - 4, 8, BLUE),
    (top + h1 + gap + h1 * 0.28, 56, x2 + b2[0] - 4, 13, YEL), (top + h1 + gap + h1 * 0.66, 86, x2 + b2[0] - 4, 8, BLUE)]:
    streaks.append(f'<path d="M{x0} {yy:.1f} L{x1e:.1f} {yy-th/2:.1f} L{x1e:.1f} {yy+th/2:.1f} Z" fill="{col}"/>')

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {S} {S}" role="img" aria-label="NEXT OUT">
  <rect width="{S}" height="{S}" fill="{NAVY}"/>
  <g transform="translate(256 256) scale(0.74) translate(-273.5 -261)">
  <g transform="translate(256 256) skewX(-12) translate(-256 -256)">
    {''.join(streaks)}
    {word(d1, x1, y1)}
    {word(d2, x2, y2)}
  </g>
  </g>
</svg>
'''
open(sys.argv[2], 'w').write(svg)
