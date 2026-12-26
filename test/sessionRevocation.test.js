import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import jwt from "jsonwebtoken";
import { prisma } from "../src/database/prisma.js";
import { signAccessToken, sessionDigest, verifyAccessToken } from "../src/modules/auth/auth.service.js";
import { authenticate, authenticatePartner } from "../src/middleware/auth.js";
import { logoutHandler } from "../src/controllers/auth.controller.js";

async function authorize(token, middleware) {
  const req = { headers: { authorization: "Bearer " + token } };
  const res = { status(n) { this.code = n; return this; }, json() {} };
  await middleware(req, res, () => { res.code = 200; });
  return { req, status: res.code };
}

test("only expiring access tokens with a subject qualify as sessions", () => {
  assert.throws(() => verifyAccessToken(jwt.sign({ sub: "staff" }, process.env.JWT_SECRET)));
  assert.throws(() => verifyAccessToken(jwt.sign({ email: "test@example.invalid" }, process.env.JWT_SECRET, { expiresIn: "1m" })));
});

// Writes only to explicitly opted-in local test databases.
const enabled = process.env.MBO_SESSION_TEST === "1" &&
  ["DATABASE_URL", "DIRECT_URL"].every(key => new URL(process.env[key]).hostname === "127.0.0.1");
for (const role of ["ADMIN", "CLIENT"]) {
  test(role + " logout persists, isolates sessions and covers legacy tokens", { skip: !enabled }, async t => {
    const id = randomUUID();
    const client = role === "CLIENT" ? await prisma.client.create({
      data: { slug: id, name: "Session test", status: "ACTIVE" },
    }) : null;
    if (client) t.after(() => prisma.client.deleteMany({ where: { id: client.id } }));
    const user = await prisma.user.create({
      data: { id, email: id + "@example.invalid", role, passwordHash: "disabled", clientId: client?.id },
    });
    t.after(async () => {
      await prisma.accessLog.deleteMany({ where: { userId: id } });
      await prisma.user.delete({ where: { id } });
    });
    const other = signAccessToken(user);
    const check = client ? authenticatePartner : authenticate;
    for (const token of [signAccessToken(user), jwt.sign({ sub: id }, process.env.JWT_SECRET, { expiresIn: "1h" })]) {
      assert.notEqual(token, other);
      assert.equal((await authorize(token, check)).status, 200);
      const { req, status } = await authorize(token, authenticate);
      assert.equal(status, 200);
      await logoutHandler(req, { json(body) { assert.equal(body.ok, true); } });
      const row = await prisma.revokedSession.findUniqueOrThrow({ where: { digest: sessionDigest(token) } });
      assert.equal(row.userId, id);
      assert.equal(row.expiresAt.getTime(), verifyAccessToken(token).exp * 1000);
      assert.equal((await authorize(token, authenticate)).status, 401);
      assert.equal((await authorize(token, check)).status, 401);
      assert.equal((await authorize(other, check)).status, 200);
    }
  });
}
