# Backend monitoring and rollout

## Before rollout

- Set a dedicated random `METRICS_TOKEN` in the API runtime and the monitoring service's secret store. Use a 32-byte random value encoded as hex. Keep it separate from cron, JWT and database credentials. Missing or invalid credentials produce HTTP 401.
- Scrape `http://api:4000/metrics` only from the trusted Compose network with an Authorization header using the Bearer scheme. Use a protected TLS connection for traffic crossing hosts. Keep credentials out of URLs. The public Nginx route returns 404 even with a token.
- Compose binds the API, Redis and PostgreSQL host ports to IPv4 loopback. Containers still use service names. Check any external proxy or monitor that currently connects directly to those host ports before changing the running stack.
- Update probes that parse dependency details. The health endpoint returns only ok and ready. Readiness returns ok and fails with 503 if required dependencies are unavailable. Liveness retains its status field. The separate /api/health endpoint is unchanged.
- Review alerts that use path labels. Request logs, audit paths and Prometheus now use Express route templates. Unmatched paths share the label unmatched. Resource IDs belong in the audit resource field. The Nginx access log omits URLs and referrers. Review upstream proxy logs separately.

## Staging verification

1. Run the backend test suite against disposable PostgreSQL with the repository's regression environment. Run the focused suite with `node --test test/observabilitySecurity.test.js`.
2. Check Nginx configuration and confirm public requests to /metrics are rejected. Check unauthenticated and authenticated internal scrapes. Verify a scrape succeeds in the monitoring dashboard.
3. Exercise all three health probes and a simulated dependency outage. Confirm the expected 503 and absence of connection errors in public responses.
4. Check an unmatched path and a tracking URL with synthetic values. Confirm request logs, audit paths, access logs and HTTP metrics contain no raw tokens or query values.
5. If monitoring fails, check the internal target, token and network first. Keep public metrics blocked. This change needs no database migration.
