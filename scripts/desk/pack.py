"""Packs desk.py's float bakes into the site's lightmaps: python scripts/desk/pack.py
8-bit webp holding sqrt(light / MAX) so shadows keep their steps; MAX must match LIGHT_MAX in src/scripts/hero/desk.ts."""
import os, shutil
import numpy as np
from PIL import Image
D = os.path.dirname(os.path.abspath(__file__)); IN = os.path.join(D, 'out'); OUT = os.path.join(D, '..', '..', 'public', 'hero')
MAX = {'day': 3.6, 'lamp': 6.0, 'screen': 2.0}
rs = np.random.default_rng(1)
def box(a, r):
    a = np.pad(a, ((r + 1, r), (r + 1, r), (0, 0)), mode='edge').astype(np.float64).cumsum(0).cumsum(1); k = 2 * r + 1
    return ((a[k:, k:] - a[:-k, k:] - a[k:, :-k] + a[:-k, :-k]) / (k * k)).astype(np.float32)
def median3(a):
    p = np.pad(a, ((1, 1), (1, 1), (0, 0)), mode='edge'); h, w = a.shape[:2]
    return np.median(np.stack([p[y:y + h, x:x + w] for y in range(3) for x in range(3)]), axis=0)
def guided(a, r, eps):
    """edge-keeping smoothing guided by the picture's own brightness: path-tracing noise goes, shadow edges stay"""
    g = a.mean(2, keepdims=True); mg, ma = box(g, r), box(a, r)
    k = (box(g * a, r) - mg * ma) / (box(g * g, r) - mg * mg + eps)
    return box(k, r) * g + box(ma - k * mg, r)
for atlas in ('room', 'props', 'keys'):
    for st, mx in MAX.items():
        a = np.load(os.path.join(IN, f'light_{atlas}_{st}.npy')).astype(np.float32)
        e = median3(np.sqrt(np.clip(a / mx, 0, 1)))
        for r, eps in ((3, 4e-4), (6, 1.2e-4)) if atlas == 'room' else ((2, 4e-4),): e = np.clip(guided(e, r, eps), 0, 1)
        print(atlas, st, 'p50 %.3f p99 %.2f p99.9 %.2f max %.1f' % (np.percentile(a, 50), np.percentile(a, 99), np.percentile(a, 99.9), a.max()))
        im = Image.fromarray(np.clip(e * 255 + rs.random(e.shape[:2])[..., None], 0, 255).astype(np.uint8))
        im.save(os.path.join(OUT, f'{atlas}_{st}.webp'), quality=90, method=6)
        im.resize((im.width // 2, im.height // 2), Image.LANCZOS).save(os.path.join(OUT, f'{atlas}_{st}_s.webp'), quality=88, method=6)
shutil.copy(os.path.join(IN, 'desk.bin'), OUT)
print(sum(os.path.getsize(os.path.join(OUT, f)) for f in os.listdir(OUT) if not f.endswith('_s.webp')) // 1024, 'KB for desktop')
