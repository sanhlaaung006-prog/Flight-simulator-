#!/usr/bin/env python3
"""
Python mirror of the Rust world (game/src/{terrain,settlements,world,render}.rs).

WHY THIS EXISTS: the authoring sandbox had no Rust toolchain and no access to
crates.io / static.rust-lang.org, so `cargo run` could not be executed here.
This script re-implements the same algorithms (fBm plain, river carve, towns,
villages, roads, trees, building shapes, flat-shaded tris + painter's sort)
to visually preview what the Rust engine produces. It is NOT a build artifact
and NOT part of the game — the Rust renderer is the source of truth.

Usage: /tmp/g3d/bin/python tools/preview_world.py [seed]
Output: docs/preview/preview_{spawn,road,town,aerial}.png
"""
import math
import sys
import os
import numpy as np
from PIL import Image, ImageDraw

SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 20261130
WORLD = 4096.0
RIVER_HALF = 17.0
RIVER_BANK = 34.0
WATER_Y = 2.25
N_GRID = 129          # matches HEIGHTMAP_N=257 sampled every 2nd cell
N_CELLS = 128

# ---------- noise (mirrors terrain.rs) ----------
def hash2(seed, ix, iz):
    h = seed ^ ((ix & 0xFFFFFFFFFFFFFFFF) * 0x9E3779B97F4A7C15 & 0xFFFFFFFFFFFFFFFF) \
             ^ ((iz & 0xFFFFFFFFFFFFFFFF) * 0xC2B2AE3D27D4EB4F & 0xFFFFFFFFFFFFFFFF)
    h &= 0xFFFFFFFFFFFFFFFF
    h ^= h >> 30; h = (h * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF; h ^= h >> 27
    h = (h * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF; h ^= h >> 31
    return (h >> 40) / 16777216.0

def sstep(t):
    return t * t * (3.0 - 2.0 * t)

def value_noise(seed, x, z):
    ix, iz = math.floor(x), math.floor(z)
    fx, fz = x - ix, z - iz
    ux, uz = sstep(fx), sstep(fz)
    a, b = hash2(seed, ix, iz), hash2(seed, ix + 1, iz)
    c, d = hash2(seed, ix, iz + 1), hash2(seed, ix + 1, iz + 1)
    ab = a + (b - a) * ux
    cd = c + (d - c) * ux
    return ab + (cd - ab) * uz

def fbm(seed, x, z, octaves):
    amp, freq, total, norm = 1.0, 1.0, 0.0, 0.0
    for o in range(octaves):
        total += amp * value_noise((seed + 0x9E3779B9 * o) & 0xFFFFFFFFFFFFFFFF, x * freq, z * freq)
        norm += amp
        amp *= 0.5
        freq *= 2.03
    return total / norm

def river_center_z(seed, x):
    s = (seed % 100000) * 0.0171
    return WORLD * 0.52 + 420.0 * math.sin(x * 0.0041 + s) + 150.0 * math.sin(x * 0.0103 + s * 1.7 + 1.3)

def river_dist(seed, x, z):
    return abs(z - river_center_z(seed, x))

def raw_height(seed, x, z):
    base = fbm(seed, x * 0.00095, z * 0.00095, 5)
    h = 2.2 + (base ** 1.35) * 16.0
    ridge = fbm((seed ^ 0x7A110009) & 0xFFFFFFFFFFFFFFFF, x * 0.00038 + 7.3, z * 0.00038 + 3.1, 4)
    if ridge > 0.60:
        h += (ridge - 0.60) ** 2 * 520.0
    dist = river_dist(seed, x, z)
    if dist < RIVER_BANK:
        t = max(0.0, min(1.0, dist / RIVER_BANK))
        h = min(h, 0.9 + max(0.0, h - 0.9) * t * t)
    return max(h, 0.4)

class Terrain:
    def __init__(self, seed):
        self.seed = seed
        self.cells = np.zeros((N_GRID, N_GRID), dtype=np.float32)
        for iz in range(N_GRID):
            for ix in range(N_GRID):
                self.cells[iz, ix] = raw_height(seed, ix / (N_GRID - 1) * WORLD, iz / (N_GRID - 1) * WORLD)
    def height(self, x, z):
        gx = min(max(x / WORLD * (N_GRID - 1), 0.0), N_GRID - 1.0001)
        gz = min(max(z / WORLD * (N_GRID - 1), 0.0), N_GRID - 1.0001)
        ix, iz = int(gx), int(gz)
        fx, fz = gx - ix, gz - iz
        a, b = self.cells[iz, ix], self.cells[iz, ix + 1]
        c, d = self.cells[iz + 1, ix], self.cells[iz + 1, ix + 1]
        ab = a + (b - a) * fx
        cd = c + (d - c) * fx
        return float(ab + (cd - ab) * fz)
    def jungle_density(self, x, z):
        return fbm((self.seed ^ 0x51ED270B) & 0xFFFFFFFFFFFFFFFF, x * 0.0016 + 13.7, z * 0.0016 + 9.2, 4)
    def slope(self, x, z):
        e = 2.0
        hx = self.height(x + e, z) - self.height(x - e, z)
        hz = self.height(x, z + e) - self.height(x, z - e)
        n = np.array([-hx, 2 * e, -hz], dtype=np.float64)
        n /= np.linalg.norm(n)
        return float(math.hypot(n[0], n[2]) / max(n[1], 0.15))

# ---------- rng + layout (mirrors settlements.rs) ----------
class Rng:
    def __init__(self, seed):
        self.state = seed & 0xFFFFFFFFFFFFFFFF
    def next_u64(self):
        x = self.state
        x ^= x >> 12; x &= 0xFFFFFFFFFFFFFFFF
        x ^= (x << 25) & 0xFFFFFFFFFFFFFFFF; x &= 0xFFFFFFFFFFFFFFFF
        x ^= x >> 27
        self.state = x
        return (x * 0x2545F4914F6CDD1D) & 0xFFFFFFFFFFFFFFFF
    def unit(self):
        return (self.next_u64() >> 40) / 16777216.0
    def range(self, lo, hi):
        return lo + self.unit() * (hi - lo)

def build_layout(seed, terrain):
    rng = Rng(seed ^ 0x00A55A0051ED270B)
    settlements = []
    town_xs = [WORLD * 0.26, WORLD * 0.74]
    for i, tx in enumerate(town_xs):
        side = 1.0 if i == 0 else -1.0
        x = tx + rng.range(-120.0, 120.0)
        z = river_center_z(seed, x) + side * rng.range(120.0, 230.0)
        if terrain.height(x, z) <= WATER_Y + 0.3 or terrain.slope(x, z) > 0.6:
            z = river_center_z(seed, x) - side * rng.range(120.0, 230.0)
        buildings = []
        mx = x + rng.range(-40.0, 40.0)
        my = river_center_z(seed, x) + side * 90.0
        buildings.append(('monastery', mx, my, rng.range(0, math.tau), 16.0, 7.5, 22.0, 'corrugated'))
        for _ in range(5):
            s = building_site(terrain, mx, my, 34.0, rng)
            if s:
                buildings.append(('market', s[0], s[1], s[2], 2.6, 2.4, 3.2, 'thatch'))
        buildings += circle_layout(terrain, (x, z), 120.0, 22, rng, village=False)
        settlements.append({'kind': 'town', 'name': ['Taunggat', 'Myay Ngu'][i], 'center': (x, z), 'radius': 135.0, 'buildings': buildings})
    attempts = 0
    while len(settlements) < 11 and attempts < 4000:
        attempts += 1
        site = pick_flat_site(rng, terrain, 80.0)
        if not site:
            break
        x, z = site
        if any(math.dist((s['center'][0], s['center'][1]), (x, z)) < 420.0 for s in settlements):
            continue
        buildings = circle_layout(terrain, (x, z), 46.0, 6 + int(rng.unit() * 4.0), rng, village=True)
        buildings += circle_layout(terrain, (x, z), 30.0, 2, rng, village=True, shed=True)
        settlements.append({'kind': 'village', 'name': f'village_{len(settlements)-2}', 'center': (x, z), 'radius': 52.0, 'buildings': buildings})
    roads = []
    ta, tb = settlements[0]['center'], settlements[1]['center']
    roads.append((ta[0], ta[1], tb[0], tb[1], 4.2))
    for s in settlements[2:]:
        da = math.dist(s['center'], ta)
        db = math.dist(s['center'], tb)
        t = ta if da < db else tb
        roads.append((s['center'][0], s['center'][1], t[0], t[1], 2.6))
    return settlements, roads

def pick_flat_site(rng, terrain, min_river):
    for _ in range(240):
        x, z = rng.range(180, WORLD - 180), rng.range(180, WORLD - 180)
        if river_dist(terrain.seed, x, z) < min_river:
            continue
        if terrain.slope(x, z) > 0.55 or terrain.height(x, z) <= WATER_Y + 0.3:
            continue
        return (x, z)
    return None

def building_site(terrain, cx, cz, radius, rng):
    for _ in range(40):
        ang = rng.range(0, math.tau)
        r = radius * math.sqrt(0.25 + 0.75 * rng.unit())
        x, z = cx + math.cos(ang) * r, cz + math.sin(ang) * r
        if x < 60 or z < 60 or x > WORLD - 60 or z > WORLD - 60:
            continue
        if river_dist(terrain.seed, x, z) < 26.0:
            continue
        if terrain.height(x, z) <= WATER_Y + 0.15 or terrain.slope(x, z) > 0.7:
            continue
        return (x, z, rng.range(0, math.tau))
    return None

def circle_layout(terrain, center, radius, count, rng, village, shed=False):
    out = []
    for _ in range(count):
        s = building_site(terrain, center[0], center[1], radius, rng)
        if not s:
            continue
        x, z, yaw = s
        if shed:
            out.append(('shed', x, z, yaw, rng.range(4.6, 6.4), rng.range(2.6, 3.2), rng.range(5.0, 6.5), 'corrugated'))
        elif village:
            out.append(('stilt', x, z, yaw, rng.range(4.6, 6.4), rng.range(3.0, 3.9), rng.range(5.6, 8.2), 'thatch'))
        else:
            out.append(('house', x, z, yaw, rng.range(6.0, 9.5), rng.range(3.4, 5.2), rng.range(7.0, 11.0), 'tile'))
    return out

def scatter_trees(seed, terrain, settlements, roads):
    rng = Rng(seed ^ 0x7EE500001234ABCD)
    trees = []
    step = 26.0
    x = 40.0
    while x < WORLD - 40.0:
        z = 40.0
        while z < WORLD - 40.0:
            jx, jz = x + rng.range(-11, 11), z + rng.range(-11, 11)
            if terrain.jungle_density(jx, jz) > 0.56:
                ok = all(math.dist((s['center'][0], s['center'][1]), (jx, jz)) > s['radius'] + 22 for s in settlements)
                ok = ok and all(seg_dist(r, jx, jz) > 4.2 for r in roads)
                ok = ok and river_dist(seed, jx, jz) > RIVER_HALF + 4.0
                if ok:
                    trees.append((jx, jz, rng.range(6.5, 13.0), rng.range(2.1, 4.3), rng.unit()))
            z += step
        x += step
    return trees

def seg_dist(r, x, z):
    ax, az, bx, bz = r[0], r[1], r[2], r[3]
    dx, dz = bx - ax, bz - az
    if dx * dx + dz * dz < 1e-6:
        return math.dist((x, z), (ax, az))
    t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)))
    return math.dist((x, z), (ax + t * dx, az + t * dz))

