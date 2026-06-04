# Planned Work

Two focused improvements to implement.

---

## 1. Persistent Log File

### Problem
All server output (`console.error`, `console.warn`, `console.log`) goes only to the
terminal that ran `scienceswarm start`. Closing the terminal loses everything. There
is no way to diagnose a "Turn failed" error after the fact.

### What we want
- A rolling log file at `~/.scienceswarm/logs/server.log`
- Captures all Next.js server output (stdout + stderr)
- Rotates so it does not grow unbounded (e.g. keep last 5 files × 10 MB each)
- Includes chat turn failures, OpenClaw stream errors, Ollama timeouts — not just
  the audit events already written to `audit-log.jsonl`

### Where to change
- `scienceswarm` (the bash startup script) — pipe `npm run start` through `tee` into
  the log file, or use a small Node wrapper that handles rotation
- `src/lib/state/audit-log.ts` — extend `AuditLogEvent` to include chat turn failures
  and write them here too so there is one queryable structured file alongside the
  raw server log
- Document the log path in the README under a new "Troubleshooting" section

### Open questions
- Rotation strategy: simple size-based (`logrotate`-style) or time-based (daily)?
- Should the log path be overridable via an env var (e.g. `SCIENCESWARM_LOG_FILE`)?
- Do we also want a structured JSON log (easier to `jq`) or plain text is enough?

---

## 2. Native Installers for Windows and macOS

### Problem
- **Windows**: only supported via WSL2. No native Windows installer exists.
  The startup scripts, process management (SIGTERM/SIGKILL), and shell scripts
  are Unix-only.
- **macOS**: currently requires manual `git clone` + `./install.sh`. No `.pkg`,
  no Homebrew formula, no drag-to-Applications experience.

### What we want

#### macOS
- A `.pkg` installer or a Homebrew formula (`brew install scienceswarm`)
- Bundles Node 22+, sets up `~/.scienceswarm`, installs the `scienceswarm` CLI shim
- Optionally: a `.dmg` with a menubar app that wraps `scienceswarm start/stop`

#### Windows (native, without WSL2)
- A `.exe` / NSIS or WiX installer
- Bundles Node 22+ for Windows
- Replaces the bash startup script with a PowerShell or Node equivalent
- Fixes the OpenClaw runner to use `openclaw.cmd` on win32 (same pattern already
  used for the `gbrain.cmd` binary in `src/lib/gbrain/source-of-truth.ts:47`)
- Replaces `process.kill(pid, "SIGTERM")` gateway management with a Windows-safe
  alternative (e.g. `taskkill /PID` via a child process, or the Node
  `child_process.kill()` wrapper that already works on Windows)
- File watching: replace `inotify`-dependent watchers with `chokidar` (already
  cross-platform) to fix paper library scan on Windows
- Local-folder-picker: verify the folder browser API works on Windows paths

### Where to change
- Add `scripts/build-mac-installer.sh` and `scripts/build-windows-installer.ps1`
- Add `src/lib/openclaw/runner.ts` — resolve `openclaw.cmd` on win32
- Add `src/lib/openclaw/runner.ts` — replace signal-based gateway kill with a
  cross-platform helper
- Update `README.md` — add Windows (native) and macOS installer sections
- CI: add a GitHub Actions job that builds and attaches the installers to releases

### Open questions
- macOS: `.pkg` (simpler) or Homebrew tap (better for updates)?
- Windows: does Docker Desktop (required for OpenHands) need to be bundled or
  listed as a prerequisite?
- Should the installer set `SCIENCESWARM_DIR` to a platform-appropriate default
  (e.g. `%APPDATA%\scienceswarm` on Windows, `~/Library/Application Support/scienceswarm`
  on macOS) instead of `~/.scienceswarm`?
