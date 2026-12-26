"""Models the hero's desk and path-traces its light. Run with Blender 5+ (Cycles, GPU):
   blender -b --factory-startup -P scripts/desk/desk.py -- [samples] [preview|bake] [outdir] [atlas,atlas]
Writes desk.bin (geometry, read by src/scripts/hero/desk.ts) and light_<atlas>_<state>.npy, which pack.py turns into
the webp lightmaps in public/hero. All sizes are cm in the site's three.js axes (x right, y up, z towards the viewer);
the desk top is y = 0. Positions shared with the site: SCREEN in timeline.ts, KB_* and keycap shape in scene.ts."""
import bpy, bmesh, sys, os, math, json, struct
import numpy as np
from mathutils import Matrix, Vector
argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SPP = int(argv[0]) if argv else 64
MODE = argv[1] if len(argv) > 1 else 'preview'
OUT = argv[2] if len(argv) > 2 else os.path.join(os.path.dirname(__file__), 'out')
ONLY = argv[3].split(',') if len(argv) > 3 else []
os.makedirs(OUT, exist_ok=True)
S = 0.01
M = Matrix.Scale(S, 4) @ Matrix.Rotation(math.pi / 2, 4, 'X')      # site axes (cm) -> Blender (m)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for t in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = t; prefs.get_devices()
        for d in prefs.devices: d.use = d.type == t
        sc.cycles.device = 'GPU'; break
    except Exception as e: print('no', t, e)
sc.cycles.samples = SPP; sc.cycles.max_bounces = 8; sc.cycles.diffuse_bounces = 6
sc.cycles.sample_clamp_indirect = 1.5; sc.cycles.caustics_reflective = False; sc.cycles.caustics_refractive = False

# ------------------------------------------------------------------ materials: name -> (sRGB colour used for bounce light, roughness)
MATS = {
    'oak': ('#B38A5E', .5), 'steel': ('#26272A', .5), 'wall': ('#DCD5C8', .95), 'floor': ('#6E6257', .8), 'felt': ('#33343A', 1),
    'graphite': ('#1C1D20', .5), 'glass': ('#050506', .1), 'ceramic': ('#E4DED2', .3), 'coffee': ('#1C0F08', .1), 'paper': ('#E9E3D6', .9),
    'cover': ('#23252A', .7), 'brass': ('#A98343', .3), 'enamel': ('#232529', .35), 'enamelIn': ('#F3EDE0', .5), 'leaf': ('#3F5B34', .5),
    'soil': ('#2A1E16', 1), 'pot': ('#C9BFAE', .7), 'clothA': ('#8C8374', .8), 'clothB': ('#D9D2C3', .8), 'clothC': ('#3A4048', .8),
    'rubber': ('#141416', .7), 'accent': ('#FF4A1C', .5), 'cap': ('#E2DCCF', .6), 'plate': ('#141518', .8), 'art': ('#EFE9DD', .9),
}
def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [(x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4) for x in c]
mats = {}
def mat(name, atlas):
    k = name + '|' + atlas
    if k in mats: return mats[k]
    m = bpy.data.materials.new(k); m.use_nodes = True
    n = m.node_tree.nodes; b = n.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (*srgb(MATS[name][0]), 1); b.inputs['Roughness'].default_value = MATS[name][1]
    t = n.new('ShaderNodeTexImage'); t.name = 'BAKE'; n.active = t
    mats[k] = m; return m

# ------------------------------------------------------------------ geometry helpers (all in site axes, cm)
objs = []
def obj(bm, name, material, atlas='props', loc=(0, 0, 0), rot=(0, 0, 0), scale=1, parent=None, smooth=35, lm=1.0):
    bm.normal_update()
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new(name, me); sc.collection.objects.link(o)
    L = Matrix.Translation(loc) @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X') @ Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Scale(scale, 4)
    if parent is not None: L = parent @ L
    me.transform(L); o.matrix_world = M
    me.materials.append(mat(material, atlas))
    for p in me.polygons: p.use_smooth = True
    try: me.set_sharp_from_angle(angle=math.radians(smooth))
    except Exception as e: print('sharp', e)
    o['mat'] = material; o['atlas'] = atlas; o['lm'] = lm
    objs.append(o); return o
def rbox(w, h, d, r, seg=3):
    bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1); bmesh.ops.scale(bm, vec=(w, h, d), verts=bm.verts)
    if r > 0: bmesh.ops.bevel(bm, geom=bm.edges[:], offset=min(r, .499 * min(w, h, d)), segments=seg, profile=.5, affect='EDGES')
    return bm
