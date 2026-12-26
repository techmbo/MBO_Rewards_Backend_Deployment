import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { prisma as db } from "../src/database/prisma.js";
import { ClientReportingService } from "../src/modules/client/services/clientReporting.service.js";
import { PartnerCampaignService } from "../src/modules/client/services/partnerCampaign.service.js";
import { PortalDashboardService } from "../src/modules/client/services/portalDashboard.service.js";
import { ClientCredentialService } from "../src/modules/client/services/clientCredential.service.js";
import { conversionScope, orderScope } from "../src/modules/client/tenantScope.js";

const enabled = process.env.MBO_TENANT_TEST === "1" &&
  ["DATABASE_URL", "DIRECT_URL"].every(key => new URL(process.env[key]).hostname === "127.0.0.1");
const campaigns = new PartnerCampaignService();
const reporting = new ClientReportingService();
const portal = new PortalDashboardService();
const keys = new ClientCredentialService();

test("missing owner is never an unfiltered query", async () => {
  assert.throws(() => conversionScope(undefined));
  assert.throws(() => orderScope(""));
  for (const call of [() => campaigns.listCampaigns(), () => reporting.listOrders(),
    () => portal.getPaymentsSummary(), () => keys.listPortalApiCredentials(),
    () => keys.revokeApiCredential(undefined, "unknown")]) {
    await assert.rejects(call(), { statusCode: 404 });
  }
});

async function tenant(t) {
  const id = randomUUID();
  const campaign = await db.canonicalCampaign.create({ data: {
    displayName: id, status: "PUBLISHED", visibility: "ASSIGNABLE",
    merchant: { create: { displayName: id, normalizedName: id, slug: id } },
  } });
  t.after(async () => {
    await db.conversion.deleteMany({ where: { supplierConversionId: { startsWith: id } } });
    await db.order.deleteMany({ where: { supplierOrderId: { startsWith: id } } });
    await db.clientCampaignAssignment.deleteMany({ where: { clientId: id } });
    await db.client.deleteMany({ where: { id } });
    await db.canonicalCampaign.delete({ where: { id: campaign.id } });
    await db.merchant.delete({ where: { id: campaign.merchantId } });
  });
  await db.client.create({ data: { id, slug: id, name: id, status: "ACTIVE", currency: "INR" } });
  const code = "OFFER" + id.slice(0, 8);
  const grant = await db.clientCampaignAssignment.create({ data: {
    clientId: id, canonicalCampaignId: campaign.id, status: "ACTIVE", published: true,
    couponAssignments: { create: { clientCouponCode: code, status: "ACTIVE", couponType: "CODE" } },
  } });
  return { id, campaign, code, grant };
}

test("campaign detail, coupon search and listing stay within grants", { skip: !enabled }, async t => {
  const a = await tenant(t), b = await tenant(t);
  for (const [owner, other] of [[a, b], [b, a]]) {
    const list = await campaigns.listCampaigns(owner.id, { clientId: other.id });
    assert.deepEqual(list.campaigns.map(c => c.couponCode), [owner.code]);
    assert.equal((await campaigns.getCampaign(owner.id, owner.grant.id)).campaign.couponCode, owner.code);
    assert.equal((await campaigns.listCampaigns(owner.id, { search: other.code })).pagination.total, 0);
    for (const id of [other.grant.id, other.campaign.id]) {
      await assert.rejects(campaigns.getCampaign(owner.id, id), { statusCode: 404 });
    }
  }
});

test("order and conversion reports omit conflicting ownership and preserve valid balances", { skip: !enabled }, async t => {
  const a = await tenant(t), b = await tenant(t);
  for (const [owner, other] of [[a, b], [b, a]]) {
    const order = await db.order.create({ data: { supplier: "AWIN", supplierOrderId: owner.id,
      clientId: owner.id, clientAssignmentId: owner.grant.id, orderValue: 1000, currency: "INR" } });
    await db.order.create({ data: { supplier: "AWIN", supplierOrderId: owner.id + "-mixed",
      clientId: owner.id, clientAssignmentId: other.grant.id } });
    for (const grant of [owner.grant, other.grant]) {
      await db.conversion.create({ data: { supplierConversionId: owner.id + grant.id,
        clientAssignmentId: grant.id, orderId: order.id, status: "APPROVED", conversionDate: new Date(),
        supplierCommission: 200, clientCommission: grant === owner.grant ? 100 : 999 } });
    }
  }
  for (const owner of [a,b]) {
    const orders = await reporting.listOrders(owner.id);
    assert.equal(orders.pagination.total, 1);
    assert.equal(orders.orders[0].clientCommission, 100);
    const confirmed = await reporting.listConfirmedOrders(owner.id);
    assert.equal(confirmed.kpis.confirmedClientOrders, 1);
    assert.equal((await portal.getPaymentsSummary(owner.id)).kpis.available, 100);
  }
});

test("portal credentials and bank details are independent per client", { skip: !enabled }, async t => {
  const a = await tenant(t), b = await tenant(t);
  const first = await keys.issueApiCredential(a.id, {});
  const second = await keys.issueApiCredential(b.id, {});
  assert.deepEqual((await keys.listPortalApiCredentials(a.id)).map(row => row.id), [first.id]);
  await assert.rejects(keys.revokeApiCredential(a.id, second.id), { statusCode: 404 });
  await keys.rotatePortalApiCredential(a.id);
  assert.equal(await keys.authenticateApiKey(first.apiKey), null);
  assert.equal((await keys.authenticateApiKey(second.apiKey)).clientId, b.id);
  for (const [owner, other, suffix] of [[a,b,"1111"], [b,a,"2222"]]) {
    await portal.saveBankDetails(owner.id, { clientId: other.id, accountHolder: owner.id, bankName: "Test",
      accountNumber: "123456" + suffix, ifscCode: "TEST0000001" });
  }
  for (const [owner, suffix] of [[a,"1111"], [b,"2222"]]) {
    const { bank } = await portal.getPaymentsSummary(owner.id);
    assert.equal(bank.accountHolder, owner.id);
    assert.equal(bank.accountLast4, suffix);
    assert.equal(bank.accountNumberEnc, undefined);
    assert.equal(bank.accountNumber, undefined);
  }
});
