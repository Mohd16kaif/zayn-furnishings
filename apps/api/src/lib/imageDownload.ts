import {
  promises as dns,
  type LookupAddress,
  type LookupOptions,
} from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";

export const DEFAULT_TIMEOUT_MS = 20_000;
export const DEFAULT_MAX_BYTES = 40 * 1024 * 1024;
export const DEFAULT_LARGE_FILE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_RETRY_DELAY_MS = 500;
export const DEFAULT_REQUEST_DELAY_MS = 200;
export const MAX_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type ImageDownloadOptions = {
  allowHosts: ReadonlySet<string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxAttempts?: number;
  retryDelayMs?: number;
  delayMs?: number;
  allowHttpForTests?: boolean;
  allowPrivateAddressesForTests?: boolean;
};

export class ImageDownloadError extends Error {
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(
    message: string,
    options: { retryable: boolean; status?: number | null },
  ) {
    super(message);
    this.name = "ImageDownloadError";
    this.retryable = options.retryable;
    this.status = options.status ?? null;
  }
}

export function normalizeHost(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\[/, "")
    .replace(/\]$/, "")
    .replace(/\.$/, "");
}

export function hostOfUrl(raw: string): string | null {
  try {
    return normalizeHost(new URL(raw).hostname);
  } catch {
    return null;
  }
}

function isBlockedIpv4(bytes: number[]): boolean {
  const [a, b, c] = bytes;

  if (a === 0 || a === 10 || a === 127) {
    return true;
  }

  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }

  if (a === 169 && b === 254) {
    return true;
  }

  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }

  if (a === 192 && b === 0 && c === 0) {
    return true;
  }

  if (a === 192 && b === 0 && c === 2) {
    return true;
  }

  if (a === 192 && b === 168) {
    return true;
  }

  if (a === 198 && (b === 18 || b === 19)) {
    return true;
  }

  if (a === 198 && b === 51 && c === 100) {
    return true;
  }

  if (a === 203 && b === 0 && c === 113) {
    return true;
  }

  if (a >= 224) {
    return true;
  }

  return false;
}

function parseIpv6Bytes(value: string): number[] | null {
  let address = value.toLowerCase();
  const zoneIndex = address.indexOf("%");

  if (zoneIndex !== -1) {
    address = address.slice(0, zoneIndex);
  }

  if (!address.includes(":")) {
    return null;
  }

  const halves = address.split("::");

  if (halves.length > 2) {
    return null;
  }

  function parseGroups(input: string): number[] | null {
    const groups: number[] = [];

    if (input === "") {
      return groups;
    }

    const items = input.split(":");

    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];

      if (item === "") {
        return null;
      }

      if (item.includes(".")) {
        if (index !== items.length - 1) {
          return null;
        }

        const parts = item.split(".").map(Number);

        if (
          parts.length !== 4 ||
          parts.some(
            (part) =>
              !Number.isInteger(part) || part < 0 || part > 255,
          )
        ) {
          return null;
        }

        groups.push(
          (parts[0] << 8) | parts[1],
          (parts[2] << 8) | parts[3],
        );
        continue;
      }

      if (!/^[0-9a-f]{1,4}$/.test(item)) {
        return null;
      }

      groups.push(Number.parseInt(item, 16));
    }

    return groups;
  }

  const left = parseGroups(halves[0] ?? "");
  const right = halves.length === 2 ? parseGroups(halves[1] ?? "") : [];

  if (!left || !right) {
    return null;
  }

  const zeroCount = 8 - left.length - right.length;

  if (halves.length === 2 ? zeroCount < 1 : zeroCount !== 0) {
    return null;
  }

  const groups =
    halves.length === 2
      ? [...left, ...new Array<number>(zeroCount).fill(0), ...right]
      : left;

  if (groups.length !== 8) {
    return null;
  }

  const bytes: number[] = [];

  for (const group of groups) {
    bytes.push((group >> 8) & 0xff, group & 0xff);
  }

  return bytes;
}

function isBlockedIpv6(bytes: number[]): boolean {
  const allZero = bytes.every((byte) => byte === 0);

  if (allZero) {
    return true;
  }

  const loopback =
    bytes.slice(0, 15).every((byte) => byte === 0) && bytes[15] === 1;

  if (loopback) {
    return true;
  }

  if ((bytes[0] & 0xfe) === 0xfc) {
    return true;
  }

  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) {
    return true;
  }

  if (bytes[0] === 0xff) {
    return true;
  }

  if (
    bytes[0] === 0x20 &&
    bytes[1] === 0x01 &&
    bytes[2] === 0x0d &&
    bytes[3] === 0xb8
  ) {
    return true;
  }

  if (
    bytes[0] === 0x00 &&
    bytes[1] === 0x64 &&
    bytes[2] === 0xff &&
    bytes[3] === 0x9b
  ) {
    return true;
  }

  const ipv4Mapped =
    bytes[10] === 0xff &&
    bytes[11] === 0xff;

  const ipv4Compatible = bytes
    .slice(0, 12)
    .every((byte) => byte === 0);

  if (ipv4Mapped || ipv4Compatible) {
    return isBlockedIpv4(bytes.slice(12));
  }

  return false;
}

