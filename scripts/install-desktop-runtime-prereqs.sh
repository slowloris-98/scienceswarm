#!/bin/bash
set -eo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"

PACKAGED_OFFLINE_RUNTIME_DIR="$SCRIPT_DIR/../desktop/offline-runtime"
if [ -z "${SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR:-}" ] \
  && [ -f "$PACKAGED_OFFLINE_RUNTIME_DIR/manifest.json" ]; then
  export SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR="$PACKAGED_OFFLINE_RUNTIME_DIR"
fi

offline_runtime_model=""
if [ -n "${SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR:-}" ] \
  && [ -f "$SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR/manifest.json" ]; then
  offline_runtime_model="$(
    tr '\n' ' ' < "$SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR/manifest.json" \
      | sed -n 's/.*"model"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
      | head -n 1
  )"
fi

# Desktop installers should stay small and reproducible: model weights are
# pulled by the local runtime setup instead of being embedded in the package.
# Offline packages use the model recorded in their manifest so setup does not
# try to fetch a different default model when network access is unavailable.
export SCIENCESWARM_DEFAULT_OLLAMA_MODEL="${SCIENCESWARM_DEFAULT_OLLAMA_MODEL:-${offline_runtime_model:-gemma4:e4b}}"

if [ -n "${SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR:-}" ] \
  && [ -f "$SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR/manifest.json" ]; then
  export SCIENCESWARM_DESKTOP_OFFLINE_ONLY="${SCIENCESWARM_DESKTOP_OFFLINE_ONLY:-1}"
  echo "ScienceSwarm desktop runtime setup will use bundled offline runtime files."
  echo "Offline runtime: $SCIENCESWARM_DESKTOP_OFFLINE_RUNTIME_DIR"
else
  echo "ScienceSwarm desktop runtime setup will download ${SCIENCESWARM_DEFAULT_OLLAMA_MODEL} with Ollama when needed."
  echo "Set SCIENCESWARM_SKIP_RUNTIME_DOWNLOADS=1 to leave all heavy downloads to the in-app setup flow."
  echo "Set SCIENCESWARM_SKIP_MODEL_PULL=1 to leave model download to the in-app setup flow."
  echo "Set SCIENCESWARM_SKIP_OPENHANDS_PULL=1 to leave the OpenHands image download to /setup."
fi

exec bash "$SCRIPT_DIR/install-runtime-prereqs.sh"
