# Claude instructions

Follow [AGENTS.md](AGENTS.md) as the shared repository instructions. Use [README.md](README.md) for setup and the current `package.json` for scripts and version. Read the affected source and its tests before changing behavior.

For this project, keep the Thai interface consistent and route renderer operations through the allowlisted preload APIs (`electron/preload.cjs` for the main window and `electron/detached-preload.cjs` for the detached device window) into the Electron main process and Coordinator. Preserve device identity, connection, authorization, and uncertain-command safeguards described in `AGENTS.md`.

Use `CLAUDE.local.md` only for machine-specific notes. It is ignored by Git and must contain no credentials. Report verification with exact commands and distinguish software tests from tests on real devices or packaged apps.