# ---------- renderer (mirrors render.rs, painter's algorithm) ----------
SUN = np.array([0.52, 0.78, 0.34])
SUN = SUN / np.linalg.norm(SUN)
FOG = np.array([0.66, 0.71, 0.67])

def shade(n, col):
    d = max(0.0, float(np.dot(n, SUN)))
    k = 0.34 + 0.66 * d
    return tuple(min(1.0, max(0.0, c * k)) for c in col)

def mix(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))

def rot(x, z, yaw):
    s, c = math.sin(yaw), math.cos(yaw)
    return (x * c - z * s, x * s + z * c)

def box_tris(base, w, h, d, yaw, y_off, col):
    hw, hd = w / 2, d / 2
    y0, y1 = base[1] + y_off, base[1] + y_off + h
    cs = []
    for cx, cz in [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]:
        rx, rz = rot(cx, cz, yaw)
        cs.append((base[0] + rx, base[2] + rz))
    b = [(cs[i][0], y0, cs[i][1]) for i in range(4)]
    t = [(cs[i][0], y1, cs[i][1]) for i in range(4)]
    tris = []
    for i in range(4):
        j = (i + 1) % 4
        tris.append((b[i], b[j], t[j], t[i], col))
    tris.append((t[0], t[3], t[2], t[1], col))
    return tris

