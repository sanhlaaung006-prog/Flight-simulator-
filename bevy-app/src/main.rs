//! P0 scaffold — window + camera + sun, plus a proof that the `junglefps`
//! path-dependency is linked and callable (read-only worldgen query).
//! No world rendering yet: see game/docs/bevy-migration.md (P1 = world +
//! headless capture parity).
use bevy::prelude::*;

fn main() {
    let seed = 20261130u64;
    // Cheap, read-only worldgen probe — deterministic for a fixed seed.
    let river_at_spawn = junglefps::terrain::river_center_z(seed, 941.95);
    info!("junglefps linked: river_center_z(seed, 941.95) = {river_at_spawn:.3}");

    App::new()
        .add_plugins(DefaultPlugins.set(WindowPlugin {
            primary_window: Some(Window {
                title: "Emerald Basin — Bevy P0".to_string(),
                resolution: (1280.0, 720.0).into(),
                ..Default::default()
            }),
            ..Default::default()
        }))
        .insert_resource(ClearColor(Color::srgb(0.05, 0.07, 0.10)))
        .add_systems(Startup, setup)
        .run();
}

fn setup(mut commands: Commands) {
    commands.spawn(Camera3d::default());
    commands.spawn((
        DirectionalLight {
            illuminance: 10_000.0,
            ..Default::default()
        },
        Transform::from_rotation(Quat::from_euler(EulerRot::XYZ, -0.9, 0.6, 0.0)),
    ));
    info!("Emerald Basin — Bevy P0 scaffold ready (window + camera + sun)");
}
