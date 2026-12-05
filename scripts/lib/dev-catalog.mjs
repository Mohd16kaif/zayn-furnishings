import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(
  fileURLToPath(new URL("../..", import.meta.url)),
);

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{40,}$/;

export function mintDevSession() {
  const args = ["--filter", "@zayn/api", "admin:mint-dev-session"];
  const options = {
    cwd: REPO_ROOT,
    env: process.env,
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

  for (const attempt of attempts) {
    const result = attempt();

    if (result.error || result.status !== 0) {
      continue;
    }

    const token = (result.stdout ?? "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => TOKEN_PATTERN.test(line))
      .pop();

    if (token) {
      return token;
    }
  }

  return null;
}

export function adminCookie(token) {
  return `zf_admin_session=${token}`;
}

export async function adminRequest(baseUrl, token, method, requestPath, data) {
  const response = await fetch(`${baseUrl}${requestPath}`, {
    method,
    headers: {
      cookie: adminCookie(token),
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    cache: "no-store",
  });
  const text = await response.text();
  let parsed = null;

  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    throw new Error(
      `${method} ${requestPath} returned ${response.status}${
        text ? `: ${text.slice(0, 200)}` : ""
      }`,
    );
  }

  return parsed;
}

export function uniqueSuffix() {
  return `${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

export async function firstInStockProduct(apiUrl) {
  try {
    const response = await fetch(
      `${apiUrl}/api/public/products?page_size=1&in_stock=true`,
      { cache: "no-store" },
    );

    if (!response.ok) {
      return null;
    }

    const data = await response.json().catch(() => null);

    return data?.items?.[0] ?? null;
  } catch {
    return null;
  }
}

export async function createThrowawayCatalog(
  baseUrl,
  token,
  {
    prefix = "check",
    stockQty = 5,
    salePriceCents = null,
    madeToOrder = false,
  } = {},
) {
  const suffix = uniqueSuffix();
  const category = await adminRequest(
    baseUrl,
    token,
    "POST",
    "/api/admin-proxy/admin/categories",
    {
      name: `${prefix} category ${suffix}`,
      is_active: true,
    },
  );
  let product = null;

  try {
    product = await adminRequest(
      baseUrl,
      token,
      "POST",
      "/api/admin-proxy/admin/products",
      {
        name: `${prefix} product ${suffix}`,
        price_cents: 1000,
        sku: `${prefix.toUpperCase()}-${suffix}`,
        status: "active",
        stock_qty: stockQty,
        made_to_order: madeToOrder,
        category_id: category.id,
        ...(salePriceCents === null
          ? {}
          : { sale_price_cents: salePriceCents }),
      },
    );
  } catch (error) {
    await deleteCategory(baseUrl, token, category.id).catch(() => undefined);
    throw error;
  }

  return {
    category,
    product,
    async cleanup() {
      await deleteProduct(baseUrl, token, product?.id).catch(() => undefined);
      await deleteCategory(baseUrl, token, category?.id).catch(() => undefined);
    },
  };
}

export async function deleteProduct(baseUrl, token, productId) {
  if (!productId) {
    return;
  }

  await adminRequest(
    baseUrl,
    token,
    "DELETE",
    `/api/admin-proxy/admin/products/${productId}`,
  );
}

export async function deleteCategory(baseUrl, token, categoryId) {
  if (!categoryId) {
    return;
  }

  await adminRequest(
    baseUrl,
    token,
    "DELETE",
    `/api/admin-proxy/admin/categories/${categoryId}`,
  );
}

export async function ensureDeliveryZone(
  baseUrl,
  token,
  { zipStart = "20000", zipEnd = "23999", label = "e2e" } = {},
) {
  const zones = await adminRequest(
    baseUrl,
    token,
    "GET",
    "/api/admin-proxy/admin/delivery-zones",
  );
  const target = Number(zipStart);
  const covered = (Array.isArray(zones) ? zones : []).some(
    (zone) =>
      zone.is_active &&
      target >= Number(zone.zip_start) &&
      target <= Number(zone.zip_end),
  );

  if (covered) {
    return { created: false, cleanup: async () => undefined };
  }

  const suffix = uniqueSuffix();
  const zone = await adminRequest(
    baseUrl,
    token,
    "POST",
    "/api/admin-proxy/admin/delivery-zones",
    {
      name: `${label} zone ${suffix}`,
      zip_start: zipStart,
      zip_end: zipEnd,
      fee_cents: 0,
      free_over_cents: null,
      is_active: true,
    },
  );

  return {
    created: true,
    zone,
    async cleanup() {
      await adminRequest(
        baseUrl,
        token,
        "DELETE",
        `/api/admin-proxy/admin/delivery-zones/${zone.id}`,
      ).catch(() => undefined);
    },
  };
}

export async function ensureInStockProduct(baseUrl, apiUrl, token) {
  const existing = await firstInStockProduct(apiUrl);

  if (existing) {
    return {
      product: existing,
      cleanup: async () => undefined,
      created: false,
    };
  }

  const catalog = await createThrowawayCatalog(baseUrl, token, {
    prefix: "catalog",
  });

  return {
    product: catalog.product,
    cleanup: catalog.cleanup,
    created: true,
  };
}
