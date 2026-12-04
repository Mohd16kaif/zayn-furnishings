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
const MARK_PATH = path.join(
  REPO_ROOT,
  "apps",
  "web",
  "public",
  "brand",
  "mark-dark.png",
);
const requireApi = createRequire(
  path.join(REPO_ROOT, "apps", "api", "package.json"),
);
const sharp = requireApi("sharp");

/*
 * App icons are generated from the client's real gold mark
 * (apps/web/public/brand/mark-dark.png). The artwork is only resized and
 * centred on the dark brand background; no letter or shape is redrawn,
 * retyped or recoloured.
 */
const BACKGROUND = "#14100C";
const ICON_INSET = 0.86;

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

async function markAt(box) {
  return sharp(MARK_PATH)
    .resize({
      width: Math.round(box * ICON_INSET),
      height: Math.round(box * ICON_INSET),
      fit: "inside",
      withoutEnlargement: true,
    })
    .png()
    .toBuffer();
}

async function png(size) {
  const mark = await markAt(size);
  const meta = await sharp(mark).metadata();
  const width = meta.width ?? size;
  const height = meta.height ?? size;

  return sharp({
    create: {
      width: size,
      height: size,
      channels: 4,
      background: BACKGROUND,
    },
  })
    .composite([
      {
        input: mark,
        left: Math.round((size - width) / 2),
        top: Math.round((size - height) / 2),
      },
    ])
    .png()
    .toBuffer();
}

async function svg() {
  const box = 64;
  const mark = await markAt(box);
  const meta = await sharp(mark).metadata();
  const width = meta.width ?? box;
  const height = meta.height ?? box;
  const x = ((box - width) / 2).toFixed(3);
  const y = ((box - height) / 2).toFixed(3);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}">
  <rect width="${box}" height="${box}" fill="${BACKGROUND}"/>
  <image x="${x}" y="${y}" width="${width}" height="${height}" href="data:image/png;base64,${mark.toString("base64")}"/>
</svg>`;
}

async function main() {
  mkdirSync(APP_DIR, { recursive: true });

  writeFileSync(path.join(APP_DIR, "icon.svg"), await svg(), "utf8");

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

  console.log(
    "Generated icon.svg, icon.png, apple-icon.png and favicon.ico from the client mark.",
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
