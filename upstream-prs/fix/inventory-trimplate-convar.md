# fix(bridge/ox_inventory): set the inventory:trimplate convar

Branch: `iLLeniumRP/ox_core:fix/inventory-trimplate-convar`. Rebase onto `main` before opening the PR.

## Problem
`SetConvarReplicated('inventory:trimplate ', 'false')` (`server/bridge/ox_inventory.ts:4`) has a trailing space in the convar name. ox_inventory reads `GetConvarBool('inventory:trimplate', true)` (`init.lua:50`), so it keeps trimming plates.

## Change
Remove the trailing space.

## Testing
Convars replicated by the server bundle:
- before: `inventory:trimplate =false`
- after: `inventory:trimplate=false`
