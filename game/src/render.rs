//! CPU software rasterizer + PNG writer (std-only, zlib "stored" blocks).
//!
//! This is what lets the game be played and verified anywhere — no GPU, no
//! OpenGL, no Vulkan, no NDK graphics stack. The exact same triangle list is
//! rastered on the desktop runner and copied straight into an Android
//! `Bitmap` via `jgame_render_pixels`.

use std::io::{self, Write};

use crate::math::{Mat4, Vec3};
use crate::settlements::{Building, BuildingKind, RoofKind};
use crate::sim::Game;
use crate::world::{TreeKind, World};

const NEAR: f32 = 0.08;
const FAR: f32 = 3200.0;
const SUN: Vec3 = Vec3 { x: 0.52, y: 0.78, z: 0.34 }; // toward the sun (normalized-ish)
const FOG_COLOR: [f32; 3] = [0.66, 0.71, 0.67];

/// Surface class drives per-pixel procedural albedo detail.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Surface {
    Grass,    // any vegetated ground (plain, jungle floor)
    Dirt,     // worn road shoulders, packed earth
    Road,     // the road ribbon itself (wheel ruts via `axis`/`aux`)
    Sand,     // river banks
    Water,    // river surface (specular + waves)
    Paddy,    // flooded paddy rows
    Thatch,   // thatched roofs / woven walls
    PlankWall,// stilt-house timber walls
    Plaster,  // plastered masonry walls (houses)
    WallWhite,// monastery whitewash
    RoofTile, // terracotta tile roofs
    MetalRoof,// corrugated tin (sheds, monastery roof, market)
    Gold,     // hti spire
    Foliage,  // tree canopies
    Trunk,    // boles and posts
    Dark,     // near-black shadow sheets under stilt floors
    Stone,    // masonry block (bridge piers, wells, ford stones)
    BridgeWood,// timber deck planks
    Glass,    // dark window glass (sky glint)
    GlassWarm,// amber window glass (lit interior)
    Shutter,  // painted timber shutters
    Rock,     // mountain strata + snowfields
    Shadow,   // baked ground-contact shadow (flat, dark green)
    Cloud,    // low-poly geometric cloud puffs
}

#[derive(Clone, Copy)]
struct Tri {
    a: Vec3,
    b: Vec3,
    c: Vec3,
    color: [f32; 3],
    class: Surface,
    /// Per-surface auxiliary data. For `Road`: unit vector perpendicular to
    /// the centreline; detail is measured relative to `aux`.
    axis: Vec3,
    aux: f32,
    /// Per-vertex colors — when set, the rasterizer interpolates them
    /// (Gouraud) instead of using the flat `color`. Used for terrain so the
    /// heightfield reads as one continuous sunlit surface instead of facets.
    vcol: Option<[[f32; 3]; 3]>,
}

/// Cheap deterministic 2-D value noise in [0,1] — two sin-hash corners, used
/// only for per-pixel albedo break-up. No tables, no lookups.
#[inline]
fn vnoise(x: f32, y: f32) -> f32 {
    let xi = x.floor();
    let yi = y.floor();
    let xf = x - xi;
    let yf = y - yi;
    let h = |a: f32, b: f32| -> f32 {
        let s = (a * 127.1 + b * 311.7).sin() * 43758.5453;
        s - s.floor()
    };
    let u = xf * xf * (3.0 - 2.0 * xf);
    let v = yf * yf * (3.0 - 2.0 * yf);
    let a = h(xi, yi);
    let b = h(xi + 1.0, yi);
    let c = h(xi, yi + 1.0);
    let d = h(xi + 1.0, yi + 1.0);
    a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}

/// Per-pixel albedo detail for a surface at world position `wp`.
/// Returns a multiplier (around 1.0) applied to the triangle's flat color;
/// specular-like terms are added afterwards by the caller via `spec_add`.
fn albedo_detail(class: Surface, wp: Vec3, axis: Vec3, aux: f32, dist: f32) -> [f32; 3] {
    match class {
        Surface::Rock => {
            let n = vnoise(wp.x * 0.045 + 2.9, wp.z * 0.045 + 7.1);
            let f = vnoise(wp.x * 0.52, wp.z * 0.52);
            let strata = (wp.y * 0.60 + n * 2.4).sin() * 0.5 + 0.5;
            let l = 0.68 + 0.30 * (0.35 + 0.65 * strata) * (0.60 + 0.40 * n) + 0.13 * (f - 0.5);
            let snow = smoothstepf(100.0, 138.0, wp.y);
            let rock = [l * 0.97, l * 0.95, l * 1.03];
            let cap = [0.89 + 0.11 * n, 0.90 + 0.10 * n, 0.94 + 0.06 * n];
            [rock[0] * (1.0 - snow) + cap[0] * snow,
             rock[1] * (1.0 - snow) + cap[1] * snow,
             rock[2] * (1.0 - snow) + cap[2] * snow]
        }
        Surface::Shadow => {
            let n = vnoise(wp.x * 0.6, wp.z * 0.6);
            let l = 0.85 + 0.25 * n;
            [l, l, l * 0.92]
        }
        Surface::Cloud => {
            let n = vnoise(wp.x * 0.09 + 4.4, wp.z * 0.09 + 9.1);
            let l = 0.92 + 0.14 * n;
            [l, l * 0.99, l * 1.02]
        }
        Surface::Grass => {
            let macro_n = vnoise(wp.x * 0.045 + 3.1, wp.z * 0.045 + 8.7);   // broad clumps
            let n = vnoise(wp.x * 0.33 + 1.3, wp.z * 0.33 + 5.1);           // mid mottling
            // distance fade for the fine octaves — kills far-field aliasing smear
            let hf = 1.0 - smoothstepf(25.0, 150.0, dist);
            let mf = 1.0 - 0.65 * smoothstepf(60.0, 280.0, dist);
            let blades = vnoise(wp.x * 1.9 + wp.z * 0.24, wp.z * 5.2 + 1.9);// wind-stretched blades
            let patch = vnoise(wp.x * 0.016 + 7.7, wp.z * 0.016 + 3.1);     // straw swathes
            let straw = smoothstepf(0.64, 0.86, patch) * 0.55;
            let clump = macro_n - 0.5;
            let l = 0.70 + 0.30 * macro_n + 0.20 * (n - 0.5) * mf + 0.08 * (blades - 0.5) * hf;
            let hue_mix = vnoise(wp.x * 0.09 + 13.7, wp.z * 0.09 + 6.3);   // slow green hue drift
            let cool = smoothstepf(0.35, 0.72, hue_mix);                    // 0 warm-yellow .. 1 cool-emerald
            [l * (1.06 + clump * 0.30 + straw * 0.46 - cool * 0.22),
             l * (1.02 + clump * 0.06 + straw * 0.14 - cool * 0.03),
             l * (0.72 - clump * 0.28 - straw * 0.20 + cool * 0.26)]
        }
        Surface::Dirt => {
            let n = vnoise(wp.x * 0.16, wp.z * 0.16);
            let f = vnoise(wp.x * 0.9, wp.z * 0.9);
            let pebble = vnoise(wp.x * 3.3 + 8.8, wp.z * 3.3 + 2.2);
            let peb = if pebble > 0.85 { 0.13 } else { 0.0 };
            let l = 0.66 + 0.28 * n + 0.16 * (f - 0.5) + peb;
            [l * 1.02, l * 0.93, l * 0.82]
        }
        Surface::Road => {
            // across-coordinate (perpendicular distance from centreline)
            let across = wp.x * axis.x + wp.z * axis.z - aux;
            let wheel = (across.abs() - 1.15).abs();
            let rut = 1.0 - 0.38 * smoothstepf(0.46, 0.0, wheel);
            let n = vnoise(wp.x * 0.9, wp.z * 0.9);
            let f = vnoise(wp.x * 3.4, wp.z * 3.4);
            let l = (0.74 + 0.32 * n + 0.16 * (f - 0.5)) * rut;
            [l, l * 0.95, l * 0.88]
        }
        Surface::Sand => {
            let n = vnoise(wp.x * 0.7, wp.z * 0.7);
            let f = vnoise(wp.x * 3.1, wp.z * 3.1);
            let pebble = vnoise(wp.x * 4.2 + 5.7, wp.z * 4.2 + 9.3);
            let peb = if pebble > 0.885 { 0.10 } else { 0.0 };
            let l = 0.80 + 0.22 * n + 0.14 * (f - 0.5) + peb;
            [l, l * 0.98, l * 0.92]
        }
        Surface::Water => {
            let swell = (wp.x * 0.055 + wp.z * 0.031).sin() * 0.5 + 0.5;
            let chop = vnoise(wp.x * 0.33, wp.z * 0.33);
            let l = 0.80 + 0.22 * swell + 0.18 * (chop - 0.5);
            [l * 0.92, l, l * 0.97]
        }
        Surface::Paddy => {
            let row = (wp.x * 0.55 + wp.z * 0.19).sin() * 0.5 + 0.5;   // wide crop rows
            let n = vnoise(wp.x * 0.45, wp.z * 0.45);
            let f = vnoise(wp.x * 1.7, wp.z * 1.7);
            let row_dark = 0.84 + 0.20 * row;
            let l = (0.78 + 0.26 * n + 0.10 * (f - 0.5)) * row_dark;
            [l * 0.94, l, l * 0.72]
        }
        Surface::Thatch => {
            let band = (wp.y * 3.1 + vnoise(wp.x * 0.8, wp.z * 0.8) * 1.6).sin() * 0.5 + 0.5;
            let n = vnoise(wp.x * 1.9, wp.z * 1.9);
            let l = (0.66 + 0.42 * band) * (0.82 + 0.30 * n);
            [l, l * 0.90, l * 0.66]
        }
        Surface::PlankWall => {
            let u = wp.x * 0.71 + wp.z * 0.71; // planks run vertically
            let plank = (u * 2.6).sin() * 0.5 + 0.5;
            let seam = 1.0 - 0.38 * smoothstepf(0.12, 0.0, (plank - 0.5).abs());
            let n = vnoise(wp.x * 1.4, wp.y * 1.4 + wp.z * 1.4);
            let l = (0.78 + 0.28 * n) * seam;
            [l, l * 0.92, l * 0.78]
        }
        Surface::Plaster => {
            let n = vnoise(wp.x * 1.1, wp.y * 0.9 + wp.z * 1.1);
            let streak = vnoise(wp.x * 4.4, wp.y * 0.35);
            let damp = smoothstepf(1.6, 0.15, wp.y) * 0.35; // rising damp
            let l = (0.84 + 0.22 * n + 0.08 * (streak - 0.5)) * (1.0 - damp);
            [l, l * 0.99, l * 0.94]
        }
        Surface::WallWhite => {
            let n = vnoise(wp.x * 1.3, wp.y * 1.1 + wp.z * 1.3);
            let l = 0.88 + 0.18 * n;
            [l, l, l * 0.96]
        }
        Surface::RoofTile => {
            let course = (wp.y * 4.2).sin() * 0.5 + 0.5;    // tile courses
            let pan = vnoise(wp.x * 2.3, wp.z * 2.3);
            let l = (0.72 + 0.34 * course) * (0.82 + 0.30 * pan);
            [l, l * 0.92, l * 0.88]
        }
        Surface::MetalRoof => {
            let rib = (wp.x * 0.72 - wp.z * 0.69) * 6.5;    // corrugation
            let corrug = 0.86 + 0.22 * rib.sin().abs();
            let rust = vnoise(wp.x * 0.9 + 3.1, wp.z * 0.9 + 8.7);
            let rusty = smoothstepf(0.58, 0.74, rust) * 0.5;
            let l = corrug * (0.86 + 0.22 * vnoise(wp.x * 2.6, wp.z * 2.6));
            [l * (1.0 + rusty * 0.6), l * (1.0 - rusty * 0.1), l * (1.0 - rusty * 0.45)]
        }
        Surface::Gold => {
            let n = vnoise(wp.x * 2.2, wp.y * 2.2 + wp.z * 2.2);
            let l = 0.85 + 0.25 * n;
            [l, l * 0.88, l * 0.45]
        }
        Surface::Foliage => {
            let clump = vnoise(wp.x * 0.65 + 3.7, wp.z * 0.65 + wp.y * 0.25);
            let leaf = vnoise(wp.x * 2.6, wp.z * 2.6 + wp.y * 1.3);
            let sun_fleck = if leaf > 0.93 { 0.35 } else { 0.0 };
            let l = 0.62 + 0.48 * clump + 0.18 * (leaf - 0.5) + sun_fleck;
            [l * 0.92, l, l * 0.88]
        }
        Surface::Trunk => {
            let u = wp.x * 0.85 + wp.z * 0.85;
            let bark = (u * 5.2 + vnoise(wp.x * 1.2, wp.y * 0.8) * 3.0).sin() * 0.5 + 0.5;
            let l = 0.62 + 0.34 * bark + 0.14 * (vnoise(wp.y * 1.8, u * 2.0) - 0.5);
            [l, l * 0.88, l * 0.68]
        }
        Surface::Dark => {
            [0.30, 0.28, 0.26]
        }
        Surface::Stone => {
            // coursed ashlar blocks with dark mortar joints
            let row = (wp.y * 2.15).floor();
            let off = if (row as i64) % 2 == 0 { 0.0 } else { 0.5 };
            let u = wp.x * 1.35 + wp.z * 1.35 + off * 0.9;
            let bu = u - u.floor();
            let bv = (wp.y * 2.15) - (wp.y * 2.15).floor();
            let edge = bu.min(1.0 - bu).min(bv.min(1.0 - bv));
            let joint = 1.0 - smoothstepf(0.0, 0.11, edge); // 1 inside the mortar seam
            let n = vnoise(wp.x * 2.1 + 3.3, wp.y * 1.7 + wp.z * 1.3);
            let l = (0.76 + 0.26 * n) * (1.0 - 0.38 * joint);
            [l, l * 0.985, l * 0.93]
        }
        Surface::BridgeWood => {
            // plank courses running along the walking direction
            let u = wp.x * 1.35 + wp.z * 1.35;
            let f = u - u.floor();
            let seam = 1.0 - 0.35 * (1.0 - smoothstepf(0.0, 0.09, f.min(1.0 - f)));
            let n = vnoise(wp.x * 1.6, wp.z * 1.6 + wp.y * 0.8);
            let grain = vnoise(u * 4.7, wp.y * 2.0);
            let l = (0.78 + 0.26 * n + 0.10 * (grain - 0.5)) * seam;
            [l * 0.97, l * 0.90, l * 0.76]
        }
        Surface::Glass => {
            let streak = vnoise(wp.x * 3.1, wp.y * 0.7 + wp.z * 1.1);
            let l = 0.52 + 0.30 * streak;
            [l * 0.72, l * 0.86, l]
        }
        Surface::GlassWarm => {
            // amber interior with curtain folds
            let band = (wp.x * 7.3 + wp.z * 5.1).sin() * 0.5 + 0.5;
            let l = 0.70 + 0.28 * vnoise(wp.x * 2.0, wp.y * 1.4) + 0.16 * band;
            [l, l * 0.66, l * 0.28]
        }
        Surface::Shutter => {
            // horizontal louvres
            let slat = (wp.y * 8.6).sin() * 0.5 + 0.5;
            let n = vnoise(wp.x * 2.8 + 9.1, wp.y * 1.2 + wp.z * 2.8);
            let l = (0.60 + 0.32 * slat) * (0.85 + 0.3 * n);
            [l * 0.80, l, l * 0.92]
        }
    }
}

