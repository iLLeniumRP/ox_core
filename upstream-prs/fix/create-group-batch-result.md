# fix(groups): handle the aggregated batch result in InsertGroup

Branch: `iLLeniumRP/ox_core:fix/create-group-batch-result`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
`InsertGroup` (`server/groups/db.ts:37-44`) casts the result of `conn.batch(...)` to `UpsertResult[]` and calls `.reduce` on it. With mariadb connector 3.5 (the version in `bun.lock`), `batch()` returns one aggregated `UpsertResult` unless `fullResult` is set. This happens for 1 grade and for 5 grades alike (`{ affectedRows: 5, … }`).

`CreateGroup` therefore throws `insertedGrades.reduce is not a function`. The group and its grades are already committed by then, but `SetupGroup` never runs. Until ox_core restarts there is:
- no in-memory group;
- no `GlobalState['group.<name>']` and no entry in `GlobalState.groups`;
- no ACE principals;
- no group account.

## Change
- Accept both result shapes: sum `affectedRows` for an array, otherwise use the aggregated `affectedRows`.
- Commit the transaction on the early return for an existing group (`INSERT IGNORE` affected 0 rows), instead of relying on the dispose rollback. Errors still roll back when the connection is disposed.

The other `batch()` callers (`SaveCharacterData`, `UpdateUserTokens`, `SaveVehicleData`) do not read the result.

## Testing
Server bundle with stubbed natives and MariaDB 11.4, calling `CreateGroup` with 1 grade and with 5 grades and `hasAccount`:

| | Before | After |
| --- | --- | --- |
| `CreateGroup` | rejects with `insertedGrades.reduce is not a function` | resolves |
| `GlobalState.groups` | no new group | includes the group |
| `GlobalState['group.<name>']` | not set | set |
| Group account | not created | created |