def pyramid_tris(base, w, d, eave_y, apex_y, yaw, col):
    hw, hd = w / 2 + 0.35, d / 2 + 0.35
    apex = (base[0], apex_y, base[2])
    p = []
    for cx, cz in [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)]:
        rx, rz = rot(cx, cz, yaw)
        p.append((base[0] + rx, eave_y, base[2] + rz))
    return [(p[i], p[(i + 1) % 4], apex, None, col) for i in range(4)]

def gable_tris(base, w, d, eave_y, ridge_y, yaw, col):
    hw, hd = w / 2 + 0.3, d / 2
    c = lambda cx, cz, y: (lambda r: (base[0] + r[0], y, base[2] + r[1]))(rot(cx, cz, yaw))
    e00, e10, e11, e01 = c(-hw, -hd, eave_y), c(hw, -hd, eave_y), c(hw, hd, eave_y), c(-hw, hd, eave_y)
    r0, r1 = c(-hw, 0.0, ridge_y), c(hw, 0.0, ridge_y)
    wall = mix(col, (0.85, 0.82, 0.70), 0.4)
    return [(e00, e10, r1, r0, col), (r0, r1, e11, e01, col),
            (e10, e11, r1, None, wall), (e01, e00, r0, None, wall)]

def cone_tris(base, radius, y0, y1, segments, col, trunk_col=None):
    apex = (base[0], base[1] + y1, base[2])
    tris = []
    prev = None
    for i in range(segments + 1):
        ang = i / segments * math.tau
        p = (base[0] + math.cos(ang) * radius, base[1] + y0, base[2] + math.sin(ang) * radius)
        if prev is not None:
            tris.append((prev, p, apex, None, col))
        prev = p
    return tris