export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);

  if (family === 4) {
    return isBlockedIpv4(address.split(".").map(Number));
  }

  if (family === 6) {
    const bytes = parseIpv6Bytes(address);

    return bytes ? isBlockedIpv6(bytes) : true;
  }

  return true;
}

export function safeUrlLabel(raw: string): string {
  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    return "invalid-url";
  }

  const host = normalizeHost(parsed.hostname) || "unknown-host";
  const tail = raw.length > 8 ? raw.slice(-8) : raw;

  return `${host}...${tail}`;
}

export function validateImageUrl(
  raw: string,
  options: Pick<
    ImageDownloadOptions,
    "allowHosts" | "allowHttpForTests" | "allowPrivateAddressesForTests"
  >,
): URL {
  let parsed: URL;

  try {
    parsed = new URL(raw);
  } catch {
    throw new ImageDownloadError("invalid URL", { retryable: false });
  }

  if (parsed.username || parsed.password) {
    throw new ImageDownloadError("URL credentials are not allowed", {
      retryable: false,
    });
  }

  const allowedProtocols = options.allowHttpForTests
    ? ["https:", "http:"]
    : ["https:"];

  if (!allowedProtocols.includes(parsed.protocol)) {
    throw new ImageDownloadError("URL must use https", {
      retryable: false,
    });
  }

  const host = normalizeHost(parsed.hostname);

  if (!host) {
    throw new ImageDownloadError("URL has no host", {
      retryable: false,
    });
  }

  if (!options.allowHosts.has(host)) {
    throw new ImageDownloadError(`host not allowed: ${host}`, {
      retryable: false,
    });
  }

  if (
    options.allowPrivateAddressesForTests !== true &&
    isIP(host) !== 0 &&
    isBlockedAddress(host)
  ) {
    throw new ImageDownloadError(
      "blocked private, loopback or link-local address",
      { retryable: false },
    );
  }

  return parsed;
}

type RequestResult = {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
};

type ResolvedOptions = {
  allowHosts: ReadonlySet<string>;
  timeoutMs: number;
  maxBytes: number;
  maxAttempts: number;
  retryDelayMs: number;
  delayMs: number;
  allowHttpForTests: boolean;
  allowPrivateAddressesForTests: boolean;
};

