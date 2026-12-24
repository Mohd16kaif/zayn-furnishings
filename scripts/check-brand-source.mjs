import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const SCOPES = [
  "apps/web/src/",
  "apps/api/src/",
  "packages/shared/src/",
];
const PUBLIC_BRAND_NAME = "K&M Furniture Gallery";
const SKIP_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".eot",
  ".pdf",
  ".zip",
  ".mp4",
  ".webm",
  ".mov",
  ".mp3",
  ".wav",
  ".glb",
]);

const ALLOWED_INTERNAL_PATTERNS = [
  /@zayn\//gi,
  /zayn-furnishings(?:-api)?/gi,
  /zayn-development-only-admin-auth-secret-do-not-use/gi,
  /zayn-admin-totp-[a-z0-9-]+/gi,
  /zayn-image-[a-z0-9-]+/gi,
  /zayn_pending_image_download/gi,
  /zayn_fresh_[a-z0-9_]*/gi,
];

function normalize(file) {
  return file.split(path.sep).join("/");
}

function scrubAllowed(text) {
  let result = text
    .replace(
      /(?:[a-z0-9._%+-]+@)?(?:[a-z0-9-]+\.)*kandmfurniture\.com/gi,
      " ",
    )
    .replace(/contact K&M Furniture for instructions\./gi, " ")
    .replace(/Contact K&M Furniture for help submitting a claim/gi, " ");

  for (const pattern of ALLOWED_INTERNAL_PATTERNS) {
    result = result.replace(pattern, " ");
  }

  return result;
}

function findOldBrandMatches(line) {
  const text = scrubAllowed(line);
  const matches = [];

  for (const match of text.matchAll(/kandmfurniture/gi)) {
    matches.push(match);
  }

  for (const match of text.matchAll(/zayn/gi)) {
    matches.push(match);
  }

  for (const match of text.matchAll(/k\s*&\s*m/gi)) {
    const rest = text.slice(match.index);
    const isExactNewBrand =
      match[0] === "K&M" && rest.startsWith(PUBLIC_BRAND_NAME);

    if (!isExactNewBrand) {
      matches.push(match);
    }
  }

  return matches.sort((a, b) => a.index - b.index);
}

let files;
try {
  const output = execFileSync("git", ["ls-files", "-z"], {
    cwd: root,
    maxBuffer: 64 * 1024 * 1024,
  });

  files = output
    .toString("utf8")
    .split("\0")
    .filter(Boolean)
    .map(normalize)
    .filter((file) => SCOPES.some((prefix) => file.startsWith(prefix)))
    .filter(
      (file) => !SKIP_EXTENSIONS.has(path.extname(file).toLowerCase()),
    );
} catch (error) {
  console.error(
    "Brand source check failed: could not list git-tracked files.",
    error instanceof Error ? error.message : error,
  );
  process.exit(1);
}

const issues = [];
let checked = 0;

for (const file of files) {
  const buffer = readFileSync(path.join(root, file));

  if (buffer.subarray(0, 8192).includes(0)) {
    continue;
  }

  checked += 1;
  const lines = buffer.toString("utf8").split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const matches = findOldBrandMatches(line);

    for (const match of matches) {
      issues.push(
        `${file}:${index + 1}: old brand "${match[0].trim()}" in visible source: ${line.trim().slice(0, 160)}`,
      );
    }
  }
}

if (issues.length > 0) {
  console.error("Brand source check failed:");
  for (const issue of issues) {
    console.error(`  ${issue}`);
  }
  console.error(
    `\n${issues.length} old-brand occurrence(s) in storefront, admin or shared source. Allowed: domain/email, env names, package scope and internal identifiers.`,
  );
  process.exit(1);
}

console.log(
  `Brand source check passed: ${checked} source files scanned.`,
);
