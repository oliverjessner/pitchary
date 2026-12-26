# Pitchary release guide

Run commands from the repository root. Packaging targets Apple Silicon macOS. Use the pinned [Node.js](../.node-version) and [Rust](../rust-toolchain.toml) versions, rustup, Xcode Command Line Tools, Homebrew, Poppler and Tesseract. Publishing also requires Git and an authenticated GitHub CLI with write access.

## Version and changelog

Set a stable `X.Y.Z` in [package.json](../package.json). Put `# X.Y.Z` at the top of the [changelog](changelog.md) and add release notes below it. The [publisher](../scripts/publish.js) takes the GitHub title from the heading and includes the heading in the notes.

```sh
npm run sync:version
npm run check:versions
git diff
```

[Version synchronization](../scripts/version-sync.js) updates the npm lockfile, Tauri configuration and local package versions in both Cargo files. Review, commit and push the release inputs before publishing.

## Checks and dry run

Start with the offline preview and the focused release and cleanup tests.

```sh
npm ci
npm run publish:dry-run
npm run test:publish
```

This [preview](../scripts/release-tools.mjs) checks versions and the newest changelog entry, then prints the repository, tag, DMG name and cask. It skips building, uploading and cleanup.

For the full local rehearsal, set up the [invoice validator](INVOICE_EXPORTS.md) before running `npm run check`, which includes browser tests. Desktop builds and publishing run validator setup automatically with a separate Rust 1.99.1 toolchain. The publisher checks formatting, runs Node and Rust tests, prepares the desktop runtime and reruns the Rust tests against it.

```sh
npm run invoice:setup
npm run test:ui:install
npm run check
npm run build:check
npm run publish -- --dry-run
git status --short
```

`build:check` compiles without production resource bundles. The separate `npm run publish -- --dry-run` command synchronizes versions, prepares assets, builds the DMG, validates the generated cask with Homebrew and writes local notes. It can download dependencies and regenerate tracked icons. It leaves GitHub and the tap untouched and retains build outputs.

## Build and DMG

Use `npm run desktop:build` for packaging alone. [Desktop preparation](../scripts/prepare-desktop.js) bundles Node.js, production dependencies, PDF tools, German and English OCR data and the Rust invoice validator. [Validator packaging](../scripts/bundle-invoice-validator.js) checks the executable's architecture and version, verifies the UBL and CII rules and includes their [license notices](../vendor/xrechnung/PITCHARY-SOURCES.md). Java 21 is only needed for the separate [KoSIT comparison tests](INVOICE_CREATION.md#comparing-xrechnung-validators).

The [build](../scripts/build-desktop.js) derives the minimum macOS version from bundled binaries with a 13.5 floor, checks compatibility and applies an ad hoc signature to `src-tauri/target/release/bundle/macos/Pitchary.app`. The [image builder](../scripts/disk-image.js) verifies the DMG before replacing the destination.

Inspect `artifacts/releases/vX.Y.Z/` for `Pitchary_X.Y.Z_aarch64.dmg`, `SHA256SUMS` and `manifest.json`. The full rehearsal also produces `release-notes.md` and `Casks/pitchary.rb`.

## GitHub release and Homebrew

Use a clean checkout of `oliverjessner/pitchary` with the intended commit on GitHub. Prepare a clean `oliverjessner/homebrew-tap` checkout at `../homebrew-tap` or pass `--tap-path PATH`. Its branch must track `origin` with no unpublished commits. The publisher fetches and fast-forwards it.

Run this command only for a live release. It rebuilds by default. To publish the exact DMG reviewed above, use `npm run publish -- --skip-build` instead.

```sh
npm run publish
```

The publisher checks that GitHub has the local commit and that an existing tag points to it. It creates or reuses a draft for `vX.Y.Z`, uploads the DMG and `SHA256SUMS`, downloads the DMG and checks its SHA-256 before making the release public. It validates, commits and pushes the cask if changed. Use `--skip-brew` to defer the tap update. Cleanup still runs after a successful live release.

## Recovery and cleanup

- **Interrupted draft.** Check the target commit and resolve duplicate drafts. The publisher refuses to move a conflicting tag. Retry with `npm run publish -- --skip-build` while the manifest, packaging inputs and DMG checksum still match. Draft uploads can replace existing files. Public DMGs are verified in place.
- **Only Homebrew remains.** Both `npm run publish:resume` and `npm run publish:brew` can push a cask update. They require a published stable DMG with a verified GitHub digest and an existing cask on a clean tap `main`. Use `HOMEBREW_TAP_DIR` for a custom path. These commands update only the version and checksum. Review other changes, especially the minimum macOS version, separately.
- **Cleanup failed after publication.** Preview with `npm run cleanup:dry-run`, resolve the issue and run `npm run cleanup`. Successful live publication normally runs [cleanup](CLEANUP.md) automatically. It preserves current artifacts and private data, and removes older releases only after verifying their DMGs against GitHub.