function resolveOptions(
  options: ImageDownloadOptions,
): ResolvedOptions {
  return {
    allowHosts: options.allowHosts,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxBytes: options.maxBytes ?? DEFAULT_MAX_BYTES,
    maxAttempts: Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
    retryDelayMs: Math.max(0, options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS),
    delayMs: Math.max(0, options.delayMs ?? DEFAULT_REQUEST_DELAY_MS),
    allowHttpForTests: options.allowHttpForTests === true,
    allowPrivateAddressesForTests:
      options.allowPrivateAddressesForTests === true,
  };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function createSafeLookup(
  allowPrivateAddresses: boolean,
): LookupFunction {
  return ((
    hostname: string,
    lookupOptions: LookupOptions,
    callback: (
      error: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void,
  ): void => {
    dns
      .lookup(hostname, { all: true, verbatim: true })
      .then((addresses) => {
        if (addresses.length === 0) {
          callback(
            new ImageDownloadError("host did not resolve", {
              retryable: true,
            }),
            "",
          );
          return;
        }

        if (!allowPrivateAddresses) {
          for (const entry of addresses) {
            if (isBlockedAddress(entry.address)) {
              callback(
                new ImageDownloadError(
                  "blocked private, loopback or link-local address",
                  { retryable: false },
                ),
                "",
              );
              return;
            }
          }
        }

        if (lookupOptions.all) {
          callback(null, addresses);
          return;
        }

        callback(null, addresses[0].address, addresses[0].family);
      })
      .catch((error: NodeJS.ErrnoException) => {
        callback(
          new ImageDownloadError(
            `network error resolving host: ${error.code ?? error.message}`,
            { retryable: true },
          ),
          "",
        );
      });
  }) as unknown as LookupFunction;
}

function requestOnce(
  url: URL,
  options: ResolvedOptions,
  deadline: number,
): Promise<RequestResult> {
  const remaining = deadline - Date.now();

  if (remaining <= 0) {
    return Promise.reject(
      new ImageDownloadError("download timed out", {
        retryable: true,
      }),
    );
  }

  return new Promise<RequestResult>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;

    const fail = (error: ImageDownloadError): void => {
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

    const requestOptions: https.RequestOptions = {
      method: "GET",
      headers: {
        accept: "image/*",
        "user-agent": "zayn-image-downloader/1.0",
      },
      lookup: createSafeLookup(
        options.allowPrivateAddressesForTests,
      ) as LookupFunction,
      timeout: remaining,
    };

    const request =
      url.protocol === "https:"
        ? https.request(url, requestOptions)
        : http.request(url, requestOptions);

    timer = setTimeout(() => {
      fail(
        new ImageDownloadError("download timed out", {
          retryable: true,
        }),
      );
    }, remaining);

    request.on("timeout", () => {
      fail(
        new ImageDownloadError("download timed out", {
          retryable: true,
        }),
      );
    });

    request.on("error", (error) => {
      if (error instanceof ImageDownloadError) {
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
        new ImageDownloadError(`network error: ${code}`, {
          retryable: true,
        }),
      );
    });

    request.on("response", (response) => {
      const status = response.statusCode ?? 0;
      const headers = response.headers;

      if (status < 200 || status >= 300) {
        response.resume();
        settled = true;

        if (timer) {
          clearTimeout(timer);
        }

        resolve({ status, headers, body: Buffer.alloc(0) });
        return;
      }

      const contentType = String(headers["content-type"] ?? "")
        .split(";")[0]
        .trim()
        .toLowerCase();

      if (!contentType.startsWith("image/")) {
        response.resume();
        fail(
          new ImageDownloadError(
            `content-type is ${contentType || "missing"}, expected image/*`,
            { retryable: false, status },
          ),
        );
        return;
      }

      const declaredLength = Number(headers["content-length"]);

      if (
        Number.isFinite(declaredLength) &&
        declaredLength > options.maxBytes
      ) {
        response.resume();
        fail(
          new ImageDownloadError(
            `file is larger than ${options.maxBytes} bytes`,
            { retryable: false, status },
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
            new ImageDownloadError(
              `file is larger than ${options.maxBytes} bytes`,
              { retryable: false, status },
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
          headers,
          body: Buffer.concat(chunks),
        });
      });

      response.on("error", (error: NodeJS.ErrnoException) => {
        fail(
          new ImageDownloadError(
            `network error: ${error.code ?? error.message}`,
            { retryable: true },
          ),
        );
      });
    });

    request.end();
  });
}

async function downloadAttempt(
  raw: string,
  options: ResolvedOptions,
): Promise<Buffer> {
  const deadline = Date.now() + options.timeoutMs;
  let current = validateImageUrl(raw, options);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await requestOnce(current, options, deadline);

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = Array.isArray(response.headers.location)
        ? response.headers.location[0]
        : response.headers.location;

      if (!location) {
        throw new ImageDownloadError(
          `HTTP ${response.status} without Location`,
          { retryable: false, status: response.status },
        );
      }

      if (hop === MAX_REDIRECTS) {
        throw new ImageDownloadError("too many redirects", {
          retryable: false,
          status: response.status,
        });
      }

      current = validateImageUrl(
        new URL(location, current).toString(),
        options,
      );
      continue;
    }

    if (response.status === 429 || response.status >= 500) {
      throw new ImageDownloadError(`HTTP ${response.status}`, {
        retryable: true,
        status: response.status,
      });
    }

    if (response.status >= 400) {
      throw new ImageDownloadError(`HTTP ${response.status}`, {
        retryable: false,
        status: response.status,
      });
    }

    if (response.status < 200 || response.status >= 300) {
      throw new ImageDownloadError(
        `unexpected HTTP ${response.status}`,
        { retryable: false, status: response.status },
      );
    }

    return response.body;
  }

  throw new ImageDownloadError("too many redirects", {
    retryable: false,
  });
}

function toDownloadError(error: unknown): ImageDownloadError {
  if (error instanceof ImageDownloadError) {
    return error;
  }

  if (error instanceof Error) {
    return new ImageDownloadError(
      `network error: ${error.message}`,
      { retryable: true },
    );
  }

  return new ImageDownloadError("network error", { retryable: true });
}

export async function downloadImage(
  raw: string,
  rawOptions: ImageDownloadOptions,
): Promise<Buffer> {
  const options = resolveOptions(rawOptions);
  let lastError: ImageDownloadError | null = null;

  for (
    let attempt = 1;
    attempt <= options.maxAttempts;
    attempt += 1
  ) {
    try {
      const body = await downloadAttempt(raw, options);
      await sleep(options.delayMs);

      return body;
    } catch (error) {
      const downloadError = toDownloadError(error);
      lastError = downloadError;

      if (
        !downloadError.retryable ||
        attempt === options.maxAttempts
      ) {
        await sleep(options.delayMs);
        throw downloadError;
      }

      await sleep(options.retryDelayMs * 2 ** (attempt - 1));
    }
  }

  throw lastError ??
    new ImageDownloadError("download failed", { retryable: false });
}
