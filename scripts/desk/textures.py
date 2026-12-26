"""Surface textures for the hero's desk, all generated here (no third-party assets).
   python scripts/desk/textures.py   ->  public/hero/*.webp
   oak: one unique sheet for the desk top (X = along the grain). felt / plaster / grain: seamless tiles."""
import os
import numpy as np
from PIL import Image
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'hero'); os.makedirs(OUT, exist_ok=True)
rs = np.random.default_rng(5)

def noise(h, w, cy, cx, wrap=False):
    """smooth value noise with cy x cx cells"""
    g = rs.random((cy, cx)).astype(np.float32)
    pad = 3
    g = np.pad(g, pad, mode='wrap' if wrap else 'reflect') if min(cy, cx) > pad else np.pad(g, pad, mode='wrap')
    sy, sx = h / cy, w / cx
    im = Image.fromarray(g).resize((int(round(g.shape[1] * sx)), int(round(g.shape[0] * sy))), Image.BICUBIC)
    a = np.asarray(im); oy, ox = int(round(pad * sy)), int(round(pad * sx))
    return a[oy:oy + h, ox:ox + w]
def fbm(h, w, cy, cx, octs=4, wrap=False):
    s = np.zeros((h, w), np.float32); amp, tot = 1, 0
    for o in range(octs):
        s += amp * noise(h, w, min(h, cy * 2 ** o), min(w, cx * 2 ** o), wrap); tot += amp; amp *= .5
    return s / tot
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def normal(height, k, wrap=True):
    f = (lambda a, s, ax: np.roll(a, s, ax))
    dx = (f(height, -1, 1) - f(height, 1, 1)) * k; dy = (f(height, -1, 0) - f(height, 1, 0)) * k
    if not wrap: dx[:, [0, -1]] = 0; dy[[0, -1], :] = 0
    n = np.dstack([-dx, dy, np.ones_like(dx)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * .5 + .5
def save(name, a, q=88):
    a = np.clip(a, 0, 1); Image.fromarray((a * 255 + .5).astype(np.uint8)).save(os.path.join(OUT, name + '.webp'), quality=q, method=6)

# ------------------------------------------------------------------ oak, 188 x 88 cm
W, H = 2816, 1320; PX = W / 188
X, Y = np.meshgrid(np.arange(W) / PX, np.arange(H) / PX)
col = np.zeros((H, W, 3), np.float32); hgt = np.zeros((H, W), np.float32); rough = np.zeros((H, W), np.float32)
edges = [0]
while edges[-1] < 88: edges.append(edges[-1] + rs.uniform(10.5, 15.5))
light, mid, dark = np.array([.80, .655, .475]), np.array([.69, .52, .345]), np.array([.47, .32, .195])
for a, b in zip(edges[:-1], edges[1:]):
    r0, r1 = int(a * PX), min(H, int(b * PX))
    if r0 >= H: break
    h = r1 - r0; x, y = X[r0:r1], Y[r0:r1] - a
    # rings: distance to a slightly tilted, wandering pith below the board gives cathedral arches and straight grain
    cy, depth, tilt = rs.uniform(-6, b - a + 6), rs.uniform(1.2, 5), rs.uniform(-.035, .035)
    wander = (fbm(h, W, 2, 7, 3) - .5) * 4.2
    d = np.sqrt((y - cy + wander) ** 2 + (depth + tilt * (x - 94) + (fbm(h, W, 2, 5, 2) - .5) * 3) ** 2)
    d += (fbm(h, W, 14, 60, 3) - .5) * .28
    f = (d * rs.uniform(1.5, 2.1)) % 1
    ring = sm(0, .72, f) * (1 - sm(.9, 1, f))
    fibre = noise(h, W, max(8, int(h * .55)), 90); fine = noise(h, W, h, 260)
    flame = fbm(h, W, 3, 9, 3)
    pores = sm(.80, .97, noise(h, W, max(8, int(h * .8)), 420)) * (.25 + .75 * ring)
    t = np.clip(.12 + ring * .42 + (fibre - .5) * .34 + (fine - .5) * .2 + (flame - .5) * .5, 0, 1)[..., None]
    c = np.where(t < .5, light + (mid - light) * t * 2, mid + (dark - mid) * (t - .5) * 2)
    c = c * (1 - .42 * pores[..., None]) * rs.uniform(.9, 1.06) * np.array([1, rs.uniform(.975, 1.015), rs.uniform(.94, 1.03)])
    seam = np.minimum(y, (b - a) - y)
    s = 1 - sm(0, .06, seam)
    col[r0:r1] = c * (1 - .4 * s[..., None]); hgt[r0:r1] = -pores * .6 - ring * .12 - s * .8 + (fibre - .5) * .2
    rough[r0:r1] = .44 + pores * .3 + ring * .06 + (fibre - .5) * .12
col *= (1 + (fbm(H, W, 3, 6, 3) - .5) * .16)[..., None]
smudge = fbm(H, W, 6, 12, 4); rough += (smudge - .5) * .22
save('oak_diff', col, 86)
n = normal(hgt, 1.1, False); n[..., 2] = np.clip(rough, 0, 1)          # normal xy, roughness in blue
save('oak_nr', n, 84)

# ------------------------------------------------------------------ wool felt tile (12 cm): criss-crossed fibres
S = 768
felt = np.zeros((S, S), np.float32)
from PIL import ImageDraw
im = Image.new('F', (S * 2, S * 2), 0); dr = ImageDraw.Draw(im)
arr = np.zeros((S, S), np.float32)
for layer in range(3):
    im = Image.new('L', (S, S), 0); dr = ImageDraw.Draw(im)
    for _ in range(5200):
        x0, y0, a, l, c = rs.uniform(0, S), rs.uniform(0, S), rs.uniform(0, 6.283), rs.uniform(14, 60), rs.uniform(-.05, .05)
        p = []; x, y = x0, y0
        for k in range(6): p.append((x, y)); x += np.cos(a) * l / 5; y += np.sin(a) * l / 5; a += c * 6
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                if -70 < p[0][0] + ox < S + 70 and -70 < p[0][1] + oy < S + 70: dr.line([(u + ox, v + oy) for u, v in p], fill=int(rs.uniform(70, 255)), width=1)
    arr = np.maximum(arr * .8, np.asarray(im, np.float32) / 255)
felt = arr * .7 + fbm(S, S, 24, 24, 3, True) * .5
felt = (felt - felt.min()) / np.ptp(felt)
fd = .55 + felt * .75
n = normal(felt, 1.6); n[..., 2] = np.clip(fd * .7, 0, 1)               # normal xy, albedo multiplier (x0.7) in blue
save('felt', n, 80)

# ------------------------------------------------------------------ plaster tile (90 cm) and a fine moulded-plastic grain tile
S = 1024
pl = fbm(S, S, 9, 9, 6, True) * 1.4 + fbm(S, S, 70, 70, 3, True) * .5
n = normal(pl, 7); n[..., 2] = np.clip(.5 + (fbm(S, S, 5, 5, 4, True) - .5) * .8, 0, 1)
save('plaster', n, 78)
S = 256
g = noise(S, S, 86, 86, True) * .7 + noise(S, S, 128, 128, True) * .5
n = normal(g, 1.5); n[..., 2] = np.clip(noise(S, S, 60, 60, True), 0, 1)
save('grain', n, 82)
print({f: os.path.getsize(os.path.join(OUT, f)) // 1024 for f in os.listdir(OUT)})
