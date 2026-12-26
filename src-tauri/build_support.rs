use std::{
    ffi::OsStr,
    fs, io,
    path::{Path, PathBuf},
};

fn unsafe_path(path: &Path) -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidInput,
        format!("Unsafe generated resource path '{}'", path.display()),
    )
}

// Check every component before inspecting or removing a generated subtree.
fn generated_directory(profile: &Path, relative: &str) -> io::Result<Option<PathBuf>> {
    let mut path = profile.to_owned();
    for component in Path::new(relative) {
        path.push(component);
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.is_dir() => {}
            Ok(_) => return Err(unsafe_path(&path)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        }
    }
    Ok(Some(path))
}

fn inspect_resources(directory: &Path) -> io::Result<bool> {
    let mut legacy = false;
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        if kind.is_dir() {
            legacy |= inspect_resources(&entry.path())?;
        } else if kind.is_file() {
            legacy |= entry.path().extension() == Some(OsStr::new("jar"))
                || entry.file_name() == "VALIDATOR-LICENSE";
        } else {
            return Err(unsafe_path(&entry.path()));
        }
    }
    Ok(legacy)
}

/// Tauri copies new resources into the Cargo profile without pruning old files.
/// Remove only the obsolete JRE and the old validator tree that included a JAR.
/// Leave the current Rust rule files alone on builds that omit resource copying.
pub fn remove_legacy_validator_resources(out_dir: &Path) -> io::Result<()> {
    // Match tauri-build's stable and nightly OUT_DIR layouts.
    let profile = out_dir
        .ancestors()
        .find(|path| path.file_name() == Some(OsStr::new("build")))
        .and_then(Path::parent)
        .ok_or_else(|| unsafe_path(out_dir))?;

    let mut obsolete = Vec::new();
    for relative in ["runtime/java", "runtime/app/vendor/xrechnung"] {
        if let Some(path) = generated_directory(profile, relative)? {
            if inspect_resources(&path)? || relative == "runtime/java" {
                obsolete.push(path);
            }
        }
    }
    for path in obsolete {
        fs::remove_dir_all(&path).map_err(|error| {
            io::Error::new(
                error.kind(),
                format!("Cannot remove '{}': {error}", path.display()),
            )
        })?;
    }
    Ok(())
}
