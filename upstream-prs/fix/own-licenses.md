# fix(player): only return the caller's own licenses from ox:getLicense

Branch: `iLLeniumRP/ox_core:fix/own-licenses`. Rebase onto `main` before opening the PR.

## Problem
The `ox:getLicense` client callback accepts an optional `target` player id and returns that player's licenses (`server/player/events.ts:127-131`). Any client can read every other player's licenses.

## Change
The callback always uses the calling player and ignores `target`.

## Compatibility
The only known client caller is ox_identityapp, which passes no target. Server resources can still read anyone's licenses with `OxPlayer.getLicense`/`getLicenses`.

## Testing
Server bundle with stubbed natives and MariaDB. Player 1 asks for player 2's licenses:
- before: `{"driver":{"issued":…}}`
- after: `{}`

Player 2 asking for their own licenses still gets `["driver"]`.