def lathe(pts, seg=64):
    bm = bmesh.new(); rings = []
    for x, y in pts:
        rings.append([bm.verts.new((0, y, 0))] if x < 1e-5 else [bm.verts.new((x * math.cos(a), y, x * math.sin(a))) for a in (i / seg * 2 * math.pi for i in range(seg))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg):
            j = (i + 1) % seg
            q = [a[i % len(a)], b[i % len(b)], b[j % len(b)], a[j % len(a)]]; u = []
            [u.append(v) for v in q if v not in u]
            if len(u) > 2: bm.faces.new(u)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return bm
def spline(P, n):
    P = [Vector(p) for p in P]; out = []
    P = [2 * P[0] - P[1]] + P + [2 * P[-1] - P[-2]]
    for i in range(1, len(P) - 2):
        for k in range(n):
            t = k / n; a, b, c, d = P[i - 1:i + 3]
            out.append(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return out + [P[-2]]
def tube(path, r, seg=12, cap=True):
    bm = bmesh.new(); rings = []; up = Vector((0, 1, 0)); prev = None
    rr = r if callable(r) else (lambda t: r)
    for i, p in enumerate(path):
        d = (path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)]).normalized()
        n = (prev - d * prev.dot(d)) if prev else d.cross(up if abs(d.y) < .9 else Vector((1, 0, 0)))
        n.normalize(); prev = n; b = d.cross(n); q = rr(i / (len(path) - 1))
        rings.append([bm.verts.new(p + (n * math.cos(a) + b * math.sin(a)) * q) for a in (k / seg * 2 * math.pi for k in range(seg))])
    for a, b in zip(rings, rings[1:]):
        for i in range(seg): bm.faces.new((a[i], a[(i + 1) % seg], b[(i + 1) % seg], b[i]))
    if cap: bm.faces.new(rings[0]); bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return bm
def T(loc, ry=0): return Matrix.Translation(loc) @ Matrix.Rotation(ry, 4, 'Y')

# ------------------------------------------------------------------ the big surfaces (atlas "room")
def grid(w, h, nx, ny):
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=nx, y_segments=ny, size=.5); bmesh.ops.scale(bm, vec=(w, h, 1), verts=bm.verts); return bm
WALL = (640, 300); FLOOR = (640, 330)
obj(grid(*WALL, 1, 1), 'wall', 'wall', 'room', (0, WALL[1] / 2 - 76, -49.6))
obj(grid(*FLOOR, 1, 1), 'floor', 'floor', 'room', (0, -76, -49.6 + FLOOR[1] / 2), (-math.pi / 2, 0, 0))
obj(rbox(640, 9, 1.6, .5), 'skirting', 'wall', 'props', (0, -71.5, -48.8), lm=.12)
obj(rbox(180, 3.4, 80, .55, 4), 'desk', 'oak', 'room', (0, -1.7, -9))
MAT_Y = .32
obj(rbox(92, MAT_Y, 37, .15, 2), 'mat', 'felt', 'room', (9, MAT_Y / 2 + .005, 6.5))
# desk frame and a drawer
for x in (-83, 83):
    for z in (-43, 25): obj(rbox(4, 72.6, 4, .35, 2), 'leg', 'steel', 'props', (x, -39.7, z), lm=.3)
    obj(rbox(4, 4, 64, .3, 2), 'rail', 'steel', 'props', (x, -73.5, -9), lm=.3)
obj(rbox(162, 5, 2.5, .3, 2), 'apron', 'steel', 'props', (0, -6, 25), lm=.4)

