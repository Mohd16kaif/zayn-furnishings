import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import {
  adminState,
  createScratchTotpSecret,
  createToken,
  createTotpCodeTracker,
  enrollTotpScratchAdmin,
  randomPassword as createRandomPassword,
  randomToken as createRandomToken,
  REPO_ROOT,
  runApiScript,
  setAdminPassword,
  uniqueEmail,
  wrongTotpCode,
} from "./lib/admin-totp-e2e.mjs";

const requireWeb = createRequire(
  path.join(REPO_ROOT, "apps", "web", "package.json"),
);
const { chromium } = requireWeb("@playwright/test");

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const API_URL = (
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000"
).replace(/\/+$/, "");
const LOGIN_ERROR = "Email or password is wrong";
const TOTP_ERROR = "That code is not valid.";

const SECRETS = new Set();
const totpTracker = createTotpCodeTracker();

function secret(value) {
  if (value) {
    SECRETS.add(String(value));
  }

  return value;
}

function sanitize(message) {
  let output = String(message);

  for (const value of SECRETS) {
    if (value) {
      output = output.split(value).join("[redacted]");
    }
  }

  return output.replace(/token=[A-Za-z0-9_-]+/g, "token=[redacted]");
}

function randomPassword() {
  return secret(createRandomPassword());
}

function randomToken() {
  return secret(createRandomToken());
}

function scratchSecret() {
  return secret(createScratchTotpSecret());
}

async function nextCode(email, totpSecret) {
  const result = await totpTracker.nextCodeWithStep(totpSecret, email);
  secret(result.code);
  return result;
}

async function noPageOverflow(page, label, widths = [360, 390, 1280]) {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(
      () =>
        document.documentElement.scrollWidth > window.innerWidth + 1,
    );
    assert.equal(
      overflow,
      false,
      `${label} has horizontal overflow at ${width}px`,
    );
  }

  await page.setViewportSize({ width: 1280, height: 900 });
}

async function fillLogin(page, email, password) {
  await page
    .getByRole("button", { name: "Sign in", exact: true })
    .click({ trial: true, timeout: 20000 });
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
}

async function clickLogin(page) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url().includes("/api/admin-auth/login") &&
        candidate.request().method() === "POST",
      { timeout: 30000 },
    ),
    page.getByRole("button", { name: "Sign in", exact: true }).click(),
  ]);

  return response;
}

async function submitWait(page, endpointPart, buttonName) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url().includes(endpointPart) &&
        candidate.request().method() === "POST",
      { timeout: 30000 },
    ),
    page.getByRole("button", { name: buttonName, exact: true }).click(),
  ]);

  return response;
}

async function waitGenericAlert(page, message) {
  const alert = page.getByRole("alert").filter({ hasText: message });
  await alert.waitFor({ timeout: 20000 });
  return (await alert.innerText()).trim();
}

