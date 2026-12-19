# fix(player): ignore unknown charIds in setActiveCharacter

Branch: `iLLeniumRP/ox_core:fix/set-active-character-unknown-id`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
`setActiveCharacter(charId)` gets the slot from `#getCharacterSlotFromId`, which returns `-1` when the player has no character with that id. Only `null`/`undefined` is rejected (`server/player/class.ts:567`). The method then:
1. reads `this.#characters[-1]`, which is `undefined`;
2. clears `this.#characters`;
3. throws `Cannot read properties of undefined (reading 'charId')`.

A client can trigger this with `ox:setActiveCharacter` and any charId it does not own. Its character list is then empty, so it cannot select any character until it reconnects.

## Change
Return early when the slot is negative.

## Testing
Server bundle with stubbed natives and MariaDB:
- before: `setActiveCharacter(<deleted or foreign charId>)` throws, and later selections fail;
- after: it returns `undefined` and the player can still select their own characters.
