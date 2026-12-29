//! A release build embeds `web/out`, which Cargo does not watch by itself. Debug builds read it from the disk.

use std::path::Path;

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    if std::env::var("PROFILE").is_ok_and(|profile| profile == "release") {
        let out = "../../web/out";
        println!("cargo:rerun-if-changed={out}");
        if !Path::new(out).join("index.html").exists() {
            println!(
                "cargo:warning=web/out is missing: this binary will not contain the web app. Run `bun run build` in web/ first."
            );
        }
    }
}