# ------------------------------------------------------------------ monitor
SX, SY, SZ, SW, SH = 0, 27, -24, 56, 35
def slab(w, h, d, rc, re):
    """a panel with generous corner radii (seen from the front) and softened edges"""
    bm = bmesh.new(); vs = []
    for cx, cy, a0 in ((w / 2 - rc, h / 2 - rc, 0), (-w / 2 + rc, h / 2 - rc, 90), (-w / 2 + rc, -h / 2 + rc, 180), (w / 2 - rc, -h / 2 + rc, 270)):
        for i in range(9): a = math.radians(a0 + i * 11.25); vs.append(bm.verts.new((cx + rc * math.cos(a), cy + rc * math.sin(a), d / 2)))
    f = bm.faces.new(vs); e = bmesh.ops.extrude_face_region(bm, geom=[f])
    bmesh.ops.translate(bm, vec=(0, 0, -d), verts=[v for v in e['geom'] if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ed = [e for e in bm.edges if len(e.link_faces) == 2 and any(len(f.verts) > 8 for f in e.link_faces)]
    bmesh.ops.bevel(bm, geom=ed, offset=re, segments=3, profile=.5, affect='EDGES'); return bm
obj(slab(SW + 2.0, SH + 3.4, 1.5, 1.0, .22), 'bezel', 'graphite', 'props', (SX, SY - .7, SZ - .83), lm=1.3)
obj(slab(34, 22, 3.4, 3, .9), 'back', 'graphite', 'props', (SX, SY + 1, SZ - 3.1), lm=.4)
bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=.5); bmesh.ops.scale(bm, vec=(SW + .9, SH + .9, 1), verts=bm.verts)
obj(bm, 'panel', 'glass', 'props', (SX, SY, SZ - .06), lm=.3)
obj(tube(spline([(0, .9, -8.5), (0, 8, -8.6), (0, 18, -7.4), (0, 27, -5)], 8), lambda t: 2.5 - .5 * t, 32), 'neck', 'graphite', 'props', (SX, 0, SZ), lm=1.2)
obj(slab(27, 19, .9, 3.2, .25), 'foot', 'graphite', 'props', (SX, .46, SZ - 3.5), (-math.pi / 2, 0, 0), lm=1.5)

# ------------------------------------------------------------------ lamp: brass stem, dark enamel dome, white inside
LAMP = T((-50, 0, -30), .62)
obj(lathe([(0, 0), (8.2, 0), (8.6, .3), (8.6, 1.1), (8.2, 1.5), (1.6, 1.9), (0, 1.9)]), 'lampBase', 'enamel', parent=LAMP, lm=1.3)
obj(tube(spline([(0, 1.5, 0), (0, 14, -.4), (0, 30, -.8), (0, 41, 1.6), (0, 46.6, 8), (0, 47.3, 15), (0, 45.6, 20.4)], 9), .62, 16), 'lampStem', 'brass', parent=LAMP)
HEAD = LAMP @ Matrix.Translation((0, 40, 21.5)) @ Matrix.Rotation(-.16, 4, 'X')
dome = [(0, 6.6), (2.6, 6.5), (5.2, 5.7), (7.6, 4.1), (9.3, 1.9), (10.3, -.7), (10.8, -3.6)]
inn = [(10.45, -3.6), (9.95, -.75), (8.95, 1.65), (7.3, 3.75), (5, 5.3), (2.5, 6.05), (0, 6.15)]
obj(lathe(dome + [(10.65, -3.8), (10.45, -3.6)], 96), 'shade', 'enamel', parent=HEAD, lm=1.5)
obj(lathe(inn, 96), 'shadeIn', 'enamelIn', parent=HEAD, lm=1.5)
obj(lathe([(0, 9.6), (1.1, 9.4), (1.5, 8.6), (1.5, 6.2), (0, 6.2)], 32), 'cap', 'brass', parent=HEAD)
BULB = HEAD @ Vector((0, .6, 0))

# ------------------------------------------------------------------ mug
MUG = T((43, 0, -13), -.75)
obj(lathe([(0, .45), (2.7, .45), (3.0, 0), (3.4, .05), (3.95, .8), (4.15, 2.2), (4.2, 5), (4.2, 9.1), (4.1, 9.35), (3.9, 9.35), (3.78, 9.1), (3.76, 5), (3.7, 2), (3.2, 1), (0, .9)]), 'mug', 'ceramic', parent=MUG, lm=1.4)
obj(tube(spline([(4.0, 7.7, 0), (5.6, 7.9, 0), (6.9, 6.9, 0), (7.0, 4.9, 0), (6.0, 3.0, 0), (4.05, 2.3, 0)], 8), lambda t: .58 + .1 * abs(t - .5), 16), 'handle', 'ceramic', parent=MUG)
obj(lathe([(0, 7.9), (3.5, 7.9), (3.72, 8.0)]), 'coffee', 'coffee', parent=MUG)
obj(lathe([(0, 0), (5.4, 0), (5.6, .15), (5.6, .5), (5.4, .62), (0, .62)]), 'coaster', 'oak', loc=(43, .0, -13))
for o in objs[-4:-1]: o.data.transform(Matrix.Translation((0, .62, 0)))

# ------------------------------------------------------------------ notebook, pen
BOOK = T((-51, 0, 9), .2)
obj(slab(15, 21, .22, .7, .06), 'coverB', 'cover', loc=(0, .11, 0), rot=(-math.pi / 2, 0, 0), parent=BOOK)
obj(rbox(14.3, 1.25, 20.3, .05, 1), 'pages', 'paper', loc=(.15, .84, 0), parent=BOOK)
obj(slab(15, 21, .22, .7, .06), 'coverT', 'cover', loc=(0, 1.57, 0), rot=(-math.pi / 2, 0, 0), parent=BOOK, lm=1.4)
obj(rbox(.55, 1.78, 21.1, .05, 1), 'band', 'accent', loc=(5.6, .85, 0), parent=BOOK)
PEN = T((-39.5, .47, 11), .1)
obj(lathe([(0, -7), (.12, -6.9), (.42, -5.4), (.46, -5.2), (.46, 2), (.43, 2.1), (.46, 2.2), (.46, 6.6), (.3, 6.9), (0, 6.9)], 24), 'pen', 'rubber', rot=(math.pi / 2, 0, 0), parent=PEN)
obj(rbox(.18, .14, 4, .05, 1), 'clip', 'brass', loc=(0, .56, -4.2), parent=PEN)

# ------------------------------------------------------------------ mouse
bm = bmesh.new(); rings = []
def se(a, n): c, s = math.cos(a), math.sin(a); return math.copysign(abs(c) ** (2 / n), c), math.copysign(abs(s) ** (2 / n), s)
prof = [(1, 0), (1.02, .16), (1.0, .34), (.955, .52), (.88, .68), (.76, .82), (.6, .92), (.42, .975), (.22, .995)]
for r, h in prof:
    ring = []
    for i in range(56):
        x, z = se(i / 56 * 2 * math.pi, 2.7); X, Z = x * r * 3.05 * (1 - .07 * z * r), z * r * 5.3
        ring.append(bm.verts.new((X, h * (3.5 - .32 * (Z / 5.3) ** 2 - .55 * (Z / 5.3) * -1 * h), Z)))
    rings.append(ring)
top = bm.verts.new((0, 3.5, 0))
for a, b in zip(rings, rings[1:]):
    for i in range(56): bm.faces.new((a[i], a[(i + 1) % 56], b[(i + 1) % 56], b[i]))
for i in range(56): bm.faces.new((rings[-1][i], rings[-1][(i + 1) % 56], top))
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
MOUSE = T((33, MAT_Y + .06, 7), -.1)
obj(bm, 'mouse', 'graphite', parent=MOUSE, smooth=60, lm=1.3)
obj(lathe([(0, -.3), (.62, -.3), (.72, -.2), (.72, .2), (.62, .3), (0, .3)], 28), 'wheel', 'accent', loc=(0, 2.18, -3.0), rot=(0, 0, math.pi / 2), parent=MOUSE)

# ------------------------------------------------------------------ books and plant on the right, a framed print on the wall
y = 0
for i, (w, h, d, c, r) in enumerate([(23, 3.4, 16, 'clothC', .1), (21, 2.6, 15, 'clothA', -.06), (19.5, 2.2, 13.5, 'clothB', .16)]):
    P = T((68, y, -30), r)
    obj(rbox(w, .3, d, .1, 2), 'bk', c, loc=(0, .15, 0), parent=P); obj(rbox(w, .3, d, .1, 2), 'bk', c, loc=(0, h - .15, 0), parent=P, lm=1.2)
    obj(rbox(w, h, .35, .12, 2), 'bk', c, loc=(0, h / 2, d / 2 - .17), parent=P, lm=1.2)
    obj(rbox(w - .8, h - .6, d - .9, .03, 1), 'pg', 'paper', loc=(0, h / 2, -.2), parent=P); y += h
POT = T((67, y, -30))
obj(lathe([(0, 0), (4.6, 0), (4.9, .2), (6.1, 9.2), (6.25, 9.9), (6.1, 10.2), (5.75, 10.2), (5.6, 9.9), (5.5, 8.6), (0, 8.6)]), 'pot', 'pot', parent=POT)
obj(lathe([(0, 9.1), (3, 9.0), (5.55, 8.7)]), 'soil', 'soil', parent=POT)
rs = np.random.default_rng(12)
for i in range(19):
    a = i * 2.39996 + rs.uniform(-.25, .25); k = i / 19; H = rs.uniform(9, 14) + 14 * (1 - k); R = 4 + 15 * k ** .8; L = rs.uniform(9.5, 13); Wd = L * .27
    base = Vector((math.cos(a) * 1.3, 8.7, math.sin(a) * 1.3)); tip = Vector((math.cos(a) * R * .62, 8.7 + H, math.sin(a) * R * .62))
    st = spline([base, base.lerp(tip, .5) + Vector((0, 2.4 * k, 0)), tip], 6)
    obj(tube(st, lambda t: .2 - .07 * t, 6), 'stem', 'leaf', parent=POT, lm=.4)
    bm = bmesh.new(); vs = []; n = 12; out = Vector((math.cos(a), 0, math.sin(a))); side = Vector((-math.sin(a), 0, math.cos(a))); droop = .3 + 1.0 * k
    p = tip.copy(); ang = 1.0 - .7 * k
    for u in range(n + 1):
        t = u / n; w = Wd * (math.sin(math.pi * min(1, t * .97 + .02)) ** .75) * (1 - .25 * t); ang -= droop / n * 1.5
        d = out * math.cos(ang) + Vector((0, math.sin(ang), 0)); nrm = Vector((0, math.cos(ang), 0)) - out * math.sin(ang)
        vs.append([bm.verts.new(p + side * (w * v) + nrm * (abs(v) * w * .32 + math.sin(t * 9 + i) * .18 * abs(v))) for v in (-1, -.5, 0, .5, 1)]); p += d * L / n
    for r0, r1 in zip(vs, vs[1:]):
        for q in range(4): bm.faces.new((r0[q], r0[q + 1], r1[q + 1], r1[q]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); obj(bm, 'leaf', 'leaf', parent=POT, smooth=80)
FR = (-80, 45, -48.4); FW, FH = 30, 40
for dx, dy, w, h in ((0, FH / 2, FW, 1.3), (0, -FH / 2, FW, 1.3), (-FW / 2, 0, 1.3, FH + 1.3), (FW / 2, 0, 1.3, FH + 1.3)):
    obj(rbox(w, h, 2.2, .15, 2), 'frame', 'oak', loc=(FR[0] + dx, FR[1] + dy, FR[2]), lm=.6)
bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=.5); bmesh.ops.scale(bm, vec=(FW, FH, 1), verts=bm.verts)
obj(bm, 'art', 'art', loc=(FR[0], FR[1], FR[2] - .1), lm=1)

# ------------------------------------------------------------------ keyboard: case (props) and every cap (own top-down atlas "keys")
PITCH = 1.905; KB = Matrix.Translation((0, MAT_Y + .25, 6)) @ Matrix.Rotation(.055, 4, 'X') @ Matrix.Scale(1.15, 4)
CW, CD = 15 * PITCH + 1.5, 5 * PITCH + 1.5
obj(slab(CW, CD, 1.5, .7, .3), 'case', 'graphite', loc=(0, .5, 0), rot=(-math.pi / 2, 0, 0), parent=KB, lm=1.3)
bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=.5); bmesh.ops.scale(bm, vec=(CW - .7, CD - .7, 1), verts=bm.verts)
obj(bm, 'plate', 'plate', 'keys', (0, 1.256, 0), (-math.pi / 2, 0, 0), parent=KB)
def cap(w):
    hx0, hz0, hx1, hz1, h, bev, r0, r1, dish = .9, .9, .64, .68, .82, .13, .3, .2, .035
    bm = bmesh.new(); SEG = 5; mixf = lambda a, b, t: a + (b - a) * t; ex = (w - 1) * PITCH / 2
    def ring(hx, hz, r, y):
        o = []
        for q in range(4):
            sx = 1 if q in (0, 3) else -1; sz = 1 if q < 2 else -1
            for i in range(SEG + 1):
                a = (q + i / SEG) * math.pi / 2; x = sx * (hx - r) + r * math.cos(a)
                o.append(bm.verts.new((x + math.copysign(ex, x), y, -(sz * (hz - r) + r * math.sin(a)))))
        return o
    R = [ring(hx0, hz0, r0, 0), ring(mixf(hx0, hx1 + bev, .5), mixf(hz0, hz1 + bev, .5), mixf(r0, r1 + bev, .5), (h - bev) * .5)]
    for k in range(6): a = k / 5 * math.pi / 2; c = math.cos(a); R.append(ring(hx1 + bev * c, hz1 + bev * c, r1 + bev * c * .6, h - bev + bev * math.sin(a)))
    for s in (.7, .4): R.append(ring(hx1 * s, hz1 * s, r1 * s, h - dish * (1 - s * s)))
    for a, b in zip(R, R[1:]):
        for i in range(24): j = (i + 1) % 24; bm.faces.new((a[i], a[j], b[j], b[i]))
    c = bm.verts.new((0, h - dish, 0))
    for i in range(24): bm.faces.new((c, R[-1][i], R[-1][(i + 1) % 24]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); return bm
ROWS = [[1] * 13 + [2], [1.5] + [1] * 12 + [1.5], [1.75] + [1] * 11 + [2.25], [2.25] + [1] * 10 + [2.75], [1.25] * 3 + [6.25] + [1.25] * 4]
for r, row in enumerate(ROWS):
    cum = 0
    for i, w in enumerate(row):
        o = obj(cap(w), 'key', 'accent' if (r, i) == (2, len(row) - 1) else 'cap', 'keys', (-7.5 * PITCH + (cum + w / 2) * PITCH, 1.15, (r - 2) * PITCH), parent=KB, smooth=60); o['live'] = 1; cum += w
# coiled cable from the keyboard to behind the monitor
path = spline([(-11, 1.3, .2), (-11.2, .9, -4), (-12.5, .55, -10), (-16, .5, -15), (-17, .5, -21), (-13, .5, -27), (-6, .5, -31)], 26); coil = []
N = len(path)
for i in range(N * 10):
    f = i / 10; a = path[min(int(f), N - 1)].lerp(path[min(int(f) + 1, N - 1)], f % 1); t = i / (N * 10)
    d = (path[min(int(f) + 1, N - 1)] - path[max(int(f) - 1, 0)]).normalized(); n = d.cross(Vector((0, 1, 0))); k = max(0, min(1, (t - .22) * 16)) * max(0, min(1, (.78 - t) * 16)) * .46
    ph = i * .235; coil.append(a + n * math.cos(ph) * k + Vector((0, 1, 0)) * (math.sin(ph) * k + k))
obj(tube(coil, .17, 6), 'cable', 'accent', lm=.35, smooth=80)

# ------------------------------------------------------------------ UVs: "uv" = cm for the tiling textures, "lm" = lightmap
A = 2048
RECT = {'wall': (4, 4, 2040, 956), 'desk': (4, 972, 1500, 1500 * 86.8 / 186.8), 'mat': (1516, 972, 526, 526 * 37.64 / 92.64), 'floor': (1516, 1200, 526, 526 * 330 / 640)}
SIZE = {'wall': WALL, 'floor': FLOOR, 'desk': (186.8, 86.8), 'mat': (92.64, 37.64)}
CENT = {'desk': (0, 0, -9), 'mat': (9, MAT_Y, 6.5)}
KBI = KB.inverted()
def uvs(o):
    me = o.data; uv = me.uv_layers.new(name='uv'); lm = me.uv_layers.new(name='lm'); nm = o.name.split('.')[0]
    co = me.vertices
    for p in me.polygons:
        n = p.normal
        for li in p.loop_indices:
            v = co[me.loops[li].vertex_index].co
            if nm in ('desk', 'mat'):
                cx, cy, cz = CENT[nm]; dd = max(0, cy - v.y); a, b = v.x - cx, v.z - cz
                if abs(n.x) > .72: a += math.copysign(dd, n.x)
                elif abs(n.z) > .72: b += math.copysign(dd, n.z)
                w, h = SIZE[nm]; u, q = a / w + .5, .5 - b / h
            elif nm == 'wall': u, q = v.x / WALL[0] + .5, (v.y + 76) / WALL[1]
            elif nm == 'floor': u, q = v.x / FLOOR[0] + .5, 1 - (v.z + 49.6) / FLOOR[1]
            else: u = None
            if u is not None:
                uv.data[li].uv = (u, q) if nm == 'desk' else (v.x, -v.z if nm != 'wall' else v.y)
                x0, y0, w, h = RECT[nm]; lm.data[li].uv = ((x0 + u * w) / A, 1 - (y0 + (1 - q) * h) / A)
            else:
                ax = max(range(3), key=lambda i: abs(n[i])); uv.data[li].uv = (v.z, v.y) if ax == 0 else (v.x, -v.z) if ax == 1 else (v.x, v.y)
                if o['atlas'] == 'keys': k = KBI @ v; lm.data[li].uv = (k.x / CW + .5, .5 - k.z / CD)
for o in objs: uvs(o)
bpy.ops.object.select_all(action='DESELECT')
props = [o for o in objs if o['atlas'] == 'props']
for o in props: o.select_set(True); o.data.uv_layers.active = o.data.uv_layers['lm']
# art and panel need plain 0..1 picture UVs
for o in objs:
    if o.name.split('.')[0] in ('art', 'panel'):
        me = o.data; xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]
        for l in me.loops: v = me.vertices[l.vertex_index].co; me.uv_layers['uv'].data[l.index].uv = ((v.x - min(xs)) / (max(xs) - min(xs)), (v.y - min(ys)) / (max(ys) - min(ys)))