#[inline]
fn smoothstepf(e0: f32, e1: f32, x: f32) -> f32 {
    if (e1 - e0).abs() < 1.0e-6 {
        return if x < e0 { 0.0 } else { 1.0 };
    }
    let t = ((x - e0) / (e1 - e0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn add_tri(tris: &mut Vec<Tri>, a: Vec3, b: Vec3, c: Vec3, color: [f32; 3], class: Surface) {
    tris.push(Tri { a, b, c, color, class, axis: Vec3::new(0.0, 0.0, 1.0), aux: 0.0, vcol: None });
}

/// Smooth-shaded triangle: per-vertex colors interpolated across the face.
fn add_tri_smooth(tris: &mut Vec<Tri>, a: Vec3, b: Vec3, c: Vec3, vc: [[f32; 3]; 3], class: Surface) {
    tris.push(Tri { a, b, c, color: [1.0, 1.0, 1.0], class, axis: Vec3::new(0.0, 0.0, 1.0), aux: 0.0, vcol: Some(vc) });
}

fn add_tri_road(tris: &mut Vec<Tri>, a: Vec3, b: Vec3, c: Vec3, color: [f32; 3], axis: Vec3, aux: f32) {
    tris.push(Tri { a, b, c, color, class: Surface::Road, axis, aux, vcol: None });
}

fn face_normal(a: Vec3, b: Vec3, c: Vec3) -> Vec3 {
    (b - a).cross(c - a).normalize()
}

/// Analytic heightfield normal (central differences) for smooth terrain shading.
fn terrain_normal(terrain: &crate::terrain::Terrain, x: f32, z: f32) -> Vec3 {
    let e = 2.0f32;
    let dx = terrain.height(x + e, z) - terrain.height(x - e, z);
    let dz = terrain.height(x, z + e) - terrain.height(x, z - e);
    Vec3::new(-dx / (2.0 * e), 1.0, -dz / (2.0 * e)).normalize()
}

/// Flat-shade `color` by the face normal: ambient + Lambert term.
fn lit(n: Vec3, color: [f32; 3]) -> [f32; 3] {
    let sun = SUN.normalize();
    let d = n.dot(sun).max(0.0);
    let k = 0.38 + 0.62 * d;
    [color[0] * k, color[1] * k, color[2] * k]
}

fn mix3(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

fn add_quad(tris: &mut Vec<Tri>, p: [Vec3; 4], color: [f32; 3], class: Surface) {
    let n = face_normal(p[0], p[1], p[2]);
    let c = lit(n, color);
    add_tri(tris, p[0], p[1], p[2], c, class);
    add_tri(tris, p[2], p[3], p[0], c, class);
}

fn rot_yaw(x: f32, z: f32, yaw: f32) -> (f32, f32) {
    let (s, c) = yaw.sin_cos();
    (x * c - z * s, x * s + z * c)
}

/// Oriented box: `base` is the centre of the footprint on the ground.
fn add_box(tris: &mut Vec<Tri>, base: Vec3, w: f32, h: f32, d: f32, yaw: f32, y_off: f32, color: [f32; 3], class: Surface) {
    let hw = w * 0.5;
    let hd = d * 0.5;
    let y0 = base.y + y_off;
    let y1 = y0 + h;
    let mut c = [[0.0f32; 2]; 4];
    let corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)];
    for (i, (cx, cz)) in corners.iter().enumerate() {
        let (rx, rz) = rot_yaw(*cx, *cz, yaw);
        c[i] = [base.x + rx, base.z + rz];
    }
    let b0 = Vec3::new(c[0][0], y0, c[0][1]);
    let b1 = Vec3::new(c[1][0], y0, c[1][1]);
    let b2 = Vec3::new(c[2][0], y0, c[2][1]);
    let b3 = Vec3::new(c[3][0], y0, c[3][1]);
    let t0 = Vec3::new(c[0][0], y1, c[0][1]);
    let t1 = Vec3::new(c[1][0], y1, c[1][1]);
    let t2 = Vec3::new(c[2][0], y1, c[2][1]);
    let t3 = Vec3::new(c[3][0], y1, c[3][1]);
    add_quad(tris, [b1, b2, t2, t1], color, class); // +? face
    add_quad(tris, [b2, b3, t3, t2], color, class);
    add_quad(tris, [b3, b0, t0, t3], color, class);
    add_quad(tris, [b0, b1, t1, t0], color, class);
    add_quad(tris, [t0, t3, t2, t1], color, class); // roof/ceiling face
}

fn add_pyramid_roof(tris: &mut Vec<Tri>, base: Vec3, w: f32, d: f32, eave_y: f32, apex_y: f32, yaw: f32, color: [f32; 3], class: Surface) {
    let hw = w * 0.5 + 0.35; // overhang
    let hd = d * 0.5 + 0.35;
    let corners = [(-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd)];
    let mut p = [Vec3::ZERO; 4];
    for (i, (cx, cz)) in corners.iter().enumerate() {
        let (rx, rz) = rot_yaw(*cx, *cz, yaw);
        p[i] = Vec3::new(base.x + rx, eave_y, base.z + rz);
    }
    let apex = Vec3::new(base.x, apex_y, base.z);
    for i in 0..4 {
        let a = p[i];
        let b = p[(i + 1) % 4];
        let n = face_normal(a, apex, b);
        add_tri(tris, a, apex, b, lit(n, color), class);
    }
}

fn add_gable_roof(tris: &mut Vec<Tri>, base: Vec3, w: f32, d: f32, eave_y: f32, ridge_y: f32, yaw: f32, color: [f32; 3], class: Surface) {
    let hw = w * 0.5 + 0.3;
    let hd = d * 0.5;
    let corner = |cx: f32, cz: f32, y: f32| {
        let (rx, rz) = rot_yaw(cx, cz, yaw);
        Vec3::new(base.x + rx, y, base.z + rz)
    };
    let e00 = corner(-hw, -hd, eave_y);
    let e10 = corner(hw, -hd, eave_y);
    let e11 = corner(hw, hd, eave_y);
    let e01 = corner(-hw, hd, eave_y);
    let r0 = corner(-hw, 0.0, ridge_y);
    let r1 = corner(hw, 0.0, ridge_y);
    add_quad(tris, [r0, r1, e10, e00], color, class);
    add_quad(tris, [e01, e11, r1, r0], color, class);
    // gable end triangles
    let n = face_normal(e10, e11, r1);
    let wall_color = mix3(color, [0.88, 0.84, 0.74], 0.4);
    add_tri(tris, e10, e11, r1, lit(n, wall_color), Surface::Plaster);
    let n2 = face_normal(e01, e00, r0);
    add_tri(tris, e01, e00, r0, lit(n2, wall_color), Surface::Plaster);
}

/// Frustum (cone variant with non-zero bottom radius) — used for well rings,
/// monastery bases etc. `r1 = 0` degenerates to a straight cone.
fn add_frustum(tris: &mut Vec<Tri>, base: Vec3, r0: f32, r1: f32, y0: f32, y1: f32, segments: u32, color: [f32; 3], class: Surface, cap: bool) {
    let mut prev0: Option<Vec3> = None;
    let mut prev1: Option<Vec3> = None;
    let mut top_ring: Vec<Vec3> = Vec::with_capacity(segments as usize + 1);
    for i in 0..=segments {
        let ang = i as f32 / segments as f32 * std::f32::consts::TAU;
        let p0 = Vec3::new(base.x + ang.cos() * r0, base.y + y0, base.z + ang.sin() * r0);
        let p1 = Vec3::new(base.x + ang.cos() * r1, base.y + y1, base.z + ang.sin() * r1);
        top_ring.push(p1);
        if let (Some(q0), Some(q1)) = (prev0, prev1) {
            if r1 <= 1.0e-4 {
                let n = face_normal(q0, p1, p0);
                add_tri(tris, q0, p1, p0, lit(n, color), class);
            } else {
                add_quad(tris, [q0, p0, p1, q1], color, class);
            }
        }
        prev0 = Some(p0);
        prev1 = Some(p1);
    }
    // cap the top so the stone is not a hollow tube (only for real openings)
    if cap && r1 > 1.0e-4 {
        let cap = Vec3::new(base.x, base.y + y1, base.z);
        let n = Vec3::new(0.0, 1.0, 0.0);
        let shade = lit(n, color);
        for i in 0..segments as usize {
            add_tri(tris, cap, top_ring[i + 1], top_ring[i], shade, class);
        }
    }
}

/// One palm frond: a curved two-triangle blade arching out and drooping.
fn add_frond(tris: &mut Vec<Tri>, apex: Vec3, yaw: f32, len: f32, half_width: f32, drop: f32, color: [f32; 3]) {
    let (dx, dz) = (yaw.cos(), yaw.sin());
    let tip = Vec3::new(apex.x + dx * len, apex.y - drop * len, apex.z + dz * len);
    let shoulder = Vec3::new(apex.x + dx * len * 0.42, apex.y + len * 0.10, apex.z + dz * len * 0.42);
    let p1 = Vec3::new(shoulder.x - dz * half_width, shoulder.y, shoulder.z + dx * half_width);
    let p2 = Vec3::new(shoulder.x + dz * half_width, shoulder.y, shoulder.z - dx * half_width);
    let n = face_normal(apex, p1, tip);
    let c = lit(n, color);
    add_tri(tris, apex, p1, tip, c, Surface::Foliage);
    add_tri(tris, apex, tip, p2, c, Surface::Foliage);
}

fn add_cone(tris: &mut Vec<Tri>, base: Vec3, radius: f32, y0: f32, y1: f32, segments: u32, color: [f32; 3], class: Surface) {
    let apex = Vec3::new(base.x, base.y + y1, base.z);
    let mut prev: Option<Vec3> = None;
    for i in 0..=segments {
        let ang = i as f32 / segments as f32 * std::f32::consts::TAU;
        let p = Vec3::new(base.x + ang.cos() * radius, base.y + y0, base.z + ang.sin() * radius);
        if let Some(q) = prev {
            let n = face_normal(q, apex, p);
            add_tri(tris, q, apex, p, lit(n, color), class);
        }
        prev = Some(p);
    }
}

fn push_building(tris: &mut Vec<Tri>, world: &World, b: &Building) {
    let p = Vec3::new(b.pos.x, facet_height(world, b.pos.x, b.pos.z) - 0.35, b.pos.z);
    match b.kind {
        BuildingKind::StiltHouse => {
            // soft ground contact shadow under the stilt floor
            add_shadow_blob(tris, p.x, p.y + 0.35, p.z, b.w * 0.85 + 1.1, b.depth * 0.85 + 1.1, b.yaw, [0.055, 0.062, 0.05]);
            add_box(tris, p, b.w, 0.28, b.depth, b.yaw, 2.05, [0.34, 0.26, 0.18], Surface::PlankWall); // floor
            // 4 corner posts
            for (sx, sz) in [(-1.0f32, -1.0f32), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
                let (ox, oz) = rot_yaw(sx * (b.w * 0.42), sz * (b.depth * 0.42), b.yaw);
                add_box(
                    tris,
                    Vec3::new(p.x + ox, p.y, p.z + oz),
                    0.24,
                    2.05,
                    0.24,
                    b.yaw,
                    0.0,
                    [0.22, 0.17, 0.12],
                    Surface::Trunk,
                );
            }
            add_box(tris, p, b.w, b.h, b.depth, b.yaw, 2.33, [0.56, 0.44, 0.30], Surface::PlankWall); // walls
            add_pyramid_roof(tris, p, b.w, b.depth, p.y + 2.33 + b.h, p.y + 2.33 + b.h + 2.3, b.yaw, [0.42, 0.32, 0.18], Surface::Thatch);
        }
        BuildingKind::House => {
            let wall = if b.roof == RoofKind::Tile { [0.62, 0.58, 0.50] } else { [0.55, 0.55, 0.56] };
            add_box(tris, p, b.w, b.h, b.depth, b.yaw, 0.0, wall, Surface::Plaster);
            let ridge = b.h + 2.0;
            let roof = if b.roof == RoofKind::Tile { [0.44, 0.22, 0.18] } else { [0.38, 0.39, 0.42] };
            let roof_class = if b.roof == RoofKind::Thatch { Surface::Thatch } else { Surface::RoofTile };
            add_gable_roof(tris, p, b.w, b.depth, p.y + b.h, p.y + ridge, b.yaw, roof, roof_class);
            // shuttered windows on both side walls, glazing facing the street
            let shutter = if vnoise(p.x * 0.077 + 5.5, p.z * 0.083 + 9.4) > 0.5 { [0.29, 0.39, 0.36] } else { [0.37, 0.38, 0.25] };
            for s_side in [1.0f32, -1.0] {
                let (ox, oz) = rot_yaw(s_side * (b.w * 0.5), 0.0, b.yaw);
                let (tx, tz) = rot_yaw(0.0, 1.0, b.yaw);
                let warm = vnoise(p.x * 0.131 + 17.7 + s_side * 3.1, p.z * 0.117 + 3.1) > 0.60;
                add_window_wall(&mut tris, p, (ox, oz), (tx, tz), b.yaw + std::f32::consts::FRAC_PI_2, b.depth * 0.24, p.y + 1.80, 1.12, 1.22, warm, shutter);
            }
            add_house_door(&mut tris, b, p);
        }
        BuildingKind::Monastery => {
            add_box(tris, p, b.w, b.h, b.depth, b.yaw, 0.0, [0.88, 0.86, 0.80], Surface::WallWhite); // white walls
            let w = b.w * 1.16;
            let d = b.depth * 1.16;
            add_pyramid_roof(tris, p, w, d, p.y + b.h, p.y + b.h + 2.6, b.yaw, [0.34, 0.16, 0.15], Surface::RoofTile);
            let w2 = w * 0.64;
            let d2 = d * 0.64;
            add_pyramid_roof(tris, p, w2, d2, p.y + b.h + 2.6, p.y + b.h + 4.6, b.yaw, [0.34, 0.16, 0.15], Surface::RoofTile);
            let w3 = w2 * 0.58;
            let d3 = d2 * 0.58;
            add_pyramid_roof(tris, p, w3, d3, p.y + b.h + 4.6, p.y + b.h + 6.0, b.yaw, [0.30, 0.14, 0.13], Surface::RoofTile);
            add_cone(tris, Vec3::new(p.x, p.y + b.h + 6.0, p.z), 0.8, 0.0, 2.6, 6, [0.78, 0.62, 0.26], Surface::Gold); // gold hti spire
            // lamp-lit arched windows on all four faces of the base level
            for s_side in [1.0f32, -1.0] {
                let (ox, oz) = rot_yaw(s_side * (b.w * 0.5), 0.0, b.yaw);
                let (tx, tz) = rot_yaw(0.0, 1.0, b.yaw);
                add_window_wall(&mut tris, p, (ox, oz), (tx, tz), b.yaw + std::f32::consts::FRAC_PI_2, b.depth * 0.23, p.y + 2.45, 1.5, 1.8, true, [0.80, 0.78, 0.72]);
                let (ox2, oz2) = rot_yaw(0.0, s_side * (b.depth * 0.5), b.yaw);
                let (tx2, tz2) = rot_yaw(1.0, 0.0, b.yaw);
                add_window_wall(&mut tris, p, (ox2, oz2), (tx2, tz2), b.yaw, b.w * 0.23, p.y + 2.45, 1.5, 1.8, true, [0.80, 0.78, 0.72]);
            }
        }
        BuildingKind::MarketStall => {
            for (sx, sz) in [(-1.0f32, -1.0f32), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)] {
                let (ox, oz) = rot_yaw(sx * b.w * 0.42, sz * b.depth * 0.42, b.yaw);
                add_box(tris, Vec3::new(p.x + ox, p.y, p.z + oz), 0.14, b.h, 0.14, b.yaw, 0.0, [0.30, 0.24, 0.17], Surface::Trunk);
            }
            add_box(tris, p, b.w + 0.7, 0.12, b.depth + 0.7, b.yaw, b.h, [0.46, 0.35, 0.20], Surface::Thatch);
        }
        BuildingKind::Shed => {
            add_box(tris, p, b.w, b.h, b.depth, b.yaw, 0.0, [0.47, 0.48, 0.51], Surface::MetalRoof);
            add_gable_roof(tris, p, b.w, b.depth, p.y + b.h, p.y + b.h + 0.9, b.yaw, [0.32, 0.33, 0.36], Surface::MetalRoof);
        }
    }
}

/// Height of the *rendered* terrain mesh (flat facets over the 32 m sample
/// grid) at (x, z). Anything draped on the ground must sit on this, not on
/// the bilinear `terrain.height`, or the facets poke through it.
fn facet_height(world: &World, x: f32, z: f32) -> f32 {
    let step = crate::terrain::WORLD_SIZE / 128.0;
    let ix = (x / step).floor().clamp(0.0, 127.0) as usize;
    let iz = (z / step).floor().clamp(0.0, 127.0) as usize;
    let x0 = ix as f32 * step;
    let z0 = iz as f32 * step;
    let h00 = world.terrain.height(x0, z0);
    let h10 = world.terrain.height(x0 + step, z0);
    let h01 = world.terrain.height(x0, z0 + step);
    let h11 = world.terrain.height(x0 + step, z0 + step);
    let fx = (x - x0) / step;
    let fz = (z - z0) / step;
    // same diagonal split as the terrain pass: (p00,p10,p01) / (p10,p11,p01)
    if fx + fz <= 1.0 {
        h00 * (1.0 - fx - fz) + h10 * fx + h01 * fz
    } else {
        h10 * (1.0 - fz) + h11 * (fx + fz - 1.0) + h01 * (1.0 - fx)
    }
}

/// One window opening on a wall face: timber frame, inset glass, cross
/// mullions, sill and louvred shutters. Two windows are placed per face,
/// symmetric about the face centre.
///  - `face_off`   : world offset from building base centre to the face centre
///  - `tangent`    : unit vector along the wall
///  - `tangent_yaw`: box yaw aligning box-local-x with the wall
///  - `spacing`    : half-spacing between the two windows
fn add_window_wall(
    tris: &mut Vec<Tri>,
    base: Vec3,
    face_off: (f32, f32),
    tangent: (f32, f32),
    tangent_yaw: f32,
    spacing: f32,
    y_center: f32,
    win_w: f32,
    win_h: f32,
    warm: bool,
    shutter: [f32; 3],
) {
    let fl = (face_off.0 * face_off.0 + face_off.1 * face_off.1).sqrt().max(1.0e-4);
    let nx = face_off.0 / fl;
    let nz = face_off.1 / fl;
    let fcx = base.x + face_off.0;
    let fcz = base.z + face_off.1;
    let frame = [0.23, 0.17, 0.11];
    let glass_col = if warm { [0.58, 0.34, 0.13] } else { [0.10, 0.13, 0.16] };
    let glass_class = if warm { Surface::GlassWarm } else { Surface::Glass };
    for off in [-spacing, spacing] {
        let tx0 = fcx + tangent.0 * off;
        let tz0 = fcz + tangent.1 * off;
        let y0 = y_center - win_h * 0.5;
        // frame
        add_box(tris, Vec3::new(tx0 + nx * 0.045, y0, tz0 + nz * 0.045), win_w, win_h, 0.10, tangent_yaw, 0.0, frame, Surface::Trunk);
        // glass (proud of the frame back, recessed behind its front)
        add_box(tris, Vec3::new(tx0 + nx * 0.095, y0 + 0.085, tz0 + nz * 0.095), win_w - 0.17, win_h - 0.17, 0.05, tangent_yaw, 0.0, glass_col, glass_class);
        // mullions
        add_box(tris, Vec3::new(tx0 + nx * 0.125, y0 + 0.085, tz0 + nz * 0.125), 0.055, win_h - 0.17, 0.028, tangent_yaw, 0.0, frame, Surface::Trunk);
        add_box(tris, Vec3::new(tx0 + nx * 0.125, y_center - 0.0275, tz0 + nz * 0.125), win_w - 0.17, 0.055, 0.028, tangent_yaw, 0.0, frame, Surface::Trunk);
        // sill
        add_box(tris, Vec3::new(tx0 + nx * 0.075, y0 - 0.075, tz0 + nz * 0.075), win_w + 0.16, 0.075, 0.14, tangent_yaw, 0.0, [0.74, 0.72, 0.66], Surface::Plaster);
        // louvred shutters flanking the opening
        for s in [-1.0f32, 1.0] {
            add_box(
                tris,
                Vec3::new(tx0 + nx * 0.03 + tangent.0 * s * (win_w * 0.5 + 0.19), y0 - 0.02, tz0 + nz * 0.03 + tangent.1 * s * (win_w * 0.5 + 0.19)),
                0.32,
                win_h + 0.05,
                0.05,
                tangent_yaw,
                0.0,
                shutter,
                Surface::Shutter,
            );
        }
    }
}

/// Door on a hash-picked ±X face: frame, recessed plank panel, lintel.
fn add_house_door(tris: &mut Vec<Tri>, b: &Building, p: Vec3) {
    let side = if vnoise(p.x * 0.071 + 3.3, p.z * 0.067 + 8.8) > 0.5 { 1.0f32 } else { -1.0 };
    let (ox, oz) = rot_yaw(side * (b.w * 0.5), 0.0, b.yaw);
    let fl = (ox * ox + oz * oz).sqrt().max(1.0e-4);
    let nx = ox / fl;
    let nz = oz / fl;
    let frame = [0.23, 0.17, 0.11];
    let dx = p.x + ox;
    let dz = p.z + oz;
    let door_yaw = b.yaw + std::f32::consts::FRAC_PI_2;
    add_box(tris, Vec3::new(dx + nx * 0.05, p.y, dz + nz * 0.05), 1.04, 2.12, 0.09, door_yaw, 0.0, frame, Surface::Trunk);
    add_box(tris, Vec3::new(dx + nx * 0.10, p.y, dz + nz * 0.10), 0.80, 1.94, 0.06, door_yaw, 0.0, [0.17, 0.13, 0.085], Surface::PlankWall);
    // step stone
    add_box(tris, Vec3::new(dx + nx * 0.42, p.y - 0.06, dz + nz * 0.42), 1.1, 0.16, 0.55, door_yaw, 0.0, [0.50, 0.49, 0.46], Surface::Stone);
}

/// Lay an earth-road ribbon over the terrain along a (slightly S-curved)
/// path, conforming to the ground. Roads stay straight for collision and
/// query purposes; only the rendered surface sways, by at most ~3 m.
/// `skip` holds t-intervals [0,1] to leave unpaved (bridged water crossings);
/// the sway fades to zero across them so the ribbon meets the abutments squarely.
fn add_road_ribbon(tris: &mut Vec<Tri>, world: &World, r: &crate::settlements::Road, skip: &[(f32, f32)]) {
    let dx = r.bx - r.ax;
    let dz = r.bz - r.az;
    let len = (dx * dx + dz * dz).sqrt();
    if len < 30.0 {
        return;
    }
    let dir = Vec3::new(dx / len, 0.0, dz / len);
    let perp = Vec3::new(-dir.z, 0.0, dir.x);
    let hw = r.width * 0.5 + 0.4;
    let phase = (r.ax * 0.61 + r.bz * 0.29).sin() * 2.1;
    let sway = |t: f32| (t * 0.0105 + phase).sin() * 3.1;
    // 0 at a bridged interval, ramping back to full sway over ~16 m past its edge
    let sway_scale = |tp: f32| -> f32 {
        let mut s = 1.0f32;
        for &(a, b) in skip {
            let d = if tp >= a && tp <= b {
                0.0
            } else {
                (tp - a).abs().min((tp - b).abs())
            };
            let ramp = smoothstepf(0.0, 1.0, (d * len / 16.0).min(1.0));
            if ramp < s {
                s = ramp;
            }
        }
        s
    };
    let in_skip = |tp: f32| skip.iter().any(|&(a, b)| tp >= a && tp <= b);
    let corner = |cx: f32, cz: f32| -> Vec3 { Vec3::new(cx, facet_height(world, cx, cz) + 0.45, cz) };

    let mut t = 0.0f32;
    let step = 9.0f32;
    let mut prev_l = corner(r.ax - perp.x * hw + perp.x * sway(0.0) * sway_scale(0.0), r.az - perp.z * hw + perp.z * sway(0.0) * sway_scale(0.0));
    let mut prev_c = Vec3::new(r.ax + perp.x * sway(0.0) * sway_scale(0.0), 0.0, r.az + perp.z * sway(0.0) * sway_scale(0.0));
    let mut prev_r = corner(r.ax + perp.x * hw + perp.x * sway(0.0) * sway_scale(0.0), r.az + perp.z * hw + perp.z * sway(0.0) * sway_scale(0.0));
    while t < len {
        t = (t + step).min(len);
        let tp = t / len;
        let off = sway(t) * sway_scale(tp);
        let cx = r.ax + dir.x * t + perp.x * off;
        let cz = r.az + dir.z * t + perp.z * off;
        let cur_l = corner(cx - perp.x * hw, cz - perp.z * hw);
        let cur_r = corner(cx + perp.x * hw, cz + perp.z * hw);
        if !in_skip(tp) && !in_skip(((t - step).max(0.0)) / len) {
            let mid = (prev_c + Vec3::new(cx, 0.0, cz)) * 0.5;
            let aux = mid.x * perp.x + mid.z * perp.z;
            // lit normal ~ up; ribbons follow terrain slope only in y
            let n = face_normal(prev_l, prev_r, cur_r);
            let l = lit(n, [1.0, 1.0, 1.0])[0];
            let c = [0.46 * l, 0.38 * l, 0.27 * l];
            add_tri_road(tris, prev_l, prev_r, cur_r, c, perp, aux);
            add_tri_road(tris, prev_l, cur_r, cur_l, c, perp, aux);
        }
        prev_l = cur_l;
        prev_r = cur_r;
        prev_c = Vec3::new(cx, 0.0, cz);
    }
}

/// Teak telegraph poles marching along the main road — and the wires between
/// them. Returns crossbar end anchors (left, right) per pole, in order, so the
/// caller can string sagging catenaries between consecutive poles.
fn add_power_poles(tris: &mut Vec<Tri>, world: &World, r: &crate::settlements::Road) -> Vec<(Vec3, Vec3)> {
    let mut anchors: Vec<(Vec3, Vec3)> = Vec::new();
    let dx = r.bx - r.ax;
    let dz = r.bz - r.az;
    let len = (dx * dx + dz * dz).sqrt();
    if len < 60.0 {
        return anchors;
    }
    let dir = Vec3::new(dx / len, 0.0, dz / len);
    let perp = Vec3::new(-dir.z, 0.0, dir.x);
    let phase = (r.ax * 0.61 + r.bz * 0.29).sin() * 2.1;
    let sway = |t: f32| (t * 0.0105 + phase).sin() * 3.1;
    let mut t = 22.0f32;
    let mut idx = 0u32;
    while t < len - 20.0 {
        let off = sway(t);
        let x = r.ax + dir.x * t + perp.x * (off + r.width * 0.5 + 0.9);
        let z = r.az + dir.z * t + perp.z * (off + r.width * 0.5 + 0.9);
        let in_settlement = world.layout.settlements.iter().any(|s| {
            let d2 = (s.center.x - x).powi(2) + (s.center.z - z).powi(2);
            d2 < (s.radius * 0.62) * (s.radius * 0.62)
        });
        // poles stand clear of every water corridor
        let in_river = crate::terrain::water_half_distance(world.seed, x, z) < 40.0;
        if !in_settlement && !in_river {
            let y = facet_height(world, x, z) - 0.2;
            let pole = [0.16, 0.12, 0.08];
            add_box(tris, Vec3::new(x, y, z), 0.17, 5.7, 0.17, 0.0, 0.0, pole, Surface::Trunk);
            add_box(tris, Vec3::new(x, y + 5.15, z), 1.55, 0.13, 0.13, dx.atan2(-dz), 0.0, pole, Surface::Trunk);
            // crossbar insulators (ceramic nubs)
            for sx in [-0.55f32, 0.0, 0.55] {
                add_box(tris, Vec3::new(x + perp.x * sx, y + 5.28, z + perp.z * sx), 0.09, 0.12, 0.09, 0.0, 0.0, [0.82, 0.80, 0.74], Surface::WallWhite);
            }
            if idx % 4 == 2 {
                add_box(tris, Vec3::new(x + 0.42, y + 4.35, z), 0.52, 0.72, 0.52, 0.0, 0.0, [0.24, 0.22, 0.20], Surface::MetalRoof);
            }
            anchors.push((
                Vec3::new(x - perp.x * 0.62, y + 5.34, z - perp.z * 0.62),
                Vec3::new(x + perp.x * 0.62, y + 5.34, z + perp.z * 0.62),
            ));
        }
        idx += 1;
        t += 44.0;
    }
    anchors
}

/// Point on a sagging wire span: parabola dipping `sag` at mid-span.
#[inline]
fn wire_point(a: Vec3, b: Vec3, t: f32, sag: f32) -> Vec3 {
    let p = a + (b - a) * t;
    Vec3::new(p.x, p.y - sag * 4.0 * t * (1.0 - t), p.z)
}

/// String one catenary run between two anchor points, approximated by
/// three near-horizontal segments (the sag slope is a few degrees).
fn add_wire_span(tris: &mut Vec<Tri>, a: Vec3, b: Vec3, sag: f32) {
    const SEGS: usize = 3;
    let wire = [0.085, 0.085, 0.095];
    for i in 0..SEGS {
        let t0 = i as f32 / SEGS as f32;
        let t1 = (i + 1) as f32 / SEGS as f32;
        let p0 = wire_point(a, b, t0, sag);
        let p1 = wire_point(a, b, t1, sag);
        let mid = (p0 + p1) * 0.5;
        let dx = p1.x - p0.x;
        let dz = p1.z - p0.z;
        let horiz = (dx * dx + dz * dz).sqrt();
        if horiz < 0.05 {
            continue;
        }
        let yaw = dx.atan2(dz);
        let seg = (p1 - p0).len() + 0.05;
        add_box(tris, Vec3::new(mid.x, mid.y - 0.0275, mid.z), 0.055, 0.055, seg, yaw, 0.0, wire, Surface::Dark);
    }
}

/// Timber-and-stone arch bridge over a water crossing: arched plank deck,
/// side skirts, guard rails, two stone piers standing in the water, and
/// abutment blocks at both ends.
fn add_bridge(tris: &mut Vec<Tri>, br: &crate::settlements::Bridge) {
    let len = br.length();
    let yaw = br.yaw();
    let dir_x = yaw.sin();
    let dir_z = yaw.cos();
    let perp_x = dir_z;
    let perp_z = -dir_x;
    let hw = br.width * 0.5;
    let n = ((len / 2.3) as usize).max(4);
    let deck_col = [0.46, 0.37, 0.24];
    let rail_col = [0.32, 0.25, 0.155];
    let skirt_col = [0.26, 0.20, 0.125];

    // deck + skirts + posts, segment by segment along the arch
    let mut prev: Option<(Vec3, Vec3)> = None;
    for i in 0..=n {
        let t = i as f32 / n as f32;
        let cx = br.ax + (br.bx - br.ax) * t;
        let cz = br.az + (br.bz - br.az) * t;
        let y = br.deck_y(t);
        let lp = Vec3::new(cx - perp_x * hw, y, cz - perp_z * hw);
        let rp = Vec3::new(cx + perp_x * hw, y, cz + perp_z * hw);
        if let Some((pl, pr)) = prev {
            add_quad(tris, [pl, lp, rp, pr], deck_col, Surface::BridgeWood);
            let skirt = 0.36;
            add_quad(tris, [Vec3::new(pl.x, pl.y - skirt, pl.z), Vec3::new(lp.x, lp.y - skirt, lp.z), lp, pl], skirt_col, Surface::PlankWall);
            add_quad(tris, [Vec3::new(pr.x, pr.y - skirt, pr.z), Vec3::new(rp.x, rp.y - skirt, rp.z), rp, pr], skirt_col, Surface::PlankWall);
        }
        if i % 2 == 0 {
            add_box(tris, lp, 0.11, 0.92, 0.11, 0.0, 0.0, rail_col, Surface::Trunk);
            add_box(tris, rp, 0.11, 0.92, 0.11, 0.0, 0.0, rail_col, Surface::Trunk);
        }
        prev = Some((lp, rp));
    }
    // two guard rails per side, following the arch
    for side in [-1.0f32, 1.0] {
        for rail_y in [0.50f32, 0.88] {
            let mut prev_r: Option<Vec3> = None;
            for i in 0..=n {
                let t = i as f32 / n as f32;
                let cx = br.ax + (br.bx - br.ax) * t;
                let cz = br.az + (br.bz - br.az) * t;
                let y = br.deck_y(t) + rail_y;
                let p = Vec3::new(cx + perp_x * hw * side, y, cz + perp_z * hw * side);
                if let Some(q) = prev_r {
                    let mid = (q + p) * 0.5;
                    let dx = p.x - q.x;
                    let dz = p.z - q.z;
                    let horiz = (dx * dx + dz * dz).sqrt();
                    if horiz > 0.05 {
                        let d = p - q;
                        let seg = d.len() + 0.06;
                        let ryaw = dx.atan2(dz);
                        add_box(tris, Vec3::new(mid.x, mid.y - 0.045, mid.z), 0.085, 0.09, seg, ryaw, 0.0, rail_col, Surface::BridgeWood);
                    }
                }
                prev_r = Some(p);
            }
        }
    }
    // stone piers standing in the water (cutwater cap included)
    for frac in [0.33f32, 0.66] {
        let px = br.ax + (br.bx - br.ax) * frac;
        let pz = br.az + (br.bz - br.az) * frac;
        let deck = br.deck_y(frac) - 0.30;
        add_frustum(tris, Vec3::new(px, 0.0, pz), 1.45, 1.05, 0.0, deck, 9, [0.52, 0.51, 0.48], Surface::Stone, false);
        add_box(tris, Vec3::new(px, deck - 0.24, pz), 2.0, 0.26, 2.0, yaw, 0.0, [0.46, 0.45, 0.42], Surface::Stone);
    }
    // abutments at both ends, buried into the banks
    for frac in [0.0f32, 1.0] {
        let px = br.ax + (br.bx - br.ax) * frac;
        let pz = br.az + (br.bz - br.az) * frac;
        let y = if frac < 0.5 { br.ya } else { br.yb };
        add_box(tris, Vec3::new(px, y - 1.2, pz), br.width + 0.7, 1.55, 1.5, yaw, 0.0, [0.50, 0.49, 0.46], Surface::Stone);
    }
}

/// Stepping stones across a shallow ford on a secondary road.
fn add_ford_stones(tris: &mut Vec<Tri>, world: &World, r: &crate::settlements::Road) {
    let len = r.length();
    if len < 40.0 {
        return;
    }
    for (t0, t1) in r.water_intervals(&world.terrain) {
        let cross = (t1 - t0) * len;
        if cross < 3.5 {
            continue;
        }
        let n = ((cross / 1.7) as usize).max(4);
        for i in 0..=n {
            let t = t0 + (t1 - t0) * (i as f32 / n as f32);
            let cx = r.ax + (r.bx - r.ax) * t;
            let cz = r.az + (r.bz - r.az) * t;
            let jx = (((cx * 12.9898 + cz * 78.233).sin() * 43758.5453).fract() + 1.0).fract() * 0.9 - 0.45;
            let jz = (((cx * 39.346 + cz * 11.135).sin() * 24634.6345).fract() + 1.0).fract() * 0.9 - 0.45;
            let top = 2.32 + ((cx * 3.1 + cz * 7.7).sin() * 0.5 + 0.5) * 0.22;
            add_frustum(tris, Vec3::new(cx + jx, 0.0, cz + jz), 0.58, 0.44, 0.9, top, 7, [0.47, 0.47, 0.45], Surface::Stone, true);
        }
    }
}

/// A stone well with a thatched rain cap at the village green. Visual only.
fn add_village_well(tris: &mut Vec<Tri>, world: &World, s: &crate::settlements::Settlement) {
    if s.kind != crate::settlements::SettlementKind::Village {
        return;
    }
    let base = Vec3::new(s.center.x, facet_height(world, s.center.x, s.center.z) - 0.15, s.center.z);
    add_frustum(tris, base, 1.18, 0.95, 0.0, 0.85, 10, [0.55, 0.54, 0.51], Surface::Stone, false);
    add_box(tris, base, 0.34, 0.06, 0.34, 0.0, 0.80, [0.08, 0.09, 0.09], Surface::Dark);
    for sx in [-1.0f32, 1.0] {
        add_box(tris, Vec3::new(base.x + sx * 0.92, base.y, base.z), 0.16, 2.15, 0.16, 0.0, 0.0, [0.30, 0.24, 0.17], Surface::Trunk);
    }
    add_pyramid_roof(tris, base, 2.1, 2.1, base.y + 2.2, base.y + 3.0, 0.0, [0.42, 0.32, 0.18], Surface::Thatch);
}

/// Build the full static triangle soup for the world (idempotent content; cheap to rebuild per shot).
pub fn build_scene(world: &World) -> Vec<Tri> {
    let mut tris = Vec::with_capacity(120_000);
    let terrain = &world.terrain;
    let n_cells = 128usize; // sample every 2nd heightmap cell
    let step = crate::terrain::WORLD_SIZE / n_cells as f32;
    let paddy = [0.58, 0.62, 0.27];
    let open = [0.43, 0.59, 0.28];
    let dense = [0.17, 0.42, 0.19];
    let sand = [0.60, 0.55, 0.42];
    let dirt = [0.44, 0.37, 0.26];

    let vertex_color = |x: f32, z: f32, h: f32| -> [f32; 3] {
        let density = terrain.jungle_density(x, z);
        let fine = vnoise(x * 0.011 + 5.3, z * 0.011 + 9.1); // break the big fbm ellipses up
        let jungle_t = ((density - 0.42) / 0.35 + (fine - 0.5) * 0.9).clamp(0.0, 1.0);
        let mut col = mix3(open, dense, jungle_t);
        if terrain.is_paddy(x, z) {
            col = mix3(col, paddy, 0.72);
        }
        let dry_macro = vnoise(x * 0.0058 + 11.3, z * 0.0058 + 2.9);
        col = mix3(col, [0.50, 0.47, 0.23], smoothstepf(0.56, 0.84, dry_macro) * 0.38);
        col = mix3(col, [0.17, 0.35, 0.17], smoothstepf(9.0, 3.5, h) * 0.38);
        let sand_p = crate::terrain::sand_proximity(terrain.seed, x, z);
        if sand_p > 0.05 && h < 3.6 {
            col = mix3(col, sand, 0.75 * sand_p);
        }
        for r in &world.layout.roads {
            let d = r.distance(x, z);
            if d < r.width + 1.2 {
                let t = 1.0 - (d / (r.width + 1.2)).clamp(0.0, 1.0);
                col = mix3(col, dirt, 0.85 * t);
            }
        }
        if h > 55.0 {
            let t = smoothstepf(55.0, 95.0, h);
            col = mix3(col, [0.40, 0.38, 0.44], (t * 0.85).min(1.0));
            let s = smoothstepf(100.0, 140.0, h);
            col = mix3(col, [0.92, 0.93, 0.95], s);
        }
        // per-cell value jitter for texture feel
        let jx = (x * 0.173).sin() * 0.5 + 0.5;
        let jz = (z * 0.211).sin() * 0.5 + 0.5;
        let jitter = 0.92 + 0.16 * (jx * jz);
        [col[0] * jitter, col[1] * jitter, col[2] * jitter]
    };

    let vertex_class = |x: f32, z: f32, h: f32| -> Surface {
        if h > 60.0 {
            return Surface::Rock;
        }
        if crate::terrain::sand_proximity(terrain.seed, x, z) > 0.35 && h < 3.6 {
            return Surface::Sand;
        }
        if terrain.is_paddy(x, z) {
            return Surface::Paddy;
        }
        for r in &world.layout.roads {
            if r.distance(x, z) < r.width + 1.7 {
                return Surface::Dirt;
            }
        }
        Surface::Grass
    };

    for iz in 0..n_cells {
        for ix in 0..n_cells {
            let x0 = ix as f32 * step;
            let z0 = iz as f32 * step;
            let x1 = x0 + step;
            let z1 = z0 + step;
            let h00 = terrain.height(x0, z0);
            let h10 = terrain.height(x1, z0);
            let h01 = terrain.height(x0, z1);
            let h11 = terrain.height(x1, z1);
            let c00 = vertex_color(x0, z0, h00);
            let c10 = vertex_color(x1, z0, h10);
            let c01 = vertex_color(x0, z1, h01);
            let c11 = vertex_color(x1, z1, h11);
            let surface = vertex_class((x0 + x1) * 0.5, (z0 + z1) * 0.5, (h00 + h11) * 0.5);
            let p00 = Vec3::new(x0, h00, z0);
            let p10 = Vec3::new(x1, h10, z0);
            let p01 = Vec3::new(x0, h01, z1);
            let p11 = Vec3::new(x1, h11, z1);
            let s00 = lit(terrain_normal(terrain, x0, z0), [1.0, 1.0, 1.0])[0];
            let s10 = lit(terrain_normal(terrain, x1, z0), [1.0, 1.0, 1.0])[0];
            let s01 = lit(terrain_normal(terrain, x0, z1), [1.0, 1.0, 1.0])[0];
            let s11 = lit(terrain_normal(terrain, x1, z1), [1.0, 1.0, 1.0])[0];
            let v00 = [c00[0] * s00, c00[1] * s00, c00[2] * s00];
            let v10 = [c10[0] * s10, c10[1] * s10, c10[2] * s10];
            let v01 = [c01[0] * s01, c01[1] * s01, c01[2] * s01];
            let v11 = [c11[0] * s11, c11[1] * s11, c11[2] * s11];
            add_tri_smooth(&mut tris, p00, p01, p10, [v00, v01, v10], surface);
            add_tri_smooth(&mut tris, p10, p01, p11, [v10, v01, v11], surface);
        }
    }

    // water ribbons: main east–west river, the big north–south river, and
    // two tributary gullies. Tiny y offsets avoid co-planar z-fighting at confluences.
    let water = [0.15, 0.38, 0.35];
    let push_strip = |tris: &mut Vec<Tri>, prev: Vec3, cur: Vec3, half: f32, perp: (f32, f32)| {
        let lq = Vec3::new(prev.x - perp.0 * half, prev.y, prev.z - perp.1 * half);
        let rq = Vec3::new(prev.x + perp.0 * half, prev.y, prev.z + perp.1 * half);
        let lp = Vec3::new(cur.x - perp.0 * half, cur.y, cur.z - perp.1 * half);
        let rp = Vec3::new(cur.x + perp.0 * half, cur.y, cur.z + perp.1 * half);
        // keep the normal facing up, whatever axis the banks lie on
        if perp.0 == 0.0 {
            add_quad(tris, [lq, rq, rp, lp], water, Surface::Water);
        } else {
            add_quad(tris, [lq, lp, rp, rq], water, Surface::Water);
        }
    };
    // main east–west river (runs along x: banks offset in z)
    {
        let mut prev: Option<Vec3> = None;
        let mut x = 0.0f32;
        while x <= crate::terrain::WORLD_SIZE {
            let z = crate::terrain::river_center_z(world.seed, x);
            let p = Vec3::new(x, crate::terrain::RIVER_WATER_Y, z);
            if let Some(q) = prev {
                push_strip(&mut tris, q, p, 17.6, (0.0, 1.0));
            }
            prev = Some(p);
            x += 28.0;
        }
    }
    // big north–south river (runs along z: banks offset in x)
    {
        let mut prev: Option<Vec3> = None;
        let mut z = 0.0f32;
        while z <= crate::terrain::WORLD_SIZE {
            let x = crate::terrain::river2_center_x(world.seed, z);
            let p = Vec3::new(x, crate::terrain::RIVER_WATER_Y - 0.012, z);
            if let Some(q) = prev {
                push_strip(&mut tris, q, p, 13.6, (1.0, 0.0));
            }
            prev = Some(p);
            z += 26.0;
        }
    }
    // northern tributary gully
    {
        let mouth = crate::terrain::river_center_z(world.seed, crate::terrain::WORLD_SIZE * 0.16);
        let mut prev: Option<Vec3> = None;
        let mut z = 0.0f32;
        while z <= mouth + 6.0 {
            let x = crate::terrain::stream1_center_x(world.seed, z);
            let p = Vec3::new(x, crate::terrain::RIVER_WATER_Y - 0.024, z);
            if let Some(q) = prev {
                push_strip(&mut tris, q, p, 3.5, (1.0, 0.0));
            }
            prev = Some(p);
            z += 12.0;
        }
    }
    // southern tributary gully
    {
        let mouth = crate::terrain::river_center_z(world.seed, crate::terrain::WORLD_SIZE * 0.86);
        let mut prev: Option<Vec3> = None;
        let mut z = crate::terrain::WORLD_SIZE;
        while z >= mouth - 6.0 {
            let x = crate::terrain::stream2_center_x(world.seed, z);
            let p = Vec3::new(x, crate::terrain::RIVER_WATER_Y - 0.024, z);
            if let Some(q) = prev {
                push_strip(&mut tris, q, p, 3.5, (1.0, 0.0));
            }
            prev = Some(p);
            z -= 12.0;
        }
    }

    // trees (every 2nd keeps tri counts sane for CPU raster)
    for (i, tree) in world.trees.iter().enumerate() {
        if i % 2 == 1 {
            continue;
        }
        let tree_y = facet_height(world, tree.pos.x, tree.pos.z) - 0.15;
        let tpos = Vec3::new(tree.pos.x, tree_y, tree.pos.z);
        add_shadow_blob(&mut tris, tree.pos.x, facet_height(world, tree.pos.x, tree.pos.z) - 0.15, tree.pos.z,
                        tree.canopy_radius * 1.30 + 0.4, tree.canopy_radius * 1.30 + 0.4, 0.0, [0.055, 0.062, 0.05]);
        match tree.kind {
            TreeKind::Canopy => {
                let green = mix3([0.13, 0.30, 0.16], [0.24, 0.42, 0.21], tree.tint);
                add_cone(&mut tris, tpos, tree.canopy_radius, 1.15, tree.height, 7, green, Surface::Foliage);
                let crown = Vec3::new(tpos.x + tree.canopy_radius * 0.26, tpos.y + tree.height * 0.55, tpos.z + tree.canopy_radius * 0.2);
                add_cone(&mut tris, crown, tree.canopy_radius * 0.60, 0.0, tree.height * 0.50, 6, mix3(green, [0.30, 0.48, 0.24], 0.6), Surface::Foliage);
                add_box(&mut tris, tpos, tree.trunk_radius * 2.0, 1.6, tree.trunk_radius * 2.0, 0.0, 0.0, [0.26, 0.20, 0.13], Surface::Trunk);
            }
            TreeKind::Broad => {
                let green = mix3([0.17, 0.32, 0.14], [0.34, 0.44, 0.20], tree.tint);
                add_cone(&mut tris, tpos, tree.canopy_radius, 1.0, tree.height * 0.58, 8, green, Surface::Foliage);
                add_cone(&mut tris, tpos, tree.canopy_radius * 0.72, tree.height * 0.34, tree.height, 8, mix3(green, [0.42, 0.50, 0.24], 0.5), Surface::Foliage);
                add_box(&mut tris, tpos, tree.trunk_radius * 2.4, 1.9, tree.trunk_radius * 2.4, 0.0, 0.0, [0.28, 0.21, 0.13], Surface::Trunk);
            }
            TreeKind::Bamboo => {
                let culm = [0.52, 0.55, 0.30];
                let leaf = mix3([0.24, 0.40, 0.16], [0.37, 0.51, 0.22], tree.tint);
                let offs = [(0.45f32, 0.15f32), (-0.38, 0.30), (0.05, -0.48)];
                for (ox, oz) in offs {
                    let p = Vec3::new(tpos.x + ox, tpos.y, tpos.z + oz);
                    let h = tree.height * (0.80 + 0.22 * (ox * 7.0 + oz * 13.0).sin().abs());
                    add_box(&mut tris, p, 0.13, h, 0.13, 0.0, 0.0, culm, Surface::Trunk);
                    add_cone(&mut tris, Vec3::new(p.x, p.y + h * 0.70, p.z), 0.45, 0.0, 1.7, 5, leaf, Surface::Foliage);
                }
            }
            TreeKind::Teak => {
                // tall straight grey-brown bole, compact oval crown high up
                let trunk_h = tree.height * 0.64;
                add_box(&mut tris, tpos, tree.trunk_radius * 2.0, trunk_h, tree.trunk_radius * 2.0, 0.0, 0.0, [0.31, 0.27, 0.23], Surface::Trunk);
                let green = mix3([0.21, 0.35, 0.15], [0.34, 0.46, 0.19], tree.tint);
                let crown = Vec3::new(tpos.x, tpos.y + trunk_h * 0.80, tpos.z);
                add_cone(&mut tris, crown, tree.canopy_radius, 0.0, tree.height - trunk_h * 0.80 + tree.height * 0.16, 7, green, Surface::Foliage);
                let top = Vec3::new(tpos.x, tpos.y + tree.height * 0.84, tpos.z);
                add_cone(&mut tris, top, tree.canopy_radius * 0.58, 0.0, tree.height * 0.17, 6, mix3(green, [0.42, 0.50, 0.22], 0.55), Surface::Foliage);
            }
            TreeKind::Toddy => {
                // palmyra palm: ringed grey trunk + fan of arching fronds
                add_frustum(&mut tris, tpos, tree.trunk_radius * 1.55, tree.trunk_radius * 1.05, 0.0, tree.height, 7, [0.42, 0.38, 0.31], Surface::Trunk, false);
                let apex = Vec3::new(tpos.x, tpos.y + tree.height, tpos.z);
                let frond = mix3([0.28, 0.44, 0.17], [0.41, 0.53, 0.21], tree.tint);
                let n_fronds = 9;
                for fi in 0..n_fronds {
                    let a = fi as f32 * 6.2831853 / n_fronds as f32 + tree.tint * 1.7;
                    add_frond(&mut tris, apex, a, tree.canopy_radius * 1.45, 0.36, 0.42, frond);
                }
            }
            TreeKind::Shrub => {
                // scrub — sometimes magenta bougainvillea spilling over the fence line
                let col = if tree.tint > 0.75 {
                    [0.68, 0.21, 0.44]
                } else {
                    mix3([0.20, 0.36, 0.16], [0.33, 0.45, 0.19], tree.tint)
                };
                add_cone(&mut tris, tpos, tree.canopy_radius, 0.0, tree.height, 6, col, Surface::Foliage);
            }
        }
    }

    // buildings
    for s in &world.layout.settlements {
        for b in &s.buildings {
            push_building(&mut tris, world, b);
        }
        add_village_well(&mut tris, world, s);
    }

    // road ribbons + main-road power line poles and wires; secondary roads ford
    for (i, road) in world.layout.roads.iter().enumerate() {
        let skip: Vec<(f32, f32)> = if i == 0 { road.water_intervals(&world.terrain) } else { Vec::new() };
        add_road_ribbon(&mut tris, world, road, &skip);
        if i == 0 {
            let poles = add_power_poles(&mut tris, world, road);
            for pair in poles.windows(2) {
                add_wire_span(&mut tris, pair[0].0, pair[1].0, 0.85);
                add_wire_span(&mut tris, pair[0].1, pair[1].1, 0.85);
            }
        } else {
            add_ford_stones(&mut tris, world, road);
        }
    }
    // timber arch bridges over the main road's water crossings
    for b in &world.layout.bridges {
        add_bridge(&mut tris, b);
    }
    tris
}

pub struct Camera {
    pub eye: Vec3,
    pub fwd: Vec3,
}

fn camera_basis(fwd: Vec3) -> (Vec3, Vec3) {
    let fwd = fwd.normalize();
    let world_up = Vec3::new(0.0, 1.0, 0.0);
    let right = world_up.cross(fwd).normalize();
    let up = fwd.cross(right).normalize();
    (right, up)
}

/// Per-pixel sky: warm horizon haze, steel-blue zenith, sun disk + halo.
/// Low-poly birds circling the sky — flapping dark silhouettes over the town.
fn add_birds(tris: &mut Vec<Tri>, center: Vec3, t: f32) {
    let n = 7usize;
    for i in 0..n {
        let fi = i as f32;
        let ang = t * 0.25 + fi * 0.8976;
        let radius = 30.0 + (i % 3) as f32 * 11.0;
        let lane = ((i * 37) % 13) as f32;
        let bob = (t * 0.9 + fi * 1.7).sin() * 2.2;
        let pos = Vec3::new(
            center.x + ang.cos() * radius,
            center.y + (lane - 6.0) * 0.8 + bob,
            center.z + ang.sin() * radius,
        );
        let hdg = Vec3::new(-ang.sin(), 0.0, ang.cos());
        let perp = Vec3::new(hdg.z, 0.0, -hdg.x);
        let lift = (t * 5.2 + fi * 2.1).sin() * 1.5;
        let nose = Vec3::new(pos.x + hdg.x * 1.35, pos.y, pos.z + hdg.z * 1.35);
        let tail = Vec3::new(pos.x - hdg.x * 1.3, pos.y + 0.12, pos.z - hdg.z * 1.3);
        let tip_l = Vec3::new(pos.x + perp.x * 2.0, pos.y + lift, pos.z + perp.z * 2.0);
        let tip_r = Vec3::new(pos.x - perp.x * 2.0, pos.y + lift, pos.z - perp.z * 2.0);
        let c = [0.11, 0.11, 0.13];
        add_tri(tris, nose, tail, tip_l, lit(face_normal(nose, tail, tip_l), c), Surface::Dark);
        add_tri(tris, nose, tip_r, tail, lit(face_normal(nose, tip_r, tail), c), Surface::Dark);
    }
}

/// Heightfield relief: perturb the face normal with the analytic gradient of a
/// procedural noise 'micro heightmap', re-dot with the sun, and return a shading
/// multiplier for ground classes. Same principle as three.js BUMPMAP, but the
/// height field is procedural so no texture fetch / TBN frame is needed.
/// Returns exactly 1.0 for non-ground classes (early out, zero noise cost).
fn relief_factor(n: Vec3, wp: Vec3, class: Surface, dist: f32) -> f32 {
    let (freq, amp) = match class {
        Surface::Grass => (2.1f32, 0.30f32),
        Surface::Paddy => (2.8, 0.16),
        Surface::Dirt => (1.4, 0.40),
        Surface::Sand => (1.6, 0.20),
        Surface::Road => (2.4, 0.22),
        _ => return 1.0,
    };
    // fade the micro-relief out with distance — far ground must stay smooth
    let fade = 1.0 - smoothstepf(35.0, 210.0, dist);
    if fade <= 0.01 {
        return 1.0;
    }
    let e = 0.30f32;
    let h0 = vnoise(wp.x * freq, wp.z * freq);
    let hx = vnoise((wp.x + e) * freq, wp.z * freq);
    let hz = vnoise(wp.x * freq, (wp.z + e) * freq);
    let g = Vec3::new(-(hx - h0) / e * amp, 1.0, -(hz - h0) / e * amp).normalize();
    let sun = SUN.normalize();
    1.0 + (0.74 + 0.34 * (0.5 * g.dot(sun) + 0.5 * n.dot(sun)) - 1.0) * fade
}

/// Flat contact-shadow ellipse just above the facet (12 tris).
fn add_shadow_blob(tris: &mut Vec<Tri>, cx: f32, cy: f32, cz: f32, rx: f32, rz: f32, yaw: f32, color: [f32; 3]) {
    let y = cy + 0.045;
    let seg = 12;
    let (s, c) = (yaw.sin(), yaw.cos());
    let mut ring = Vec::with_capacity(seg);
    for i in 0..seg {
        let a = i as f32 / seg as f32 * std::f32::consts::TAU;
        let lx = a.cos() * rx;
        let lz = a.sin() * rz;
        ring.push(Vec3::new(cx + lx * c + lz * s, y, cz - lx * s + lz * c));
    }
    let centre = Vec3::new(cx, y, cz);
    for i in 0..seg {
        let j = (i + 1) % seg;
        add_tri(tris, centre, ring[i], ring[j], color, Surface::Shadow);
    }
}

/// One low-poly octahedron puff (8 tris).
fn add_octahedron(tris: &mut Vec<Tri>, c: Vec3, rx: f32, ry: f32, rz: f32, color: [f32; 3]) {
    let top = Vec3::new(c.x, c.y + ry, c.z);
    let bot = Vec3::new(c.x, c.y - ry, c.z);
    let eq = [
        Vec3::new(c.x + rx, c.y, c.z),
        Vec3::new(c.x, c.y, c.z + rz),
        Vec3::new(c.x - rx, c.y, c.z),
        Vec3::new(c.x, c.y, c.z - rz),
    ];
    for i in 0..4 {
        let j = (i + 1) % 4;
        let n1 = face_normal(top, eq[i], eq[j]);
        add_tri(tris, top, eq[i], eq[j], lit(n1, color), Surface::Cloud);
        let n2 = face_normal(bot, eq[j], eq[i]);
        add_tri(tris, bot, eq[j], eq[i], lit(n2, color), Surface::Cloud);
    }
}

/// A few hard-edged geometric clouds — the futurist low-poly signature.
fn add_clouds(tris: &mut Vec<Tri>) {
    let spots: [(f32, f32, f32, f32); 6] = [
        (650.0, 185.0, 1450.0, 1.0),
        (1500.0, 235.0, 3300.0, 1.3),
        (2350.0, 175.0, 800.0, 0.9),
        (3350.0, 215.0, 2650.0, 1.15),
        (1050.0, 255.0, 3550.0, 1.0),
        (2900.0, 150.0, 1500.0, 0.8),
    ];
    for (cx, cy, cz, s) in spots {
        let c = Vec3::new(cx, cy, cz);
        add_octahedron(tris, c, 26.0 * s, 5.5 * s, 11.0 * s, [0.93, 0.94, 0.97]);
        add_octahedron(tris, Vec3::new(cx - 16.0 * s, cy - 2.0 * s, cz + 6.0 * s), 13.0 * s, 3.8 * s, 7.0 * s, [0.88, 0.90, 0.94]);
        add_octahedron(tris, Vec3::new(cx + 17.0 * s, cy - 1.5 * s, cz - 5.0 * s), 14.0 * s, 4.2 * s, 7.5 * s, [0.90, 0.92, 0.96]);
    }
}

fn fill_sky(fb: &mut Framebuffer, right: Vec3, up: Vec3, fwd: Vec3, fov_deg: f32) {
    let w = fb.width as f32;
    let h = fb.height as f32;
    let aspect = w / h;
    let f = 1.0 / (fov_deg * 0.5).to_radians().tan();
    let sun = SUN.normalize();
    let horizon = [0.80, 0.80, 0.73];
    let zenith = [0.08, 0.31, 0.82];
    let haze = [0.88, 0.83, 0.69];
    for y in 0..fb.height {
        let ndc_y = (h * 0.5 - (y as f32 + 0.5)) / (h * 0.5) / f;
        for x in 0..fb.width {
            let ndc_x = ((x as f32 + 0.5) - w * 0.5) / (w * 0.5) * aspect / f;
            let ray = (right * ndc_x + up * ndc_y + fwd).normalize();
            let t = ray.y.clamp(0.0, 1.0).powf(0.58);
            let mut col = mix3(horizon, zenith, t);
            // warm haze clinging to the horizon line
            let warm = (1.0 - (ray.y.abs() * 6.2).min(1.0)).powf(2.1) * 0.42;
            col = mix3(col, haze, warm);
            // sun disk + bloom
            let s = ray.dot(sun).max(0.0);
            let halo = s.powf(11.0) * 0.24;
            let disk = s.powf(950.0) * 2.6 + s.powf(170.0) * 0.8;
            col = [
                col[0] + halo * 0.98 + disk,
                col[1] + halo * 0.83 + disk * 0.97,
                col[2] + halo * 0.55 + disk * 0.80,
            ];
            let o = (y * fb.width + x) * 3;
            fb.pixels[o] = (col[0].clamp(0.0, 1.0) * 255.0) as u8;
            fb.pixels[o + 1] = (col[1].clamp(0.0, 1.0) * 255.0) as u8;
            fb.pixels[o + 2] = (col[2].clamp(0.0, 1.0) * 255.0) as u8;
        }
    }
}

fn rasterize(fb: &mut Framebuffer, tris: &[Tri], eye: Vec3, fwd: Vec3, width: usize, height: usize, fov_deg: f32) {
    let w = width as f32;
    let h = height as f32;
    let aspect = w / h;
    let f = 1.0 / (fov_deg * 0.5).to_radians().tan();

    // camera basis — right-handed, forward is view direction
    let fwd = fwd.normalize();
    let (right, up) = camera_basis(fwd);

    let view = Mat4::from_translation_rotation(eye, right, up, fwd);

    for tri in tris {
        // transform to view space
        let va = view.transform_point(tri.a);
        let vb = view.transform_point(tri.b);
        let vc = view.transform_point(tri.c);

        // reject only if ALL vertices lie behind the near plane or ALL lie
        // beyond the far plane — straddling triangles are clipped, not skipped.
        let zmin = va.z.min(vb.z).min(vc.z);
        let zmax = va.z.max(vb.z).max(vc.z);
        if zmin > -NEAR || zmax < -FAR {
            continue;
        }

        // near-plane clip (Sutherland–Hodgman against z = -NEAR)
        let mut poly = [va, vb, vc].to_vec();
        let mut poly_w = [tri.a, tri.b, tri.c].to_vec();
        let mut out: Vec<Vec3> = Vec::with_capacity(4);
        let mut out_w: Vec<Vec3> = Vec::with_capacity(4);
        let plane = -NEAR;
        for i in 0..poly.len() {
            let cur = poly[i];
            let prev = poly[(i + poly.len() - 1) % poly.len()];
            let cur_w = poly_w[i];
            let prev_w = poly_w[(i + poly_w.len() - 1) % poly_w.len()];
            let cur_in = cur.z <= plane;
            let prev_in = prev.z <= plane;
            if cur_in != prev_in {
                let t = (prev.z - plane) / (prev.z - cur.z);
                out.push(prev + (cur - prev) * t);
                out_w.push(prev_w + (cur_w - prev_w) * t);
            }
            if cur_in {
                out.push(cur);
                out_w.push(cur_w);
            }
        }
        if out.len() < 3 {
            continue;
        }
        poly = out;
        poly_w = out_w;
        // fog factor from centroid depth
        let depth = -(poly.iter().map(|p| p.z).sum::<f32>() / poly.len() as f32);
        let fog = ((depth - 320.0) / (FAR - 320.0)).clamp(0.0, 1.0).powf(1.35);

        // flat face normal (used for water-glint / gold-shine / glass reflections per pixel)
        let tri_n = face_normal(tri.a, tri.b, tri.c);
        let is_water = tri.class == Surface::Water;
        let is_gold = tri.class == Surface::Gold;
        let is_glass = tri.class == Surface::Glass || tri.class == Surface::GlassWarm;
        let glass_warm = tri.class == Surface::GlassWarm;

        for i in 1..(poly.len() - 1) {
            let pts = [poly[0], poly[i], poly[i + 1]];
            let pts_w = [poly_w[0], poly_w[i], poly_w[i + 1]];
            // project
            let mut sp = [[0.0f32; 2]; 3];
            let mut inv_z = [0.0f32; 3];
            for (j, v) in pts.iter().enumerate() {
                let iz = 1.0 / (-v.z);
                sp[j] = [
                    (0.5 + 0.5 * (f / aspect) * v.x * iz) * w,
                    (0.5 - 0.5 * f * v.y * iz) * h,
                ];
                inv_z[j] = iz;
            }
            let area = edge(sp[0], sp[1], sp[2]);
            if area.abs() < 1.0e-6 {
                continue;
            }
            let sign = area.signum();
            let min_x = sp.iter().map(|p| p[0]).fold(f32::INFINITY, f32::min).max(0.0);
            let max_x = sp.iter().map(|p| p[0]).fold(0.0f32, f32::max).min(w - 1.0);
            let min_y = sp.iter().map(|p| p[1]).fold(f32::INFINITY, f32::min).max(0.0);
            let max_y = sp.iter().map(|p| p[1]).fold(0.0f32, f32::max).min(h - 1.0);

            let mut y = min_y as usize;
            while (y as f32) <= max_y {
                let py = y as f32 + 0.5;
                let mut x = min_x as usize;
                while (x as f32) <= max_x {
                    let px = x as f32 + 0.5;
                    let e0 = edge(sp[1], sp[2], [px, py]) * sign;
                    let e1 = edge(sp[2], sp[0], [px, py]) * sign;
                    let e2 = edge(sp[0], sp[1], [px, py]) * sign;
                    if e0 >= 0.0 && e1 >= 0.0 && e2 >= 0.0 {
                        let w0 = e0 / area.abs();
                        let w1 = e1 / area.abs();
                        let w2 = e2 / area.abs();
                        let z = w0 * inv_z[0] + w1 * inv_z[1] + w2 * inv_z[2];
                        let idx = y * width + x;
                        if z > fb.zbuffer[idx] {
                            fb.zbuffer[idx] = z;
                            let inv = 1.0 / z.max(1.0e-6);
                            let wp = Vec3::new(
                                (w0 * pts_w[0].x * inv_z[0] + w1 * pts_w[1].x * inv_z[1] + w2 * pts_w[2].x * inv_z[2]) * inv,
                                (w0 * pts_w[0].y * inv_z[0] + w1 * pts_w[1].y * inv_z[1] + w2 * pts_w[2].y * inv_z[2]) * inv,
                                (w0 * pts_w[0].z * inv_z[0] + w1 * pts_w[1].z * inv_z[1] + w2 * pts_w[2].z * inv_z[2]) * inv,
                            );
                            let dist = (eye - wp).len();
                            let m = albedo_detail(tri.class, wp, tri.axis, tri.aux, dist);
                            let rf = relief_factor(tri_n, wp, tri.class, dist);
                            let base = match &tri.vcol {
                                Some(vc) => [
                                    vc[0][0] * w0 + vc[1][0] * w1 + vc[2][0] * w2,
                                    vc[0][1] * w0 + vc[1][1] * w1 + vc[2][1] * w2,
                                    vc[0][2] * w0 + vc[1][2] * w1 + vc[2][2] * w2,
                                ],
                                None => tri.color,
                            };
                            let mut cr = base[0] * m[0] * rf;
                            let mut cg = base[1] * m[1] * rf;
                            let mut cb = base[2] * m[2] * rf;
                            if is_water || is_gold || is_glass {
                                let mut n = tri_n;
                                if is_water {
                                    n = Vec3::new(
                                        n.x + (wp.x * 0.21 + wp.z * 0.13).sin() * 0.16,
                                        n.y,
                                        n.z + (wp.z * 0.18 - wp.x * 0.06).cos() * 0.16,
                                    )
                                    .normalize();
                                }
                                let v = (eye - wp).normalize();
                                let hv = (v + SUN.normalize()).normalize();
                                let s = n.dot(hv).max(0.0);
                                let glint = if is_water {
                                    s.powf(120.0) * 1.05
                                } else if is_glass {
                                    s.powf(150.0) * 1.3
                                } else {
                                    s.powf(42.0) * 0.8
                                };
                                let sc = if is_water {
                                    [0.75f32, 0.78, 0.72]
                                } else if is_glass {
                                    [0.82, 0.90, 1.0]
                                } else {
                                    [1.0, 0.83, 0.42]
                                };
                                cr += sc[0] * glint;
                                cg += sc[1] * glint;
                                cb += sc[2] * glint;
                            }
                            if glass_warm {
                                // lamp-lit interior bleeding through the panes
                                cr += 0.34;
                                cg += 0.17;
                                cb += 0.045;
                            }
                            cr += (FOG_COLOR[0] - cr) * fog;
                            cg += (FOG_COLOR[1] - cg) * fog;
                            cb += (FOG_COLOR[2] - cb) * fog;
                            let o = idx * 3;
                            fb.pixels[o] = (cr.clamp(0.0, 1.0) * 255.0) as u8;
                            fb.pixels[o + 1] = (cg.clamp(0.0, 1.0) * 255.0) as u8;
                            fb.pixels[o + 2] = (cb.clamp(0.0, 1.0) * 255.0) as u8;
                        }
                    }
                    x += 1;
                }
                y += 1;
            }
        }
    }
}

#[inline]
fn edge(a: [f32; 2], b: [f32; 2], p: [f32; 2]) -> f32 {
    (p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])
}

