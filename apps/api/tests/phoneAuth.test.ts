import { describe, expect, it } from "vitest";
import { PHONE_START_COOLDOWN_SECONDS } from "@zayn/shared";
import { envSchema } from "../src/config/envSchema";
import {
  DevStubVerifier,
  TwilioVerifier,
  selectPhoneVerifierName,
} from "../src/lib/phoneVerifier";
import {
  CHECK_IP_FAILURE_LIMIT,
  decideStartLimit,
  decideVerifyIpLimit,
  decideVerifyLock,
  type VerificationAttempt,
} from "../src/lib/verificationLimits";

const NOW = new Date("2026-06-15T12:00:00.000Z");

function startAttempt(
  phone: string,
  minutesAgo: number,
  ip: string | null = "203.0.113.10",
): VerificationAttempt {
  return {
    phone,
    ip,
    kind: "start",
    success: true,
    createdAt: new Date(NOW.getTime() - minutesAgo * 60 * 1000),
  };
}

function failedCheck(
  phone: string,
  minutesAgo: number,
  ip: string | null = "203.0.113.10",
): VerificationAttempt {
  return {
    phone,
    ip,
    kind: "check",
    success: false,
    createdAt: new Date(NOW.getTime() - minutesAgo * 60 * 1000),
  };
}

describe("DevStubVerifier", () => {
  it("throws when constructed in production", () => {
    expect(() => new DevStubVerifier("production")).toThrow(
      /cannot be used in production/i,
    );
  });

  it("accepts only the fixed code in development and staging", async () => {
    for (const appEnv of ["development", "staging"]) {
      const verifier = new DevStubVerifier(appEnv);

      await expect(verifier.start("+14155550123")).resolves.toBeUndefined();
      await expect(verifier.check("+14155550123", "123456")).resolves.toBe(
        true,
      );
      await expect(verifier.check("+14155550123", "000000")).resolves.toBe(
        false,
      );
    }
  });
});

describe("selectPhoneVerifierName", () => {
  const credentials = {
    accountSid: "AC_test",
    apiKeySid: "SK_test",
    apiKeySecret: "test_secret",
    verifyServiceSid: "VA_test",
  };

  it("selects Twilio when all credentials are present in every environment", () => {
    for (const appEnv of ["development", "staging", "production"]) {
      expect(selectPhoneVerifierName(credentials, appEnv)).toBe("twilio");
    }
  });

  it("selects the dev stub in development and staging when credentials are incomplete", () => {
    expect(
      selectPhoneVerifierName(
        {
          accountSid: "AC_test",
          apiKeySid: "SK_test",
          apiKeySecret: "test_secret",
        },
        "development",
      ),
    ).toBe("dev-stub");
    expect(
      selectPhoneVerifierName(
        {
          accountSid: "AC_test",
          verifyServiceSid: "VA_test",
        },
        "staging",
      ),
    ).toBe("dev-stub");
    expect(
      selectPhoneVerifierName(
        {
          apiKeySid: "SK_test",
          apiKeySecret: "test_secret",
          verifyServiceSid: "VA_test",
        },
        "staging",
      ),
    ).toBe("dev-stub");
  });

  it("returns unavailable in production without Twilio", () => {
    expect(selectPhoneVerifierName({}, "production")).toBe("unavailable");
    expect(
      selectPhoneVerifierName(
        {
          accountSid: "AC_test",
          apiKeySid: "SK_test",
          apiKeySecret: "test_secret",
        },
        "production",
      ),
    ).toBe("unavailable");
  });
});

describe("TwilioVerifier", () => {
  it("constructs the client with API key credentials and the account SID", () => {
    expect(
      () =>
        new TwilioVerifier({
          accountSid: "AC_test",
          apiKeySid: "SK_test",
          apiKeySecret: "test_secret",
          verifyServiceSid: "VA_test",
        }),
    ).not.toThrow();
  });
});

describe("Twilio env validation", () => {
  it("accepts API key credentials and ignores the removed auth token", () => {
    const result = envSchema.safeParse({
      NODE_ENV: "development",
      APP_ENV: "development",
      TWILIO_ACCOUNT_SID: "AC_test",
      TWILIO_API_KEY_SID: "SK_test",
      TWILIO_API_KEY_SECRET: "test_secret",
      TWILIO_VERIFY_SERVICE_SID: "VA_test",
      TWILIO_AUTH_TOKEN: "legacy_token",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.TWILIO_ACCOUNT_SID).toBe("AC_test");
      expect(result.data.TWILIO_API_KEY_SID).toBe("SK_test");
      expect(result.data.TWILIO_API_KEY_SECRET).toBe("test_secret");
      expect(result.data.TWILIO_VERIFY_SERVICE_SID).toBe("VA_test");
      expect("TWILIO_AUTH_TOKEN" in result.data).toBe(false);
    }
  });
});

