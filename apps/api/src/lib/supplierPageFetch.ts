import https from "node:https";
import type { LookupFunction } from "node:net";
import {
  MAX_REDIRECTS,
  createSafeLookup,
} from "./imageDownload";
import {
  resolveSupplierRedirectUrl,
  validateSupplierPageUrl,
  type SupplierPhotoProvider,
} from "./supplierPhotoProviders";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
export const DEFAULT_PAGE_TIMEOUT_MS = 30_000;
export const DEFAULT_PAGE_MAX_BYTES = 5 * 1024 * 1024;

export class SupplierPageFetchError extends Error {
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.name = "SupplierPageFetchError";
    this.status = status;
  }
}

export type SupplierPageFetchResult = {
  finalUrl: string;
  status: number;
  html: string;
};

type PageRequestResult = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
};

type PageRequestOptions = {
  timeoutMs: number;
  maxBytes: number;
  userAgent: string;
};

function requestPageOnce(
  url: URL,
  options: PageRequestOptions,
  deadline: number,
): Promise<PageRequestResult> {
  const remaining = deadline - Date.now();

  if (remaining <= 0) {
    return Promise.reject(
      new SupplierPageFetchError("The page download timed out."),
    );
  }

  return new Promise<PageRequestResult>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;

    const fail = (error: SupplierPageFetchError): void => {
      if (settled) {
        return;
      }

      settled = true;

      if (timer) {
        clearTimeout(timer);
      }

      request.destroy();
      reject(error);
    };

    const request = https.request(url, {
      method: "GET",
      headers: {
        accept: "text/html,application/xhtml+xml",
        "user-agent": options.userAgent,
      },
      lookup: createSafeLookup(false) as LookupFunction,
      timeout: remaining,
    });

    timer = setTimeout(() => {
      fail(new SupplierPageFetchError("The page download timed out."));
    }, remaining);

    request.on("timeout", () => {
      fail(new SupplierPageFetchError("The page download timed out."));
    });

    request.on("error", (error) => {
      if (error instanceof SupplierPageFetchError) {
        fail(error);
        return;
      }

      const code =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof (error as { code?: unknown }).code === "string"
          ? (error as { code: string }).code
          : "unknown";

      fail(
        new SupplierPageFetchError(
          `Could not load the page: network error ${code}.`,
        ),
      );
    });

    request.on("response", (response) => {
      const status = response.statusCode ?? 0;
      const contentType = String(
        response.headers["content-type"] ?? "",
      )
        .split(";")[0]
        .trim()
        .toLowerCase();

      if (REDIRECT_STATUSES.has(status) || status < 200 || status >= 300) {
        response.resume();
        settled = true;

        if (timer) {
          clearTimeout(timer);
        }

        resolve({ status, headers: response.headers, body: Buffer.alloc(0) });
        return;
      }

      if (
        contentType !== "text/html" &&
        contentType !== "application/xhtml+xml"
      ) {
        response.resume();
        fail(
          new SupplierPageFetchError(
            `content-type is ${
              contentType || "missing"
            }, expected text/html`,
            status,
          ),
        );
        return;
      }

      const declaredLength = Number(response.headers["content-length"]);

      if (
        Number.isFinite(declaredLength) &&
        declaredLength > options.maxBytes
      ) {
        response.resume();
        fail(
          new SupplierPageFetchError(
            `The page is larger than ${options.maxBytes} bytes.`,
            status,
          ),
        );
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;

      response.on("data", (chunk: Buffer) => {
        total += chunk.length;

        if (total > options.maxBytes) {
          fail(
            new SupplierPageFetchError(
              `The page is larger than ${options.maxBytes} bytes.`,
              status,
            ),
          );
          return;
        }

        chunks.push(chunk);
      });

      response.on("end", () => {
        if (settled) {
          return;
        }

        settled = true;

        if (timer) {
          clearTimeout(timer);
        }

        resolve({
          status,
          headers: response.headers,
          body: Buffer.concat(chunks),
        });
      });

      response.on("error", () => {
        fail(
          new SupplierPageFetchError(
            "Could not finish loading the page.",
            status,
          ),
        );
      });
    });

    request.end();
  });
}

export async function fetchSupplierPage(
  rawUrl: string,
  options: {
    provider: SupplierPhotoProvider;
    timeoutMs?: number;
    maxBytes?: number;
    userAgent?: string;
  },
): Promise<SupplierPageFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_PAGE_MAX_BYTES;
  const userAgent =
    options.userAgent ?? "supplier-photo-fetch/1.0";
  let current = validateSupplierPageUrl(rawUrl, options.provider);

  if (!current) {
    throw new SupplierPageFetchError(
      "The product page URL is not allowed.",
    );
  }

  const deadline = Date.now() + timeoutMs;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await requestPageOnce(
      current,
      { timeoutMs, maxBytes, userAgent },
      deadline,
    );

    if (REDIRECT_STATUSES.has(response.status)) {
      const rawLocation = response.headers.location;
      const location = Array.isArray(rawLocation)
        ? rawLocation[0]
        : rawLocation;

      if (!location) {
        throw new SupplierPageFetchError(
          `The page returned HTTP ${response.status} without a redirect location.`,
          response.status,
        );
      }

      if (hop === MAX_REDIRECTS) {
        throw new SupplierPageFetchError("Too many redirects.");
      }

      const next = resolveSupplierRedirectUrl(
        location,
        current.href,
        options.provider,
      );

      if (!next) {
        throw new SupplierPageFetchError(
          "The page redirected to a URL that is not allowed.",
          response.status,
        );
      }

      current = next;
      continue;
    }

    if (response.status === 429 || response.status >= 500) {
      throw new SupplierPageFetchError(
        `The page returned HTTP ${response.status}.`,
        response.status,
      );
    }

    if (response.status >= 400) {
      throw new SupplierPageFetchError(
        `The page returned HTTP ${response.status}.`,
        response.status,
      );
    }

    if (response.status < 200 || response.status >= 300) {
      throw new SupplierPageFetchError(
        `The page returned HTTP ${response.status}.`,
        response.status,
      );
    }

    return {
      finalUrl: current.href,
      status: response.status,
      html: response.body.toString("utf8"),
    };
  }

  throw new SupplierPageFetchError("Too many redirects.");
}
