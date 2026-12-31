import twilio from "twilio";
import { env } from "../config/env";

export type SmsMessage = {
  to: string;
  body: string;
};

export type SmsSendResult = {
  providerMessageId: string | null;
};

export interface SmsSender {
  name: string;
  send(message: SmsMessage): Promise<SmsSendResult>;
}

export type SmsSenderConfig = {
  accountSid?: string;
  apiKeySid?: string;
  apiKeySecret?: string;
  messagingServiceSid?: string;
};

export type SmsFailure = {
  code: number | null;
  message: string;
};

export class TwilioMessagingSender implements SmsSender {
  name = "twilio";
  private readonly client: ReturnType<typeof twilio>;
  private readonly messagingServiceSid: string;

  constructor(config: {
    accountSid: string;
    apiKeySid: string;
    apiKeySecret: string;
    messagingServiceSid: string;
  }) {
    this.client = twilio(config.apiKeySid, config.apiKeySecret, {
      accountSid: config.accountSid,
    });
    this.messagingServiceSid = config.messagingServiceSid;
  }

  async send(message: SmsMessage): Promise<SmsSendResult> {
    const result = await this.client.messages.create({
      to: message.to,
      messagingServiceSid: this.messagingServiceSid,
      body: message.body,
    });

    return { providerMessageId: result.sid ?? null };
  }
}

export function createSmsSender(
  config: SmsSenderConfig = {},
): SmsSender | null {
  if (
    config.accountSid &&
    config.apiKeySid &&
    config.apiKeySecret &&
    config.messagingServiceSid
  ) {
    return new TwilioMessagingSender({
      accountSid: config.accountSid,
      apiKeySid: config.apiKeySid,
      apiKeySecret: config.apiKeySecret,
      messagingServiceSid: config.messagingServiceSid,
    });
  }

  return null;
}

export function describeSmsFailure(error: unknown): SmsFailure {
  let code: number | null = null;

  if (typeof error === "object" && error !== null && "code" in error) {
    const raw = (error as { code?: unknown }).code;

    if (typeof raw === "number" && Number.isFinite(raw)) {
      code = raw;
    } else if (
      typeof raw === "string" &&
      /^\d+$/.test(raw.trim())
    ) {
      code = Number(raw.trim());
    }
  }

  if (code === 21610) {
    return { code, message: "customer has opted out" };
  }

  return {
    code,
    message: code
      ? `Text could not be sent (error ${code}).`
      : "Text could not be sent.",
  };
}

let activeSender: SmsSender | null | undefined;

export function getSmsSender(): SmsSender | null {
  if (activeSender !== undefined) {
    return activeSender;
  }

  activeSender = createSmsSender({
    accountSid: env.TWILIO_ACCOUNT_SID,
    apiKeySid: env.TWILIO_API_KEY_SID,
    apiKeySecret: env.TWILIO_API_KEY_SECRET,
    messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID,
  });

  console.log(`SMS sender: ${activeSender?.name ?? "unavailable"}`);

  return activeSender;
}
