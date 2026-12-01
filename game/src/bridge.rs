//! Shared engine core behind the C ABI (`jgame_*`) and the JNI glue
//! (`android_jni`). Desktop callers and unit tests use the same functions.
//!
//! The C-ABI surface uses plain C types only. The JNI surface lives in
//! `android_jni` and is compiled only for `target_os = "android"`.

use std::sync::Mutex;

use crate::physics::MoveInput;
use crate::sim::Game;

struct Engine {
    game: Option<Game>,
    keys: Keys,
}

#[derive(Default, Clone, Copy)]
struct Keys {
    forward: bool,
    back: bool,
    left: bool,
    right: bool,
    sprint: bool,
    crouch: bool,
    jump_pending: bool,
    look_dx: f32,
    look_dy: f32,
}

impl Engine {
    const fn empty() -> Self {
        Engine {
            game: None,
            keys: Keys {
                forward: false,
                back: false,
                left: false,
                right: false,
                sprint: false,
                crouch: false,
                jump_pending: false,
                look_dx: 0.0,
                look_dy: 0.0,
            },
        }
    }
}

static ENGINE: Mutex<Engine> = Mutex::new(Engine::empty());

fn with_engine<R>(f: impl FnOnce(&mut Engine) -> R) -> R {
    let mut eng = ENGINE.lock().unwrap_or_else(|p| p.into_inner());
    f(&mut eng)
}

pub(crate) fn engine_init(seed: u64) {
    with_engine(|eng| {
        eng.game = Some(Game::new(seed));
        eng.keys = Keys::default();
    });
}

pub(crate) fn engine_step(dt_seconds: f32) {
    with_engine(|eng| {
        let keys = eng.keys;
        if let Some(game) = eng.game.as_mut() {
            let input = MoveInput {
                forward: keys.forward,
                back: keys.back,
                left: keys.left,
                right: keys.right,
                sprint: keys.sprint,
                jump: keys.jump_pending,
                crouch: keys.crouch,
                look_dx: keys.look_dx,
                look_dy: keys.look_dy,
            };
            game.step(&input, dt_seconds.max(0.0).min(0.1));
            eng.keys.jump_pending = false;
            eng.keys.look_dx = 0.0;
            eng.keys.look_dy = 0.0;
        }
    });
}

pub(crate) fn engine_key(code: u32, down: bool) -> bool {
    with_engine(|eng| {
        match code {
            KEY_FORWARD => eng.keys.forward = down,
            KEY_BACK => eng.keys.back = down,
            KEY_LEFT => eng.keys.left = down,
            KEY_RIGHT => eng.keys.right = down,
            KEY_SPRINT => eng.keys.sprint = down,
            KEY_JUMP => {
                if down {
                    eng.keys.jump_pending = true;
                }
            }
            KEY_CROUCH => eng.keys.crouch = down,
            _ => return false,
        }
        true
    })
}

pub(crate) fn engine_look(dx: f32, dy: f32) {
    with_engine(|eng| {
        eng.keys.look_dx += dx;
        eng.keys.look_dy += dy;
    });
}

pub(crate) fn engine_render(width: usize, height: usize) -> Option<Vec<u8>> {
    with_engine(|eng| eng.game.as_ref().map(|g| crate::render::render_game(g, width, height)))
}

pub(crate) fn engine_player_info() -> Option<[f32; 7]> {
    with_engine(|eng| {
        eng.game.as_ref().map(|g| {
            let p = &g.player;
            [
                p.pos.x,
                p.pos.y,
                p.pos.z,
                p.yaw,
                p.pitch,
                p.stamina,
                p.vel.horizontal_len(),
            ]
        })
    })
}

pub(crate) fn engine_location() -> Option<String> {
    with_engine(|eng| {
        eng.game
            .as_ref()
            .and_then(|g| g.location_label().map(|s| s.to_string()))
    })
}

const KEY_FORWARD: u32 = 0;
const KEY_BACK: u32 = 1;
const KEY_LEFT: u32 = 2;
const KEY_RIGHT: u32 = 3;
const KEY_SPRINT: u32 = 4;
const KEY_JUMP: u32 = 5;
const KEY_CROUCH: u32 = 6;

// ───────────────────────────── C ABI (jgame_*) ─────────────────────────────

#[no_mangle]
pub extern "C" fn jgame_init(seed: u64) -> i32 {
    engine_init(seed);
    1
}

#[no_mangle]
pub extern "C" fn jgame_step(dt_seconds: f32) -> i32 {
    engine_step(dt_seconds);
    1
}

#[no_mangle]
pub extern "C" fn jgame_key(code: u32, down: i32) -> i32 {
    if engine_key(code, down != 0) {
        1
    } else {
        0
    }
}

#[no_mangle]
pub extern "C" fn jgame_look(dx: f32, dy: f32) -> i32 {
    engine_look(dx, dy);
    1
}

/// Fill `out` with RGB8 pixels (row-major).
///
/// # Safety
/// `out` must point to a writable buffer of at least `width*height*3` bytes.
#[no_mangle]
pub unsafe extern "C" fn jgame_render_pixels(out: *mut u8, width: i32, height: i32, len: usize) -> i32 {
    if out.is_null() || width <= 0 || height <= 0 {
        return -1;
    }
    let (w, h) = (width as usize, height as usize);
    if len < w * h * 3 {
        return -2;
    }
    match engine_render(w, h) {
        Some(pixels) => {
            std::ptr::copy_nonoverlapping(pixels.as_ptr(), out, w * h * 3);
            0
        }
        None => -3,
    }
}

/// Fill `out` (at least 7 floats) with [x, y, z, yaw, pitch, stamina, horizontal_speed].
///
/// # Safety
/// `out` must point to at least 7 writable floats.
#[no_mangle]
pub unsafe extern "C" fn jgame_player_info(out: *mut f32) -> i32 {
    if out.is_null() {
        return -1;
    }
    match engine_player_info() {
        Some(info) => {
            std::ptr::copy_nonoverlapping(info.as_ptr(), out, 7);
            1
        }
        None => 0,
    }
}

/// Write the current settlement name (or "wilderness") as a NUL-terminated UTF-8 C string.
///
/// # Safety
/// `buf` must point to at least `len` writable bytes.
#[no_mangle]
pub unsafe extern "C" fn jgame_location_name(buf: *mut u8, len: i32) -> i32 {
    if buf.is_null() || len <= 0 {
        return -1;
    }
    let name = engine_location().unwrap_or_else(|| "wilderness".to_string());
    let bytes = name.as_bytes();
    let cap = len as usize;
    let n = bytes.len().min(cap.saturating_sub(1));
    std::ptr::copy_nonoverlapping(bytes.as_ptr(), buf, n);
    *buf.add(n) = 0;
    n as i32
}
