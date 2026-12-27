# geokit — instructions for Claude

Shared, public, Apache-2.0 code for RockAnalytica's apps (GeoScape, which is
closed, and CloudLabeller, which is GPL-3). Read README.md first.

## Rules

- **No app's domain.** Nothing here names an app or its domain words
  (`pnpm domain-gate` lists them). Word comments and names generically.
- **One-way flow.** Code comes into the kit from an app only by its
  copyright holder, RockAnalytica, relicensing it here, or is written here.
  From CloudLabeller (GPL-3) a file comes in only when every line of it is
  RockAnalytica's: check its authors in git and that nothing in it was
  taken from elsewhere. Never copy code that others wrote under a licence
  that is not permissive. Each file taken is listed in `docs/provenance.md`
  with the commit it came from.
- **Permissive dependencies only** (LICENSES.md). A dependency that fails
  `pnpm licence-gate` is the maintainer's decision: pinned in
  `exceptions.json`, or its licence added to the allowlist. Never change
  either without the maintainer's yes for that licence or package.
- **Framework-free viewer.** `packages/viewer` imports no React.
- **No Tauri in the crate.** The app wraps `geokit-env` in its own commands.
- Keep `docs/provenance.md` current when something is taken from an app.

## Locked code and notes

The apps' conventions hold here too: never edit between `=== LOCKED ===`
markers or in a file marked `LOCKED FILE`; propose instead. `CLAUDE:`
comments are notes to Claude, handled and removed when resolved (kept when
they end with `(keep)`).

## Build / test

- `pnpm install`, then `pnpm check` (Biome, tsc, vitest, domain gate,
  licence gate). Windows host, PowerShell 5.1: no `&&`.
- `cargo test`; `cargo clippy --all-targets -- -D warnings`; `cargo fmt`.
- To see the viewer draw and pick, run the headless GL self-test from
  `packages/viewer`: set `GEOKIT_BROWSER` to a Chromium-based browser (Edge
  on Windows), then `npx vitest run src/shaders.gl.test.ts` (about 75 s).
  The desktop app's browser pane pauses WebGL while hidden, so a draw or
  pick there proves nothing.
- The ignored tests install real Environments: see their doc comments.
- After cloning, run `graft init` once. It writes the two helpers under
  `.claude/helpers/` that `.claude/settings.json` calls. They are
  git-ignored because graft writes an absolute path of the computer into
  them; until they exist, every hook reports a missing file.
