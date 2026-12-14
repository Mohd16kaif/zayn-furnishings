import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(SCRIPT_DIR, "..");
const APP_ROOT = path.join(WEB_ROOT, "src", "app");
const ADMIN_ROOT = path.join(APP_ROOT, "admin");
const API_ROOT = path.join(APP_ROOT, "api");

const ANONYMOUS_ADMIN_PAGES = new Set([
  "login/page.tsx",
  "login/verify/page.tsx",
  "login/enroll/page.tsx",
  "forgot-password/page.tsx",
  "reset-password/page.tsx",
]);

const ANONYMOUS_ADMIN_API_ROUTES = new Set([
  "admin-auth/login",
  "admin-auth/forgot-password",
  "admin-auth/reset-password",
]);

const CHALLENGE_ADMIN_API_ROUTES = new Set([
  "admin-auth/totp/verify",
  "admin-auth/totp/recovery",
  "admin-auth/totp/enroll/confirm",
  "admin-auth/totp/enroll/complete",
]);

function walk(directory, files = []) {
  for (const entry of readdirSync(directory)) {
    const fullPath = path.join(directory, entry);

    if (statSync(fullPath).isDirectory()) {
      walk(fullPath, files);
    } else {
      files.push(fullPath);
    }
  }

  return files;
}

function normalize(filePath) {
  return filePath.split(path.sep).join("/");
}

const failures = [];

const adminFiles = walk(ADMIN_ROOT);

for (const file of adminFiles) {
  const baseName = path.basename(file);

  if (baseName !== "page.tsx" && baseName !== "route.ts") {
    continue;
  }

  const relative = normalize(path.relative(ADMIN_ROOT, file));

  if (relative.startsWith("(protected)/")) {
    continue;
  }

  if (baseName === "page.tsx" && ANONYMOUS_ADMIN_PAGES.has(relative)) {
    continue;
  }

  failures.push(
    `unguarded admin page or route: /admin/${relative.replace(/\/page\.tsx$|\/route\.ts$/, "")}`,
  );
}

const protectedLayout = readFileSync(
  path.join(ADMIN_ROOT, "(protected)", "layout.tsx"),
  "utf8",
);

if (
  !protectedLayout.includes("getCurrentAdmin") ||
  !protectedLayout.includes("redirect(")
) {
  failures.push("(protected)/layout.tsx does not enforce getCurrentAdmin/redirect");
}

const apiFiles = walk(API_ROOT).filter(
  (file) => path.basename(file) === "route.ts",
);

for (const file of apiFiles) {
  const relativeDir = normalize(
    path.relative(API_ROOT, path.dirname(file)),
  );

  if (
    relativeDir !== "admin" &&
    !relativeDir.startsWith("admin-")
  ) {
    continue;
  }

  if (ANONYMOUS_ADMIN_API_ROUTES.has(relativeDir)) {
    continue;
  }

  if (CHALLENGE_ADMIN_API_ROUTES.has(relativeDir)) {
    const source = readFileSync(file, "utf8");

    if (!source.includes("handleAdminChallengeBffRequest")) {
      failures.push(
        `challenge-guarded admin API route does not use the challenge helper: /api/${relativeDir}`,
      );
    }

    continue;
  }

  const source = readFileSync(file, "utf8");

  if (
    !/getAdminSessionToken|requireAdmin|x-admin-session/.test(source)
  ) {
    failures.push(
      `unguarded admin API route: /api/${relativeDir}`,
    );
  }
}

const challengeHelper = readFileSync(
  path.join(WEB_ROOT, "src", "lib", "adminChallengeBff.ts"),
  "utf8",
);

if (!challengeHelper.includes("getAdminLoginChallengeToken")) {
  failures.push(
    "adminChallengeBff.ts does not require the login challenge cookie",
  );
}

if (/getAdminSessionToken/.test(challengeHelper)) {
  failures.push(
    "adminChallengeBff.ts must not accept the admin session as a challenge",
  );
}

const proxySource = readFileSync(
  path.join(WEB_ROOT, "src", "proxy.ts"),
  "utf8",
);

for (const anonymousPage of [
  "/admin/login/verify",
  "/admin/login/enroll",
]) {
  if (!proxySource.includes(`pathname === "${anonymousPage}"`)) {
    failures.push(
      `proxy.ts does not allow the second-step page ${anonymousPage}`,
    );
  }
}

if (/ADMIN_LOGIN_CHALLENGE|zf_admin_login_challenge/.test(proxySource)) {
  failures.push(
    "proxy.ts must not treat the login challenge cookie as a session",
  );
}

if (failures.length > 0) {
  console.error("Admin guard check failed:");
  for (const failure of failures) {
    console.error(`  ${failure}`);
  }
  process.exit(1);
}

console.log(
  "PASS: admin page and API guard routes are covered (only login, second-step, forgot-password and reset-password pages are anonymous; TOTP routes require a challenge cookie).",
);