pub struct Framebuffer {
    pub width: usize,
    pub height: usize,
    pub pixels: Vec<u8>, // RGB8
    pub zbuffer: Vec<f32>,
}

impl Framebuffer {
    pub fn new(width: usize, height: usize) -> Self {
        // pixels start black; fill_sky paints every pixel before rasterization
        Framebuffer {
            width,
            height,
            pixels: vec![0u8; width * height * 3],
            zbuffer: vec![0.0f32; width * height],
        }
    }
}

/// Global grade, three passes in one: ACES filmic curve (Narkowicz approx.),
/// saturation lift, and a subtle corner vignette. Cheap: pure per-pixel math.
fn vibrance(px: &mut [u8], width: usize, height: usize) {
    const SAT: f32 = 1.38;
    const EXP: f32 = 1.02;
    const VIG: f32 = 0.34;
    const CONTRAST: f32 = 1.07;
    let w = width as f32;
    let h = height as f32;
    for (i, chunk) in px.chunks_exact_mut(3).enumerate() {
        let vx = (i % width) as f32 / w - 0.5;
        let vy = (i / width) as f32 / h - 0.5;
        let d2 = (vx * vx + vy * vy) / 0.5;
        let vig = 1.0 - VIG * d2.powf(1.6);
        let r = chunk[0] as f32 / 255.0 * EXP;
        let g = chunk[1] as f32 / 255.0 * EXP;
        let b = chunk[2] as f32 / 255.0 * EXP;
        // Narkowicz 2015 ACES approximation — filmic highlight rolloff
        let r = (r * (2.51 * r + 0.03)) / (r * (2.43 * r + 0.59) + 0.14);
        let g = (g * (2.51 * g + 0.03)) / (g * (2.43 * g + 0.59) + 0.14);
        let b = (b * (2.51 * b + 0.03)) / (b * (2.43 * b + 0.59) + 0.14);
        let l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        let r = ((l + (r - l) * SAT - 0.5) * CONTRAST + 0.5) * vig;
        let g = ((l + (g - l) * SAT - 0.5) * CONTRAST + 0.5) * vig;
        let b = ((l + (b - l) * SAT - 0.5) * CONTRAST + 0.5) * vig;
        chunk[0] = (r.clamp(0.0, 1.0) * 255.0) as u8;
        chunk[1] = (g.clamp(0.0, 1.0) * 255.0) as u8;
        chunk[2] = (b.clamp(0.0, 1.0) * 255.0) as u8;
    }
}