bpy.context.view_layer.objects.active = props[0]
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, scale_to_bounds=False)
bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale()
bpy.ops.object.mode_set(mode='OBJECT')
for o in props:
    a = np.zeros(len(o.data.loops) * 2, np.float32); d = o.data.uv_layers['lm'].data; d.foreach_get('uv', a); d.foreach_set('uv', a * o['lm'])
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method='FRACTION', margin=.0016)
bpy.ops.object.mode_set(mode='OBJECT')

# ------------------------------------------------------------------ lights
def light(kind, name, loc, energy, color, **kw):
    l = bpy.data.lights.new(name, kind); l.energy = energy; l.color = color
    for k, v in kw.items(): setattr(l, k, v)
    o = bpy.data.objects.new(name, l); sc.collection.objects.link(o); o.location = M @ Vector(loc); return o
def aim(o, frm, to): o.rotation_mode = 'QUATERNION'; o.rotation_quaternion = (M.to_3x3() @ (Vector(to) - Vector(frm))).to_track_quat('-Z', 'Y')
SUN_FROM, SUN_TO = (-190, 128, 150), (-8, 22, -40)
sun = light('SUN', 'sun', SUN_FROM, 7.5, (1, .80, .58), angle=math.radians(1.1)); aim(sun, SUN_FROM, SUN_TO)
sky = light('AREA', 'sky', (-215, 95, 70), 46, (.80, .89, 1), shape='RECTANGLE', size=1.9, size_y=1.7); aim(sky, (-215, 95, 70), (0, 10, -20))
fill = light('AREA', 'fill', (60, 210, 170), 36, (1, .95, .88), shape='RECTANGLE', size=4, size_y=3); aim(fill, (60, 210, 170), (0, 0, -20))
bulb = light('POINT', 'bulb', BULB, 9.5, (1, .66, .34), shadow_soft_size=.024)
scr = light('AREA', 'scr', (SX, SY, SZ + .1), 4.2, (1, 1, 1), shape='RECTANGLE', size=SW * S, size_y=SH * S); aim(scr, (SX, SY, SZ), (SX, SY, SZ + 10))
# window frame with panes, square to the sun: throws the light pattern across the wall and desk
bm = bmesh.new(); d = (Vector(SUN_TO) - Vector(SUN_FROM)).normalized(); r = d.cross(Vector((0, 1, 0))).normalized(); u = r.cross(d); c0 = Vector(SUN_FROM)
def quad(x0, y0, x1, y1): bm.faces.new([bm.verts.new(c0 + r * a + u * b) for a, b in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))])
X0, X1, Y0, Y1 = -76, 76, -44, 52
quad(-900, -900, X0, 900); quad(X1, -900, 900, 900); quad(X0, Y1, X1, 900); quad(X0, -900, X1, Y0)
for x in (-26, 25): quad(x - 2.6, Y0, x + 2.6, Y1)
quad(X0, 9, X1, 13.5)
gobo = bpy.data.objects.new('gobo', bpy.data.meshes.new('gobo')); bm.to_mesh(gobo.data); sc.collection.objects.link(gobo); gobo.matrix_world = M
gobo.visible_camera = False; gobo.visible_diffuse = False; gobo.visible_glossy = False
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; bgn = w.node_tree.nodes.get('Background')
def state(s):
    sun.hide_render = sky.hide_render = fill.hide_render = gobo.hide_render = s != 'day'
    bulb.hide_render = s != 'lamp'; scr.hide_render = s != 'screen'
    bgn.inputs[0].default_value = (.9, .95, 1, 1); bgn.inputs[1].default_value = .16 if s == 'day' else 0
