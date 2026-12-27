#!/usr/bin/env sh
set -eu

REPO="ve3dy/flydigi-open-station"
BASE_URL="https://github.com/${REPO}/releases/latest/download"
INSTALL_DIR="${HOME}/.local/bin"

OS="$(uname -s)"
ARCH="$(uname -m)"

case "${OS}" in
  Linux)
    case "${ARCH}" in
      x86_64|amd64) ASSET="flydigi-linux-x64.tar.gz" ;;
      *)
        echo "Unsupported Linux architecture: ${ARCH}" >&2
        echo "Build from source with: cargo install --git https://github.com/${REPO}" >&2
        exit 1
        ;;
    esac
    ;;
  Darwin)
    case "${ARCH}" in
      arm64|aarch64) ASSET="flydigi-macos-arm64.tar.gz" ;;
      x86_64)        ASSET="flydigi-macos-x64.tar.gz" ;;
      *)
        echo "Unsupported macOS architecture: ${ARCH}" >&2
        exit 1
        ;;
    esac
    ;;
  *)
    echo "Unsupported OS: ${OS}" >&2
    exit 1
    ;;
esac

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "${TMP_DIR}"' EXIT

echo "Downloading Flydigi Open Station (${ASSET})..."
curl -fsSL "${BASE_URL}/${ASSET}" -o "${TMP_DIR}/${ASSET}"

mkdir -p "${INSTALL_DIR}"
tar -xzf "${TMP_DIR}/${ASSET}" -C "${TMP_DIR}"

install -m 755 "${TMP_DIR}/flydigi" "${INSTALL_DIR}/flydigi"
if [ -f "${TMP_DIR}/flydigi-companion" ]; then
  install -m 755 "${TMP_DIR}/flydigi-companion" "${INSTALL_DIR}/flydigi-companion"
fi

if [ "${OS}" = "Darwin" ]; then
  xattr -dr com.apple.quarantine "${INSTALL_DIR}/flydigi" 2>/dev/null || true
  if [ -f "${INSTALL_DIR}/flydigi-companion" ]; then
    xattr -dr com.apple.quarantine "${INSTALL_DIR}/flydigi-companion" 2>/dev/null || true
  fi
fi

echo "Installed to ${INSTALL_DIR}/flydigi"
echo "Setting up USB permissions and background companion service..."
"${INSTALL_DIR}/flydigi" setup

echo ""
echo "All set! Return to https://openflydigi.pages.dev — your controller will connect automatically."
