# Withdrawal requests

Both POST endpoints share one per-client transaction and retry namespace.

- `/api/portal/v1/withdrawals`
- `/api/v1/client/withdrawal-requests`

Generate a UUID for each intentional submission and send it in the
`Idempotency-Key` header. Persist it through double clicks, timeouts, route
changes and retries. Use a fresh key for a separate withdrawal. Accepted keys
are 1–128 ASCII letters, digits, periods, colons, underscores or hyphens.

A successful retry by the same actor for the same amount returns the original
201 submission receipt, including its original Requested status. Use withdrawal
history for current status. A different actor or amount on a used key returns
409. A different client has its own namespace. The database retains the digest
with the withdrawal. Failed submissions do not reserve keys.

For older callers, a keyless submission matching the same client, actor and
amount within 60 seconds reuses the prior keyless receipt. This can combine
two intentional equal requests. Outside that window a retry can create a new
request. Never drop or change the key during a retry.

## Rollout

Apply the additive migration and regenerate Prisma before switching writers.
Drain older writers first. They do not acquire the client lock. All future
withdrawal writers must use the same transaction protocol. Confirm downstream
consumers support the longer WD-UUID references. Historical references remain
unchanged. Leave the nullable column and unique index in place during rollback.

## Verification

Use disposable PostgreSQL on loopback with both database URLs set, migrated
schema and the default LEGACY finance mode. Run
`MBO_WITHDRAWAL_TEST=1 node --test test/withdrawalConcurrency.test.js`.
The tests create and clean up tagged fixtures. Do not use a forwarded connection.
