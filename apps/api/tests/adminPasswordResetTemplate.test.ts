import { afterEach, describe, expect, it, vi } from "vitest";
import { renderAdminPasswordReset } from "../src/emails/templates/adminPasswordReset";

const send = vi.fn(async () => ({ providerMessageId: "pm_test" }));

vi.mock("../src/emails/sender", () => ({
  getEmailSender: () => ({ name: "resend", send }),
}));

import {
  emailFailureReasonCode,
  sendAdminPasswordResetEmail,
} from "../src/emails/adminPasswordReset";

afterEach(() => {
  send.mockReset();
  vi.restoreAllMocks();
});

describe("admin password reset email", () => {
  it("includes the reset link, expiry, IP, and escaped store name", () => {
    const rendered = renderAdminPasswordReset({
      resetUrl:
        "http://localhost:3000/admin/reset-password?token=secret-token",
      expiresMinutes: 30,
      storeName: 'Brand <script>alert("x")</script>',
      requestedIp: "203.0.113.10",
    });

    expect(rendered.subject).toContain("admin password");
    expect(rendered.subject).not.toMatch(/[\r\n]/);
    expect(rendered.html).toContain("secret-token");
    expect(rendered.html).toContain("30 minutes");
    expect(rendered.html).toContain("203.0.113.10");
    expect(rendered.text).toContain("secret-token");
    expect(rendered.text).toContain("30 minutes");
    expect(rendered.text).toContain("203.0.113.10");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).not.toContain("<script>");
  });

  it("logs only a reason code when the send fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(
      new Error("Resend request failed with HTTP 500."),
    );

    await sendAdminPasswordResetEmail({
      to: "owner@example.com",
      resetUrl:
        "http://localhost:3000/admin/reset-password?token=secret-token",
      expiresMinutes: 30,
      storeName: "K&M Furniture Gallery",
      requestedIp: "203.0.113.10",
    });

    expect(error).toHaveBeenCalledWith(
      "Admin password reset email failed:",
      "http_500",
    );
    const serialized = JSON.stringify(error.mock.calls);
    expect(serialized).not.toContain("secret-token");
    expect(serialized).not.toContain("reset-password");
    expect(serialized).not.toContain("owner@example.com");
  });

  it("maps send errors to safe reason codes", () => {
    expect(
      emailFailureReasonCode(new Error("Resend request failed with HTTP 403.")),
    ).toBe("http_403");
    expect(
      emailFailureReasonCode(
        Object.assign(new Error("aborted"), { name: "TimeoutError" }),
      ),
    ).toBe("timeout");
    expect(emailFailureReasonCode(new Error("Resend did not return a message id."))).toBe(
      "missing_message_id",
    );
    expect(emailFailureReasonCode(new Error("fetch failed"))).toBe(
      "network_error",
    );
    expect(emailFailureReasonCode(new Error("something else"))).toBe(
      "send_failed",
    );
  });
});
