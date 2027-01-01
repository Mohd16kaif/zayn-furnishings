import { createRequire } from "node:module";
import path from "node:path";

type FflateModule = {
  unzipSync: (input: Uint8Array) => Record<string, Uint8Array>;
  strFromU8: (data: Uint8Array) => string;
};

export type XlsxHyperlinks = Map<
  string,
  Map<number, Record<number, string>>
>;

function loadFflate(): FflateModule {
  const excelRequire = createRequire(
    require.resolve("read-excel-file/package.json"),
  );

  return excelRequire("fflate") as FflateModule;
}

function decodeXml(value: string): string {
  return String(value ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#([0-9]+);/g, (_, digits: string) =>
      String.fromCodePoint(Number.parseInt(digits, 10)),
    )
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function xmlAttr(tag: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const doubleMatch = new RegExp(
    `(?:^|\\s)${escaped}\\s*=\\s*"([^"]*)"`,
  ).exec(tag);
  const singleMatch = new RegExp(
    `(?:^|\\s)${escaped}\\s*=\\s*'([^']*)'`,
  ).exec(tag);
  const raw = doubleMatch?.[1] ?? singleMatch?.[1] ?? null;

  return raw === null ? null : decodeXml(raw);
}

function parseRelationships(xml: string | null): Map<string, string> {
  const map = new Map<string, string>();

  if (!xml) {
    return map;
  }

  for (const match of xml.matchAll(/<Relationship\b[^>]*>/g)) {
    const tag = match[0];
    const id = xmlAttr(tag, "Id") ?? xmlAttr(tag, "id");
    const target = xmlAttr(tag, "Target") ?? xmlAttr(tag, "target");

    if (id && target) {
      map.set(id, target);
    }
  }

  return map;
}

function normalizeZipPath(target: string): string {
  const clean = target.replace(/^\/+/, "");

  if (clean.startsWith("xl/")) {
    return path.posix.normalize(clean);
  }

  return path.posix.normalize(path.posix.join("xl", clean));
}

function colIndexFromRef(ref: string): number {
  const letters = /^([A-Z]+)/i.exec(ref)?.[1]?.toUpperCase();

  if (!letters) {
    return -1;
  }

  let index = 0;

  for (const character of letters) {
    index = index * 26 + (character.charCodeAt(0) - 64);
  }

  return index - 1;
}

export function extractXlsxHyperlinks(buffer: Buffer): XlsxHyperlinks {
  const { unzipSync, strFromU8 } = loadFflate();
  const files = unzipSync(new Uint8Array(buffer));
  const read = (name: string): string | null => {
    const entry = files[name];

    return entry ? strFromU8(entry) : null;
  };
  const workbookXml = read("xl/workbook.xml");

  if (!workbookXml) {
    return new Map();
  }

  const workbookRels = parseRelationships(
    read("xl/_rels/workbook.xml.rels"),
  );
  const sheets = [...workbookXml.matchAll(/<sheet\b[^>]*>/g)]
    .map((match) => {
      const tag = match[0];
      const name = xmlAttr(tag, "name");
      const rid = xmlAttr(tag, "r:id") ?? xmlAttr(tag, "id");
      const target = rid ? workbookRels.get(rid) : null;

      return name && target
        ? { name, path: normalizeZipPath(target) }
        : null;
    })
    .filter(
      (sheet): sheet is { name: string; path: string } =>
        sheet !== null,
    );
  const result: XlsxHyperlinks = new Map();

  for (const sheet of sheets) {
    const sheetXml = read(sheet.path);

    if (!sheetXml) {
      continue;
    }

    const relsPath = path.posix.join(
      path.posix.dirname(sheet.path),
      "_rels",
      `${path.posix.basename(sheet.path)}.rels`,
    );
    const relationships = parseRelationships(read(relsPath));
    const rows = new Map<number, Record<number, string>>();

    for (const match of sheetXml.matchAll(/<hyperlink\b[^>]*>/g)) {
      const tag = match[0];
      const ref = xmlAttr(tag, "ref")?.toUpperCase();
      const rid = xmlAttr(tag, "r:id") ?? xmlAttr(tag, "id");
      const target = rid ? relationships.get(rid) : null;

      if (!ref || !target || !/^https?:\/\//i.test(target)) {
        continue;
      }

      const rowNumber = Number(/(\d+)$/.exec(ref)?.[1]);
      const column = colIndexFromRef(ref);

      if (!Number.isInteger(rowNumber) || column < 0) {
        continue;
      }

      const links = rows.get(rowNumber) ?? {};
      links[column] = target;
      rows.set(rowNumber, links);
    }

    if (rows.size > 0) {
      result.set(sheet.name, rows);
    }
  }

  return result;
}
