import { describe, expect, it } from "vitest";
import { envSchema } from "../src/config/envSchema";
import {
  createSmsSender,
  describeSmsFailure,
  TwilioMessagingSender,
} from "../src/lib/smsSender";
import { resolveDeliveryTextRecipient } from "../src/lib/orderDeliveryTexts";

describe("resolveDeliveryTextRecipient", () => {
  it("uses the consent phone when consent is ticked", () => {
    expect(
      resolveDeliveryTextRecipient({
        smsOptIn: true,
        phone: "(415) 555-0123",
      }),
    ).toEqual({ ok: true, phone: "+14155550123" });
  });

  it("refuses customers who did not tick consent", () => {
    const result = resolveDeliveryTextRecipient({
      smsOptIn: false,
      phone: "+14155550123",
    });

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.reason).toContain("did not tick");
    }
  });

  it("refuses a missing customer, phone, or invalid phone", () => {
    expect(resolveDeliveryTextRecipient(null).ok).toBe(false);
    expect(
      resolveDeliveryTextRecipient({ smsOptIn: true, phone: null }).ok,
    ).toBe(false);
    expect(
      resolveDeliveryTextRecipient({ smsOptIn: true, phone: "" }).ok,
    ).toBe(false);
    expect(
      resolveDeliveryTextRecipient({
        smsOptIn: true,
        phone: "+442079460958",
      }).ok,
    ).toBe(false);
  });
});

describe("describeSmsFailure", () => {
  it("maps Twilio error 21610 to the opt-out message", () => {
    expect(describeSmsFailure({ code: 21610 })).toEqual({
      code: 21610,
      message: "customer has opted out",
    });
  });

  it("returns a generic message for other errors", () => {
    expect(describeSmsFailure({ code: 30007 })).toEqual({
      code: 30007,
      message: "Text could not be sent (error 30007).",
    });
    expect(describeSmsFailure(new Error("network"))).toEqual({
      code: null,
      message: "Text could not be sent.",
    });
  });
});

describe("SMS sender selection", () => {
  const config = {
    accountSid: "AC_test",
    apiKeySid: "SK_test",
    apiKeySecret: "test_secret",
    messagingServiceSid: "MG_test",
  };

  it("creates a Twilio messaging sender only when all four values exist", () => {
    expect(createSmsSender(config)?.name).toBe("twilio");
    expect(
      createSmsSender({ ...config, messagingServiceSid: undefined }),
    ).toBeNull();
    expect(createSmsSender({ ...config, apiKeySecret: undefined })).toBeNull();
    expect(createSmsSender({})).toBeNull();
  });

  it("constructs the Twilio client with API key credentials", () => {
    expect(() => new TwilioMessagingSender(config)).not.toThrow();
  });
});

describe("Twilio messaging service env validation", () => {
  it("reads TWILIO_MESSAGING_SERVICE_SID", () => {
    const result = envSchema.safeParse({
      NODE_ENV: "test",
      APP_ENV: "development",
      TWILIO_ACCOUNT_SID: "AC_test",
      TWILIO_API_KEY_SID: "SK_test",
      TWILIO_API_KEY_SECRET: "test_secret",
      TWILIO_VERIFY_SERVICE_SID: "VA_test",
      TWILIO_MESSAGING_SERVICE_SID: "MG_test",
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.TWILIO_MESSAGING_SERVICE_SID).toBe("MG_test");
    }
  });
});
