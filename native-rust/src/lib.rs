pub mod physics;
pub mod weapons;

use physics::FlightPhysics;

pub fn init_simulator() -> FlightPhysics {
    log::info!(
        "Initialized Flight Simulator with {} Myanmar weapons",
        weapons::MYANMAR_WEAPONS.len()
    );
    FlightPhysics::new()
}

#[cfg(target_os = "android")]
#[no_mangle]
fn android_main(app: winit::platform::android::activity::AndroidApp) {
    android_logger::init_once(
        android_logger::Config::default().with_max_level(log::LevelFilter::Info),
    );
    let _physics = init_simulator();
    log::info!("Android NDK + wgpu/rapier3d ready: {:?}", app.internal_data_path());
}