async function passwordStep(page, email, password, expectedPath) {
  await page.goto(`${BASE_URL}/admin/login`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await fillLogin(page, email, password);
  const response = await clickLogin(page);
  assert.equal(response.status(), 200);
  await page.waitForURL((url) => url.pathname === expectedPath, {
    timeout: 30000,
  });
  return response;
}

async function fillTotpAndVerify(page, email, totpSecret) {
  const { code } = await nextCode(email, totpSecret);
  await page
    .getByLabel("Enter the 6-digit code from your authenticator app", {
      exact: true,
    })
    .fill(code);
  const response = await submitWait(
    page,
    "/api/admin-auth/totp/verify",
    "Verify",
  );
  assert.equal(response.status(), 200);
  await page.waitForURL((url) => url.pathname === "/admin", {
    timeout: 30000,
  });
  await page
    .getByRole("button", { name: "Logout", exact: true })
    .waitFor({ timeout: 20000 });
}

async function logoutToCleanLogin(page, context) {
  await page.getByRole("button", { name: "Logout", exact: true }).click({
    timeout: 20000,
  });
  await page.waitForURL(/\/admin\/login(?:\?.*)?$/, {
    timeout: 20000,
  });
  assert.equal(await page.title(), "Admin sign in");
  await page.getByLabel("Email address", { exact: true }).waitFor({
    timeout: 20000,
  });
  await page.getByLabel("Password", { exact: true }).waitFor({
    timeout: 20000,
  });
  assert.equal(
    await page.getByRole("button", { name: "Logout" }).count(),
    0,
  );
  const cookies = await context.cookies(BASE_URL);
  assert.equal(
    cookies.some((cookie) => cookie.name === "zf_admin_session"),
    false,
  );
  assert.equal(
    cookies.some((cookie) => cookie.name === "zf_admin_login_challenge"),
    false,
  );
}

async function run() {
  const browser = await chromium.launch();

  try {
    // First login enrollment, password-only no access, codes shown once.
    const enrollEmail = `${uniqueEmail("totp-enroll")}`;
    const enrollPassword = randomPassword();
    setAdminPassword(enrollEmail, enrollPassword);
    const enrollContext = await browser.newContext();
    const enrollPage = await enrollContext.newPage();

    await passwordStep(
      enrollPage,
      enrollEmail,
      enrollPassword,
      "/admin/login/enroll",
    );

    let cookies = await enrollContext.cookies(BASE_URL);
    const challengeCookie = cookies.find(
      (cookie) => cookie.name === "zf_admin_login_challenge",
    );
    assert.ok(challengeCookie);
    assert.equal(challengeCookie.httpOnly, true);
    assert.equal(
      cookies.some((cookie) => cookie.name === "zf_admin_session"),
      false,
    );
    let state = adminState(enrollEmail);
    assert.equal(state.sessionCount, 0);
    assert.equal(state.totpEnabled, false);
    assert.equal(state.activeChallengeCount, 1);
    console.log(
      "PASS: password step returns no session and only sets a short-lived challenge cookie.",
    );

    for (const adminPath of [
      "/admin",
      "/admin/products",
      "/admin/orders",
      "/admin/categories",
      "/admin/content",
      "/admin/delivery",
      "/admin/settings",
    ]) {
      await enrollPage.goto(`${BASE_URL}${adminPath}`, {
        waitUntil: "domcontentloaded",
        timeout: 45000,
      });
      await enrollPage.waitForURL(/\/admin\/login(?:\?.*)?$/, {
        timeout: 20000,
      });
      assert.equal(new URL(enrollPage.url()).pathname, "/admin/login");
      assert.equal(
        await enrollPage.getByRole("button", { name: "Logout" }).count(),
        0,
      );
    }

    const adminApiPaths = [
      "/api/admin-auth/me",
      "/api/admin-proxy/admin/products?page=1&page_size=1",
      "/api/admin-proxy/admin/orders",
      "/api/admin-proxy/admin/categories",
      "/api/admin-proxy/admin/content",
      "/api/admin-proxy/admin/delivery-zones",
      "/api/admin-proxy/admin/settings",
      "/api/admin-proxy/admin/dashboard",
    ];

    for (const apiPath of adminApiPaths) {
      const response = await enrollContext.request.get(
        `${BASE_URL}${apiPath}`,
        { failOnStatusCode: false },
      );
      assert.equal(
        response.status(),
        401,
        `${apiPath} accepted a challenge cookie only`,
      );
    }

    for (const directRequest of [
      fetch(`${API_URL}/admin/me`, {
        headers: { "x-admin-login-challenge": "challenge-only" },
        cache: "no-store",
      }),
      fetch(`${API_URL}/admin/products`, {
        headers: { "x-admin-session": "challenge-only" },
        cache: "no-store",
      }),
    ]) {
      const direct = await directRequest;
      assert.equal(direct.status, 401);
    }

    console.log(
      "PASS: challenge-cookie-only requests are rejected on every admin page and API route.",
    );

    await enrollPage.goto(`${BASE_URL}/admin/login/enroll`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await enrollPage
      .getByRole("heading", { name: "Set up your authenticator" })
      .waitFor({ timeout: 20000 });
    const enrollSecret = secret(
      (
        await enrollPage.getByTestId("totp-secret").innerText()
      ).replace(/\s+/g, ""),
    );
    assert.match(enrollSecret, /^[A-Z2-7]{32}$/);
    await enrollPage
      .getByRole("button", { name: "Copy secret", exact: true })
      .waitFor({ timeout: 20000 });
    const qr = enrollPage.getByRole("img", {
      name: "Authenticator QR code",
    });
    await qr.waitFor({ timeout: 20000 });
    assert.ok((await qr.locator("svg path").count()) > 0);
    await noPageOverflow(enrollPage, "enrollment screen");

    const wrongConfirm = secret(wrongTotpCode(enrollSecret));
    await enrollPage
      .getByLabel("Enter the 6-digit code from your authenticator app", {
        exact: true,
      })
      .fill(wrongConfirm);
    let response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/enroll/confirm",
      "Verify and continue",
    );
    assert.equal(response.status(), 401);
    assert.equal(
      await waitGenericAlert(enrollPage, TOTP_ERROR),
      TOTP_ERROR,
    );
    state = adminState(enrollEmail);
    assert.equal(state.totpEnabled, false);
    assert.equal(state.sessionCount, 0);

    const confirmCode = await nextCode(enrollEmail, enrollSecret);
    await enrollPage
      .getByLabel("Enter the 6-digit code from your authenticator app", {
        exact: true,
      })
      .fill(confirmCode.code);
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/enroll/confirm",
      "Verify and continue",
    );
    assert.equal(response.status(), 200);
    const confirmBody = await response.json();
    assert.equal(confirmBody.recoveryCodes.length, 8);
    const recoveryCodes = confirmBody.recoveryCodes.map((value) => secret(value));
    assert.equal(new Set(recoveryCodes).size, 8);

    const recoveryItems = enrollPage.getByTestId("recovery-code");
    await recoveryItems.first().waitFor({ timeout: 20000 });
    assert.equal(await recoveryItems.count(), 8);
    const shownCodes = (await recoveryItems.allInnerTexts()).map((value) =>
      secret(value.trim()),
    );
    assert.deepEqual(shownCodes, recoveryCodes);
    for (const code of shownCodes) {
      assert.match(code, /^[A-HJ-NP-Z2-9]{10}$/);
    }
    await enrollPage
      .getByRole("button", { name: "Copy recovery codes", exact: true })
      .waitFor({ timeout: 20000 });
    const continueButton = enrollPage.getByRole("button", {
      name: "Continue",
      exact: true,
    });
    assert.equal(await continueButton.isDisabled(), true);
    await noPageOverflow(enrollPage, "recovery codes screen");
    await enrollPage
      .getByLabel("I have saved these codes", { exact: false })
      .check();
    assert.equal(await continueButton.isDisabled(), false);
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/enroll/complete",
      "Continue",
    );
    assert.equal(response.status(), 200);
    await enrollPage.waitForURL((url) => url.pathname === "/admin", {
      timeout: 30000,
    });
    await enrollPage
      .getByRole("button", { name: "Logout", exact: true })
      .waitFor({ timeout: 20000 });
    assert.equal(await enrollPage.getByTestId("recovery-code").count(), 0);

    cookies = await enrollContext.cookies(BASE_URL);
    const sessionCookie = cookies.find(
      (cookie) => cookie.name === "zf_admin_session",
    );
    assert.ok(sessionCookie);
    assert.equal(sessionCookie.httpOnly, true);
    assert.equal(
      cookies.some(
        (cookie) => cookie.name === "zf_admin_login_challenge",
      ),
      false,
    );
    state = adminState(enrollEmail);
    assert.equal(state.sessionCount, 1);
    assert.equal(state.totpEnabled, true);
    assert.equal(state.hasTotpSecret, true);
    assert.equal(state.recoveryCodeCount, 8);
    assert.equal(state.unusedRecoveryCodeCount, 8);
    assert.equal(state.failedLoginCount, 0);
    console.log(
      "PASS: first login enrolls TOTP, rejects a wrong confirm code, and shows 8 recovery codes once.",
    );

    await logoutToCleanLogin(enrollPage, enrollContext);
    console.log(
      "PASS: logout lands on a clean login page and clears admin cookies.",
    );

    // Login asks for the code; wrong code generic; replay rejected.
    await passwordStep(
      enrollPage,
      enrollEmail,
      enrollPassword,
      "/admin/login/verify",
    );
    cookies = await enrollContext.cookies(BASE_URL);
    assert.ok(
      cookies.some(
        (cookie) => cookie.name === "zf_admin_login_challenge",
      ),
    );
    assert.equal(
      cookies.some((cookie) => cookie.name === "zf_admin_session"),
      false,
    );
    await enrollPage
      .getByRole("heading", { name: "Verify your sign-in" })
      .waitFor({ timeout: 20000 });
    const codeInput = enrollPage.getByLabel(
      "Enter the 6-digit code from your authenticator app",
      { exact: true },
    );
    await codeInput.waitFor({ timeout: 20000 });
    assert.equal(await codeInput.getAttribute("inputmode"), "numeric");
    assert.equal(
      await codeInput.getAttribute("autocomplete"),
      "one-time-code",
    );
    assert.equal(
      await enrollPage
        .getByRole("link", { name: "Use a recovery code", exact: true })
        .count(),
      1,
    );
    assert.equal(
      await enrollPage
        .getByRole("link", { name: "Back to sign in", exact: true })
        .count(),
      1,
    );
    await noPageOverflow(enrollPage, "code verification screen");

    const wrongVerifyCode = secret(wrongTotpCode(enrollSecret));
    const wrongMessages = [];

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await codeInput.fill(wrongVerifyCode);
      response = await submitWait(
        enrollPage,
        "/api/admin-auth/totp/verify",
        "Verify",
      );
      assert.equal(response.status(), 401);
      const message = await waitGenericAlert(enrollPage, TOTP_ERROR);
      assert.equal(message, TOTP_ERROR);
      wrongMessages.push(message);
    }
    assert.equal(wrongMessages[0], wrongMessages[1]);

    const loginCode = await nextCode(enrollEmail, enrollSecret);
    await codeInput.fill(loginCode.code);
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/verify",
      "Verify",
    );
    assert.equal(response.status(), 200);
    await enrollPage.waitForURL((url) => url.pathname === "/admin", {
      timeout: 30000,
    });
    await enrollPage
      .getByRole("button", { name: "Logout", exact: true })
      .waitFor({ timeout: 20000 });
    console.log(
      "PASS: login after enrollment asks for the code and wrong codes return the same generic message.",
    );

    await logoutToCleanLogin(enrollPage, enrollContext);
    await passwordStep(
      enrollPage,
      enrollEmail,
      enrollPassword,
      "/admin/login/verify",
    );
    const replayInput = enrollPage.getByLabel(
      "Enter the 6-digit code from your authenticator app",
      { exact: true },
    );
    await replayInput.fill(loginCode.code);
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/verify",
      "Verify",
    );
    assert.equal(response.status(), 401);
    assert.equal(
      await waitGenericAlert(enrollPage, TOTP_ERROR),
      TOTP_ERROR,
    );

    const replayNextCode = await nextCode(enrollEmail, enrollSecret);
    await replayInput.fill(replayNextCode.code);
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/verify",
      "Verify",
    );
    assert.equal(response.status(), 200);
    await enrollPage.waitForURL((url) => url.pathname === "/admin", {
      timeout: 30000,
    });
    await enrollPage
      .getByRole("button", { name: "Logout", exact: true })
      .waitFor({ timeout: 20000 });
    console.log("PASS: a replayed TOTP code is rejected.");

    // Recovery code works once, warns about remaining codes, and cannot be reused.
    await logoutToCleanLogin(enrollPage, enrollContext);
    await passwordStep(
      enrollPage,
      enrollEmail,
      enrollPassword,
      "/admin/login/verify",
    );
    await enrollPage
      .getByRole("link", { name: "Use a recovery code", exact: true })
      .click();
    await enrollPage.waitForURL(/\/admin\/login\/verify\?recovery=1/, {
      timeout: 20000,
    });
    const recoveryInput = enrollPage.getByLabel("Recovery code", {
      exact: true,
    });
    await recoveryInput.waitFor({ timeout: 20000 });
    await recoveryInput.fill(recoveryCodes[0]);
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/recovery",
      "Use recovery code",
    );
    assert.equal(response.status(), 200);
    await enrollPage
      .getByText("Recovery code accepted.", { exact: false })
      .waitFor({ timeout: 20000 });
    await enrollPage
      .getByText("7 recovery codes remain.", { exact: false })
      .waitFor({ timeout: 20000 });
    assert.ok(
      (await enrollContext.cookies(BASE_URL)).some(
        (cookie) => cookie.name === "zf_admin_session",
      ),
    );
    await enrollPage
      .getByRole("button", { name: "Continue", exact: true })
      .click();
    await enrollPage.waitForURL((url) => url.pathname === "/admin", {
      timeout: 30000,
    });
    await enrollPage
      .getByRole("button", { name: "Logout", exact: true })
      .waitFor({ timeout: 20000 });
    assert.equal(adminState(enrollEmail).unusedRecoveryCodeCount, 7);
    console.log(
      "PASS: a recovery code logs in once and the success screen shows 7 codes remaining.",
    );

    await logoutToCleanLogin(enrollPage, enrollContext);
    await passwordStep(
      enrollPage,
      enrollEmail,
      enrollPassword,
      "/admin/login/verify",
    );
    await enrollPage
      .getByRole("link", { name: "Use a recovery code", exact: true })
      .click();
    await enrollPage.waitForURL(/\/admin\/login\/verify\?recovery=1/, {
      timeout: 20000,
    });
    await enrollPage.getByLabel("Recovery code", { exact: true }).fill(
      recoveryCodes[0],
    );
    response = await submitWait(
      enrollPage,
      "/api/admin-auth/totp/recovery",
      "Use recovery code",
    );
    assert.equal(response.status(), 401);
    assert.equal(
      await waitGenericAlert(enrollPage, TOTP_ERROR),
      TOTP_ERROR,
    );
    assert.equal(adminState(enrollEmail).unusedRecoveryCodeCount, 7);
    await enrollContext.close();
    console.log("PASS: a used recovery code cannot be used twice.");

    // Five wrong codes destroy the challenge and count toward account lockout.
    const lockEmail = uniqueEmail("totp-lock");
    const lockPassword = randomPassword();
    const lockSecret = scratchSecret();
    setAdminPassword(lockEmail, lockPassword);
    enrollTotpScratchAdmin(lockEmail, lockSecret);
    const lockContext = await browser.newContext();
    const lockPage = await lockContext.newPage();

    await passwordStep(
      lockPage,
      lockEmail,
      lockPassword,
      "/admin/login/verify",
    );
    const lockInput = lockPage.getByLabel(
      "Enter the 6-digit code from your authenticator app",
      { exact: true },
    );
    await lockInput.waitFor({ timeout: 20000 });
    const lockWrongCode = secret(wrongTotpCode(lockSecret));

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await lockInput.fill(lockWrongCode);
      response = await submitWait(
        lockPage,
        "/api/admin-auth/totp/verify",
        "Verify",
      );
      assert.equal(response.status(), 401);
      assert.equal(
        await waitGenericAlert(lockPage, TOTP_ERROR),
        TOTP_ERROR,
      );

      if (attempt === 5) {
        const afterFiveCookies = await lockContext.cookies(BASE_URL);
        assert.equal(
          afterFiveCookies.some(
            (cookie) => cookie.name === "zf_admin_login_challenge",
          ),
          false,
        );
        assert.equal(
          afterFiveCookies.some(
            (cookie) => cookie.name === "zf_admin_session",
          ),
          false,
        );
      }
    }

    const lockedState = adminState(lockEmail);
    assert.equal(lockedState.failedLoginCount, 5);
    assert.equal(lockedState.locked, true);
    assert.equal(lockedState.activeChallengeCount, 0);
    assert.equal(lockedState.sessionCount, 0);

    await lockPage.goto(`${BASE_URL}/admin/login/verify`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await lockPage.waitForURL(/\/admin\/login(?:\?.*)?$/, {
      timeout: 20000,
    });
    assert.equal(new URL(lockPage.url()).pathname, "/admin/login");

    await fillLogin(lockPage, lockEmail, lockPassword);
    response = await clickLogin(lockPage);
    assert.equal(response.status(), 401);
    assert.equal(await waitGenericAlert(lockPage, LOGIN_ERROR), LOGIN_ERROR);
    await lockContext.close();
    console.log(
      "PASS: five wrong codes destroy the challenge and lock the account.",
    );

    // Password reset keeps the authenticator requirement.
    const resetEmail = uniqueEmail("totp-reset");
    const resetOldPassword = randomPassword();
    const resetNewPassword = randomPassword();
    const resetSecret = scratchSecret();
    setAdminPassword(resetEmail, resetOldPassword);
    enrollTotpScratchAdmin(resetEmail, resetSecret);
    const resetToken = randomToken();
    createToken(resetEmail, resetToken, { purpose: "reset" });

    const resetContext = await browser.newContext();
    const resetPage = await resetContext.newPage();
    await resetPage.goto(
      `${BASE_URL}/admin/reset-password?token=${encodeURIComponent(resetToken)}`,
      { waitUntil: "domcontentloaded", timeout: 45000 },
    );
    await resetPage
      .getByRole("button", { name: "Update password", exact: true })
      .click({ trial: true, timeout: 20000 });
    await resetPage
      .getByLabel("New password", { exact: true })
      .fill(resetNewPassword);
    await resetPage
      .getByLabel("Confirm new password", { exact: true })
      .fill(resetNewPassword);
    const [resetResponse] = await Promise.all([
      resetPage.waitForResponse(
        (candidate) =>
          candidate.url().includes("/api/admin-auth/reset-password") &&
          candidate.request().method() === "POST",
        { timeout: 30000 },
      ),
      resetPage
        .getByRole("button", { name: "Update password", exact: true })
        .click(),
    ]);
    assert.equal(resetResponse.status(), 200);
    await resetPage.waitForURL(/\/admin\/login\?.*reason=updated/, {
      timeout: 30000,
    });
    assert.equal(adminState(resetEmail).sessionCount, 0);

    await passwordStep(
      resetPage,
      resetEmail,
      resetNewPassword,
      "/admin/login/verify",
    );
    assert.equal(
      await resetPage
        .getByLabel("Enter the 6-digit code from your authenticator app", {
          exact: true,
        })
        .count(),
      1,
    );
    await fillTotpAndVerify(resetPage, resetEmail, resetSecret);
    await logoutToCleanLogin(resetPage, resetContext);
    console.log(
      "PASS: password reset does not bypass the authenticator, and the new password plus code can log in.",
    );

    // Server reset script forces enrollment again.
    const resetScript = runApiScript("admin:reset-totp", {
      OWNER_EMAIL: resetEmail,
    });
    const scriptOutput = `${resetScript.stdout ?? ""}\n${resetScript.stderr ?? ""}`;
    assert.match(scriptOutput, /Admin authenticator reset\./);
    assert.equal(scriptOutput.includes(resetNewPassword), false);
    assert.equal(scriptOutput.includes(resetSecret), false);
    assert.equal(scriptOutput.includes(resetToken), false);

    const afterScriptState = adminState(resetEmail);
    assert.equal(afterScriptState.totpEnabled, false);
    assert.equal(afterScriptState.hasTotpSecret, false);
    assert.equal(afterScriptState.recoveryCodeCount, 0);
    assert.equal(afterScriptState.sessionCount, 0);
    assert.equal(afterScriptState.activeChallengeCount, 0);

    await passwordStep(
      resetPage,
      resetEmail,
      resetNewPassword,
      "/admin/login/enroll",
    );
    await resetPage
      .getByRole("heading", { name: "Set up your authenticator" })
      .waitFor({ timeout: 20000 });
    await resetContext.close();
    console.log(
      "PASS: resetAdminTotp script clears TOTP, codes, challenges and sessions and forces enrollment.",
    );

    console.log("PASS: admin TOTP Playwright checks.");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error("FAIL: admin TOTP Playwright checks.");
  console.error(sanitize(error instanceof Error ? error.message : error));
  process.exitCode = 1;
});