sky.visible_shadow = True

# ------------------------------------------------------------------ geometry export: one merged mesh per material+atlas
def export():
    groups = {}
    for o in objs:
        if o.get('live'): continue
        groups.setdefault((o['mat'], o['atlas']), []).append(o)
    head = []; blob = b''
    for (m, a), os_ in groups.items():
        rows = []; 
        for o in os_:
            me = o.data; me.calc_loop_triangles(); nl = len(me.loops); vi = np.zeros(nl, np.int32); me.loops.foreach_get('vertex_index', vi)
            co = np.zeros(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', co); co = co.reshape(-1, 3)[vi]
            nr = np.zeros(nl * 3, np.float32); me.corner_normals.foreach_get('vector', nr); nr = nr.reshape(-1, 3)
            u1 = np.zeros(nl * 2, np.float32); me.uv_layers['uv'].data.foreach_get('uv', u1); u2 = np.zeros(nl * 2, np.float32); me.uv_layers['lm'].data.foreach_get('uv', u2)
            tl = np.zeros(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('loops', tl)
            rows.append(np.hstack([co, nr, u1.reshape(-1, 2), u2.reshape(-1, 2)])[tl])
        d = np.round(np.vstack(rows), 5); uq, inv = np.unique(d, axis=0, return_inverse=True); inv = inv.reshape(-1)
        n8 = np.zeros((len(uq), 4), np.int8); n8[:, :3] = np.round(uq[:, 3:6] * 127)
        parts = [uq[:, :3].astype('<f4').tobytes(), n8.tobytes(), uq[:, 6:8].astype('<f4').tobytes(), np.round(np.clip(uq[:, 8:10], 0, 1) * 65535).astype('<u2').tobytes(), inv.astype('<u2' if len(uq) < 65536 else '<u4').tobytes() + (b'\0\0' if len(uq) < 65536 and len(inv) % 2 else b'')]
        head.append({'mat': m, 'atlas': a, 'v': len(uq), 'i': len(inv), 'o': len(blob)}); blob += b''.join(parts)
    h = json.dumps({'meshes': head, 'bulb': list(BULB), 'sun': [SUN_FROM, SUN_TO]}).encode(); h += b' ' * (-len(h) % 4)
    open(os.path.join(OUT, 'desk.bin'), 'wb').write(struct.pack('<I', len(h)) + h + blob); print('desk.bin', len(blob) // 1024, 'KB', sum(x['v'] for x in head), 'verts')
export()

if MODE == 'preview':
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
    sc.render.resolution_x, sc.render.resolution_y = 960, 540; sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'AgX'
    cam.data.sensor_fit = 'VERTICAL'
    for s, p, l, f in (('day', (92, 66, 150), (0, 17, -12), 34), ('lamp', (6, 54, 66), (0, 20, -10), 40), ('screen', (6, 54, 66), (0, 20, -10), 40)):
        state(s); cam.location = M @ Vector(p); aim(cam, p, l); cam.data.angle_y = math.radians(f); cam.data.clip_start = .01
        sc.render.filepath = os.path.join(OUT, f'pre_{s}.png'); bpy.ops.render.render(write_still=True)
else:
    by_atlas = {a: [o for o in objs if o['atlas'] == a] for a in ('room', 'props', 'keys')}
    for atlas, (w_, h_) in {'room': (2048, 2048), 'props': (1536, 1536), 'keys': (1536, 576)}.items():
        if ONLY and atlas not in ONLY: continue
        sel = by_atlas[atlas]
        # Cycles bakes object by object at a fixed cost each, so join them first
        bpy.ops.object.select_all(action='DESELECT')
        for o in sel: o.select_set(True); o.data.uv_layers.active = o.data.uv_layers['lm']
        bpy.context.view_layer.objects.active = sel[0]; bpy.ops.object.join(); sel = sel[:1]
        for s in ('day', 'lamp', 'screen'):
            state(s); sc.cycles.samples = SPP * (4 if s == 'lamp' else 1)      # the bulb sits inside a white dome: noisiest by far
            img = bpy.data.images.new(f'{atlas}_{s}', w_, h_, float_buffer=True, is_data=True)
            for k, m in mats.items():
                if k.endswith('|' + atlas): m.node_tree.nodes['BAKE'].image = img
            bpy.ops.object.select_all(action='DESELECT')
            for o in sel: o.select_set(True); o.data.uv_layers.active = o.data.uv_layers['lm']
            bpy.context.view_layer.objects.active = sel[0]
            bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, margin=6, margin_type='EXTEND', use_clear=True)
            a = np.zeros(w_ * h_ * 4, np.float32); img.pixels.foreach_get(a); a = a.reshape(h_, w_, 4)[::-1, :, :3]
            np.save(os.path.join(OUT, f'light_{atlas}_{s}.npy'), a.astype(np.float16)); print('baked', atlas, s, a.mean(), np.percentile(a, 99.5), flush=True)
