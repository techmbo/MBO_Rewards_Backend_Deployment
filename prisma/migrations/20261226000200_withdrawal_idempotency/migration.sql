ALTER TABLE "client_withdrawals" ADD COLUMN "requestDigest" TEXT;
CREATE UNIQUE INDEX "client_withdrawals_clientId_requestDigest_key"
  ON "client_withdrawals" ("clientId", "requestDigest");
