# BoxFleet instructions for coding agents

These instructions apply to the entire repository. Read `README.md` for setup and `docs/architecture.md` for data flow before changing behavior. Treat `package.json`, the current source, and tests as the authority when historical docs disagree.

## Project map

- `src/`: Thai React UI in TypeScript. `src/main.tsx` owns page state, `src/device-status.ts` defines presence and readiness, and `src/Live.tsx` handles fresh frames.
- `electron/`: Electron main process and allowlisted preload APIs. The main window uses `electron/preload.cjs`; the detached device window uses `electron/detached-preload.cjs`. Preserve context isolation, sandbox, and disabled Node integration.
- `backend/`: Coordinator, device providers, STF/Agent adapters, permissions, persistence, jobs, and media. `backend/core.cjs` coordinates commands; `backend/fleet.cjs` selects the provider; `backend/store.cjs` persists user data. `backend/env.cjs` reads current and legacy environment names. `backend/slot-files.cjs`, `backend/apk-export.cjs`, `backend/adb-key.cjs`, and `backend/script.cjs` implement the current bounded workflows. `electron/profile.cjs` copies the legacy Desktop profile on first launch.
- `android-helper/`: Java helper source and a prebuilt APK. Rebuilding requires the Android SDK and JDK; do not replace the APK unless the build and signing path are verified.
- `tests/`: Node tests. `scripts/` contains environment-dependent acceptance and UI checks. `docs/evidence/` contains historical results, not automatically current results.

## Work rules

1. Inspect the affected call path and its tests before editing. Preserve the Thai UI wording and current navigation patterns unless the task asks to change them.
2. An action must target the selected device identity, active connection, and current authorization. Keep the Coordinator and provider checks intact when changing queueing, retries, reservations, routes, STF sessions, or live media.
3. Preserve `unknown` outcomes when a command may have reached a device without an acknowledgement. Do not silently replay an uncertain command. Preview and per-device results must still identify failed or unavailable targets.
4. Keep secrets and private user data out of source, fixtures, diagnostics, and prose. Use environment variables or the existing local configuration paths. Do not commit `CLAUDE.local.md`, tokens, certificates, device dumps, or generated `release/` output.
5. Do not run a test or script that sends commands to a connected physical device unless the task authorizes that action. `npm test`, typecheck, lint, and build are the normal software checks; hardware, STF lab, UI acceptance, and packaging checks need their stated environment.
6. When changing behavior, update the focused regression test and relevant user or operator documentation. State what was actually tested, on which environment, and what remains unverified. Do not present simulator evidence as physical-device validation.
7. Keep version references aligned with `package.json`. Avoid rewriting historical evidence files or older release notes just to make their headings match the current version.
8. Keep the legacy Agent protocol, Android helper package identifier, NSIS upgrade GUID, and profile/environment migration paths compatible with older installations. New user-facing names should say BoxFleet.

## Standard checks

Run the checks relevant to the edit. For code changes, the default sequence is:

```sh
npm run typecheck
npm run lint
npm test
npm run build
```

For documentation-only changes, verify links, paths, commands, versions, and `git diff --check`. If dependencies are absent, use `npm ci` before code checks. The full `npm test` suite requires `adb` (or `ADB_PATH`) and `openssl` in `PATH`. Avoid claiming release or hardware acceptance from unit tests alone.
