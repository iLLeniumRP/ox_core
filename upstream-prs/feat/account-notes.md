# feat(accounts): accept a note in addBalance and removeBalance

Branch: `iLLeniumRP/ox_core:feat/account-notes`. Based on upstream `main` at `72bc1e1`; rebased automatically by the fork's sync job.

## Problem
`accounts_transactions.note` is only written for transfers (`transferBalance`). `UpdateBalance` already takes a `note`, but `addBalance` and `removeBalance` do not pass one (`server/accounts/class.ts`). After a server crash a resource cannot tell whether its deposit or withdrawal happened.

## Change
Both methods accept an optional `note` (at most 255 characters) and pass it on. It is written in the same database transaction as the balance. Callers that pass none are unaffected.

## Testing
Server bundle with stubbed natives and MariaDB: `addBalance({ amount, note })` and `removeBalance({ amount, note })` store the note; without one it is `NULL`; a refused withdrawal stores nothing.
