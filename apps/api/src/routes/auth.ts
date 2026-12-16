import { and, eq, gte, or, sql } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { normalizeUsPhone } from "@zayn/shared";
import { z } from "zod";
import { db, type Database } from "../db/client";
import {
  customerSessions,
  customers,
  phoneVerificationAttempts,
} from "../db/schema";
import { sendValidationError } from "../lib/adminCatalog";
import { env } from "../config/env";
import {
  generateSessionToken,
  hashSessionToken,
  requireCustomer,
  serializeCustomer,
  SESSION_TTL_MS,
} from "../lib/customerAuth";
import {
  activePhoneVerifierName,
  phoneVerifier,
} from "../lib/phoneVerifier";
import {
  requestVisitorIp,
  storefrontKeyMatches,
} from "../lib/storefrontAccess";
import {
  CHECK_IP_FAILURE_WINDOW_MS,
  CHECK_LOCK_MS,
  decideStartLimit,
  decideVerifyIpLimit,
  decideVerifyLock,
  type VerificationAttempt,
} from "../lib/verificationLimits";

const PHONE_START_LOOKBACK_MS = 24 * 60 * 60 * 1000;
const MAX_USER_AGENT_LENGTH = 255;

const phoneSchema = z.object({
  phone: z.string().trim().min(1).max(40),
});

const verifySchema = z.object({
  phone: z.string().trim().min(1).max(40),
  code: z.string().trim().regex(/^\d{4,8}$/, "Enter the 4-8 digit code."),
});

function signInUnavailable(res: Response): void {
  res.status(503).json({ error: "Sign-in is temporarily unavailable." });
}

function tooManyAttempts(res: Response, retryAfterSeconds: number): void {
  res.set("Retry-After", String(retryAfterSeconds));
  res.status(429).json({
    error: "Too many sign-in attempts. Please try again later.",
  });
}

type QueryExecutor = Pick<Database, "select">;

async function recentStartAttempts(
  executor: QueryExecutor,
  now: Date,
): Promise<VerificationAttempt[]> {
  const rows = await executor
    .select({
      phone: phoneVerificationAttempts.phone,
      ip: phoneVerificationAttempts.ip,
      kind: phoneVerificationAttempts.kind,
      success: phoneVerificationAttempts.success,
      createdAt: phoneVerificationAttempts.createdAt,
    })
    .from(phoneVerificationAttempts)
    .where(
      and(
        eq(phoneVerificationAttempts.kind, "start"),
        gte(
          phoneVerificationAttempts.createdAt,
          new Date(now.getTime() - PHONE_START_LOOKBACK_MS),
        ),
      ),
    );

  return rows;
}

async function recentFailedChecks(
  executor: QueryExecutor,
  phone: string,
  ip: string | null,
  now: Date,
): Promise<VerificationAttempt[]> {
  const lookbackMs = Math.max(CHECK_LOCK_MS, CHECK_IP_FAILURE_WINDOW_MS);
  const identityMatches = [eq(phoneVerificationAttempts.phone, phone)];

  if (ip) {
    identityMatches.push(eq(phoneVerificationAttempts.ip, ip));
  }

  const rows = await executor
    .select({
      phone: phoneVerificationAttempts.phone,
      ip: phoneVerificationAttempts.ip,
      kind: phoneVerificationAttempts.kind,
      success: phoneVerificationAttempts.success,
      createdAt: phoneVerificationAttempts.createdAt,
    })
    .from(phoneVerificationAttempts)
    .where(
      and(
        eq(phoneVerificationAttempts.kind, "check"),
        eq(phoneVerificationAttempts.success, false),
        or(...identityMatches),
        gte(
          phoneVerificationAttempts.createdAt,
          new Date(now.getTime() - lookbackMs),
        ),
      ),
    );

  return rows;
}

export const authRouter = Router();

