# Session revocation rollout

Apply the additive RevokedSession migration before updating the API. Generate
the Prisma client from the updated schema. Update every API replica together.
Older processes cannot enforce logout, including during rollback. If application
rollback is necessary, retain the table and restrict access until enforcement
is restored. Do not drop revocations while affected tokens could still be valid.

Clients must call POST /api/auth/logout with the current Bearer token and wait
for success before considering server logout complete. Clearing browser storage
alone cannot revoke a session. Other logins remain valid. The previous issuer
could mint identical tokens for simultaneous logins in the same second. Those
identical legacy tokens share a revocation. New logins carry unique identifiers.

Only the digest, account ID and expiration are stored. Expired rows are pruned
on the next logout. Keep clocks synchronized across API instances. The existing
seven-day access-token expiry remains unchanged.

For the integration tests, use disposable local PostgreSQL with both DATABASE_URL
and DIRECT_URL on 127.0.0.1, apply migrations, set a test-only JWT_SECRET and run
`MBO_SESSION_TEST=1 node --test test/sessionRevocation.test.js`. The tests write
and clean up temporary staff and client records. Never point a local proxy at a
shared database during these tests.
