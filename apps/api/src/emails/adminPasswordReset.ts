import { getEmailSender } from "./sender";
import { renderAdminPasswordReset } from "./templates/adminPasswordReset";

export type AdminPasswordResetEmailInput = {
  to: string;
  resetUrl: string;
  expiresMinutes: number;
  storeName: string;
  requestedIp: string | null;
};

export function emailFailureReasonCode(error: unknown): string {
  if (error instanceof Error) {
    const statusMatch = /HTTP (\d{3})/.exec(error.message);

    if (statusMatch) {
      return `http_${statusMatch[1]}`;
    }

    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return "timeout";
    }

    if (/message id/i.test(error.message)) {
      return "missing_message_id";
    }

    if (/fetch failed|network/i.test(error.message)) {
      return "network_error";
    }
  }

  return "send_failed";
}

export async function sendAdminPasswordResetEmail(
  input: AdminPasswordResetEmailInput,
): Promise<void> {
  try {
    const rendered = renderAdminPasswordReset({
      resetUrl: input.resetUrl,
      expiresMinutes: input.expiresMinutes,
      storeName: input.storeName,
      requestedIp: input.requestedIp,
    });

    await getEmailSender().send({
      to: input.to,
      subject: rendered.subject,
      html: rendered.html,
      text: rendered.text,
      fromName: input.storeName,
    });
  } catch (error) {
    console.error(
      "Admin password reset email failed:",
      emailFailureReasonCode(error),
    );
  }
}
