# feat(player): optionally persist character metadata

Branch: `iLLeniumRP/ox_core:fix/persist-metadata`. Rebase onto `main` before opening the PR.

This is a feature: open an issue first, and it needs a docs PR. Metadata persistence was removed on purpose in `a3675b9` / `3194108` (2022: "almost always better … to use properly structured data"). This proposal is opt-in to respect that choice.

## Problem
- `OxPlayer.set()` metadata lives only in memory. `SaveCharacterData` writes a fixed list of columns (`server/player/db.ts:46-51`), so resources that keep small per-character values must create their own tables.
- Metadata is also never cleared on logout (`server/player/class.ts:490-505`). The next character loaded in the same session sees the previous character's values.

## Change
- `set(key, value, replicated?, persist?)`. With `persist`, the key and its replicated flag are saved in a new `characters.metadata` JSON column (`{ key: { value, replicated } }`) by `save`, `saveAll` and logout.
- Persisted keys are restored (and replicated if flagged) when the character loads.
- A key stays persisted until it is set to `null`/`undefined`. Without `persist`, `set()` behaves as before.
- The column is in `sql/install.sql` and is added to existing databases on startup (`ALTER TABLE … ADD COLUMN IF NOT EXISTS`, in `server/db/schema.ts`).
- Metadata is cleared on logout.

## Testing
Server bundle with stubbed natives and MariaDB. Set `jail` with `persist` and `scratch` without, log out, then load the character again:

| | Before | After |
| --- | --- | --- |
| DB after logout | no column | `{"jail":{"value":{"minutes":5},"replicated":true}}` |
| `get('scratch')` after reload | `"session only"` (leaked from memory) | `undefined` |
| `jail` replicated on reload | no | yes |
