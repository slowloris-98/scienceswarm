# Desktop Installer Release Checklist

ScienceSwarm desktop installers are built by the **Desktop Installers** GitHub
Actions workflow. The workflow produces light artifacts for:

- macOS DMG
- Windows NSIS `.exe`
- Linux AppImage

Artifacts are unsigned unless signing secrets are configured. When macOS Apple
Developer credentials and a signing certificate are configured, the macOS job
also notarizes, staples, and verifies the DMG before checksums are generated.

The default release installers do not bundle local model weights or the
OpenHands runtime image. Setup downloads the selected Ollama model on first run,
defaulting to `gemma4:e4b` with `gemma4:e2b` as the lower-memory option.

For controlled offline testing, maintainers can also build a separate macOS
offline DMG that bundles the local runtime payload available on the build
machine. That artifact is intentionally separate from the default release DMG.

## Runtime Download Controls

Keep installer artifacts model-free and image-free. Runtime setup downloads
model weights with Ollama and pulls the OpenHands image after install, which
keeps DMG, NSIS, and AppImage artifacts small and lets users choose the right
model for their machine.

The desktop runtime setup entrypoint is:

```bash
npm run desktop:install-runtime
```

Useful overrides:

```bash
SCIENCESWARM_DEFAULT_OLLAMA_MODEL=gemma4:e2b npm run desktop:install-runtime
OLLAMA_MODEL=gemma4:26b npm run desktop:install-runtime
SCIENCESWARM_SKIP_RUNTIME_DOWNLOADS=1 npm run desktop:install-runtime
SCIENCESWARM_SKIP_MODEL_PULL=1 npm run desktop:install-runtime
SCIENCESWARM_SKIP_OPENHANDS_PULL=1 npm run desktop:install-runtime
```

- `SCIENCESWARM_DEFAULT_OLLAMA_MODEL` changes the installer default when
  `OLLAMA_MODEL` is not set.
- `OLLAMA_MODEL` selects the exact Ollama model tag to pull.
- `SCIENCESWARM_SKIP_RUNTIME_DOWNLOADS=1` installs and starts prerequisites
  but leaves both model and OpenHands image downloads to the in-app setup flow.
- `SCIENCESWARM_SKIP_MODEL_PULL=1` installs and starts prerequisites but leaves
  model download to the in-app setup flow.
- `SCIENCESWARM_SKIP_OPENHANDS_PULL=1` installs and starts Docker but leaves the
  OpenHands image download to the in-app setup flow.

## Offline macOS DMG

Build the opt-in offline macOS package only from a machine that already has the
runtime assets you want to ship:

```bash
npm run desktop:pack:mac:offline
```

The offline build runs `desktop:prepare-offline-runtime`, stages the payload
under `desktop/offline-runtime`, and emits a `*-offline.dmg` artifact. The
macOS offline payload requires:

- local Ollama model files for the configured default model
- a local `Ollama.app`
- a local `Docker.app`
- a saved OpenHands Docker image archive

The offline packager fails if the pinned OpenHands image is missing, unless the
build explicitly sets:

```bash
SCIENCESWARM_DESKTOP_OFFLINE_SKIP_OPENHANDS_IMAGE=1
```

The macOS app bundles are required by default so the resulting DMG can bootstrap
on a clean Mac without fetching installers. Use these only for intentionally
partial offline artifacts:

```bash
SCIENCESWARM_DESKTOP_OFFLINE_SKIP_OLLAMA_APP=1
SCIENCESWARM_DESKTOP_OFFLINE_SKIP_DOCKER_APP=1
```

`SCIENCESWARM_DESKTOP_OFFLINE_EXCLUDE_DOCKER_APP=1` is still accepted as a
backward-compatible alias for the Docker opt-out.

Treat offline DMGs as private or controlled-test artifacts unless
redistribution has been reviewed for the bundled third-party applications,
model files, and container images. The default offline macOS package disables
automatic code-signing because nested application bundles such as Docker
require a separate signing and notarization process.

Do not use the offline DMG as the default public notarized macOS release. Apple
notarization scans nested application bundles and Mach-O files inside archives,
including bundled Docker/Ollama apps and OpenHands image layers. The public
notarized path is the lightweight DMG plus first-run runtime downloads.

After the Developer ID certificate and Apple notarization credentials are
configured, build the signed offline DMG with:

```bash
CSC_NAME="Developer ID Application: Example Developer (TEAMID)" \
npm run desktop:pack:mac:offline:signed
```

`CSC_NAME` can also be `MAC_CSC_NAME`. CI-style certificate secrets can use
`CSC_LINK` plus `CSC_KEY_PASSWORD`, or `MAC_CSC_LINK` plus
`MAC_CSC_KEY_PASSWORD`, instead of a named keychain identity.

The signed offline script sets `SCIENCESWARM_DESKTOP_SIGN_OFFLINE_RUNTIME=1`
so the staged package does not force `mac.identity = null`. The unsigned
`desktop:pack:mac:offline` script still sets `CSC_IDENTITY_AUTO_DISCOVERY=false`
and remains the safer default for local controlled-test builds.

## Build

Run the workflow manually from GitHub Actions, or push a `v*` tag. Each matrix
job runs:

```bash
npm ci
npm run build:standalone
npm run desktop:pack:mac      # macOS runner
npm run desktop:pack:win      # Windows runner
npm run desktop:pack:linux    # Linux runner
npm run desktop:checksums
```