authRouter.use((req: Request, res: Response, next) => {
  res.set("Cache-Control", "no-store");

  if (!storefrontKeyMatches(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  next();
});

authRouter.post(
  "/phone/start",
  async (req: Request, res: Response) => {
    const parsed = phoneSchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    const phone = normalizeUsPhone(parsed.data.phone);

    if (!phone) {
      res.status(400).json({ error: "Enter a valid US phone number." });
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!phoneVerifier) {
      signInUnavailable(res);
      return;
    }

    const ip = requestVisitorIp(req);
    const now = new Date();

    try {
      const decision = await db.transaction(async (tx) => {
        const lockKeys = [`phone-start:${phone}`];

        if (ip) {
          lockKeys.push(`phone-start-ip:${ip}`);
        }

        for (const key of lockKeys.sort()) {
          await tx.execute(
            sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
          );
        }

        const attempts = await recentStartAttempts(tx, now);
        const limit = decideStartLimit(attempts, phone, ip, now);

        if (!limit.allowed) {
          return {
            allowed: false as const,
            retryAfterSeconds: limit.retryAfterSeconds,
          };
        }

        const [attempt] = await tx
          .insert(phoneVerificationAttempts)
          .values({
            phone,
            ip,
            kind: "start",
            success: true,
          })
          .returning({ id: phoneVerificationAttempts.id });

        return { allowed: true as const, attemptId: attempt.id };
      });

      if (!decision.allowed) {
        tooManyAttempts(res, decision.retryAfterSeconds);
        return;
      }

      try {
        await phoneVerifier.start(phone);
      } catch (error) {
        console.error(
          "Phone verification start failed:",
          error instanceof Error ? error.message : error,
        );

        try {
          await db
            .delete(phoneVerificationAttempts)
            .where(eq(phoneVerificationAttempts.id, decision.attemptId));
        } catch (cleanupError) {
          console.error(
            "Phone verification start cleanup failed:",
            cleanupError instanceof Error
              ? cleanupError.message
              : cleanupError,
          );
        }

        signInUnavailable(res);
        return;
      }

      res.json({
        ok: true,
        dev_mode:
          activePhoneVerifierName === "dev-stub" &&
          env.NODE_ENV !== "production",
      });
    } catch (error) {
      console.error(
        "Phone sign-in start failed:",
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ error: "Sign-in is temporarily unavailable." });
    }
  },
);

authRouter.post(
  "/phone/verify",
  async (req: Request, res: Response) => {
    const parsed = verifySchema.safeParse(req.body);

    if (!parsed.success) {
      sendValidationError(res, parsed.error);
      return;
    }

    const phone = normalizeUsPhone(parsed.data.phone);

    if (!phone) {
      res.status(400).json({ error: "Enter a valid US phone number." });
      return;
    }

    if (!db) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    if (!phoneVerifier) {
      signInUnavailable(res);
      return;
    }

    const ip = requestVisitorIp(req);
    const now = new Date();

    try {
      const failures = await recentFailedChecks(db, phone, ip, now);
      const lock = decideVerifyLock(failures, phone, now);
      const ipLock = decideVerifyIpLimit(failures, ip, now);

      if (!lock.allowed || !ipLock.allowed) {
        tooManyAttempts(
          res,
          Math.max(lock.retryAfterSeconds, ipLock.retryAfterSeconds),
        );
        return;
      }

      let approved = false;

      try {
        approved = await phoneVerifier.check(phone, parsed.data.code);
      } catch (error) {
        console.error(
          "Phone verification check failed:",
          error instanceof Error ? error.message : error,
        );
        signInUnavailable(res);
        return;
      }

      if (!approved) {
        await db.insert(phoneVerificationAttempts).values({
          phone,
          ip,
          kind: "check",
          success: false,
        });

        res.status(400).json({
          error: "That code is incorrect or expired.",
        });
        return;
      }

      const session = await db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(customers)
          .values({
            phone,
            phoneVerifiedAt: now,
          })
          .onConflictDoNothing()
          .returning();

        let customer = inserted;

        if (!customer) {
          const [updated] = await tx
            .update(customers)
            .set({
              phoneVerifiedAt: now,
              updatedAt: now,
            })
            .where(eq(customers.phone, phone))
            .returning();

          customer = updated;
        }

        if (!customer) {
          throw new Error("Customer could not be created or loaded.");
        }

        await tx.insert(phoneVerificationAttempts).values({
          phone,
          ip,
          kind: "check",
          success: true,
        });

        const token = generateSessionToken();
        const userAgent = req.get("user-agent")?.slice(
          0,
          MAX_USER_AGENT_LENGTH,
        );

        await tx.insert(customerSessions).values({
          customerId: customer.id,
          tokenHash: hashSessionToken(token),
          expiresAt: new Date(now.getTime() + SESSION_TTL_MS),
          lastSeenAt: now,
          userAgent: userAgent || null,
        });

        return { token, customer };
      });

      res.json({
        token: session.token,
        customer: serializeCustomer(session.customer),
      });
    } catch (error) {
      console.error(
        "Phone sign-in verification failed:",
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ error: "Sign-in is temporarily unavailable." });
    }
  },
);

authRouter.get(
  "/me",
  requireCustomer,
  (req: Request, res: Response) => {
    res.json({ customer: serializeCustomer(req.customer!) });
  },
);

authRouter.post(
  "/logout",
  requireCustomer,
  async (req: Request, res: Response) => {
    if (!db || !req.customerSessionId) {
      res.status(500).json({ error: "Database is not configured" });
      return;
    }

    try {
      await db
        .delete(customerSessions)
        .where(eq(customerSessions.id, req.customerSessionId));

      res.json({ ok: true });
    } catch (error) {
      console.error(
        "Customer logout failed:",
        error instanceof Error ? error.message : error,
      );
      res.status(500).json({ error: "Sign-out failed. Please try again." });
    }
  },
);
