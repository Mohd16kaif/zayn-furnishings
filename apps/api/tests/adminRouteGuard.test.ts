import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC_ROOT = path.resolve(__dirname, "..", "src");
const ROUTES_ROOT = path.join(SRC_ROOT, "routes");

const ANONYMOUS_ADMIN_AUTH_ROUTES = new Set([
  "POST /auth/login",
  "POST /auth/forgot-password",
  "POST /auth/reset-password/validate",
  "POST /auth/reset-password",
  "POST /auth/logout",
  "GET /auth/totp/context",
  "GET /auth/totp/enroll/start",
  "POST /auth/totp/verify",
  "POST /auth/totp/recovery",
  "POST /auth/totp/enroll/confirm",
  "POST /auth/totp/enroll/complete",
  "ALL /auth/otp/request",
]);

const CHALLENGE_AUTH_ROUTES = new Set([
  "GET /auth/totp/context",
  "GET /auth/totp/enroll/start",
  "POST /auth/totp/verify",
  "POST /auth/totp/recovery",
  "POST /auth/totp/enroll/confirm",
  "POST /auth/totp/enroll/complete",
]);

function listTsFiles(directory: string): string[] {
  const files: string[] = [];

  for (const entry of readdirSync(directory)) {
    const fullPath = path.join(directory, entry);

    if (statSync(fullPath).isDirectory()) {
      files.push(...listTsFiles(fullPath));
    } else if (entry.endsWith(".ts")) {
      files.push(fullPath);
    }
  }

  return files;
}

function unguardedRoutes(source: string): string[] {
  const routerNames = Array.from(
    source.matchAll(/export const (\w+Router)\s*=\s*Router\(\)/g),
    (match) => match[1],
  );
  const unguarded: string[] = [];

  for (const routerName of routerNames) {
    const hasGlobalGuard = new RegExp(
      `\\b${routerName}\\.use\\(\\s*requireAdmin\\s*\\)`,
    ).test(source);

    if (hasGlobalGuard) {
      continue;
    }

    const routePattern = new RegExp(
      `${routerName}\\.(get|post|patch|put|delete|all)\\(\\s*["'\`]([^"'\`]+)["'\`]`,
      "g",
    );
    const starts = Array.from(source.matchAll(routePattern));

    for (let index = 0; index < starts.length; index += 1) {
      const match = starts[index];
      const startIndex = match.index ?? 0;
      const endIndex =
        starts[index + 1]?.index ?? source.length;
      const segment = source.slice(startIndex, endIndex);
      const method = match[1].toUpperCase();
      const routePath = match[2];
      const routeKey = `${method} ${routePath}`;

      if (
        routerName === "adminAuthRouter" &&
        ANONYMOUS_ADMIN_AUTH_ROUTES.has(routeKey)
      ) {
        continue;
      }

      if (!/\brequireAdmin\b/.test(segment)) {
        unguarded.push(routeKey);
      }
    }
  }

  return unguarded;
}

describe("every admin API route has an auth guard", () => {
  it("detects an unguarded route in a synthetic router", () => {
    const source = `
      export const adminExampleRouter = Router();
      adminExampleRouter.get("/example", async (_req, res) => {});
    `;

    expect(unguardedRoutes(source)).toEqual(["GET /example"]);
  });

  it("guards every admin router route except the allowlisted auth endpoints", () => {
    const failures: string[] = [];
    const adminRouteFiles = readdirSync(ROUTES_ROOT)
      .filter((name) => name.startsWith("admin") && name.endsWith(".ts"))
      .sort();

    expect(adminRouteFiles.length).toBeGreaterThan(0);

    for (const fileName of adminRouteFiles) {
      const fullPath = path.join(ROUTES_ROOT, fileName);
      const source = readFileSync(fullPath, "utf8");
      const routers = Array.from(
        source.matchAll(/export const (\w+Router)\s*=\s*Router\(\)/g),
      );

      if (routers.length === 0) {
        failures.push(`${fileName}: no admin Router export found`);
        continue;
      }

      for (const route of unguardedRoutes(source)) {
        failures.push(`${fileName}: ${route}`);
      }
    }

    expect(failures).toEqual([]);
  });

  it("protects every TOTP second-step route with the storefront key and challenge token", () => {
    const source = readFileSync(
      path.join(ROUTES_ROOT, "adminAuth.ts"),
      "utf8",
    );
    const routePattern =
      /adminAuthRouter\.(get|post)\(\s*["'`]([^"'`]+)["'`]/g;
    const matches = Array.from(source.matchAll(routePattern));
    const found = new Set<string>();

    for (let index = 0; index < matches.length; index += 1) {
      const match = matches[index];
      const startIndex = match.index ?? 0;
      const endIndex = matches[index + 1]?.index ?? source.length;
      const segment = source.slice(startIndex, endIndex);
      const key = `${match[1].toUpperCase()} ${match[2]}`;

      if (!CHALLENGE_AUTH_ROUTES.has(key)) {
        continue;
      }

      found.add(key);
      expect(segment).toContain("requireStorefrontKey");
      expect(segment).toContain("adminTotpIpRateLimiter");
      expect(segment).toContain("challengeTokenFromRequest");
      expect(segment).not.toMatch(/\brequireAdmin\b/);
    }

    expect(found).toEqual(CHALLENGE_AUTH_ROUTES);
  });

  it("does not mount anonymous admin auth routes outside the auth router", () => {
    const indexSource = readFileSync(
      path.join(SRC_ROOT, "index.ts"),
      "utf8",
    );

    expect(indexSource).toContain("adminAuthRouter");
    expect(indexSource).not.toContain("adminCodeAuthRouter");
    expect(indexSource).not.toMatch(/app\.use\(\s*["']\/admin["']\s*,\s*\(\s*req/);
  });
});

describe("no API route or helper creates admin_users rows", () => {
  it("only server scripts insert admin_users rows", () => {
    const insertPattern =
      /\.insert\s*\(\s*adminUsers\s*\)|INSERT\s+INTO\s+["']?admin_users/i;
    const scanRoots = [
      path.join(SRC_ROOT, "routes"),
      path.join(SRC_ROOT, "middleware"),
      path.join(SRC_ROOT, "lib"),
    ];
    const offenders: string[] = [];

    for (const root of scanRoots) {
      for (const file of listTsFiles(root)) {
        const source = readFileSync(file, "utf8");

        if (insertPattern.test(source)) {
          offenders.push(path.relative(SRC_ROOT, file));
        }
      }
    }

    expect(offenders).toEqual([]);

    const createOwner = readFileSync(
      path.join(SRC_ROOT, "scripts", "createOwner.ts"),
      "utf8",
    );
    const e2eHelper = readFileSync(
      path.join(SRC_ROOT, "scripts", "e2eAdminHelper.ts"),
      "utf8",
    );

    expect(insertPattern.test(createOwner)).toBe(true);
    expect(insertPattern.test(e2eHelper)).toBe(true);
    expect(createOwner).toContain("createAdminSetPasswordToken");
    expect(createOwner).toContain(
      "This link is secret, send it privately. It can be used once.",
    );
  });
});
