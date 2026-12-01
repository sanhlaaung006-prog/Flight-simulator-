//! # Emerald Basin — junglefps
//!
//! First-person rural-jungle prototype written in **100% Rust, zero external
//! crates**. Everything — engine, physics, world generation and the software
//! rasterizer — is std-only. This is what makes the crate portable to Android
//! (cdylib for `cargo-ndk`) and trivially auditable.
//!
//! Layout:
//! - [`math`]        — vectors, view/perspective matrices, projection
//! - [`terrain`]     — deterministic fBm plain/jungle/river heightmap
//! - [`settlements`] — towns, villages, buildings, dirt roads, colliders
//! - [`world`]       — trees, spawn, world assembly
//! - [`physics`]     — character capsule, gravity 9.81, jump, collision
//! - [`sim`]         — fixed-timestep simulation
//! - [`render`]      — CPU rasterizer -> PNG (no GPU needed)
//! - [`bridge`]      — C-ABI exports consumed by the Android shell (Kotlin)

pub mod math;
pub mod settlements;
pub mod terrain;
pub mod world;
pub mod physics;
pub mod sim;
pub mod render;
pub mod bridge;

#[cfg(target_os = "android")]
mod android_jni;
