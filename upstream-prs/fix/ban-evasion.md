# fix(player): match bans by hardware token and identifiers; make BanUser an upsert

Branch: `iLLeniumRP/ox_core:fix/ban-evasion`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job. This is a security fix.

## Problem
1. **Ban evasion.** `IsUserBanned(userId)` (`server/player/db.ts:126-147`) only finds a ban on the connecting user itself. It reads it through an inner join on `user_tokens`:
   - A banned player who connects with another Rockstar license gets a new `users` row. They are let in, even with the same hardware tokens (`getPlayerTokens`) or the same Discord/FiveM/Steam account.
   - A banned user with no `user_tokens` rows is never considered banned.
   - If any matched ban is expired, the function deletes it and returns "not banned", even if another match is still active.
2. **Re-ban throws.** `banned_users` has `PRIMARY KEY (userId)`, and `BanUser` uses a plain `INSERT`. Banning a user who is already banned (to extend or change the reason) throws a duplicate key error.
3. **Permanent bans by accident.** `BanUser(userId, reason)` stores `unban_at = DATE_ADD(NOW(), INTERVAL NULL HOUR)`. That is NULL, but only implicitly.

## Change
- `IsUserBanned(userId, tokens?, identifiers?)` returns the active ban when any of these match:
  - `banned_users.userId` is the user itself;
  - a banned user has one of the given tokens in `user_tokens`;
  - a banned user has the same `discord`, `fivem` or `steam` value in `users` (NULL and missing identifiers are skipped).

  Each matcher is evaluated in SQL. When the match comes from another user, the server logs which matchers hit. The player only sees the normal ban notice. Matching expired bans are still removed, and the `DELETE` only touches expired rows. The extra parameters are optional, so the export stays compatible.
- `loading.ts` passes the tokens and identifiers it already reads. As before, the new user's tokens are recorded once they have a user id.
- `BanUser` uses `INSERT … ON DUPLICATE KEY UPDATE banned_at, unban_at, reason`. Without `hours` (or with `0`) it explicitly stores `unban_at = NULL` (permanent), which matches how `formatBanReason` already treats it.

## Testing
Server bundle with stubbed natives and MariaDB 11.4. User A connects with `license2:banA`, `discord:111` and token `tok-A`, then is banned.

| | Before | After |
| --- | --- | --- |
| `BanUser(A, 'cheating')` | `unban_at` NULL | `unban_at` NULL |
| `BanUser(A, 'cheating again', 24)` | `ER_DUP_ENTRY` | ban updated |
| A reconnects | blocked | blocked |
| New license sharing `tok-A` | allowed | blocked (log: matched by token) |
| New license with `discord:111` | allowed | blocked (log: matched by discord) |
| Unrelated new license | allowed | allowed |
| Expired ban reconnects | allowed, row removed | allowed, row removed |
