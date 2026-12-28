mod build_support;

fn main() {
    println!("cargo:rerun-if-changed=build_support.rs");
    let out_dir = std::env::var_os("OUT_DIR").expect("Cargo must provide OUT_DIR");
    build_support::remove_legacy_validator_resources(std::path::Path::new(&out_dir))
        .unwrap_or_else(|error| panic!("Unable to remove legacy validator resources: {error}"));
    tauri_build::build();
}
