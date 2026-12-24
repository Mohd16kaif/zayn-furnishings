import { normalizeUsPhone } from "@zayn/shared";
import twilio from "twilio";
import { env } from "../config/env";

export interface PhoneVerifier {
  start(phoneE164: string): Promise<void>;
  check(phoneE164: string, code: string): Promise<boolean>;
}

export type PhoneVerifierName = "twilio" | "dev-stub" | "unavailable";

export interface PhoneVerifierConfig {
  accountSid?: string;
  apiKeySid?: string;
  apiKeySecret?: string;
  verifyServiceSid?: string;
}

/**
 * Pure selection rule: Twilio wins only when all four credentials exist.
 * Production without Twilio is unavailable; development and staging fall back
 * to the fixed-code development stub.
 */
export function selectPhoneVerifierName(
  config: PhoneVerifierConfig,
  appEnv: string,
): PhoneVerifierName {
  if (
    config.accountSid &&
    config.apiKeySid &&
    config.apiKeySecret &&
    config.verifyServiceSid
  ) {
    return "twilio";
  }

  return appEnv === "production" ? "unavailable" : "dev-stub";
}

export class TwilioVerifier implements PhoneVerifier {
  private readonly client: ReturnType<typeof twilio>;
  private readonly serviceSid: string;

  constructor(config: {
    accountSid: string;
    apiKeySid: string;
    apiKeySecret: string;
    verifyServiceSid: string;
  }) {
    this.client = twilio(config.apiKeySid, config.apiKeySecret, {
      accountSid: config.accountSid,
    });
    this.serviceSid = config.verifyServiceSid;
  }

  async start(phoneE164: string): Promise<void> {
    await this.client.verify.v2
      .services(this.serviceSid)
      .verifications.create({
        to: phoneE164,
        channel: "sms",
      });
  }

  async check(phoneE164: string, code: string): Promise<boolean> {
    const result = await this.client.verify.v2
      .services(this.serviceSid)
      .verificationChecks.create({
        to: phoneE164,
        code,
      });

    return result.status === "approved";
  }
}

export class DevStubVerifier implements PhoneVerifier {
  constructor(appEnv: string = env.APP_ENV) {
    if (appEnv === "production") {
      throw new Error("DevStubVerifier cannot be used in production.");
    }
  }

  async start(phoneE164: string): Promise<void> {
    if (!normalizeUsPhone(phoneE164)) {
      throw new Error("A valid US phone number is required.");
    }
  }

  async check(phoneE164: string, code: string): Promise<boolean> {
    return normalizeUsPhone(phoneE164) !== null && code === "123456";
  }
}

function phoneVerifierConfig(): PhoneVerifierConfig {
  return {
    accountSid: env.TWILIO_ACCOUNT_SID,
    apiKeySid: env.TWILIO_API_KEY_SID,
    apiKeySecret: env.TWILIO_API_KEY_SECRET,
    verifyServiceSid: env.TWILIO_VERIFY_SERVICE_SID,
  };
}

function createPhoneVerifier(): PhoneVerifier | null {
  const name = selectPhoneVerifierName(phoneVerifierConfig(), env.APP_ENV);

  if (name === "twilio") {
    return new TwilioVerifier({
      accountSid: env.TWILIO_ACCOUNT_SID!,
      apiKeySid: env.TWILIO_API_KEY_SID!,
      apiKeySecret: env.TWILIO_API_KEY_SECRET!,
      verifyServiceSid: env.TWILIO_VERIFY_SERVICE_SID!,
    });
  }

  if (name === "dev-stub") {
    return new DevStubVerifier(env.APP_ENV);
  }

  return null;
}

const verifier = createPhoneVerifier();

export const phoneVerifier = verifier;

export const activePhoneVerifierName: PhoneVerifierName = verifier
  ? selectPhoneVerifierName(phoneVerifierConfig(), env.APP_ENV)
  : "unavailable";
