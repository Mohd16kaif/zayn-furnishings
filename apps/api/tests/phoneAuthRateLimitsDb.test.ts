import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { phoneVerificationAttempts } from "../src/db/schema";
import { CHECK_IP_FAILURE_LIMIT } from "../src/lib/verificationLimits";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

if (TEST_DATABASE_URL) {
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.DATABASE_SSL = "disable";
  process.env.APP_ENV = "development";
  process.env.NODE_ENV = "test";
  process.env.STOREFRONT_API_KEY = "phone-rate-limit-test-storefront-key";
}

const mock = vi.hoisted(() => ({
  start: vi.fn(async () => undefined),
  check: vi.fn(async () => false),
}));

vi.mock("../src/lib/phoneVerifier", () => ({
  phoneVerifier: {
    start: mock.start,
    check: mock.check,
  },
  activePhoneVerifierName: "dev-stub",
}));

const STOREFRONT_KEY = "phone-rate-limit-test-storefront-key";
const describeWithDatabase = TEST_DATABASE_URL ? describe : describe.skip;

let server: Server | null = null;
let baseUrl = "";
let client: ReturnType<typeof postgres> | null = null;
let database: ReturnType<typeof drizzle> | null = null;
const phones: string[] = [];

beforeAll(async () => {
  if (!TEST_DATABASE_URL) {
    return;
  }

  const { authRouter } = await import("../src/routes/auth");

  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  app.use("/api/auth", authRouter);

  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => {
    server!.once("listening", () => resolve());
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  client = postgres(TEST_DATABASE_URL, {
    max: 5,
    prepare: false,
    onnotice: () => {},
  });
  database = drizzle(client);
});

beforeEach(() => {
  mock.start.mockReset();
  mock.start.mockResolvedValue(undefined);
  mock.check.mockReset();
  mock.check.mockResolvedValue(false);
});

afterAll(async () => {
  if (database && phones.length > 0) {
    await database
      .delete(phoneVerificationAttempts)
      .where(inArray(phoneVerificationAttempts.phone, phones));
  }

  if (server) {
    const current = server;
    server = null;
    await new Promise<void>((resolve, reject) => {
      current.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    });
  }

  if (client) {
    await client.end();
  }

  const { connection } = await import("../src/db/client");
  await connection?.end();
});

async function postAuth(
  path: string,
  body: unknown,
  visitorIp: string,
): Promise<Response> {
  return fetch(`${baseUrl}/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-storefront-key": STOREFRONT_KEY,
      "x-visitor-ip": visitorIp,
    },
    body: JSON.stringify(body),
  });
}

describeWithDatabase("phone verification database limits", () => {
  it(
    "serializes concurrent start attempts for the same phone",
    async () => {
      const phone = "+12125550131";
      phones.push(phone);
      mock.start.mockImplementation(async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
      });

      const responses = await Promise.all([
        postAuth("/phone/start", { phone }, "203.0.113.231"),
        postAuth("/phone/start", { phone }, "203.0.113.231"),
        postAuth("/phone/start", { phone }, "203.0.113.231"),
      ]);
      const statuses = responses.map((response) => response.status).sort();

      expect(statuses).toEqual([200, 429, 429]);
      expect(mock.start).toHaveBeenCalledTimes(1);

      const attempts = await database!
        .select()
        .from(phoneVerificationAttempts)
        .where(
          and(
            eq(phoneVerificationAttempts.phone, phone),
            eq(phoneVerificationAttempts.kind, "start"),
          ),
        );

      expect(attempts).toHaveLength(1);
    },
    30_000,
  );

  it(
    "limits failed verification checks durably per IP",
    async () => {
      const ip = "203.0.113.232";
      const failurePhones = Array.from(
        { length: CHECK_IP_FAILURE_LIMIT },
        (_, index) => `+1212555${String(140 + index).padStart(4, "0")}`,
      );
      const extraPhone = "+12125550160";
      phones.push(...failurePhones, extraPhone);

      for (const phone of failurePhones) {
        const response = await postAuth(
          "/phone/verify",
          { phone, code: "000000" },
          ip,
        );
        expect(response.status).toBe(400);
      }

      const blocked = await postAuth(
        "/phone/verify",
        { phone: extraPhone, code: "000000" },
        ip,
      );
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("retry-after") ?? 0)).toBeGreaterThan(
        0,
      );
      expect(mock.check).toHaveBeenCalledTimes(CHECK_IP_FAILURE_LIMIT);

      const otherIp = await postAuth(
        "/phone/verify",
        { phone: extraPhone, code: "000000" },
        "203.0.113.233",
      );
      expect(otherIp.status).toBe(400);
    },
    30_000,
  );
});
