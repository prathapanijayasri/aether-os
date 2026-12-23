import assert from "node:assert";
import { getAdminStats } from "../controllers/admin.controller.js";
import User from "../models/user.model.js";
import Item from "../models/item.model.js";
import Chunk from "../models/Chunk.js";
import Activity from "../models/activity.model.js";

// Mock DB queries so tests run in memory without connection timeout
User.countDocuments = (async () => 5) as any;
Item.countDocuments = (async () => 20) as any;
Chunk.countDocuments = (async () => 80) as any;
Activity.find = (() => ({
  sort: () => ({
    limit: () => ({
      lean: async () => [],
    }),
  }),
})) as any;

console.log("==========================================");
console.log("   TEST: Admin Authorization (Fail Closed)");
console.log("==========================================");

let testsPassed = 0;
let testsFailed = 0;

function createMockResponse() {
  const res: any = {
    statusCode: 200,
    body: null,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(data: any) {
      this.body = data;
      return this;
    },
  };
  return res;
}

function runAsyncTest(name: string, fn: () => Promise<void>) {
  return fn()
    .then(() => {
      console.log(`  ✓ ${name}`);
      testsPassed++;
    })
    .catch((err: any) => {
      console.error(`  ✗ ${name}`);
      console.error(`    Error: ${err.message}`);
      testsFailed++;
    });
}

async function runAll() {
  const originalEnv = process.env.ADMIN_USER_IDS;

  // 1. Unauthenticated request -> 401
  await runAsyncTest("Unauthenticated request returns 401", async () => {
    const req: any = {
      // no auth
    };
    const res = createMockResponse();
    await getAdminStats(req, res);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.body.success, false);
  });

  // 2. Normal authenticated user with missing/empty ADMIN_USER_IDS -> 403 (FAIL CLOSED)
  await runAsyncTest("Normal user with missing ADMIN_USER_IDS returns 403 (Fail Closed)", async () => {
    delete process.env.ADMIN_USER_IDS;
    const req: any = {
      auth: {
        userId: "user_normal_123",
        sessionClaims: {},
      },
    };
    const res = createMockResponse();
    await getAdminStats(req, res);
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.success, false);
    assert.strictEqual(res.body.error, "Forbidden: Admin privileges required");
  });

  // 3. Normal authenticated user with non-matching ADMIN_USER_IDS -> 403
  await runAsyncTest("Normal user with configured ADMIN_USER_IDS returns 403", async () => {
    process.env.ADMIN_USER_IDS = "user_admin_999, user_admin_888";
    const req: any = {
      auth: {
        userId: "user_imposter_456",
        sessionClaims: {},
      },
    };
    const res = createMockResponse();
    await getAdminStats(req, res);
    assert.strictEqual(res.statusCode, 403);
    assert.strictEqual(res.body.success, false);
  });

  // 4. Whitelisted admin user in ADMIN_USER_IDS -> Authorized (bypasses 403 check)
  await runAsyncTest("Whitelisted user in ADMIN_USER_IDS passes auth check", async () => {
    process.env.ADMIN_USER_IDS = "user_admin_super, user_admin_other";
    const req: any = {
      auth: {
        userId: "user_admin_super",
        sessionClaims: {},
      },
    };
    const res = createMockResponse();
    // We expect the auth check to pass; it will try DB queries. If DB is offline, it catches with 500, NOT 403!
    await getAdminStats(req, res);
    assert.notStrictEqual(res.statusCode, 403, "Should not be forbidden 403");
    assert.notStrictEqual(res.statusCode, 401, "Should not be unauthorized 401");
  });

  // 5. Admin role in Clerk sessionClaims metadata -> Authorized
  await runAsyncTest("User with sessionClaims role='admin' passes auth check", async () => {
    delete process.env.ADMIN_USER_IDS; // Even if unconfigured in env!
    const req: any = {
      auth: {
        userId: "user_role_admin_777",
        sessionClaims: {
          metadata: {
            role: "admin",
          },
        },
      },
    };
    const res = createMockResponse();
    await getAdminStats(req, res);
    assert.notStrictEqual(res.statusCode, 403, "Admin role should not be forbidden 403");
    assert.notStrictEqual(res.statusCode, 401, "Admin role should not be unauthorized 401");
  });

  // Restore env
  if (originalEnv !== undefined) {
    process.env.ADMIN_USER_IDS = originalEnv;
  } else {
    delete process.env.ADMIN_USER_IDS;
  }

  console.log("\n------------------------------------------");
  console.log(`Results: ${testsPassed} passed, ${testsFailed} failed.`);
  console.log("==========================================\n");

  if (testsFailed > 0) {
    process.exit(1);
  }
}

runAll();