/// Render the current frame of `game` to a fresh RGB8 buffer.
pub fn render_game(game: &Game, width: usize, height: usize) -> Vec<u8> {
    let mut tris = build_scene(&game.world);
    add_clouds(&mut tris);
    {
        let town0 = game.world.layout.settlements[0].center;
        add_birds(&mut tris, Vec3::new(town0.x, 26.0, town0.z), game.time);
    }
    let eye = game.eye();
    let fwd = game.player.view_forward();
    let (right, up) = camera_basis(fwd);
    let mut fb = Framebuffer::new(width, height);
    fill_sky(&mut fb, right, up, fwd.normalize(), 68.0);
    rasterize(&mut fb, &tris, eye, fwd, width, height, 68.0);
    vibrance(&mut fb.pixels, width, height);
    fb.pixels
}

/// Aerial establishing shot (used for documentation/preview only).
pub fn render_aerial(world: &World, eye: Vec3, yaw: f32, pitch: f32, width: usize, height: usize) -> Vec<u8> {
    let mut tris = build_scene(world);
    add_clouds(&mut tris);
    let fwd = Vec3::new(yaw.sin() * pitch.cos(), pitch.sin(), yaw.cos() * pitch.cos()).normalize();
    let (right, up) = camera_basis(fwd);
    let mut fb = Framebuffer::new(width, height);
    fill_sky(&mut fb, right, up, fwd, 55.0);
    rasterize(&mut fb, &tris, eye, fwd, width, height, 55.0);
    vibrance(&mut fb.pixels, width, height);
    fb.pixels
}