def building_tris(b, terrain):
    x, z, yaw = b[1], b[2], b[3]
    y = terrain.height(x, z)
    base = (x, y, z)
    kind, w, h, d, roof = b[0], b[4], b[5], b[6], b[7]
    tris = []
    if kind == 'stilt':
        tris += box_tris(base, w + 0.6, 0.06, d + 0.6, yaw, 0.02, (0.13, 0.11, 0.09))
        tris += box_tris(base, w, 0.28, d, yaw, 2.05, (0.34, 0.26, 0.18))
        for sx, sz in [(-1, -1), (1, -1), (1, 1), (-1, 1)]:
            ox, oz = rot(sx * w * 0.42, sz * d * 0.42, yaw)
            tris += box_tris((x + ox, y, z + oz), 0.24, 2.05, 0.24, yaw, 0.0, (0.22, 0.17, 0.12))
        tris += box_tris(base, w, h, d, yaw, 2.33, (0.56, 0.44, 0.30))
        tris += pyramid_tris(base, w, d, y + 2.33 + h, y + 2.33 + h + 2.3, yaw, (0.42, 0.32, 0.18))
    elif kind == 'house':
        tris += box_tris(base, w, h, d, yaw, 0.0, (0.62, 0.58, 0.50))
        tris += gable_tris(base, w, d, y + h, y + h + 2.0, yaw, (0.44, 0.22, 0.18))
    elif kind == 'monastery':
        tris += box_tris(base, w, h, d, yaw, 0.0, (0.88, 0.86, 0.80))
        w2, d2 = w * 1.16, d * 1.16
        tris += pyramid_tris(base, w2, d2, y + h, y + h + 2.6, yaw, (0.34, 0.16, 0.15))
        tris += pyramid_tris(base, w2 * 0.64, d2 * 0.64, y + h + 2.6, y + h + 4.6, yaw, (0.34, 0.16, 0.15))
        tris += pyramid_tris(base, w2 * 0.37, d2 * 0.37, y + h + 4.6, y + h + 6.0, yaw, (0.30, 0.14, 0.13))
        tris += cone_tris((x, y + h + 6.0, z), 0.8, 0.0, 2.6, 6, (0.78, 0.62, 0.26))
    elif kind == 'market':
        for sx, sz in [(-1, -1), (1, -1), (-1, 1), (1, 1)]:
            ox, oz = rot(sx * w * 0.42, sz * d * 0.42, yaw)
            tris += box_tris((x + ox, y, z + oz), 0.14, h, 0.14, yaw, 0.0, (0.30, 0.24, 0.17))
        tris += box_tris(base, w + 0.7, 0.12, d + 0.7, yaw, h, (0.46, 0.35, 0.20))
    elif kind == 'shed':
        tris += box_tris(base, w, h, d, yaw, 0.0, (0.47, 0.48, 0.51))
        tris += gable_tris(base, w, d, y + h, y + h + 0.9, yaw, (0.32, 0.33, 0.36))
    return tris

