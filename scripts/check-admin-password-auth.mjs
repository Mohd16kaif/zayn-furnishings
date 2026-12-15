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
  setAdminPassword,
  tokenState,
  uniqueEmail,
} from "./lib/admin-totp-e2e.mjs";

const requireWeb = createRequire(
  path.join(REPO_ROOT, "apps", "web", "package.json"),
);
const { chromium } = requireWeb("@playwright/test");
const totpTracker = createTotpCodeTracker();

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
const LOGIN_ERROR = "Email or password is wrong";
const FORGOT_MESSAGE =
  "If this email has an admin account, we sent a reset link.";
const INVALID_RESET_MESSAGE =
  "This password reset link is invalid or expired.";

const SECRETS = new Set();

function secret(value) {
  SECRETS.add(value);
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

function scratchTotpSecret() {
  return secret(createScratchTotpSecret());
}

async function nextTotpCode(email, totpSecret) {
  const code = await totpTracker.nextCode(totpSecret, email);
  SECRETS.add(code);
  return code;
}

function setupScratchAdmin(email, password, role = "owner") {
  setAdminPassword(email, password, role);
  const totpSecret = scratchTotpSecret();
  enrollTotpScratchAdmin(email, totpSecret);
  return totpSecret;
}

async function clickLogin(page) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url().includes("/api/admin-auth/login") &&
        candidate.request().method() === "POST",
      { timeout: 30000 },
    ),
    page.getByRole("button", { name: "Sign in" }).click(),
  ]);

  return response;
}

async function fillLogin(page, email, password) {
  await page
    .getByRole("button", { name: "Sign in" })
    .click({ trial: true, timeout: 20000 });
  await page.getByLabel("Email address", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
}

async function waitLoginError(page) {
  const alert = page
    .getByRole("alert")
    .filter({ hasText: LOGIN_ERROR });
  await alert.waitFor({ timeout: 20000 });
  return (await alert.innerText()).trim();
}

async function clickVerify(page) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (candidate) =>
        candidate.url().includes("/api/admin-auth/totp/verify") &&
        candidate.request().method() === "POST",
      { timeout: 30000 },
    ),
    page.getByRole("button", { name: "Verify", exact: true }).click(),
  ]);

  return response;
}

async function loginSuccess(page, email, password, totpSecret) {
  await page.goto(`${BASE_URL}/admin/login`, {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });
  await fillLogin(page, email, password);
  const response = await clickLogin(page);

  assert.equal(response.status(), 200);
  await page.waitForURL((url) => url.pathname === "/admin/login/verify", {
    timeout: 30000,
  });
  await page
    .getByLabel("Enter the 6-digit code from your authenticator app", {
      exact: true,
    })
    .fill(await nextTotpCode(email, totpSecret));
  const verifyResponse = await clickVerify(page);

  assert.equal(verifyResponse.status(), 200);
  await page.waitForURL((url) => url.pathname === "/admin", {
    timeout: 30000,
  });
  await page.getByRole("button", { name: "Logout" }).waitFor({
    timeout: 20000,
  });
}

