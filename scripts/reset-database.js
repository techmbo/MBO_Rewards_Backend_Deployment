// Only for disposable local test databases. Set NODE_ENV=test and
// RESET_DATABASE_URL=postgresql://127.0.0.1:5432/mbo_rewards_test
// and pass --confirm explicitly. Never use a port forward.
import { resetTarget } from "./reset-policy.js";
import { PrismaClient } from "@prisma/client";

const args = process.argv.slice(2);
const url = resetTarget(process.env, args);
const emailArg = args.find((a) => a.startsWith("--email="));
const keepEmail = emailArg ? emailArg.split("=")[1]?.trim().toLowerCase() : null;

const prisma = new PrismaClient({
  datasources: {
    db: { url },
  },
});

async function listTables(prisma) {
  const rows = await prisma.$queryRaw`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations'
    ORDER BY tablename
  `;
  return rows.map((r) => r.tablename);
}

async function reset(prisma) {
  const [target] = await prisma.$queryRaw`SELECT current_database() AS name`;
  if (target?.name !== "mbo_rewards_test") throw new Error("Unexpected database");
  const adminWhere = keepEmail
    ? { email: keepEmail, role: "ADMIN" }
    : { role: "ADMIN" };

  const admins = await prisma.user.findMany({ where: adminWhere });

  if (!admins.length) {
    throw new Error(
      keepEmail
        ? `No ADMIN user found with email ${keepEmail}`
        : "No ADMIN users found — aborting to avoid locking you out.",
    );
  }

  const tables = await listTables(prisma);
  console.log(`\nTruncating ${tables.length} tables (preserving _prisma_migrations)…`);

  const quoted = tables.map((t) => `"public"."${t.replaceAll('"', '""')}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quoted} RESTART IDENTITY RESTRICT`);

  console.log("Restoring admin user(s)…");
  for (const admin of admins) {
    await prisma.user.create({
      data: {
        id: admin.id,
        email: admin.email,
        passwordHash: admin.passwordHash,
        name: admin.name,
        role: admin.role,
        isActive: admin.isActive,
        clientId: null,
        inviteTokenHash: admin.inviteTokenHash,
        inviteExpiresAt: admin.inviteExpiresAt,
        passwordSetAt: admin.passwordSetAt,
        createdAt: admin.createdAt,
        updatedAt: admin.updatedAt,
      },
    });
  }

}

try {
  await prisma.$transaction(reset);
  console.log("Local test database reset completed.");
} finally {
  await prisma.$disconnect();
}
