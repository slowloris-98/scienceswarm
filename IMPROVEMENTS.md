# ScienceSwarm — Possible Improvements

A running list of ideas identified during codebase exploration.
Add new items under the relevant section, or create a new section as needed.

---

## Logging & Observability

- **No persistent server error log.** All `console.error` / `console.warn` output from the
  Next.js server goes only to the terminal that ran `scienceswarm start`. If the terminal is
  closed, the errors are lost. A rotating log file (e.g. `~/.scienceswarm/logs/server.log`)
  written by the startup script via `tee` would let users diagnose failures after the fact.

- **`audit-log.jsonl` does not capture chat failures.** The existing audit log records
  artifact and capture events but not chat turn errors, OpenClaw stream drops, or Ollama
  timeouts. Extending it to include failed turns with the error reason and turn duration
  would make debugging much easier.

- **No in-UI error details.** "Turn failed" shows elapsed time but not the underlying cause.
  Surfacing the error summary from the SSE lifecycle event in the UI (even collapsed behind
  a "Show details" toggle) would reduce the need to dig into terminal output.

---

## Windows / Cross-Platform Support

- **No native Windows support.** The startup scripts and process management (SIGTERM/SIGKILL
  gateway control, shell scripts) are Unix-only. WSL2 is the current workaround.

- **OpenClaw runner has no `.cmd` fallback on Windows.** Unlike the `gbrain` binary
  (`gbrain.cmd` on win32), the OpenClaw runner just uses `"openclaw"` with no platform
  check. Works via npm's auto-generated wrappers but is not explicit.

- **Full Docker Compose stack for Windows.** An alternative to WSL2 would be a
  `docker-compose.windows.yml` that containerises Next.js + gbrain + OpenClaw together,
  with documented volume mounts for the local PDF archive. Would need a solution for
  the local-folder-picker UX and inotify file-watching limitations.

---

## Chat Reliability

- **Hard 503 when OpenClaw is unreachable with no auto-recovery.** The fallback chain
  (Configured Agent → Ollama → Direct LLM) was intentionally removed to prevent hallucinated
  tool calls. A middle ground could be a degraded "read-only brain" mode that allows
  gbrain search/read without MCP tools, clearly labelled in the UI.

- **Rate limiter (30 req/min) is in-memory only.** Restarting the server resets all
  rate-limit windows. A persistent counter in the state directory would be more accurate
  across restarts.

---

## Security

- **OpenClaw runs as the current user with no filesystem sandbox.** It can read/write
  anything the user can. A declarative allowlist of paths it is permitted to access
  (similar to how Claude Code uses `settings.json` permissions) would reduce blast radius
  if the `openclaw` package were compromised.

- **Version is pinned but manually bumped.** `openclaw@2026.4.14` is hardcoded in
  `src/lib/setup/install-tasks/openclaw.ts`. An automated check (e.g. a CI job) that
  flags when a new audited release is available would reduce the window between release
  and adoption.

---

## Developer Experience

- **The unified chat route is ~9,800 lines.** Splitting it into focused modules
  (agent selection, context compilation, streaming, artifact handling) would make it
  easier to navigate and test in isolation.

- **Stale comment in unified chat route header.** The top-of-file comment still reads
  `Priority: Configured Agent → Local (Ollama) → OpenHands → Direct LLM` but the
  fallback chain was removed. Should be updated to reflect the current hard-OpenClaw-only
  behaviour.
