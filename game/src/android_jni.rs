//! JNI glue matching `MainActivity.kt` — compiled only for Android.
//! Uses the `jni` crate (0.21), fetched on the developer machine that builds
//! the APK; the desktop build never sees this module.

use jni::objects::{JByteArray, JClass, JFloatArray};
use jni::sys::{jfloat, jint, jlong, jstring};
use jni::JNIEnv;

use crate::bridge;

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativeInit(
    _env: JNIEnv,
    _class: JClass,
    seed: jlong,
) -> jint {
    bridge::engine_init(seed as u64);
    1
}

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativeStep(
    _env: JNIEnv,
    _class: JClass,
    dt: jfloat,
) -> jint {
    bridge::engine_step(dt);
    1
}

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativeKey(
    _env: JNIEnv,
    _class: JClass,
    code: jint,
    down: jint,
) -> jint {
    if code < 0 {
        return 0;
    }
    if bridge::engine_key(code as u32, down != 0) {
        1
    } else {
        0
    }
}

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativeLook(
    _env: JNIEnv,
    _class: JClass,
    dx: jfloat,
    dy: jfloat,
) -> jint {
    bridge::engine_look(dx, dy);
    1
}

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativeRenderPixels(
    mut env: JNIEnv,
    _class: JClass,
    out: JByteArray,
    width: jint,
    height: jint,
) -> jint {
    if width <= 0 || height <= 0 {
        return -1;
    }
    let w = width as usize;
    let h = height as usize;
    let expected = w * h * 3;
    let Ok(array_len) = env.get_array_length(&out) else {
        return -4;
    };
    if array_len as usize != expected {
        return -2;
    }
    let Some(pixels) = bridge::engine_render(w, h) else {
        return -3;
    };
    match env.set_byte_array_region(&out, 0, &pixels) {
        Ok(()) => 0,
        Err(_) => -4,
    }
}

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativePlayerInfo(
    mut env: JNIEnv,
    _class: JClass,
    out: JFloatArray,
) -> jint {
    let Some(info) = bridge::engine_player_info() else {
        return 0;
    };
    match env.set_float_array_region(&out, 0, &info) {
        Ok(()) => 1,
        Err(_) => -1,
    }
}

#[no_mangle]
pub extern "C" fn Java_com_junglefps_emeraldbasin_MainActivity_nativeLocationName(
    mut env: JNIEnv,
    _class: JClass,
) -> jstring {
    let text = bridge::engine_location().unwrap_or_else(|| "wilderness".to_string());
    match env.new_string(text) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}
