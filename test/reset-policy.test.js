import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resetTarget } from "../scripts/reset-policy.js";

const local = "postgresql://127.0.0.1:5432/mbo_rewards_test";
const confirm = ["--confirm"];
const env = { NODE_ENV: "test", RESET_DATABASE_URL: local };

test("npm never confirms on behalf of a user", () => {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url)));
  assert.equal(pkg.scripts["db:reset"], "node scripts/reset-database.js");
});
test("requires explicit confirmation", () => {
  assert.throws(() => resetTarget(env, []), /blocked/);
});
test("ignores normal application connections", () => {
  assert.throws(() => resetTarget({ NODE_ENV: "test", DATABASE_URL: local, DIRECT_URL: local }, confirm), /blocked/);
});
for (const mode of ["production", "development", undefined]) {
  test("blocks mode " + mode, () => {
    assert.throws(() => resetTarget({ ...env, NODE_ENV: mode }, confirm), /blocked/);
  });
}
for (const target of [local + "?host=remote", local + "#other", local + "_copy",
  local.replace("127.0.0.1", "example.org"), local.replace("5432", "6543"),
  local.replace("mbo_rewards_test", "production"), "invalid"]) {
  test("rejects " + target, () => {
    assert.throws(() => resetTarget({ ...env, RESET_DATABASE_URL: target }, confirm), /blocked/);
  });
}
test("allows dedicated local test connections", () => {
  for (const url of [local, local.replace("//", "//tester:demo@")]) {
    assert.equal(resetTarget({ ...env, RESET_DATABASE_URL: url }, confirm), url);
  }
});
