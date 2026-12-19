# fix(player): tick statuses on the server

Branch: `iLLeniumRP/ox_core:fix/server-statuses`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
Statuses are ticked on the client. Every second the client sends its whole status table with `ox:updateStatuses` (`client/player/status.ts:16`). The server applies any number it receives for a known status (`server/player/events.ts:104-117`). A modified client can therefore keep hunger and thirst at 0, or set stress to anything, forever. Server-side logic built on statuses cannot trust them.

## Change
- The server applies each status's `onTick` once per second to every player with an active character (`OxPlayer.tickStatuses`, which calls a private `#tickStatuses`). It sends the result to the owning client with `ox:updateStatuses`. That is one net event per player per second, the same as today, but now sent by the server.
- The client no longer ticks. It applies the values it receives and emits `ox:statusTick` as before.
- The server no longer registers `ox:updateStatuses`, so values sent by a client are dropped.

## Compatibility
- The server API is unchanged: `getStatus`, `getStatuses`, `setStatus`, `addStatus` and `removeStatus`.
- `ox:statusTick` still fires on the client every second with the full table.
- The client-side `OxPlayer.setStatus`/`addStatus`/`removeStatus` now only change the local copy until the next server tick. Anything that changed statuses from the client must use the server API. For example, ox_inventory's ox bridge applies item `status` values on the client (`modules/bridge/ox/client.lua`).

## Testing
I ran the server bundle with FiveM natives stubbed against MariaDB 11.4 and a fake player:

| | Before | After |
| --- | --- | --- |
| Statuses after 2 s | `{"hunger":0,"thirst":0,"stress":0}` | `{"hunger":0.04,"thirst":0.1,"stress":0}` |
| After the client sends `{hunger:0, thirst:0, stress:100}` | `stress: 100` | unchanged |
