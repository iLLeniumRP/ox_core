# fix(player): keep a character whole when the database fails or the player leaves

Branch: `iLLeniumRP/ox_core:fix/character-load-and-logout`. Based on upstream `main` at `72bc1e1` with the commits of `fix/clear-metadata-on-logout` and `fix/set-active-character-unknown-id`, whose lines it changes; propose it after them. Rebased automatically by the fork's sync job.

## Problem
In `server/player/class.ts`:
1. `setActiveCharacter` sets `charId` before the character is read. When a query fails, the player has a `charId` and no loaded character, and cannot select again. A player who drops meanwhile is loaded after they left, and the drop saves empty statuses.
2. `logout` stops at a failed save, after every resource was told that the character left. The player never gets back to the selection.
3. Licences and statuses are not cleared on logout, so the next character of the session inherits them.
4. When reading the characters fails once, there is no selection until the player reconnects.
5. `saveAll(reason)` removes `charId` before the kick, so no `ox:playerLogout` is emitted for the character.

## Change
1. `charId` is set once everything is read, and only for a player who is still there. A second choice while one is loading is ignored.
2. The error is logged and the logout goes on. `ox:playerLogout` is emitted once, also when the player drops during the logout.
3. Both are cleared.
4. The list is read again every 2 seconds until the database answers or the player left.
5. `ox:playerLogout` is emitted before the kick.

## Testing
`player.test.ts` (fork tooling) runs `OxPlayer` with a database that fails or is slow: 7 of its 8 tests fail without the change.
