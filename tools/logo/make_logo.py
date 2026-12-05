# Builds the NEXT OUT logo as SVG: text converted to outlines from Archivo Black.
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.boundsPen import BoundsPen

font = TTFont(sys.argv[1])
gs = font.getGlyphSet(); cmap = font.getBestCmap(); upm = font['head'].unitsPerEm
hmtx = font['hmtx']

def text_path(text, size, tracking=0):
    s = size / upm; x = 0; pen = SVGPathPen(gs); bp = BoundsPen(gs)
    for ch in text:
        if ch == ' ':
            x += hmtx[cmap[32]][0] * s * 0.95; continue
        g = cmap[ord(ch)]
        t = (s, 0, 0, -s, x, 0)
        gs[g].draw(TransformPen(pen, t)); gs[g].draw(TransformPen(bp, t))
        x += hmtx[g][0] * s + tracking
    return pen.getCommands(), bp.bounds

d, (x0, y0, x1, y1) = text_path('NEXT OUT', 100, tracking=-2)
w, h = x1 - x0, y1 - y0

NAVY, YEL, BLUE, WHITE = '#0a3a66', '#f5b400', '#0e6fbf', '#ffffff'
pad_l, pad = 150, 22          # room on the left for speed lines
skew = -14
W = pad_l + w + pad * 2 + 30
H = h + pad * 2 + 22
tx, ty = pad_l - x0 + pad, pad - y0 + 4

# Speed lines: tapered streaks that run right into the N, inside the same slant
lines = []
rows = [(0.16, 0.50, YEL, 15), (0.32, 0.80, BLUE, 10), (0.48, 1.00, YEL, 18), (0.64, 0.75, BLUE, 10), (0.80, 0.45, YEL, 15)]
x_end = pad_l + pad - 14                     # just inside the N's outline
for fy, frac, col, th in rows:
    y = ty + y0 + fy * h
    xs = x_end - (pad_l - 4) * frac
    lines.append(f'<path d="M{xs:.1f} {y:.1f} L{x_end:.1f} {y - th/2:.1f} L{x_end:.1f} {y + th/2:.1f} Z" fill="{col}" stroke="{NAVY}" stroke-width="2.5" stroke-linejoin="round"/>')

def logo_group():
    t = f'translate({tx:.1f} {ty:.1f})'
    return f'''<g transform="skewX({skew}) translate({pad*1.6:.1f} 0)">
    <g transform="translate({tx + 7:.1f} {ty + 7:.1f})"><path d="{d}" fill="{WHITE}" stroke="{WHITE}" stroke-width="30" stroke-linejoin="round"/></g>
    <g transform="{t}"><path d="{d}" fill="{WHITE}" stroke="{WHITE}" stroke-width="30" stroke-linejoin="round"/></g>
    <g>{''.join(lines)}</g>
      <g transform="translate({tx + 7:.1f} {ty + 7:.1f})"><path d="{d}" fill="{NAVY}" stroke="{NAVY}" stroke-width="16" stroke-linejoin="round"/></g>
    <g transform="{t}"><path d="{d}" fill="{YEL}" stroke="{NAVY}" stroke-width="16" stroke-linejoin="round" paint-order="stroke"/>
      <path d="{d}" fill="none" stroke="{WHITE}" stroke-width="3" stroke-linejoin="round" opacity=".9" transform="translate(-1.5 -1.5)" clip-path="url(#c)"/></g>
  </g>'''

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W:.0f} {H:.0f}" role="img" aria-label="NEXT OUT">
  <title>NEXT OUT</title>
  <defs><clipPath id="c"><path d="{d}"/></clipPath></defs>
  {logo_group()}
</svg>
'''
open(sys.argv[2], 'w').write(svg)
print(f'{W:.0f}x{H:.0f}')