// ─────────────────────────────── PNG writer ───────────────────────────────

fn crc32(data: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (i, e) in table.iter_mut().enumerate() {
        let mut c = i as u32;
        for _ in 0..8 {
            c = if c & 1 != 0 { 0xEDB8_8320 ^ (c >> 1) } else { c >> 1 };
        }
        *e = c;
    }
    let mut c = 0xFFFF_FFFFu32;
    for &b in data {
        c = table[((c ^ b as u32) & 0xFF) as usize] ^ (c >> 8);
    }
    c ^ 0xFFFF_FFFF
}

fn adler32(data: &[u8]) -> u32 {
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for chunk in data.chunks(5552) {
        for &byte in chunk {
            a += byte as u32;
            b += a;
        }
        a %= 65521;
        b %= 65521;
    }
    (b << 16) | a
}

fn write_chunk(w: &mut impl Write, tag: &[u8; 4], payload: &[u8]) -> io::Result<()> {
    w.write_all(&(payload.len() as u32).to_be_bytes())?;
    w.write_all(tag)?;
    w.write_all(payload)?;
    let mut crc_buf = Vec::with_capacity(4 + payload.len());
    crc_buf.extend_from_slice(tag);
    crc_buf.extend_from_slice(payload);
    w.write_all(&crc32(&crc_buf).to_be_bytes())?;
    Ok(())
}