The workflow builds the default lightweight installers. It does not build or
publish the offline DMG; generate that artifact locally when a controlled
offline installer is required.

The workflow uploads the platform installer plus `SHA256SUMS.txt`.

For `v*` tag builds, each matrix job also uploads its installer assets to the
matching GitHub Release. If the tag does not already have a release, the
workflow creates a draft release first. Release checksum assets are named by
platform, such as `SHA256SUMS-macos.txt`, so macOS, Windows, and Linux jobs do
not overwrite each other. Keep that draft unpublished until the checksums,
release notes, and unsigned-installer caveats are reviewed. The workflow
refuses to update a published release by default; set
`SCIENCESWARM_ALLOW_PUBLISHED_RELEASE_UPLOADS=1` only when intentionally
replacing unsigned assets on an already published release.

## Signing And Notarization

Installer builds are unsigned unless signing is explicitly required. Keep
unsigned release candidates clearly labeled in release notes and download
instructions.

Set this repository or workflow environment variable to fail the build when a
platform signing environment is incomplete:

```bash
SCIENCESWARM_REQUIRE_DESKTOP_SIGNING=1
```

The signing preflight can also be run locally for a specific target:

```bash
SCIENCESWARM_REQUIRE_DESKTOP_SIGNING=1 \
SCIENCESWARM_DESKTOP_SIGNING_TARGET=macos \
npm run desktop:check-signing-env
```

Accepted `SCIENCESWARM_DESKTOP_SIGNING_TARGET` values are `macos`, `windows`,
and `linux`.

Required signing secrets by platform:

- macOS requires `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`,
  and either `CSC_LINK` plus `CSC_KEY_PASSWORD` or `MAC_CSC_LINK` plus
  `MAC_CSC_KEY_PASSWORD`. For a certificate already installed in the local
  keychain, use `CSC_NAME` or `MAC_CSC_NAME` with the exact
  `Developer ID Application: ... (TEAMID)` identity name.
- Windows requires either `WIN_CSC_LINK` plus `WIN_CSC_KEY_PASSWORD` or the
  shared `CSC_LINK` plus `CSC_KEY_PASSWORD` pair.
- Linux AppImage builds do not require signing secrets today.

For macOS releases, keep notarization enabled only when the Apple account and
certificate secrets are present. The workflow skips notarization when those
secrets are absent. If the workflow is intentionally run without signing,
publish the unsigned artifacts as test builds rather than production
installers.

The workflow expects the relevant GitHub Actions secrets when signing is
enabled: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`, and one
macOS certificate path such as `CSC_LINK` plus `CSC_KEY_PASSWORD`,
`MAC_CSC_LINK` plus `MAC_CSC_KEY_PASSWORD`, `CSC_NAME`, or `MAC_CSC_NAME`.
After notarization, it staples the ticket and regenerates the DMG blockmap
before writing checksums.

Local notarization after building a signed macOS DMG:

```bash
xcrun notarytool store-credentials scienceswarm-notary \
  --apple-id "$APPLE_ID" \
  --team-id "$APPLE_TEAM_ID" \
  --password "$APPLE_APP_SPECIFIC_PASSWORD"

DMG_PATH="$(ls -1t dist/ScienceSwarm-*-mac-*.dmg | grep -v -- '-offline\\.dmg$' | head -n 1)"
test -n "$DMG_PATH"

xcrun notarytool submit "$DMG_PATH" \
  --keychain-profile scienceswarm-notary \
  --wait

xcrun stapler staple "$DMG_PATH"
xcrun stapler validate "$DMG_PATH"

case "$(uname -m)" in
  arm64) APP_BUILDER=node_modules/app-builder-bin/mac/app-builder_arm64 ;;
  x86_64) APP_BUILDER=node_modules/app-builder-bin/mac/app-builder_amd64 ;;
  *) echo "Unsupported architecture: $(uname -m)" >&2; exit 1 ;;
esac
if [ ! -x "$APP_BUILDER" ]; then
  echo "app-builder binary not found or not executable: $APP_BUILDER" >&2
  exit 1
fi
"$APP_BUILDER" blockmap --input="$DMG_PATH" --output="$DMG_PATH.blockmap"
npm run desktop:checksums
```

## Verify Downloads

After downloading an artifact bundle, verify the checksum manifest before
opening the installer:

```bash
shasum -a 256 -c SHA256SUMS.txt   # macOS
sha256sum -c SHA256SUMS.txt       # Linux
```

On Windows PowerShell, compare the manifest entry with:

```powershell
Get-Item .\ScienceSwarm-*.exe | Get-FileHash -Algorithm SHA256
```

## Release Notes

Before publishing a release, confirm:

- The workflow run used the intended commit or tag.
- All three platform jobs completed successfully.
- `SHA256SUMS.txt` is present in each uploaded artifact bundle, and each release
  asset set has the platform-specific checksum file.
- Published release uploads were not allowed unless the maintainer intentionally
  set `SCIENCESWARM_ALLOW_PUBLISHED_RELEASE_UPLOADS=1`.
- The release notes state that installers are unsigned unless signing and
  notarization have been added for that release.
- The release notes state that the default release installers download local
  model weights and the OpenHands image during setup, and that offline DMGs are
  separate controlled-test artifacts when provided.
- The macOS `.dmg.blockmap` was generated after stapling if the release DMG was
  notarized.
