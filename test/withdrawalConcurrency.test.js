import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { prisma } from "../src/database/prisma.js";
import { PortalDashboardService } from "../src/modules/client/services/portalDashboard.service.js";

const enabled = process.env.MBO_WITHDRAWAL_TEST === "1" &&
  ["DATABASE_URL", "DIRECT_URL"].every(key => new URL(process.env[key]).hostname === "127.0.0.1");

test("invalid amounts and malformed keys fail before any transaction", async () => {
  const svc = new PortalDashboardService({ prisma: {} });
  for (const amount of [999, -1000, 1000.00001, Infinity, "1e4", [2000]]) {
    await assert.rejects(svc.requestWithdrawal("a", { requestedBy: "u", amount }), { statusCode: 400 });
  }
  await assert.rejects(svc.requestWithdrawal("a", { requestedBy: "u", amount: 1000, idempotencyKey: " " }), { statusCode: 400 });
});

async function account(t, balance) {
  const id = randomUUID();
  const campaign = await prisma.canonicalCampaign.create({ data: {
    displayName: id, merchant: { create: { displayName: id, normalizedName: id, slug: id } },
  } });
  t.after(async () => {
    await prisma.conversion.deleteMany({ where: { supplierConversionId: id } });
    await prisma.clientCampaignAssignment.deleteMany({ where: { clientId: id } });
    await prisma.client.deleteMany({ where: { id } });
    await prisma.canonicalCampaign.delete({ where: { id: campaign.id } });
    await prisma.merchant.delete({ where: { id: campaign.merchantId } });
  });
  await prisma.client.create({ data: { id, name: id, slug: id, status: "ACTIVE", currency: "INR" } });
  await prisma.clientBankAccount.create({ data: { clientId: id, accountHolder: "Test", bankName: "Test",
    accountNumberLast4: "0000", accountNumberEnc: "test", ifscCode: "test" } });
  const assignment = await prisma.clientCampaignAssignment.create({ data: { clientId: id, canonicalCampaignId: campaign.id } });
  await prisma.conversion.create({ data: { supplierConversionId: id, conversionDate: new Date(),
    supplierCommission: balance, clientCommission: balance, status: "APPROVED", clientAssignmentId: assignment.id } });
  const audits = [];
  const svc = new PortalDashboardService({ audit: { record: event => audits.push(event) } });
  return { id, audits, count: () => prisma.clientWithdrawal.count({ where: { clientId: id } }),
    send: (idempotencyKey, amount = 1000, requestedBy = id) =>
      svc.requestWithdrawal(id, { amount, requestedBy, idempotencyKey }) };
}

test("competing withdrawals cannot overdraw one balance", { skip: !enabled }, async t => {
  const a = await account(t, 1500);
  const results = await Promise.allSettled([a.send("a"), a.send("b")]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.match(results.find(r => r.status === "rejected").reason.message, /exceeds available/);
  assert.equal(await a.count(), 1);
});

test("same-key retries replay once and isolate tenants and actors", { skip: !enabled }, async t => {
  const a = await account(t, 1000);
  const b = await account(t, 1000);
  const [one, two] = await Promise.all([a.send("retry"), a.send("retry")]);
  assert.deepEqual(one, two);
  assert.deepEqual(await a.send("retry"), one);
  assert.equal(await a.count(), 1);
  assert.equal(a.audits.length, 1);
  await assert.rejects(a.send("retry", 1200), { statusCode: 409 });
  await assert.rejects(a.send("retry", 1000, "other"), { statusCode: 409 });
  assert.notEqual((await b.send("retry")).id, one.id);
});

test("legacy double submits replay while distinct keys permit separate requests", { skip: !enabled }, async t => {
  const a = await account(t, 3000);
  const [one, two] = await Promise.all([a.send(), a.send()]);
  assert.equal(one.id, two.id);
  await a.send("intent-2");
  await a.send("intent-3");
  assert.equal(await a.count(), 3);
});

test("older paid withdrawals still reduce balance beyond 100 rows", { skip: !enabled }, async t => {
  const a = await account(t, 2000);
  await prisma.clientWithdrawal.createMany({ data: Array.from({ length: 101 }, (_, i) => ({
    clientId: a.id, reference: randomUUID(), status: i ? "CANCELLED" : "PAID",
    createdAt: new Date(1700000000000 + i * 1000), amount: 1500,
  })) });
  await assert.rejects(a.send("over"), /exceeds available/);
  assert.equal(await a.count(), 101);
});

test("portal financial reads isolate client balances, statements and withdrawals", { skip: !enabled }, async t => {
  const a = await account(t, 3200);
  const b = await account(t, 6000);
  const service = new PortalDashboardService();
  for (const tenant of [a, b]) {
    tenant.receipt = await tenant.send("shared-key");
    tenant.statement = await prisma.clientStatement.create({
      data: { clientId: tenant.id, periodStart: new Date("2026-01-01"),
        periodEnd: new Date("2026-01-31"), currency: "INR", closingBalance: 1000 },
    });
  }
  for (const [owner, other, expected] of [[a, b, 2200], [b, a, 5000]]) {
    const payments = await service.getPaymentsSummary(owner.id);
    assert.equal(payments.kpis.available, expected);
    assert.deepEqual(payments.withdrawals.map(row => row.id), [owner.receipt.id]);
    const detail = await service.getWithdrawalRequestDetail(owner.id, owner.receipt.id);
    assert.equal(detail.request.id, owner.receipt.id);
    const statement = await service.getPayableStatementDetail(owner.id, owner.statement.id);
    assert.equal(statement.statement.id, owner.statement.id);
    await assert.rejects(service.getWithdrawalRequestDetail(owner.id, other.receipt.id), { statusCode: 404 });
    await assert.rejects(service.getPayableStatementDetail(owner.id, other.statement.id), { statusCode: 404 });
  }
});
