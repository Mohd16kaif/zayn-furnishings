import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import {
  base32Decode,
  base32Encode,
  currentTotpStep,
  generateTotpCodeAtStep,
  generateTotpSecret,
} from "../../apps/api/src/lib/totp.ts";

export const REPO_ROOT = path.resolve(
  fileURLToPath(new URL("../..", import.meta.url)),
);

export function uniqueEmail(label) {
  return `${label}-${randomBytes(4).toString("hex")}@example.com`;
}

export function randomPassword() {
  return randomBytes(24).toString("base64url");
}

export function randomToken() {
  return randomBytes(32).toString("base64url");
}

export function createScratchTotpSecret() {
  return base32Encode(generateTotpSecret());
}

function runPnpmArgs(args, env = {}) {
  const options = {
    cwd: REPO_ROOT,
    env: { ...process.env, ...env },
    encoding: "utf8",
  };
  const attempts = [];

  if (process.env.npm_execpath) {
    attempts.push(() =>
      spawnSync(process.execPath, [process.env.npm_execpath, ...args], options),
    );
  }

  attempts.push(() =>
    process.platform === "win32"
      ? spawnSync(
          process.env.ComSpec ?? "cmd.exe",
          ["/d", "/s", "/c", `pnpm.cmd ${args.join(" ")}`],
          options,
        )
      : spawnSync("pnpm", args, options),
  );

  return { attempts };
}

export function runAdminHelper(command, env = {}) {
  const result = runPnpmArgs(
    ["--filter", "@zayn/api", "admin:e2e-helper", command],
    env,
  );

  for (const attempt of result.attempts) {
    const completed = attempt();

    if (completed.error || completed.status !== 0) {
      continue;
    }

    const line = (completed.stdout ?? "")
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .pop();

    if (!line) {
      return {};
    }

    try {
      return JSON.parse(line);
    } catch {
      return {};
    }
  }

  throw new Error(`admin helper ${command} failed`);
}

export function runApiScript(scriptName, env = {}) {
  const result = runPnpmArgs(["--filter", "@zayn/api", scriptName], env);
  let last = null;

  for (const attempt of result.attempts) {
    const completed = attempt();
    last = completed;

    if (!completed.error && completed.status === 0) {
      return completed;
    }
  }

  throw new Error(
    `${scriptName} failed: ${
      last?.stderr?.trim() || last?.stdout?.trim() || "unknown error"
    }`,
  );
}

export function setAdminPassword(email, password, role = "owner") {
  return runAdminHelper("set-password", {
    E2E_ADMIN_EMAIL: email,
    E2E_ADMIN_PASSWORD: password,
    E2E_ADMIN_ROLE: role,
  });
}

export function createToken(
  email,
  token,
  { purpose = "reset", expiresInMs } = {},
) {
  return runAdminHelper("create-token", {
    E2E_ADMIN_EMAIL: email,
    E2E_ADMIN_TOKEN: token,
    E2E_TOKEN_PURPOSE: purpose,
    ...(expiresInMs === undefined
      ? {}
      : { E2E_TOKEN_EXPIRES_IN_MS: String(expiresInMs) }),
  });
}

export function enrollTotpScratchAdmin(email, secret) {
  return runAdminHelper("enroll-totp", {
    E2E_ADMIN_EMAIL: email,
    E2E_TOTP_SECRET: secret,
  });
}

export function adminState(email) {
  return runAdminHelper("admin-state", { E2E_ADMIN_EMAIL: email });
}

export function tokenState(token) {
  return runAdminHelper("token-state", { E2E_ADMIN_TOKEN: token });
}

export function totpStepAt(timeMs = Date.now()) {
  return currentTotpStep(timeMs);
}

export function totpCodeForStep(secret, step) {
  return generateTotpCodeAtStep(base32Decode(secret), step);
}

export function wrongTotpCode(secret) {
  const step = currentTotpStep(Date.now());
  const valid = new Set(
    [-1, 0, 1].map((offset) =>
      generateTotpCodeAtStep(base32Decode(secret), step + offset),
    ),
  );

  for (const candidate of ["000000", "111111", "222222", "999999"]) {
    if (!valid.has(candidate)) {
      return candidate;
    }
  }

  return "123123";
}

export function createTotpCodeTracker() {
  const lastSteps = new Map();

  return {
    async nextCodeWithStep(secret, key = "default") {
      for (;;) {
        const currentStep = currentTotpStep(Date.now());
        const lastStep = lastSteps.get(key);
        const step =
          lastStep === undefined
            ? currentStep
            : Math.max(currentStep, lastStep + 1);

        if (step <= currentStep + 1) {
          lastSteps.set(key, step);
          return {
            code: generateTotpCodeAtStep(base32Decode(secret), step),
            step,
          };
        }

        const waitMs = Math.max(
          100,
          (step - 1) * 30_000 + 100 - Date.now(),
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    },
    recordStep(key, step) {
      const current = lastSteps.get(key);
      lastSteps.set(key, current === undefined ? step : Math.max(current, step));
    },
    async nextCode(secret, key = "default") {
      return (await this.nextCodeWithStep(secret, key)).code;
    },
  };
}
