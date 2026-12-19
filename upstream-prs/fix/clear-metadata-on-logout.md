# fix(player): clear character metadata on logout

Branch: `iLLeniumRP/ox_core:fix/clear-metadata-on-logout`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
`OxPlayer.logout()` (`server/player/class.ts:490-506`) removes groups and saves the character, but never resets `#metadata`. When the player picks another character, the same `OxPlayer` instance is reused. Every key the previous character set that the load does not overwrite is still there. It is visible through `get()` and the metadata filters (`GetPlayers({ key: value })`, `GetPlayerFromFilter`).

Example: a resource sets `player.set('jailTime', 30)` on character A. The player logs out and loads character B. `player.get('jailTime')` is still 30, and `GetPlayers({ jailTime: 30 })` matches character B.

## Change
Reset `#metadata` in `logout()` after the `ox:playerLogout` handlers have run and the character has been saved. The client already clears its copy on `ox:startCharacterSelect`.

## Testing
Server bundle with stubbed natives and MariaDB. Set a key, log out, then load the character again:
- before: `get('scratch')` still returned the old value;
- after: it returns `undefined`.

Values set again during the load (name, groups, …) are unaffected.
