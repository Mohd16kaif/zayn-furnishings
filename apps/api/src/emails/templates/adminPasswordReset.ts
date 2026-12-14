import { escapeHtml, safeHeader } from "./escape";
import { renderEmailButton, renderEmailLayout } from "./layout";
import type { RenderedEmail } from "./types";

const INK = "#2A1D14";
const MUTED = "#6B5A4E";

export type AdminPasswordResetData = {
  resetUrl: string;
  expiresMinutes: number;
  storeName: string;
  requestedIp?: string | null;
};

export function renderAdminPasswordReset(
  data: AdminPasswordResetData,
): RenderedEmail {
  const ipLine = data.requestedIp
    ? `<p style="margin:0 0 20px 0;color:${MUTED};font-size:13px;">
        Requested from IP ${escapeHtml(data.requestedIp)}.
      </p>`
    : "";
  const ipText = data.requestedIp
    ? `Requested from IP ${data.requestedIp}.\n`
    : "";

  const bodyHtml = `
    <h1 style="margin:0 0 12px 0;font-family:Georgia,'Times New Roman',serif;font-size:26px;line-height:1.3;color:${INK};">
      Reset your admin password
    </h1>
    <p style="margin:0 0 20px 0;color:${MUTED};">
      We received a request to reset the admin password for ${escapeHtml(data.storeName)}.
      Use the button below to choose a new password. This link expires in
      ${escapeHtml(data.expiresMinutes)} minutes and can be used once.
    </p>
    ${renderEmailButton(data.resetUrl, "Choose a new password")}
    ${ipLine}
    <p style="margin:0;color:${MUTED};font-size:13px;">
      If you did not request this, you can ignore this email. Your password will not change.
    </p>`;

  return {
    subject: safeHeader(`Reset your ${data.storeName} admin password`),
    html: renderEmailLayout({
      title: "Reset your admin password",
      storeName: data.storeName,
      bodyHtml,
    }),
    text: `${data.storeName} admin password reset

We received a request to reset the admin password for ${data.storeName}.
Use this link to choose a new password:

${data.resetUrl}

This link expires in ${data.expiresMinutes} minutes and can be used once.
${ipText}
If you did not request this, you can ignore this email. Your password will not change.
`,
  };
}
