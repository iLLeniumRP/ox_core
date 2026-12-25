# feat(player): option to disable client character selection

Branch: `iLLeniumRP/ox_core:fix/server-character-select`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job. It adds a convar, so it also needs a docs PR (overextended/docs).

## Problem
`ox:characterSelect 0` hands character selection to another resource (a multicharacter UI, a server-side identity flow). ox_core still accepts both client entry points:
- the `ox:setActiveCharacter` net event, which selects a character by `charId` or creates one from `NewCharacter` data (`server/player/events.ts:82-88`);
- the `ox:deleteCharacter` callback (`server/player/events.ts:90-96`).

Any client can call them directly. That bypasses the replacement resource's rules: name and identity checks, per-user slot limits, and starter or spawn flows.

## Change
- New replicated convar `ox:clientCharacterSelect`, default `1`, which keeps the current behaviour.
- When it is `0`, both client entry points are ignored, with one console warning per player.
- Server resources still drive characters through `OxPlayer.createCharacter`, `setActiveCharacter`, `deleteCharacter` and `logout`.

## Compatibility
Opt-in. Nothing changes unless the convar is set to `0`.

## Testing
Server bundle with stubbed natives and MariaDB, with `ox:clientCharacterSelect 0`:
- A client `ox:setActiveCharacter` with new-character data creates nothing; one warning is logged.
- A client `ox:setActiveCharacter` with an existing `charId` loads nothing.
- A client `ox:deleteCharacter` leaves the character in place.
- Server `OxPlayer.setActiveCharacter` still loads the character.

With the default `1`, behaviour is unchanged.
