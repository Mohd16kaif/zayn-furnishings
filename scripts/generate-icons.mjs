import { createRequire } from "node:module";
import {
  mkdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const APP_DIR = path.join(REPO_ROOT, "apps", "web", "src", "app");
const requireApi = createRequire(
  path.join(REPO_ROOT, "apps", "api", "package.json"),
);
const sharp = requireApi("sharp");

/*
 * Placeholder lettering monogram until the client supplies a real logo.
 * Every letterform below is an original path drawing. No external font or
 * copied artwork is used. At 16px and 32px the ampersand is not legible, so
 * those sizes use a single K or KM; larger sizes use K&M.
 */
const BACKGROUND = "#2A1D14";
const GOLD = "#B8893B";
const LIGHT_GOLD = "#D4AF6A";

const K_PATH =
  "M7 15 L12 15 L12 29 L21 15 L27 15 L16 32 L27 49 L21 49 L12 35 L12 49 L7 49 Z";
const M_PATH =
  "M42 49 L42 15 L47 15 L52 33 L57 15 L62 15 L62 49 L57 49 L57 27 L52 44 L47 27 L47 49 Z";
const AMPERSAND_PATH =
  "M37 20c-4-3-9-1-10 3-1 4 3 6 6 9l5 5c2 2 1 5-2 5-3 0-5-2-5-5";
const AMPERSAND_LEG = "M27 44 L38 27";

const SMALL_K_ONLY =
  "M20 10 L27 10 L27 30 L41 10 L51 10 L34 32 L51 54 L41 54 L27 38 L27 54 L20 54 Z";
const SMALL_K =
  "M8 12 L15 12 L15 30 L27 12 L36 12 L22 32 L36 52 L27 52 L15 36 L15 52 L8 52 Z";
const SMALL_M =
  "M38 52 L38 12 L44 12 L49 31 L54 12 L60 12 L60 52 L54 52 L54 28 L49 46 L44 28 L44 52 Z";

function largeSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="${BACKGROUND}"/>
  <rect x="7" y="10" width="50" height="3" fill="${LIGHT_GOLD}"/>
  <path fill="${GOLD}" d="${K_PATH}"/>
  <path fill="${GOLD}" d="${M_PATH}"/>
  <path fill="none" stroke="${GOLD}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" d="${AMPERSAND_PATH}"/>
  <path fill="none" stroke="${GOLD}" stroke-width="4" stroke-linecap="round" d="${AMPERSAND_LEG}"/>
</svg>`;
}

function smallSvg(size) {
  const letters =
    size < 32
      ? `<path fill="${GOLD}" d="${SMALL_K_ONLY}"/>`
      : `<path fill="${GOLD}" d="${SMALL_K}"/><path fill="${GOLD}" d="${SMALL_M}"/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" fill="${BACKGROUND}"/>
  ${letters}
</svg>`;
}

function svgForSize(size) {
  return size < 180 ? smallSvg(size) : largeSvg();
}

function icoBuffer(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = Buffer.alloc(images.length * 16);
  let offset = 6 + entries.length;

  images.forEach((image, index) => {
    const entry = index * 16;
    entries.writeUInt8(image.size >= 256 ? 0 : image.size, entry);
    entries.writeUInt8(image.size >= 256 ? 0 : image.size, entry + 1);
    entries.writeUInt8(0, entry + 2);
    entries.writeUInt8(0, entry + 3);
    entries.writeUInt16LE(1, entry + 4);
    entries.writeUInt16LE(32, entry + 6);
    entries.writeUInt32LE(image.data.length, entry + 8);
    entries.writeUInt32LE(offset, entry + 12);
    offset += image.data.length;
  });

  return Buffer.concat([
    header,
    entries,
    ...images.map((image) => image.data),
  ]);
}

async function png(size) {
  return sharp(Buffer.from(svgForSize(size)))
    .resize(size, size)
    .png()
    .toBuffer();
}

async function main() {
  mkdirSync(APP_DIR, { recursive: true });

  writeFileSync(path.join(APP_DIR, "icon.svg"), largeSvg(), "utf8");

  const icon512 = await png(512);
  const apple180 = await png(180);
  const favicon = icoBuffer(
    await Promise.all(
      [16, 32, 48].map(async (size) => ({
        size,
        data: await png(size),
      })),
    ),
  );

  writeFileSync(path.join(APP_DIR, "icon.png"), icon512);
  writeFileSync(path.join(APP_DIR, "apple-icon.png"), apple180);
  writeFileSync(path.join(APP_DIR, "favicon.ico"), favicon);

  console.log("Generated icon.svg, icon.png, apple-icon.png and favicon.ico.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
