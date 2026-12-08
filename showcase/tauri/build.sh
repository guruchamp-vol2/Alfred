#!/bin/bash
# Syncs the shared web files into dist/, then bundles with the Tauri CLI.
# ./build.sh        release bundle (Alfred.app on macOS, the installer on Windows, .AppImage/.deb/.rpm on Linux)
# ./build.sh dev    debug binary only, faster
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist && mkdir -p dist
cp ../desktop.html dist/
cp -R ../jarvis ../onboarding ../panel dist/
# Hand tracking (jarvis/air.js) runs Google's MediaPipe in the overlay: its loader and WASM come from the sidecar's
# npm install (a devDependency, pinned in package-lock.json). Only the plain build is shipped: every webview Alfred
# runs in has WASM SIMD. Its model is downloaded on first use and checked against a pinned SHA-256 (air.js).
MP=sidecar/node_modules/@mediapipe/tasks-vision
[ -f "$MP/vision_bundle.mjs" ] || { echo "MediaPipe is missing: run npm ci in sidecar/" >&2; exit 1; }
mkdir -p dist/jarvis/vendor/mediapipe
cp "$MP/vision_bundle.mjs" "$MP/wasm/vision_wasm_internal.js" "$MP/wasm/vision_wasm_internal.wasm" "$MP/LICENSE" dist/jarvis/vendor/mediapipe/
../tauri/sidecar/bundle.sh
# Ship a Node.js runtime with the app, for the target being built (--target <triple>, else this machine).
TARGET=""; prev=""; for a in "$@"; do [ "$prev" = "--target" ] && TARGET="$a"; prev="$a"; done
MODE="${1:-}"; [ $# -gt 0 ] && shift
../tauri/sidecar/fetch-node.sh ${TARGET:+"$TARGET"}
# Windows helpers: voice (Parakeet speech on the PC) and hands (windows, capture, UI Automation, OCR); macOS
# builds its Swift twins in build.rs. Linux has the voice helper only (the same Rust one as Windows).
# Always optimised: a debug voice build is far too slow at reading speech.
TRIPLE="${TARGET:-$(rustc -vV | sed -n 's/^host: //p')}"
# The voice helper loads Microsoft's ONNX Runtime, shipped beside it (fetch-onnxruntime.sh says why).
case "$TRIPLE" in *-windows-*|*-linux-*) ./fetch-onnxruntime.sh "$TRIPLE" ;; esac
case "$TRIPLE" in
  *-windows-*)
    mkdir -p src-tauri/binaries
    # ONNX Runtime in the voice helper needs the Visual C++ runtime, which a fresh Windows can lack (#121): it's
    # installed beside the helpers (app-local, as Microsoft allows), copied from this build machine.
    mkdir -p src-tauri/vcruntime
    sys32="$(cygpath -u "${SYSTEMROOT:-C:\\Windows}")/System32"
    for dll in msvcp140.dll msvcp140_1.dll vcruntime140.dll vcruntime140_1.dll; do cp "$sys32/$dll" src-tauri/vcruntime/; done
    for h in voice hands; do
      cargo build --release --locked --manifest-path "src-tauri/$h-win/Cargo.toml" --target "$TRIPLE"
      cp "src-tauri/$h-win/target/$TRIPLE/release/jarvis-$h.exe" "src-tauri/binaries/jarvis-$h-$TRIPLE.exe"
    done ;;
  *-linux-*)
    mkdir -p src-tauri/binaries
    cargo build --release --locked --manifest-path src-tauri/voice-win/Cargo.toml --target "$TRIPLE"
    cp "src-tauri/voice-win/target/$TRIPLE/release/jarvis-voice" "src-tauri/binaries/jarvis-voice-$TRIPLE"
    # The hands helper is a Python script (hands-linux/README.md says what it needs). Tauri bundles it as an
    # external binary, and in dev it goes beside the debug app, which is where the app looks for it.
    install -m 755 src-tauri/hands-linux/jarvis-hands "src-tauri/binaries/jarvis-hands-$TRIPLE"
    if [ "$MODE" = dev ]; then
      DEV="src-tauri/target/debug"; [ -n "$TARGET" ] && DEV="src-tauri/target/$TARGET/debug"
      mkdir -p "$DEV"
      install -m 755 src-tauri/hands-linux/jarvis-hands "$DEV/jarvis-hands"
    fi ;;
esac
cd src-tauri
# macOS signing: APPLE_SIGNING_IDENTITY if set, else the first Developer ID Application certificate in
# the keychain, else the "Alfred Self-Signed" certificate (by its SHA-1, so a duplicate import isn't ambiguous), else
# ad-hoc. A stable identity keeps macOS permissions across rebuilds: the designated requirement names the certificate,
# not the build's cdhash. The self-signed one isn't trusted, so `find-identity -v` hides it; it's looked up without -v.
# Tauri signs the app and every externalBin helper with this identity, the hardened runtime and Alfred.entitlements.
if [ "$(uname)" = "Darwin" ] && [ -z "${APPLE_SIGNING_IDENTITY:-}" ]; then
  APPLE_SIGNING_IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Developer ID Application: [^"]*\)".*/\1/p' | head -1)"
  [ -n "$APPLE_SIGNING_IDENTITY" ] || APPLE_SIGNING_IDENTITY="$(security find-identity -p codesigning 2>/dev/null | sed -n 's/^ *[0-9]*) \([0-9A-F]\{40\}\) "Alfred Self-Signed".*/\1/p' | head -1 || true)"
  export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
fi
# Linux: build the GTK layer-shell overlay host. It's one of this package's binaries (src/bin), so Cargo leaves it
# beside the app binary, which is where the app looks for it, and Tauri bundles it with the app (not as an external
# binary too: rpm refuses the same file twice).
case "$TRIPLE" in
  *-linux-*)
    if [ "$MODE" = dev ]; then
      cargo build --locked ${TARGET:+--target "$TARGET"} --bin jarvis-overlay
    else
      cargo build --release --locked ${TARGET:+--target "$TARGET"} --bin jarvis-overlay
    fi ;;
esac
# ./build.sh release --target <triple> builds for one target (used by the release workflow).
# Building it yourself, without the updater's private key: no signed update files (Tauri stops asking for the key
# otherwise). The app installs and runs the same; it just can't be offered as an in-app update.
NOSIGN=()
if [ "$MODE" != "dev" ] && [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  NOSIGN=(--config '{"bundle":{"createUpdaterArtifacts":false}}')
  echo "No TAURI_SIGNING_PRIVATE_KEY: building without the signed update files (that's fine for your own build)." >&2
fi
if [ "$MODE" = "dev" ]; then cargo build; else cargo tauri build ${TAURI_BUNDLES:+--bundles $TAURI_BUNDLES} ${NOSIGN[@]+"${NOSIGN[@]}"} "$@"; fi