describe("decideStartLimit", () => {
  it("allows a phone with fewer than three recent starts", () => {
    const decision = decideStartLimit(
      [startAttempt("+14155550123", 1), startAttempt("+14155550123", 2)],
      "+14155550123",
      "203.0.113.10",
      NOW,
    );

    expect(decision.allowed).toBe(true);
  });

  it("blocks the fourth start within ten minutes", () => {
    const attempts = [
      startAttempt("+14155550123", 1),
      startAttempt("+14155550123", 2),
      startAttempt("+14155550123", 3),
    ];
    const decision = decideStartLimit(
      attempts,
      "+14155550123",
      "203.0.113.10",
      NOW,
    );

    expect(decision.allowed).toBe(false);

    if (!decision.allowed) {
      expect(decision.retryAfterSeconds).toBeGreaterThan(0);
      expect(decision.retryAfterSeconds).toBeLessThanOrEqual(10 * 60);
    }
  });

  it("allows the phone again after the ten-minute window", () => {
    const attempts = [
      startAttempt("+14155550123", 11),
      startAttempt("+14155550123", 12),
      startAttempt("+14155550123", 13),
    ];
    const decision = decideStartLimit(
      attempts,
      "+14155550123",
      "203.0.113.10",
      NOW,
    );

    expect(decision.allowed).toBe(true);
  });

  it("enforces the shared resend cooldown per phone", () => {
    const phone = "+14155550123";
    const blocked = decideStartLimit(
      [startAttempt(phone, 0.5)],
      phone,
      "203.0.113.10",
      NOW,
    );

    expect(blocked.allowed).toBe(false);

    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(
        PHONE_START_COOLDOWN_SECONDS,
      );
    }

    expect(
      decideStartLimit(
        [startAttempt(phone, 0.5)],
        "+14155550124",
        "203.0.113.10",
        NOW,
      ).allowed,
    ).toBe(true);
    expect(
      decideStartLimit(
        [startAttempt(phone, 1.5)],
        phone,
        "203.0.113.10",
        NOW,
      ).allowed,
    ).toBe(true);
  });
});

describe("decideVerifyIpLimit", () => {
  it("limits failed checks per IP and keeps other IPs separate", () => {
    const ip = "203.0.113.10";
    const attempts = Array.from(
      { length: CHECK_IP_FAILURE_LIMIT - 1 },
      (_, index) =>
        failedCheck(
          `+1415555${String(index).padStart(4, "0")}`,
          1,
          ip,
        ),
    );

    expect(decideVerifyIpLimit(attempts, ip, NOW).allowed).toBe(true);

    const blocked = decideVerifyIpLimit(
      [
        ...attempts,
        failedCheck("+14155550099", 1, ip),
      ],
      ip,
      NOW,
    );

    expect(blocked.allowed).toBe(false);

    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
      expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(10 * 60);
    }

    expect(
      decideVerifyIpLimit(
        [
          ...attempts,
          failedCheck("+14155550099", 1, ip),
        ],
        "203.0.113.11",
        NOW,
      ).allowed,
    ).toBe(true);
  });

  it("releases the per-IP limit after the failure window", () => {
    const ip = "203.0.113.10";
    const attempts = Array.from(
      { length: CHECK_IP_FAILURE_LIMIT },
      (_, index) =>
        failedCheck(
          `+1415555${String(index).padStart(4, "0")}`,
          11,
          ip,
        ),
    );

    expect(decideVerifyIpLimit(attempts, ip, NOW).allowed).toBe(true);
  });
});

describe("decideVerifyLock", () => {
  it("does not lock after four failed checks", () => {
    const attempts = [
      failedCheck("+14155550123", 1),
      failedCheck("+14155550123", 2),
      failedCheck("+14155550123", 3),
      failedCheck("+14155550123", 4),
    ];
    const decision = decideVerifyLock(attempts, "+14155550123", NOW);

    expect(decision.allowed).toBe(true);
  });

  it("locks for fifteen minutes after five failed checks", () => {
    const attempts = [
      failedCheck("+14155550123", 1),
      failedCheck("+14155550123", 2),
      failedCheck("+14155550123", 3),
      failedCheck("+14155550123", 4),
      failedCheck("+14155550123", 5),
    ];
    const decision = decideVerifyLock(attempts, "+14155550123", NOW);

    expect(decision.allowed).toBe(false);

    if (!decision.allowed) {
      expect(decision.retryAfterSeconds).toBeGreaterThan(10 * 60);
      expect(decision.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
    }
  });

  it("releases the lock after fifteen minutes", () => {
    const attempts = [
      failedCheck("+14155550123", 16),
      failedCheck("+14155550123", 16.5),
      failedCheck("+14155550123", 17),
      failedCheck("+14155550123", 17.5),
      failedCheck("+14155550123", 18),
    ];
    const decision = decideVerifyLock(attempts, "+14155550123", NOW);

    expect(decision.allowed).toBe(true);
  });
});
