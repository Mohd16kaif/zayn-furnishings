import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/*
 * Builds the public brand assets from the client's source images.
 *
 * The client's artwork is never redrawn, retyped, recoloured or restyled:
 * this script only removes the flat background (a soft, halo-free alpha
 * matte), crops empty space with a small safe margin, and resizes.
 *
 * The matte is extracted per pixel:
 *  - a pixel close to the flat background becomes transparent;
 *  - a solid foreground pixel keeps its original colour at full opacity;
 *  - an antialiased edge pixel is matched to a foreground colour sampled
 *    from the logo's own interior palette, then split into that colour plus
 *    a coverage alpha. Using the true foreground colour (rather than the
 *    blended source colour) removes the dark/light fringe.
 *
 * Source images are gitignored and read-only. Outputs go to
 * apps/web/public/brand. The preview sheet is written to _originals/brand
 * and is never committed.
 */

const REPO_ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const SOURCE_DIR = path.join(REPO_ROOT, "_originals", "brand");
const PUBLIC_DIR = path.join(REPO_ROOT, "apps", "web", "public", "brand");
const PREVIEW_PATH = path.join(SOURCE_DIR, "preview-sheet.png");
const requireApi = createRequire(
  path.join(REPO_ROOT, "apps", "api", "package.json"),
);
const sharp = requireApi("sharp");

const OG_BACKGROUND = "#14100C";
const LOW = 7;
const HIGH = 48;
const PALETTE_SIZE = 72;

function logSize(file) {
  const bytes = statSync(file).size;
  console.log(
    `  ${path.basename(file)}  ${bytes} bytes (${(bytes / 1024).toFixed(1)} KiB)`,
  );
  return bytes;
}

async function loadRaw(file) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (info.channels !== 4) {
    throw new Error(`Expected RGBA for ${file}, got ${info.channels} channels`);
  }

  return { data, width: info.width, height: info.height };
}

function distance(channel, background) {
  if (background === "black") {
    return channel; // max channel distance from black
  }

  return 255 - channel;
}

function buildPalette(data, pixelCount) {
  const buckets = new Map();

  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * 4;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];

    if (Math.max(r, g, b) < HIGH) {
      continue;
    }

    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    let bucket = buckets.get(key);

    if (!bucket) {
      bucket = { count: 0, r: 0, g: 0, b: 0 };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
  }

  return [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, PALETTE_SIZE)
    .map((bucket) => ({
      r: Math.round(bucket.r / bucket.count),
      g: Math.round(bucket.g / bucket.count),
      b: Math.round(bucket.b / bucket.count),
    }));
}

function nearestForeground(palette, r, g, b, background) {
  const base = background === "black" ? 0 : 255;
  const wr = r - base;
  const wg = g - base;
  const wb = b - base;
  let best = null;

  for (const color of palette) {
    const vr = color.r - base;
    const vg = color.g - base;
    const vb = color.b - base;
    const denom = vr * vr + vg * vg + vb * vb;

    if (denom === 0) {
      continue;
    }

    let alpha = (wr * vr + wg * vg + wb * vb) / denom;
    alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const er = wr - alpha * vr;
    const eg = wg - alpha * vg;
    const eb = wb - alpha * vb;
    const error = er * er + eg * eg + eb * eb;

    if (!best || error < best.error) {
      best = { color, alpha, error };
    }
  }

  return best;
}

function matte({ data, width, height }, background) {
  const pixelCount = width * height;
  const palette = buildPalette(data, pixelCount);
  const out = Buffer.alloc(pixelCount * 4);

  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * 4;
    const r = data[offset];
    const g = data[offset + 1];
    const b = data[offset + 2];
    const d =
      background === "black"
        ? Math.max(r, g, b)
        : 255 - Math.min(r, g, b);

    if (d <= LOW) {
      out[offset] = 0;
      out[offset + 1] = 0;
      out[offset + 2] = 0;
      out[offset + 3] = 0;
      continue;
    }

    if (d >= HIGH) {
      out[offset] = r;
      out[offset + 1] = g;
      out[offset + 2] = b;
      out[offset + 3] = 255;
      continue;
    }

    const match = nearestForeground(palette, r, g, b, background);

    if (!match) {
      out[offset] = r;
      out[offset + 1] = g;
      out[offset + 2] = b;
      out[offset + 3] = 255;
      continue;
    }

    out[offset] = match.color.r;
    out[offset + 1] = match.color.g;
    out[offset + 2] = match.color.b;
    out[offset + 3] = Math.round(match.alpha * 255);
  }

  return { data: out, width, height };
}

function contentBounds({ data, width, height }, threshold = 12) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < 0) {
    return { left: 0, top: 0, width, height };
  }

  return {
    left: minX,
    top: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  };
}

