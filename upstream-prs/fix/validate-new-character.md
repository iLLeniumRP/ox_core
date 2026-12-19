# fix(player): validate new character data on the server

Branch: `iLLeniumRP/ox_core:fix/validate-new-character`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
`createCharacter` inserts `firstName`, `lastName`, `gender` and `date` exactly as the client sent them through `ox:setActiveCharacter` (`server/player/db.ts:24-37`, `server/player/class.ts:522-549`). The date limits exist only in the client dialog (`client/spawn.ts`).

## Change
`ParseNewCharacter` checks the data before a character is created:
- names are trimmed and must be 1-50 characters (the column size)
- gender must be a 1-10 character string
- the date of birth must be a timestamp between 1900-01-01 and now

Invalid data is rejected with a console warning.

## Testing
Server bundle with stubbed natives and MariaDB:

| Input | Before | After |
| --- | --- | --- |
| first name `'   '` | created, name `'   '` | rejected |
| date of birth in 2999 | created, born 2999 | rejected |
| first name `{ $: 1 }` | created, name `{"$":1}` | rejected |
| valid data | created | created |
