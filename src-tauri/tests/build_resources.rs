#![cfg(unix)]

#[path = "../build_support.rs"]
mod build_support;

use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

struct TemporaryDirectory(PathBuf);

impl TemporaryDirectory {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "pitchary-build-resources-{}-{stamp}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&directory).unwrap();
        Self(directory)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TemporaryDirectory {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn write_fixture(file: &Path, bytes: &[u8], mode: u32) {
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(file, bytes).unwrap();
    fs::set_permissions(file, fs::Permissions::from_mode(mode)).unwrap();
}

fn output_directory(profile: &Path) -> PathBuf {
    let output = profile.join("build/pitchary-fixture/out");
    fs::create_dir_all(&output).unwrap();
    output
}

#[test]
fn upgrade_prunes_obsolete_runtime_and_rules_only_in_the_current_profile() {
    for (relative, output_relative) in [
        ("target/release", "build/pitchary-fixture/out"),
        (
            "target/nightly/release",
            "build/pitchary-fixture/abc123/out",
        ),
        (
            "custom-target/aarch64-apple-darwin/debug",
            "build/pitchary-fixture/custom-hash/out",
        ),
    ] {
        let temporary = TemporaryDirectory::new();
        let profile = temporary.path().join(relative);
        let output = profile.join(output_relative);
        fs::create_dir_all(&output).unwrap();
        let java = profile.join("runtime/java");
        let rules = profile.join("runtime/app/vendor/xrechnung");
        write_fixture(&java.join("Contents/Home/bin/java"), b"obsolete", 0o555);
        write_fixture(
            &rules.join("validator-1.6.3-standalone.jar"),
            b"old jar",
            0o444,
        );
        write_fixture(
            &rules.join("resources/default-report.xsl"),
            b"old report",
            0o444,
        );
        let retained = [
            profile.join("runtime/bin/einvoice-validate"),
            profile.join("runtime/app/vendor/unrelated/license"),
            temporary.path().join("src-tauri/runtime/java/source"),
            temporary.path().join("other-profile/runtime/java/file"),
        ];
        for file in &retained {
            write_fixture(file, b"preserved", 0o555);
        }

        build_support::remove_legacy_validator_resources(&output).unwrap();
        assert!(!java.exists());
        assert!(!rules.exists());
        let current = rules.join("resources/ubl/2.1/xsl/EN16931-UBL-validation.xsl");
        write_fixture(&current, b"Rust rules", 0o644);
        build_support::remove_legacy_validator_resources(&output).unwrap();
        assert_eq!(fs::read(current).unwrap(), b"Rust rules");
        for file in &retained {
            assert_eq!(fs::read(file).unwrap(), b"preserved");
            assert_eq!(
                fs::metadata(file).unwrap().permissions().mode() & 0o777,
                0o555
            );
        }
    }
}

#[test]
fn missing_resources_are_not_created_and_each_legacy_tree_is_detected_independently() {
    let temporary = TemporaryDirectory::new();
    let profile = temporary.path().join("target/debug");
    let output = output_directory(&profile);
    build_support::remove_legacy_validator_resources(&output).unwrap();
    assert!(!profile.join("runtime").exists());
    for name in [
        "runtime/java/Contents/Resources/PITCHARY-JAVA.json",
        "runtime/app/vendor/xrechnung/VALIDATOR-LICENSE",
    ] {
        let file = profile.join(name);
        write_fixture(&file, b"legacy", 0o444);
        build_support::remove_legacy_validator_resources(&output).unwrap();
        assert!(!file.exists());
    }
}

#[test]
fn unsafe_generated_paths_never_remove_external_files_or_partially_prune_resources() {
    for link in [
        "runtime",
        "runtime/java",
        "runtime/java/Contents",
        "runtime/app",
        "runtime/app/vendor",
        "runtime/app/vendor/xrechnung",
        "runtime/app/vendor/xrechnung/resources",
    ] {
        let temporary = TemporaryDirectory::new();
        let profile = temporary.path().join("target/release");
        let output = output_directory(&profile);
        let outside = temporary.path().join("outside");
        let sentinel = outside.join("validator.jar");
        write_fixture(&sentinel, b"outside", 0o444);
        let symlink_path = profile.join(link);
        fs::create_dir_all(symlink_path.parent().unwrap()).unwrap();
        symlink(&outside, &symlink_path).unwrap();
        let generated = profile.join("runtime/java/marker");
        if link.starts_with("runtime/app") {
            write_fixture(&generated, b"untouched", 0o444);
        }
        let error = build_support::remove_legacy_validator_resources(&output).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::InvalidInput);
        assert!(error
            .to_string()
            .contains(&symlink_path.display().to_string()));
        assert!(symlink_path.is_symlink());
        assert_eq!(fs::read(sentinel).unwrap(), b"outside");
        if link.starts_with("runtime/app") {
            assert_eq!(fs::read(generated).unwrap(), b"untouched");
        }
    }
}