function rowRuns({ data, width, height }, threshold = 16) {
  const runs = [];
  let start = null;

  for (let y = 0; y < height; y += 1) {
    let count = 0;

    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > threshold) {
        count += 1;
      }
    }

    if (count > 0 && start === null) {
      start = y;
    } else if (count === 0 && start !== null) {
      runs.push({ top: start, bottom: y - 1 });
      start = null;
    }
  }

  if (start !== null) {
    runs.push({ top: start, bottom: height - 1 });
  }

  return runs;
}

function addMargin(box, margin, width, height) {
  const left = Math.max(0, box.left - margin);
  const top = Math.max(0, box.top - margin);
  const right = Math.min(width, box.left + box.width + margin);
  const bottom = Math.min(height, box.top + box.height + margin);

  return { left, top, width: right - left, height: bottom - top };
}

function rawSharp({ data, width, height }) {
  return sharp(data, { raw: { width, height, channels: 4 } });
}

async function cropTo(raw, box, label) {
  if (!box || box.width < 2 || box.height < 2) {
    throw new Error(`Empty crop for ${label}`);
  }

  return rawSharp(raw).extract(box).png().toBuffer();
}

async function encodePng(buffer) {
  return sharp(buffer)
    .png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 })
    .toBuffer();
}

async function encodeWebp(buffer) {
  return sharp(buffer)
    .webp({ quality: 92, effort: 6, alphaQuality: 100 })
    .toBuffer();
}

async function writeBuffer(file, buffer) {
  writeFileSync(file, buffer);
  return logSize(file);
}

async function fitInto(buffer, maxWidth, maxHeight) {
  const meta = await sharp(buffer).metadata();
  const scale = Math.min(
    maxWidth / (meta.width ?? 1),
    maxHeight / (meta.height ?? 1),
    1,
  );
  const width = Math.max(1, Math.round((meta.width ?? 1) * scale));
  const height = Math.max(1, Math.round((meta.height ?? 1) * scale));

  return sharp(buffer).resize({ width, height, fit: "fill" }).png().toBuffer();
}

function labelSvg(text, width) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="26">
      <text x="0" y="18" font-family="Arial, Helvetica, sans-serif" font-size="15" fill="#8a8a8a">${text}</text>
    </svg>`,
  );
}

async function buildPreview(entries) {
  const cellWidth = 380;
  const cellHeight = 250;
  const columns = 4;
  const rows = Math.ceil(entries.length / columns);
  const panelWidth = columns * cellWidth;
  const headerHeight = 54;
  const panelHeight = headerHeight + rows * cellHeight;
  const sheetWidth = panelWidth * 2;
  const sheetHeight = panelHeight * 2;

  const composites = [];

  for (let panel = 0; panel < 2; panel += 1) {
    const background = panel === 0 ? "#ffffff" : OG_BACKGROUND;
    const labelColor = panel === 0 ? "#111111" : "#f3ebdd";
    const originX = panel * panelWidth;
    const originY = panel * panelHeight;

    composites.push({
      input: Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${panelWidth}" height="${headerHeight}">
          <text x="16" y="36" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="bold" fill="${labelColor}">${
            panel === 0 ? "On white" : "On #14100C"
          }</text>
        </svg>`,
      ),
      left: originX,
      top: originY,
    });

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      const column = index % columns;
      const row = Math.floor(index / columns);
      const cellX = originX + column * cellWidth;
      const cellY = originY + headerHeight + row * cellHeight;
      const thumb = await fitInto(entry.buffer, cellWidth - 48, cellHeight - 60);

      composites.push({
        input: labelSvg(entry.label, cellWidth),
        left: cellX + 24,
        top: cellY + 6,
      });
      composites.push({
        input: thumb,
        left:
          cellX +
          Math.round((cellWidth - (await sharp(thumb).metadata()).width) / 2),
        top: cellY + 36,
      });
    }
  }

  const sheet = await sharp({
    create: {
      width: sheetWidth,
      height: sheetHeight,
      channels: 4,
      background: "#ffffff",
    },
  })
    .composite(composites)
    .png()
    .toBuffer();

  writeFileSync(PREVIEW_PATH, sheet);
  console.log(
    `  preview-sheet.png  ${statSync(PREVIEW_PATH).size} bytes (not committed)`,
  );
}