def vertex_color(terrain, roads, x, z, h):
    density = terrain.jungle_density(x, z)
    jt = min(1.0, max(0.0, (density - 0.42) / 0.35))
    col = mix((0.40, 0.52, 0.27), (0.15, 0.33, 0.17), jt)
    if density < 0.42 and river_dist(terrain.seed, x, z) < 140.0:
        col = mix(col, (0.55, 0.57, 0.30), 0.72)
    dist = river_dist(terrain.seed, x, z)
    if dist < 24.0 and h < 3.6:
        col = mix(col, (0.60, 0.55, 0.42), 0.75 * (1.0 - dist / 24.0))
    for r in roads:
        d = seg_dist(r, x, z)
        if d < r[4] + 1.2:
            col = mix(col, (0.44, 0.37, 0.26), 0.85 * (1.0 - d / (r[4] + 1.2)))
    jitter = 0.92 + 0.16 * (((x * 0.173) % 1.0 + 1.0) % 1.0) * (((z * 0.211) % 1.0 + 1.0) % 1.0)
    return mix(col, (0, 0, 0), 0.0)  # jitter applied at tri level instead

def build_scene(seed, terrain, settlements, roads, trees, stride=2):
    tris = []
    step = WORLD / N_CELLS
    for iz in range(0, N_CELLS, stride):
        for ix in range(0, N_CELLS, stride):
            x0, z0 = ix * step, iz * step
            x1, z1 = (ix + stride) * step, (iz + stride) * step
            h00, h10, h01, h11 = terrain.height(x0, z0), terrain.height(x1, z0), terrain.height(x0, z1), terrain.height(x1, z1)
            c00, c10, c01, c11 = (vertex_color(terrain, roads, x0, z0, h00), vertex_color(terrain, roads, x1, z0, h10),
                                  vertex_color(terrain, roads, x0, z1, h01), vertex_color(terrain, roads, x1, z1, h11))
            p00, p10, p01, p11 = (x0, h00, z0), (x1, h10, z0), (x0, h01, z1), (x1, h11, z1)
            tris.append((p00, p10, p01, None, [c00, c10, c01]))
            tris.append((p10, p11, p01, None, [c10, c11, c01]))
    # water ribbon
    x = 0.0
    prev = None
    while x <= WORLD:
        z = river_center_z(seed, x)
        p = (x, WATER_Y, z)
        if prev is not None:
            q = prev
            w = 22.0
            tris.append(((q[0], q[1], q[2] - w), (p[0], p[1], p[2] - w), (p[0], p[1], p[2] + w), (q[0], q[1], q[2] + w), [(0.22, 0.34, 0.30)] * 4))
        prev = p
        x += 28.0
    # trees — every 3rd, as single cones (no trunk for speed)
    for i, (tx, tz, th, cr, tint) in enumerate(trees):
        if i % 3 != 0:
            continue
        green = mix((0.13, 0.30, 0.16), (0.24, 0.42, 0.21), tint)
        ty = terrain.height(tx, tz)
        tris += cone_tris((tx, ty, tz), cr, 1.1, th, 6, green)
    # buildings
    for s in settlements:
        for b in s['buildings']:
            tris += building_tris(b, terrain)
    return tris