pub fn write_png(path: &str, width: usize, height: usize, rgb: &[u8]) -> io::Result<()> {
    assert_eq!(rgb.len(), width * height * 3, "RGB buffer size mismatch");
    // PNG scanlines: one filter byte (0) per row
    let mut raw = Vec::with_capacity(height * (1 + width * 3));
    for y in 0..height {
        raw.push(0u8);
        raw.extend_from_slice(&rgb[y * width * 3..(y + 1) * width * 3]);
    }
    // zlib stream with stored (uncompressed) DEFLATE blocks
    let mut z = Vec::with_capacity(raw.len() + raw.len() / 65535 * 5 + 16);
    z.push(0x78);
    z.push(0x01);
    let mut offset = 0usize;
    while offset < raw.len() {
        let len = (raw.len() - offset).min(65535);
        let final_block = offset + len >= raw.len();
        z.push(if final_block { 0x01 } else { 0x00 });
        z.extend_from_slice(&(len as u16).to_le_bytes());
        z.extend_from_slice(&(!(len as u16)).to_le_bytes());
        z.extend_from_slice(&raw[offset..offset + len]);
        offset += len;
    }
    z.extend_from_slice(&adler32(&raw).to_be_bytes());

    let file = std::fs::File::create(path)?;
    let mut w = io::BufWriter::new(file);
    w.write_all(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])?;
    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&(width as u32).to_be_bytes());
    ihdr.extend_from_slice(&(height as u32).to_be_bytes());
    ihdr.push(8); // bit depth
    ihdr.push(2); // color type: truecolor RGB
    ihdr.push(0); // compression
    ihdr.push(0); // filter
    ihdr.push(0); // interlace
    write_chunk(&mut w, b"IHDR", &ihdr)?;
    write_chunk(&mut w, b"IDAT", &z)?;
    write_chunk(&mut w, b"IEND", &[])?;
    w.flush()
}
