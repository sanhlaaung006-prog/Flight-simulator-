//! Desktop runner: builds the world, simulates a walk from spawn into the
//! nearest town, and renders screenshot frames (pure CPU rasterizer).
//!
//! Usage: `cargo run --release [seed]`
//! Output: `out/00_spawn.png`, `out/01_road.png`, `out/02_arrival.png`, `out/03_aerial.png`,
//! `out/04_bridge.png`

use std::path::Path;

use junglefps::math::Vec3;
use junglefps::physics::MoveInput;
use junglefps::render;
use junglefps::sim::Game;

const WIDTH: usize = 1280;
const HEIGHT: usize = 720;

fn main() {
    let seed: u64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(20261130);

    let out_dir = Path::new("out");
    if let Err(e) = std::fs::create_dir_all(out_dir) {
        eprintln!("cannot create out/: {e}");
        std::process::exit(1);
    }

    let mut game = Game::new(seed);
    let (towns, villages) = game.world.settlement_count();
    // layout diagnostics: spawn, both towns, and every bridge span
    {
        let (sp, _) = game.world.spawn();
        eprintln!("layout: spawn=({:.0},{:.0}) town0=({:.0},{:.0}) town1=({:.0},{:.0})",
            sp.x, sp.z,
            game.world.layout.settlements[0].center.x, game.world.layout.settlements[0].center.z,
            game.world.layout.settlements[1].center.x, game.world.layout.settlements[1].center.z);
        for (i, b) in game.world.layout.bridges.iter().enumerate() {
            eprintln!("layout: bridge[{}]=({:.0},{:.0})->({:.0},{:.0}) len={:.0} deck=({:.1},{:.1})",
                i, b.ax, b.az, b.bx, b.bz, b.length(), b.ya, b.yb);
        }
        let fords: usize = game
            .world
            .layout
            .roads
            .iter()
            .skip(1)
            .map(|r| r.water_intervals(&game.world.terrain).len())
            .sum();
        eprintln!("layout: secondary-road water crossings (stepping-stone fords): {fords}");
    }
    println!(
        "seed={} settlements={} ({} towns, {} villages) trees={} colliders={} bridges={}",
        seed,
        game.world.layout.settlements.len(),
        towns,
        villages,
        game.world.trees.len(),
        game.world.layout.colliders.len(),
        game.world.layout.bridges.len()
    );

    let start = game.player.pos;
    let town_a = game.world.layout.settlements[0].center;

    // The scripted walk heads for the near town (the arrival trigger checks
    // distances to it), not the far one that `World::spawn` faces.
    {
        let dx = town_a.x - game.player.pos.x;
        let dz = town_a.z - game.player.pos.z;
        game.player.yaw = dx.atan2(dz);
    }

    // Frame 0 — spawn view facing the town across the plain.
    let frame = render::render_game(&game, WIDTH, HEIGHT);
    render::write_png("out/00_spawn.png", WIDTH, HEIGHT, &frame).expect("write 00");

    // Walk forward holding sprint; screenshots along the way.
    let mut input = MoveInput::default();
    input.forward = true;
    input.sprint = true;

    let mut road_shot_done = false;
    let mut arrival_shot_done = false;
    for frame_idx in 0..(60 * 180) {
        game.step(&input, 1.0 / 60.0);
        let t = game.time;
        if !road_shot_done && t >= 9.0 {
            let frame = render::render_game(&game, WIDTH, HEIGHT);
            render::write_png("out/01_road.png", WIDTH, HEIGHT, &frame).expect("write 01");
            road_shot_done = true;
        }
        let d_town = ((game.player.pos.x - town_a.x).powi(2) + (game.player.pos.z - town_a.z).powi(2)).sqrt();
        if !arrival_shot_done && d_town < 55.0 {
            let frame = render::render_game(&game, WIDTH, HEIGHT);
            render::write_png("out/02_arrival.png", WIDTH, HEIGHT, &frame).expect("write 02");
            arrival_shot_done = true;
            break;
        }
        if frame_idx == 60 * 120 && !arrival_shot_done {
            let frame = render::render_game(&game, WIDTH, HEIGHT);
            render::write_png("out/02_arrival.png", WIDTH, HEIGHT, &frame).expect("write 02");
            arrival_shot_done = true;
        }
    }

    // Bridge close-up — three-quarter aerial onto the LONGEST bridge (the big
    // north–south river span) so deck, arch piers, gorge and water all fit.
    if let Some(br) = game.world.layout.bridges.iter().max_by(|a, b| a.length().partial_cmp(&b.length()).unwrap()) {
        let mx = br.ax + (br.bx - br.ax) * 0.5;
        let mz = br.az + (br.bz - br.az) * 0.5;
        let deck = br.deck_y(0.5);
        let yaw = br.yaw();
        let perp_x = yaw.cos();
        let perp_z = -yaw.sin();
        let eye = Vec3::new(mx + perp_x * 20.0 - yaw.sin() * 30.0, deck + 6.0, mz + perp_z * 20.0 - yaw.cos() * 30.0);
        let target = Vec3::new(mx, deck - 3.5, mz);
        let d = target - eye;
        let len = d.len().max(0.001);
        let byaw = d.x.atan2(d.z);
        let pitch = (d.y / len).asin();
        let frame = render::render_aerial(&game.world, eye, byaw, pitch, WIDTH, HEIGHT);
        render::write_png("out/04_bridge.png", WIDTH, HEIGHT, &frame).expect("write 04");
    }

    // Aerial establishing shot over the town-edge bridge — town, monastery,
    // river gorge and road network in one frame.
    let aerial_anchor = game
        .world
        .layout
        .bridges
        .first()
        .map(|b| Vec3::new(b.ax + (b.bx - b.ax) * 0.5, b.ya.max(b.yb), b.az + (b.bz - b.az) * 0.5))
        .unwrap_or(Vec3::new(town_a.x, town_a.y, town_a.z));
    let eye = Vec3::new(aerial_anchor.x - 95.0, aerial_anchor.y + 105.0, aerial_anchor.z + 120.0);
    let target = Vec3::new(aerial_anchor.x + 20.0, aerial_anchor.y - 2.0, aerial_anchor.z - 40.0);
    let dir = target - eye;
    let yaw = dir.x.atan2(dir.z);
    let pitch = (dir.y / dir.len()).asin();
    let aerial = render::render_aerial(&game.world, eye, yaw, pitch, WIDTH, HEIGHT);
    render::write_png("out/03_aerial.png", WIDTH, HEIGHT, &aerial).expect("write 03");

    let walk_dist = ((game.player.pos.x - start.x).powi(2) + (game.player.pos.z - start.z).powi(2)).sqrt();
    println!(
        "done: sim_time={:.1}s walk={:.0}m footsteps={} final_stam={:.2} pos=({:.0},{:.1},{:.0})",
        game.time, walk_dist, game.player.footsteps, game.player.stamina,
        game.player.pos.x, game.player.pos.y, game.player.pos.z
    );
}