def render(tris, terrain, seed, eye, fwd, w, h, fov=68.0):
    fwd = np.array(fwd, dtype=np.float64)
    fwd /= np.linalg.norm(fwd)
    up_world = np.array([0.0, 1.0, 0.0])
    right = np.cross(up_world, fwd)
    right /= np.linalg.norm(right)
    up = np.cross(fwd, right)

    img = np.zeros((h, w, 3), dtype=np.float64)
    for y in range(h):
        t = y / (h - 1)
        img[y, :] = mix((0.38, 0.52, 0.68), (0.78, 0.79, 0.72), t ** 1.6)

    f = 1.0 / math.tan(math.radians(fov) / 2)
    aspect = w / h

    def to_view(p):
        d = np.array([p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]], dtype=np.float64)
        return np.array([np.dot(d, right), np.dot(d, up), -np.dot(d, fwd)])

    NEAR = -0.08

    def clip_near(pts):
        out = []
        n = len(pts)
        for i in range(n):
            cur = pts[i]
            prev = pts[(i + n - 1) % n]
            cur_in = cur[2] <= NEAR
            prev_in = prev[2] <= NEAR
            if cur_in != prev_in:
                t = (prev[2] - NEAR) / (prev[2] - cur[2])
                out.append(prev + (cur - prev) * t)
            if cur_in:
                out.append(cur)
        return out

    draw_list = []
    for t in tris:
        # t = (p0, ..., pN-1, color_tuple_or_list) — support both tris (3 pts) and quads (4 pts)
        pts = clip_near([to_view(p) for p in t[:-1] if p is not None])
        if len(pts) < 3:
            continue
        depth = -sum(p[2] for p in pts) / len(pts)
        if depth > 2600:
            continue
        # fan-triangulate the clipped polygon (max 4 verts -> 2 tris)
        for i in range(1, len(pts) - 1):
            draw_list.append((depth, pts[0], pts[i], pts[i + 1], t))
    draw_list.sort(key=lambda item: -item[0])

    # shading helpers
    pil = Image.fromarray((img * 255).astype(np.uint8))
    draw = ImageDraw.Draw(pil)

    for depth, a, b, c, t in draw_list:
        def proj(v):
            iz = 1.0 / (-v[2]) if v[2] < -1e-6 else 0.0
            return ((0.5 + 0.5 * (f / aspect) * v[0] * iz) * w, (0.5 - 0.5 * f * v[1] * iz) * h, iz)
        pa, pb, pc = proj(a), proj(b), proj(c)
        cols = t[4]
        # scene colors: terrain/water store [c0, c1, c2] per-vertex lists;
        # flat-shaded construction tris store a bare (r, g, b) tuple.
        if isinstance(cols, tuple):
            col = cols
        else:
            col = cols[0]
        # flat lighting by face normal in world space
        wa, wb, wc = np.array(t[0]), np.array(t[1]), np.array(t[2])
        n = np.cross(wb - wa, wc - wa)
        nl = np.linalg.norm(n)
        n = n / nl if nl > 1e-9 else np.array([0.0, 1.0, 0.0])
        lit_col = shade(n, col)
        fog_t = min(1.0, max(0.0, (depth - 320.0) / (2600.0 - 320.0))) ** 1.35
        final = mix(lit_col, tuple(FOG), fog_t)
        rgb = tuple(int(min(1.0, max(0.0, v)) * 255) for v in final)
        draw.polygon([(pa[0], pa[1]), (pb[0], pb[1]), (pc[0], pc[1])], fill=rgb)
    return pil

