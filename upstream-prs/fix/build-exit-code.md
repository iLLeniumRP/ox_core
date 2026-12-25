# fix(build): exit with an error when type checking fails

Branch: `iLLeniumRP/ox_core:fix/build-exit-code`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
`build.js` calls `process.exit(0)` when `tsc` fails (`build.js:21`). A type error skips bundling, yet the build still reports success. CI and scripts then carry on with a missing or stale `dist/`.

## Change
Exit with code 1 instead.

## Testing
With a deliberate type error, `bun run build` exits with 0 before the change and 1 after it.