async function main() {
  mkdirSync(PUBLIC_DIR, { recursive: true });

  console.log("Reading client source images (read-only)…");
  const g1 = matte(await loadRaw(path.join(SOURCE_DIR, "g1-clean.png")), "black");
  const g3 = matte(await loadRaw(path.join(SOURCE_DIR, "g3-clean.png")), "white");
  const g2 = matte(await loadRaw(path.join(SOURCE_DIR, "g2-clean.png")), "black");

  const marginFor = (box) =>
    Math.max(8, Math.round(Math.max(box.width, box.height) * 0.02));

  const darkLockupBox = contentBounds(g1);
  const lightLockupBox = contentBounds(g3);
  const markDarkBox = contentBounds(g2);

  const darkCrop = await cropTo(
    g1,
    addMargin(darkLockupBox, marginFor(darkLockupBox), g1.width, g1.height),
    "logo-dark",
  );
  const lightCrop = await cropTo(
    g3,
    addMargin(lightLockupBox, marginFor(lightLockupBox), g3.width, g3.height),
    "logo-light",
  );

  const markDarkCrop = await cropTo(
    g2,
    addMargin(markDarkBox, marginFor(markDarkBox), g2.width, g2.height),
    "mark-dark",
  );

  const iconRun = rowRuns(g3)[0];
  if (!iconRun) {
    throw new Error("Could not find the icon region in g3-clean.png");
  }
  const iconBox = contentBounds(
    {
      data: g3.data.slice(
        iconRun.top * g3.width * 4,
        (iconRun.bottom + 1) * g3.width * 4,
      ),
      width: g3.width,
      height: iconRun.bottom - iconRun.top + 1,
    },
    12,
  );
  const iconBoxFull = {
    left: iconBox.left,
    top: iconBox.top + iconRun.top,
    width: iconBox.width,
    height: iconBox.height,
  };
  const markLightCrop = await cropTo(
    g3,
    addMargin(iconBoxFull, marginFor(iconBoxFull), g3.width, g3.height),
    "mark-light",
  );

  const logoDarkResized = await sharp(darkCrop)
    .resize({ width: 1200, withoutEnlargement: true })
    .png()
    .toBuffer();
  const logoLightResized = await sharp(lightCrop)
    .resize({ width: 1200, withoutEnlargement: true })
    .png()
    .toBuffer();
  const markDarkResized = await sharp(markDarkCrop)
    .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();
  const markLightResized = await sharp(markLightCrop)
    .resize({ width: 512, height: 512, fit: "inside", withoutEnlargement: true })
    .png()
    .toBuffer();

  console.log("Writing brand assets…");
  const logoDarkPng = await encodePng(logoDarkResized);
  const logoDarkWebp = await encodeWebp(logoDarkResized);
  const logoLightPng = await encodePng(logoLightResized);
  const logoLightWebp = await encodeWebp(logoLightResized);
  const markDarkPng = await encodePng(markDarkResized);
  const markLightPng = await encodePng(markLightResized);

  await writeBuffer(path.join(PUBLIC_DIR, "logo-dark.png"), logoDarkPng);
  await writeBuffer(path.join(PUBLIC_DIR, "logo-dark.webp"), logoDarkWebp);
  await writeBuffer(path.join(PUBLIC_DIR, "logo-light.png"), logoLightPng);
  await writeBuffer(path.join(PUBLIC_DIR, "logo-light.webp"), logoLightWebp);
  await writeBuffer(path.join(PUBLIC_DIR, "mark-dark.png"), markDarkPng);
  await writeBuffer(path.join(PUBLIC_DIR, "mark-light.png"), markLightPng);

  const ogLogo = await fitInto(logoDarkResized, 1000, 520);
  const ogLogoMeta = await sharp(ogLogo).metadata();
  const ogImage = await sharp({
    create: {
      width: 1200,
      height: 630,
      channels: 4,
      background: OG_BACKGROUND,
    },
  })
    .composite([
      {
        input: ogLogo,
        left: Math.round((1200 - (ogLogoMeta.width ?? 0)) / 2),
        top: Math.round((630 - (ogLogoMeta.height ?? 0)) / 2),
      },
    ])
    .png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 })
    .toBuffer();

  await writeBuffer(path.join(PUBLIC_DIR, "og-image.png"), ogImage);

  const meta = {};
  for (const name of [
    "logo-dark.png",
    "logo-dark.webp",
    "logo-light.png",
    "logo-light.webp",
    "mark-dark.png",
    "mark-light.png",
    "og-image.png",
  ]) {
    meta[name] = await sharp(path.join(PUBLIC_DIR, name)).metadata();
  }

  console.log("Asset dimensions:");
  for (const [name, info] of Object.entries(meta)) {
    console.log(`  ${name}: ${info.width}x${info.height}`);
  }

  console.log("Building preview sheet (not committed)…");
  await buildPreview([
    { label: "logo-dark.png", buffer: logoDarkPng },
    { label: "logo-dark.webp", buffer: logoDarkWebp },
    { label: "logo-light.png", buffer: logoLightPng },
    { label: "logo-light.webp", buffer: logoLightWebp },
    { label: "mark-dark.png", buffer: markDarkPng },
    { label: "mark-light.png", buffer: markLightPng },
    { label: "og-image.png", buffer: ogImage },
  ]);

  console.log("Done.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
