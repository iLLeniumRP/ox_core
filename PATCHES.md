# iLLeniumRP ox_core patch queue

This fork is [overextended/ox_core](https://github.com/overextended/ox_core) plus a queue of patches.

- Upstream base: overextended/ox_core `main` at `72bc1e1` (package version 1.5.14)
- Current release: **`v1.5.14-illenium.5.g72bc1e1`**

The queue tracks upstream `main`, including commits that upstream has not released yet.

## Branches

| Branch | Contents |
| --- | --- |
| `upstream/main` | Mirror of overextended/ox_core `main`. Updated by the Upstream sync workflow. Never commit to it. |
| `fix/*`, `feat/*` | One topic branch per patch, based on the upstream base commit, with a single upstream-ready commit. A patch that changes the lines of earlier ones starts from their commits (its row says so). |
| `illenium/meta` | Fork tooling only: this file, `.github/illenium/`, the illenium workflows and `upstream-prs/`. It adds files and changes nothing upstream, so it is merged as-is and never rebased. |
| `illenium/main` | Default branch. The upstream base commit, then each patch merged in the order of `.github/illenium/patches`, then `illenium/meta`. Built only by merging: never commit a fix here directly. |
| `sync/<ref>`, `rebased/<ref>/<branch>` | Short-lived branches created by the Upstream sync workflow. |

### Changing a patch
1. Commit on its `fix/*` branch. It must stay a clean commit on the base commit.
2. Rebuild `illenium/main` from the queue. Locally:

   ```sh
   git checkout -B illenium/main <base commit>
   git merge --no-ff -m "patch: <branch> (<subject>)" origin/<branch>   # once per line in .github/illenium/patches
   git merge --no-ff -m "meta: illenium/meta" origin/illenium/meta
   git merge -s ours origin/illenium/main   # keeps history; the tree is the rebuilt queue
   ```

   Then push `illenium/main`.
3. A new patch also needs a line in `.github/illenium/patches`, a row below, and `upstream-prs/<branch>.md`.
   All three are changed on `illenium/meta`.

### Upstream changes
The Upstream sync workflow runs weekly, and can be started manually with any upstream branch or tag (default: `main`).
1. It mirrors upstream `main` and its tags.
2. If `illenium/main` does not contain upstream `main` yet, it rebases every patch onto it and rebuilds the queue on `sync/main`. It also records the new base in this file.
3. It runs the build and opens (or updates) a pull request into `illenium/main`. Per patch, the PR shows one of:
   - rebased cleanly;
   - conflict, with the files;
   - already in upstream `main`: nothing to merge, branch kept.
   - It also flags a **drop candidate** when every commit of the patch is in the newest upstream release tag (`git cherry`).
4. Merge the PR **with a merge commit**; this repository only allows merge commits. The workflow then moves each rebased `fix/*` branch and `illenium/meta` to their new versions.

The script is `.github/illenium/sync.sh [ref] [--push]`. It also runs locally, given the remotes `origin` and `upstream`.

The default token opens the pull request only while the organisation allows Actions to create pull requests. It cannot push upstream commits that change workflow files. If either fails, set the `SYNC_TOKEN` secret: a fine-grained PAT with contents, pull requests and workflows write on this repository.

### Releases
- Versions are `<upstream package version>-illenium.<n>.g<base short sha>`, for example `1.5.14-illenium.2.g72bc1e1`.
  - `n` counts our releases per upstream package version.
  - The `g<sha>` part names the upstream `main` commit.
  - These are semver pre-releases, so they sort after earlier `n` and before the plain upstream version.
  - The sync report suggests the next tag.
- Pushing the tag `v<version>` on `illenium/main` runs **Create illenium release**. It stamps the version into the manifest and builds. It publishes `ox_core.zip` (same layout as upstream releases) with notes listing the base commit, the patches and the sha256.
- The framework pins the tag, asset and sha256 in `deps/dependencies.yaml`.
- Upstream's own `release.yml` workflow is disabled on this fork.

## Patches

Evidence lines refer to upstream `main` at `72bc1e1` (unchanged from `v1.5.14` for these lines).

| Branch | Files | Behaviour change | Why (evidence) | Upstream status | Drop when |
| --- | --- | --- | --- | --- | --- |
| `fix/server-statuses` | `server/player/{class,events,status}.ts`, `client/player/status.ts` | The server applies each status's `onTick` once a second to every loaded character and sends the values to the owner with `ox:updateStatuses`. The client only mirrors them and still emits `ox:statusTick`. Client-sent `ox:updateStatuses` is no longer handled. The server status API is unchanged. Client `setStatus`/`addStatus`/`removeStatus` only change the local copy. | The client ticked and sent its whole status table every second, and the server accepted any number for any status: `client/player/status.ts:16`, `server/player/events.ts:104-117` | none (PR drafted: `upstream-prs/fix/server-statuses.md`) | Upstream ticks statuses on the server, or no longer accepts client status values. |
| `fix/server-revive` | `server/player/{death,class,events}.ts`, `client/{death,config}.ts`, `common/config.ts` | Added `OxPlayer.revive()`. txAdmin heals use it. The server runs the bleed-out timer and sends `ox:bleedOut`. The client's `ox:playerRevived` is accepted only after that. The client ends its death animation when the server clears `isDead`. A character loaded as dead enters the death system. `ox:playerDeath` requires an active character. | Any client could clear its own death: `onNet('ox:playerRevived')` at `server/player/events.ts:150`. The client decided when it bled out: `client/death.ts:92-104`. | none (PR drafted) | Upstream stops clearing `isDead` on a client claim. |
| `fix/own-licenses` | `server/player/events.ts` | The `ox:getLicense` callback returns only the caller's own licences. Its `target` argument is ignored. | Any client could read any player's licences: `server/player/events.ts:127-131` | none (PR drafted) | Upstream restricts `target`. |
| `fix/inventory-trimplate-convar` | `server/bridge/ox_inventory.ts` | Sets `inventory:trimplate` (previously `'inventory:trimplate '`). | Trailing space, so ox_inventory kept `trimplate=true`: `server/bridge/ox_inventory.ts:4` | none (PR drafted) | Upstream fixes the name. |
| `fix/clear-metadata-on-logout` | `server/player/class.ts` | `OxPlayer` metadata is cleared on logout, after the logout handlers and the save. | The OxPlayer instance is reused for the next character in the session, and its metadata was never reset, so `get()` and metadata filters returned the previous character's keys: `server/player/class.ts:490-506`. | none (PR drafted) | Upstream resets metadata between characters. |
| `fix/validate-new-character` | `server/player/class.ts` | New character data is checked on the server: trimmed names of 1-50 characters, gender of 1-10 characters, date of birth between 1900-01-01 and now. Invalid data is rejected with a warning. | Client input went straight into the INSERT: `server/player/db.ts:24-37`, `server/player/class.ts:522-549` | none (PR drafted) | Upstream validates character creation. |
| `fix/nearest-hospital` | `client/death.ts` | Bleed-out respawns at the nearest hospital. | The reduce had no initial value and started at 1000 units, so it skipped hospital 0 and could pick a farther one: `client/death.ts:37-46` | none (PR drafted) | Upstream fixes the reduce. |
| `fix/build-exit-code` | `build.js` | `bun run build` exits with 1 when type checking fails. | `process.exit(0)` on a tsc failure: `build.js:21` | none (PR drafted) | Upstream exits non-zero. |
| `fix/create-group-batch-result` | `server/groups/db.ts` | `InsertGroup` accepts both connector result shapes from `batch()` (one aggregated result, or an array with `fullResult`). It also commits when the group already exists. `CreateGroup` now completes: the group is in memory, in GlobalState, has ACE principals and, with `hasAccount`, its account. | mariadb 3.5 `batch()` returns a single `UpsertResult`, so `insertedGrades.reduce` threw after the rows were committed. The group then stayed half-created until restart: `server/groups/db.ts:37-44` | none (PR drafted) | Upstream handles the aggregated result. |
| `fix/set-active-character-unknown-id` | `server/player/class.ts` | `setActiveCharacter` returns early for a charId the player does not own. | Slot `-1` passed the `== null` check. The method cleared the character list, then threw: `server/player/class.ts:567` | none (PR drafted) | Upstream guards the slot. |
| `fix/server-character-select` | `server/config.ts`, `server/player/events.ts` | New replicated convar `ox:clientCharacterSelect`, default 1 (upstream behaviour). At 0, the client `ox:setActiveCharacter` net event and `ox:deleteCharacter` callback are ignored, with one warning per player. Server-side `createCharacter`, `setActiveCharacter`, `deleteCharacter` and `logout` are unchanged. | With `ox:characterSelect 0` a server resource owns character selection, but clients could still create, select or delete characters directly, bypassing its rules and slot limits: `server/player/events.ts:82-96` | none (PR drafted) | Upstream lets a server-side character resource close the client entry points. |
| `fix/ban-evasion` | `server/player/{db,loading}.ts` | `IsUserBanned(userId, tokens?, identifiers?)`: a ban also applies when a banned user shares one of the connecting player's hardware tokens or its discord/fivem/steam identifier. A match through another user is logged on the server. Expired bans that match are removed, and only those rows are deleted. `BanUser` is an upsert, so re-banning or extending replaces the ban. A ban without hours stores `unban_at` NULL (permanent). | The check only looked at the connecting user (via an inner join on `user_tokens`), so a new license got in. Users without tokens were never banned. Re-banning threw a duplicate key error. `server/player/db.ts:126-170`, `server/player/loading.ts:36-43` | none (PR drafted; security fix) | Upstream matches bans across users and upserts bans. |
| `feat/account-notes` | `server/accounts/class.ts` | `addBalance` and `removeBalance` accept `note`, stored in `accounts_transactions.note` in the same transaction as the balance. | illenium-economy marks every step of a payment with it: after a crash the note tells whether the money moved. Transfers had a note already. | none (PR drafted) | Upstream takes a note there. |
| `fix/character-load-and-logout` (on the commits of `fix/clear-metadata-on-logout` and `fix/set-active-character-unknown-id`); test `.github/illenium/tests/player.test.ts` | `server/player/class.ts` | `setActiveCharacter` sets `charId` once the character is read, for a player who is still there; a second choice meanwhile is ignored. `logout` goes on after a failed save, emits `ox:playerLogout` once, and clears licences and statuses. The character list is read again until the database answers. `saveAll(reason)` emits `ox:playerLogout` before the kick. | A failed query left the player with a `charId` and no character; a drop while loading saved empty statuses; the next character inherited licences and statuses; the kick of `saveAll` told other resources nothing: `server/player/class.ts:490-506`, `:560-590` | none (PR drafted) | Upstream loads and logs out this way. |
| `fix/save-interval` | `server/player/index.ts` | Everyone is saved once a minute in one batch instead of every ten, so a crash of the server costs a minute at most. | - | - | - |
