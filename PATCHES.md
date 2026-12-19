# iLLeniumRP ox_core patch queue

This fork is [overextended/ox_core](https://github.com/overextended/ox_core) plus a queue of patches.

- Upstream base: **`v1.5.14`**
- Current release: **`v1.5.14-illenium.1`**

## Branches

| Branch | Contents |
| --- | --- |
| `upstream/main` | Mirror of overextended/ox_core `main`. Updated by the Upstream sync workflow. Never commit to it. |
| `fix/*` | One topic branch per patch, based on the upstream base tag, with a single upstream-ready commit. |
| `illenium/meta` | Fork tooling only: this file, `.github/illenium/`, the illenium workflows and `upstream-prs/`. It adds files and changes nothing upstream, so it is merged as-is and never rebased. |
| `illenium/main` | Default branch. The upstream base tag, then each patch merged in the order of `.github/illenium/patches`, then `illenium/meta`. Built only by merging: never commit a fix here directly. |
| `sync/<ref>`, `rebased/<ref>/<branch>` | Short-lived branches created by the Upstream sync workflow. |

### Changing a patch
1. Commit on its `fix/*` branch. It must stay a clean commit on the base tag.
2. Rebuild `illenium/main` from the queue. Locally:

   ```sh
   git checkout -B illenium/main v1.5.14
   git merge --no-ff -m "patch: <branch> (<subject>)" origin/<branch>   # once per line in .github/illenium/patches
   git merge --no-ff -m "meta: illenium/meta" origin/illenium/meta
   git merge -s ours origin/illenium/main   # keeps history; the tree is the rebuilt queue
   ```

   Then push `illenium/main`.
3. A new patch also needs a line in `.github/illenium/patches`, a row below, and `upstream-prs/<branch>.md`.
   All three are changed on `illenium/meta`.

### New upstream release
The Upstream sync workflow runs weekly, and can be started manually with any upstream tag or branch.
1. It mirrors upstream `main` and its tags.
2. It rebases every patch onto the newest upstream release and rebuilds the queue on `sync/<tag>`.
3. It runs the build and opens a pull request into `illenium/main`. The PR lists, per patch: rebased cleanly, conflict (with files), or **drop candidate**. A drop candidate rebases to nothing because upstream already contains it.
4. When the PR is merged, the workflow moves each `fix/*` branch to its rebased version.

The script is `.github/illenium/sync.sh <ref> [--push]`. It also runs locally, given the remotes `origin` and `upstream`.

The workflow needs the `SYNC_TOKEN` secret: a fine-grained PAT with contents, pull requests and workflows write on this repository. Without it, the default token can push branches, but:
- it cannot open the pull request, because the organisation does not allow Actions to create pull requests;
- it cannot push upstream commits that change workflow files.

### Releases
- Versions are `<upstream version>-illenium.<n>`. Restart `n` at 1 for each new upstream base.
- Pushing the tag `v<version>` on `illenium/main` runs **Create illenium release**. It stamps the version into the manifest and builds. It publishes `ox_core.zip` (same layout as upstream releases) with notes listing the base tag, the patches and the sha256.
- The framework pins the tag, asset and sha256 in `deps/dependencies.yaml`.
- Upstream's own `release.yml` workflow is disabled on this fork.

## Patches

Evidence lines refer to upstream `v1.5.14`.

| Branch | Files | Behaviour change | Why (evidence) | Upstream status | Drop when |
| --- | --- | --- | --- | --- | --- |
| `fix/server-statuses` | `server/player/{class,events,status}.ts`, `client/player/status.ts` | The server applies each status's `onTick` once a second to every loaded character and sends the values to the owner with `ox:updateStatuses`. The client only mirrors them and still emits `ox:statusTick`. Client-sent `ox:updateStatuses` is no longer handled. The server status API is unchanged. Client `setStatus`/`addStatus`/`removeStatus` only change the local copy. | The client ticked and sent its whole status table every second, and the server accepted any number for any status: `client/player/status.ts:16`, `server/player/events.ts:104-117` | none (PR drafted: `upstream-prs/fix/server-statuses.md`) | Upstream ticks statuses on the server, or no longer accepts client status values. |
| `fix/server-revive` | `server/player/{death,class,events}.ts`, `client/{death,config}.ts`, `common/config.ts` | Added `OxPlayer.revive()`. txAdmin heals use it. The server runs the bleed-out timer and sends `ox:bleedOut`. The client's `ox:playerRevived` is accepted only after that. The client ends its death animation when the server clears `isDead`. A character loaded as dead enters the death system. `ox:playerDeath` requires an active character. | Any client could clear its own death: `onNet('ox:playerRevived')` at `server/player/events.ts:150`. The client decided when it bled out: `client/death.ts:92-104`. | none (PR drafted) | Upstream stops clearing `isDead` on a client claim. |
| `fix/own-licenses` | `server/player/events.ts` | The `ox:getLicense` callback returns only the caller's own licences. Its `target` argument is ignored. | Any client could read any player's licences: `server/player/events.ts:127-131` | none (PR drafted) | Upstream restricts `target`. |
| `fix/inventory-trimplate-convar` | `server/bridge/ox_inventory.ts` | Sets `inventory:trimplate` (previously `'inventory:trimplate '`). | Trailing space, so ox_inventory kept `trimplate=true`: `server/bridge/ox_inventory.ts:4` | none (PR drafted) | Upstream fixes the name. |
| `fix/persist-metadata` | `server/player/{class,db}.ts`, `server/db/schema.ts`, `sql/install.sql`, `types/index.ts` | `OxPlayer.set(key, value, replicated?, persist?)`: persisted keys are saved in the new `characters.metadata` JSON column and restored (and replicated if flagged) on load. The column is self-migrated. Metadata is cleared on logout. | `set()` was memory only, since `SaveCharacterData` saves a fixed column list: `server/player/db.ts:46-51`. Metadata also leaked into the next character loaded in the same session: `server/player/class.ts:490-505`. | none (PR drafted). Upstream removed metadata persistence in 2022 (`a3675b9`), so it may decline. | Upstream persists character metadata, or we move this data into our own tables. |
| `fix/validate-new-character` | `server/player/class.ts` | New character data is checked on the server: trimmed names of 1-50 characters, gender of 1-10 characters, date of birth between 1900-01-01 and now. Invalid data is rejected with a warning. | Client input went straight into the INSERT: `server/player/db.ts:24-37`, `server/player/class.ts:522-549` | none (PR drafted) | Upstream validates character creation. |
| `fix/nearest-hospital` | `client/death.ts` | Bleed-out respawns at the nearest hospital. | The reduce had no initial value and started at 1000 units, so it skipped hospital 0 and could pick a farther one: `client/death.ts:37-46` | none (PR drafted) | Upstream fixes the reduce. |
| `fix/build-exit-code` | `build.js` | `bun run build` exits with 1 when type checking fails. | `process.exit(0)` on a tsc failure: `build.js:21` | none (PR drafted) | Upstream exits non-zero. |