async function run() {
  const browser = await chromium.launch();

  try {
    const suffix = Date.now().toString(36);

    // Login success, generic failures, logout and Back.
    const loginEmail = uniqueEmail(`pw-login-${suffix}`);
    const loginPassword = randomPassword();
    const loginTotpSecret = setupScratchAdmin(loginEmail, loginPassword);

    const loginContext = await browser.newContext();
    const loginPage = await loginContext.newPage();

    await loginPage.goto(`${BASE_URL}/admin/login`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    assert.equal(await loginPage.title(), "Admin sign in");
    await loginPage
      .locator('img[alt="K&M Furniture Gallery"]')
      .first()
      .waitFor({ timeout: 20000 });

    await fillLogin(loginPage, loginEmail, "not-the-right-password");
    let response = await clickLogin(loginPage);
    assert.equal(response.status(), 401);
    const wrongMessage = await waitLoginError(loginPage);
    assert.equal(wrongMessage, LOGIN_ERROR);

    await fillLogin(
      loginPage,
      uniqueEmail(`pw-unknown-${suffix}`),
      "not-the-right-password",
    );
    response = await clickLogin(loginPage);
    assert.equal(response.status(), 401);
    const unknownMessage = await waitLoginError(loginPage);
    assert.equal(unknownMessage, wrongMessage);

    let cookies = await loginContext.cookies(BASE_URL);
    assert.equal(
      cookies.some((cookie) => cookie.name === "zf_admin_session"),
      false,
    );
    assert.equal(
      cookies.some(
        (cookie) => cookie.name === "zf_admin_login_challenge",
      ),
      false,
    );
    console.log("PASS: wrong password and unknown email return the same generic message.");

    await fillLogin(loginPage, loginEmail, loginPassword);
    response = await clickLogin(loginPage);
    assert.equal(response.status(), 200);
    await loginPage.waitForURL(
      (url) => url.pathname === "/admin/login/verify",
      { timeout: 30000 },
    );
    await loginPage
      .getByLabel("Enter the 6-digit code from your authenticator app", {
        exact: true,
      })
      .fill(await nextTotpCode(loginEmail, loginTotpSecret));
    response = await clickVerify(loginPage);
    assert.equal(response.status(), 200);
    await loginPage.waitForURL((url) => url.pathname === "/admin", {
      timeout: 30000,
    });
    await loginPage
      .getByRole("button", { name: "Logout" })
      .waitFor({ timeout: 20000 });
    await loginPage
      .getByText(loginEmail, { exact: false })
      .first()
      .waitFor({ timeout: 20000 });
    cookies = await loginContext.cookies(BASE_URL);
    const sessionCookie = cookies.find(
      (cookie) => cookie.name === "zf_admin_session",
    );
    assert.ok(sessionCookie);
    assert.equal(sessionCookie.httpOnly, true);
    assert.equal(adminState(loginEmail).sessionCount, 1);
    console.log("PASS: password login succeeds and creates an HttpOnly session.");

    await loginPage.goto(`${BASE_URL}/admin/products`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    await loginPage
      .getByRole("button", { name: "Logout" })
      .waitFor({ timeout: 20000 });
    await loginPage
      .getByRole("button", { name: "Logout" })
      .click({ timeout: 20000 });
    await loginPage.waitForURL(/\/admin\/login(?:\?.*)?$/, {
      timeout: 20000,
    });
    assert.equal(await loginPage.title(), "Admin sign in");
    await loginPage
      .getByLabel("Email address", { exact: true })
      .waitFor({ timeout: 20000 });
    await loginPage
      .getByLabel("Password", { exact: true })
      .waitFor({ timeout: 20000 });
    const afterLogoutText = await loginPage.locator("body").innerText();
    assert.equal(
      /Code sent|Verifying|Send code|Six-digit/i.test(afterLogoutText),
      false,
    );
    cookies = await loginContext.cookies(BASE_URL);
    assert.equal(
      cookies.some((cookie) => cookie.name === "zf_admin_session"),
      false,
    );
    assert.equal(adminState(loginEmail).sessionCount, 0);

    await loginPage
      .goBack({ waitUntil: "domcontentloaded" })
      .catch(() => undefined);
    await loginPage.waitForURL(/\/admin\/login(?:\?.*)?$/, {
      timeout: 20000,
    });
    assert.equal(new URL(loginPage.url()).pathname, "/admin/login");
    assert.equal(
      await loginPage.getByRole("button", { name: "Logout" }).count(),
      0,
    );
    assert.equal(await loginPage.title(), "Admin sign in");
    await loginContext.close();
    console.log("PASS: logout lands on a clean login page and Back cannot reopen admin.");

    // Five failures lock the account for 15 minutes.
    const lockEmail = uniqueEmail(`pw-lock-${suffix}`);
    const lockPassword = randomPassword();
    setAdminPassword(lockEmail, lockPassword);
    const lockContext = await browser.newContext();
    const lockPage = await lockContext.newPage();
    await lockPage.goto(`${BASE_URL}/admin/login`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await fillLogin(lockPage, lockEmail, "not-the-right-password");
      response = await clickLogin(lockPage);
      assert.equal(response.status(), 401);
      assert.equal(await waitLoginError(lockPage), LOGIN_ERROR);
    }

    let lockState = adminState(lockEmail);
    assert.equal(lockState.failedLoginCount, 5);
    assert.equal(lockState.locked, true);

    await fillLogin(lockPage, lockEmail, lockPassword);
    response = await clickLogin(lockPage);
    assert.equal(response.status(), 401);
    assert.equal(await waitLoginError(lockPage), LOGIN_ERROR);
    assert.equal(new URL(lockPage.url()).pathname, "/admin/login");
    lockState = adminState(lockEmail);
    assert.equal(lockState.locked, true);
    await lockContext.close();
    console.log("PASS: five failed logins lock the account and the lock stays generic.");

    // Forgot password for known and unknown emails.
    const forgotContext = await browser.newContext();
    const forgotPage = await forgotContext.newPage();
    await forgotPage.goto(`${BASE_URL}/admin/forgot-password`, {
      waitUntil: "domcontentloaded",
      timeout: 45000,
    });
    assert.equal(await forgotPage.title(), "Forgot password");
    await forgotPage
      .getByLabel("Email address", { exact: true })
      .waitFor({ timeout: 20000 });

    async function requestForgot(email) {
      const startedAt = Date.now();
      const response = await forgotContext.request.post(
        `${BASE_URL}/api/admin-auth/forgot-password`,
        {
          headers: { origin: BASE_URL },
          data: { email },
          failOnStatusCode: false,
        },
      );
      const elapsedMs = Date.now() - startedAt;
      const body = await response.json().catch(() => null);

      return { status: response.status(), body, elapsedMs };
    }

    const unknownForgot = await requestForgot(
      uniqueEmail(`pw-unknown-forgot-${suffix}`),
    );
    const knownForgot = await requestForgot(loginEmail);

    assert.equal(unknownForgot.status, 200);
    assert.equal(knownForgot.status, 200);
    assert.deepEqual(unknownForgot.body, knownForgot.body);
    assert.deepEqual(unknownForgot.body, { message: FORGOT_MESSAGE });
    assert.ok(
      Math.abs(knownForgot.elapsedMs - unknownForgot.elapsedMs) < 1000,
      `forgot response timing differs: known ${knownForgot.elapsedMs}ms, unknown ${unknownForgot.elapsedMs}ms`,
    );
    assert.equal(adminState(loginEmail).unusedResetTokenCount, 1);
    await forgotContext.close();
    console.log("PASS: forgot-password answers known and unknown emails identically.");

    // Reset with a valid token, session deletion, reuse and expiry rejection.
    const resetEmail = uniqueEmail(`pw-reset-${suffix}`);
    const resetOldPassword = randomPassword();
    const resetNewPassword = randomPassword();
    const resetTotpSecret = setupScratchAdmin(
      resetEmail,
      resetOldPassword,
    );

    const sessionOneContext = await browser.newContext();
    const sessionOnePage = await sessionOneContext.newPage();
    await loginSuccess(
      sessionOnePage,
      resetEmail,
      resetOldPassword,
      resetTotpSecret,
    );

    const sessionTwoContext = await browser.newContext();
    const sessionTwoPage = await sessionTwoContext.newPage();
    await loginSuccess(
      sessionTwoPage,
      resetEmail,
      resetOldPassword,
      resetTotpSecret,
    );
    assert.equal(adminState(resetEmail).sessionCount, 2);
    await sessionOneContext.close();
    await sessionTwoContext.close();

    const validToken = randomToken();
    createToken(resetEmail, validToken, { purpose: "reset" });

    const resetContext = await browser.newContext();
    const resetPage = await resetContext.newPage();
    await resetPage.goto(
      `${BASE_URL}/admin/reset-password?token=${encodeURIComponent(validToken)}`,
      { waitUntil: "domcontentloaded", timeout: 45000 },
    );
    await resetPage
      .getByLabel("New password", { exact: true })
      .waitFor({ timeout: 20000 });
    await resetPage
      .getByRole("button", { name: "Update password" })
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
      resetPage.getByRole("button", { name: "Update password" }).click(),
    ]);
    assert.equal(resetResponse.status(), 200);
    await resetPage.waitForURL(/\/admin\/login\?.*reason=updated/, {
      timeout: 30000,
    });
    assert.equal(await resetPage.title(), "Admin sign in");
    await resetPage
      .getByText("Password updated", { exact: false })
      .first()
      .waitFor({ timeout: 20000 });

    const afterReset = adminState(resetEmail);
    assert.equal(afterReset.sessionCount, 0);
    assert.equal(afterReset.failedLoginCount, 0);
    assert.equal(afterReset.locked, false);
    assert.equal(afterReset.hasPasswordHash, true);
    assert.ok(afterReset.passwordSetAt);
    assert.equal(tokenState(validToken).used, true);
    console.log("PASS: reset updates the password, marks the token used and deletes all sessions.");

    const reusedContext = await browser.newContext();
    const reusedPage = await reusedContext.newPage();
    await reusedPage.goto(
      `${BASE_URL}/admin/reset-password?token=${encodeURIComponent(validToken)}`,
      { waitUntil: "domcontentloaded", timeout: 45000 },
    );
    await reusedPage
      .getByRole("alert")
      .filter({ hasText: INVALID_RESET_MESSAGE })
      .waitFor({ timeout: 20000 });
    assert.equal(
      await reusedPage.getByLabel("New password", { exact: true }).count(),
      0,
    );
    await reusedPage
      .getByRole("link", { name: "Request a new reset link" })
      .waitFor({ timeout: 20000 });

    const reusedResponse = await reusedContext.request.post(
      `${BASE_URL}/api/admin-auth/reset-password`,
      {
        headers: { origin: BASE_URL },
        data: { token: validToken, password: resetNewPassword },
        failOnStatusCode: false,
      },
    );
    assert.equal(reusedResponse.status(), 400);
    const reusedBody = await reusedResponse.json();
    assert.equal(reusedBody.code, "invalid_token");
    assert.equal(reusedBody.error, INVALID_RESET_MESSAGE);
    await reusedContext.close();
    console.log("PASS: a reused reset token is rejected.");

    const expiredToken = randomToken();
    createToken(resetEmail, expiredToken, {
      purpose: "reset",
      expiresInMs: -60_000,
    });
    const expiredContext = await browser.newContext();
    const expiredPage = await expiredContext.newPage();
    await expiredPage.goto(
      `${BASE_URL}/admin/reset-password?token=${encodeURIComponent(expiredToken)}`,
      { waitUntil: "domcontentloaded", timeout: 45000 },
    );
    await expiredPage
      .getByRole("alert")
      .filter({ hasText: INVALID_RESET_MESSAGE })
      .waitFor({ timeout: 20000 });
    assert.equal(
      await expiredPage.getByLabel("New password", { exact: true }).count(),
      0,
    );
    const expiredResponse = await expiredContext.request.post(
      `${BASE_URL}/api/admin-auth/reset-password`,
      {
        headers: { origin: BASE_URL },
        data: { token: expiredToken, password: resetNewPassword },
        failOnStatusCode: false,
      },
    );
    assert.equal(expiredResponse.status(), 400);
    const expiredBody = await expiredResponse.json();
    assert.equal(expiredBody.code, "invalid_token");
    assert.equal(expiredBody.error, INVALID_RESET_MESSAGE);
    assert.equal(tokenState(expiredToken).expired, true);
    await expiredContext.close();
    console.log("PASS: an expired reset token is rejected with the neutral message.");

    const newLoginContext = await browser.newContext();
    const newLoginPage = await newLoginContext.newPage();
    await loginSuccess(
      newLoginPage,
      resetEmail,
      resetNewPassword,
      resetTotpSecret,
    );
    await newLoginContext.close();
    console.log(
      "PASS: the new password still asks for the authenticator and can log in.",
    );

    // No page-level horizontal scroll at 360, 390 and 1280.
    const overflowToken = randomToken();
    createToken(resetEmail, overflowToken, { purpose: "reset" });
    const overflowContext = await browser.newContext();
    const overflowPage = await overflowContext.newPage();
    const overflowPaths = [
      { label: "login", path: "/admin/login" },
      { label: "forgot-password", path: "/admin/forgot-password" },
      {
        label: "reset-password",
        path: `/admin/reset-password?token=${encodeURIComponent(overflowToken)}`,
      },
    ];

    for (const width of [360, 390, 1280]) {
      await overflowPage.setViewportSize({ width, height: 900 });

      for (const entry of overflowPaths) {
        await overflowPage.goto(`${BASE_URL}${entry.path}`, {
          waitUntil: "domcontentloaded",
          timeout: 45000,
        });
        await overflowPage.locator("main").first().waitFor({
          timeout: 20000,
        });
        await overflowPage.waitForTimeout(150);
        const overflow = await overflowPage.evaluate(
          () =>
            document.documentElement.scrollWidth >
            window.innerWidth + 1,
        );
        assert.equal(
          overflow,
          false,
          `${entry.label} has horizontal overflow at ${width}px`,
        );
      }
    }
    await overflowContext.close();
    console.log("PASS: login, forgot-password and reset-password have no horizontal scroll at 360, 390 and 1280.");
    console.log("PASS: admin password auth Playwright checks.");
  } finally {
    await browser.close();
  }
}

run().catch((error) => {
  console.error("FAIL: admin password auth Playwright checks.");
  console.error(
    sanitize(error instanceof Error ? error.message : error),
  );
  process.exitCode = 1;
});
