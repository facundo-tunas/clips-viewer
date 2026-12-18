#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASE_DIR="$ROOT/src-tauri/target/release"
BUNDLE_DIR="$RELEASE_DIR/bundle/pacman"

# Find the generated Tauri archive.
ARCHIVE="$(find "$BUNDLE_DIR" -maxdepth 1 -name '*.tar.gz' \
  -printf '%T@ %p\n' | sort -nr | head -n1 | cut -d' ' -f2-)"

if [[ -z "$ARCHIVE" ]]; then
  echo "Error: Tauri pacman archive not found."
  exit 1
fi

WORK_DIR="$(mktemp -d)"
trap 'rm -rf "$WORK_DIR"' EXIT

echo "Preparing CEF runtime..."

tar -xzf "$ARCHIVE" -C "$WORK_DIR"

DATA_DIR="$WORK_DIR/data"
BIN="$DATA_DIR/usr/bin/gaming-viewer"
CEF_DIR="$DATA_DIR/usr/lib/gaming-viewer"

if [[ ! -f "$BIN" ]]; then
  echo "Error: gaming-viewer executable not found in archive."
  exit 1
fi

# Move the executable next to the CEF runtime.
mkdir -p "$CEF_DIR"

mv "$BIN" "$CEF_DIR/gaming-viewer"

# Keep the standard executable entry point.
ln -s ../lib/gaming-viewer/gaming-viewer "$BIN"

# Copy CEF shared libraries.
while IFS= read -r -d '' file; do
  install -m755 "$file" "$CEF_DIR/"
done < <(
  find "$RELEASE_DIR" -maxdepth 1 -type f \
    \( -name '*.so' -o -name '*.so.*' \) -print0
)

# Copy CEF data files.
for pattern in '*.pak' '*.dat' '*.bin'; do
  for file in "$RELEASE_DIR"/$pattern; do
    [[ -f "$file" ]] || continue
    install -m644 "$file" "$CEF_DIR/"
  done
done

# Copy locale resources.
if [[ -d "$RELEASE_DIR/locales" ]]; then
  cp -a "$RELEASE_DIR/locales" "$CEF_DIR/"
fi

# Ensure the main CEF library was included.
if [[ ! -f "$CEF_DIR/libcef.so" ]]; then
  echo "Error: libcef.so was not found."
  exit 1
fi

# Rebuild the archive.
TEMP_ARCHIVE="$ARCHIVE.tmp"
tar -czf "$TEMP_ARCHIVE" -C "$WORK_DIR" data
mv "$TEMP_ARCHIVE" "$ARCHIVE"

# Update the generated PKGBUILD checksum.
CHECKSUM="$(sha512sum "$ARCHIVE" | awk '{print $1}')"

sed -i -E \
  "s|^sha512sums_x86_64=.*$|sha512sums_x86_64=('$CHECKSUM')|" \
  "$BUNDLE_DIR/PKGBUILD"

# Refresh SRCINFO.
cd "$BUNDLE_DIR"
makepkg --printsrcinfo > .SRCINFO

echo "CEF runtime successfully added to pacman bundle."