def main():
    print(f'seed={SEED} building terrain…')
    terrain = Terrain(SEED)
    settlements, roads = build_layout(SEED, terrain)
    trees = scatter_trees(SEED, terrain, settlements, roads)
    towns = sum(1 for s in settlements if s['kind'] == 'town')
    print(f'settlements={len(settlements)} towns={towns} trees={len(trees)} roads={len(roads)}')
    tris = build_scene(SEED, terrain, settlements, roads, trees, stride=2)
    print(f'triangles={len(tris)}')

    out = os.path.join(os.path.dirname(__file__), '..', 'docs', 'preview')
    os.makedirs(out, exist_ok=True)

    town_a = settlements[0]['center']
    town_b = settlements[1]['center']
    spawn = (town_a[0] - 150.0, town_a[0] * 0 + 0, 0.0)  # x, z computed properly below
    # spawn mirrors world.rs: (townA.x - 150, townA.z + 60) facing town B
    sx, sz = town_a[0] - 150.0, town_a[1] + 60.0
    eye_y = terrain.height(sx, sz) + 1.62
    dx, dz = town_b[0] - sx, town_b[1] - sz
    yaw = math.atan2(dx, dz)

    def shot(eye, fwd, name):
        print('render', name)
        pil = render(tris, terrain, SEED, eye, fwd, 1280, 720, 68.0)
        pil.save(os.path.join(out, name + '.png'))

    # spawn view (facing town B across the plain/river)
    fwd = (math.sin(yaw), 0.0, math.cos(yaw))
    shot((sx, eye_y, sz), fwd, 'preview_spawn')

    # mid-road view towards town A
    mx, mz = sx + dx * 0.35, sz + dz * 0.35
    my = terrain.height(mx, mz) + 1.62
    d2 = (town_a[0] - mx, town_a[1] - mz)
    l = math.hypot(*d2)
    shot((mx, my, mz), (d2[0] / l, 0.0, d2[1] / l), 'preview_road')

    # town A street view towards the monastery
    mon = None
    for b in settlements[0]['buildings']:
        if b[0] == 'monastery':
            mon = (b[1], b[2])
            break
    mx, mz = settlements[0]['center'][0] + 60.0, settlements[0]['center'][1] + 45.0
    my = terrain.height(mx, mz) + 1.62
    d2 = (mon[0] - mx, mon[1] - mz)
    l = math.hypot(*d2)
    shot((mx, my, mz), (d2[0] / l, 0.05, d2[1] / l), 'preview_town')

    # aerial establishing shot
    eye = (town_a[0] + 250.0, terrain.height(town_a[0], town_a[1]) + 430.0, town_a[1] + 300.0)
    target_y = terrain.height(town_a[0], town_a[1])
    d2x, d2z = town_a[0] - eye[0], town_a[1] - eye[2]
    l = math.sqrt(d2x * d2x + d2z * d2z + (eye[1] - target_y) ** 2)
    fwd = (d2x / l, (target_y - eye[1]) / l, d2z / l)
    shot(eye, fwd, 'preview_aerial')
    print('done ->', out)

if __name__ == '__main__':
    main()
