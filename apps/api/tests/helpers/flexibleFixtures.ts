import { Buffer } from "node:buffer";

function crc32(data: Buffer): number {
  let crc = 0xffffffff;

  for (const byte of data) {
    crc ^= byte;

    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }

  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(files: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const data = Buffer.from(file.content, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);

    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, name, data);

    const central = Buffer.alloc(46);

    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, name);

    offset += local.length + name.length + data.length;
  }

  const centralSize = centralParts.reduce(
    (total, part) => total + part.length,
    0,
  );
  const end = Buffer.alloc(22);

  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, end]);
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function columnName(index: number): string {
  let name = "";
  let current = index + 1;

  while (current > 0) {
    const remainder = (current - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    current = Math.floor((current - 1) / 26);
  }

  return name;
}

type XlsxHyperlinkFixture = {
  cellRef: string;
  url: string;
};

function makeSheetXml(
  rows: Array<Array<string | number | null>>,
  hyperlinks: XlsxHyperlinkFixture[] = [],
): string {
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndex) => {
          if (value === null) {
            return "";
          }

          const reference = `${columnName(columnIndex)}${rowIndex + 1}`;

          if (typeof value === "number") {
            return `<c r="${reference}"><v>${value}</v></c>`;
          }

          return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(
            value,
          )}</t></is></c>`;
        })
        .join("");

      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join("");
  const hyperlinkXml =
    hyperlinks.length > 0
      ? `<hyperlinks>${hyperlinks
          .map(
            (hyperlink, index) =>
              `<hyperlink ref="${xmlEscape(
                hyperlink.cellRef,
              )}" r:id="rIdExt${index + 1}"/>`,
          )
          .join("")}</hyperlinks>`
      : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetData>${sheetRows}</sheetData>${hyperlinkXml}</worksheet>`;
}

export function makeXlsxWorkbookBuffer(
  sheets: Array<{
    name: string;
    rows: Array<Array<string | number | null>>;
    hyperlinks?: XlsxHyperlinkFixture[];
  }>,
): Buffer {
  const sheetEntries = sheets.map((sheet, index) => ({
    id: index + 1,
    name: sheet.name,
    content: makeSheetXml(sheet.rows, sheet.hyperlinks ?? []),
    hyperlinks: sheet.hyperlinks ?? [],
  }));
  const sheetOverrides = sheetEntries
    .map(
      (sheet) =>
        `<Override PartName="/xl/worksheets/sheet${sheet.id}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("");
  const sheetRefs = sheetEntries
    .map(
      (sheet) =>
        `<sheet name="${xmlEscape(sheet.name)}" sheetId="${sheet.id}" r:id="rId${sheet.id}"/>`,
    )
    .join("");
  const sheetRels = sheetEntries
    .map(
      (sheet) =>
        `<Relationship Id="rId${sheet.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${sheet.id}.xml"/>`,
    )
    .join("");

  return makeZip([
    {
      name: "[Content_Types].xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheetOverrides}</Types>`,
    },
    {
      name: "_rels/.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: "xl/workbook.xml",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetRefs}</sheets></workbook>`,
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}</Relationships>`,
    },
    ...sheetEntries.map((sheet) => ({
      name: `xl/worksheets/sheet${sheet.id}.xml`,
      content: sheet.content,
    })),
    ...sheetEntries
      .filter((sheet) => sheet.hyperlinks.length > 0)
      .map((sheet) => ({
        name: `xl/worksheets/_rels/sheet${sheet.id}.xml.rels`,
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheet.hyperlinks
          .map(
            (hyperlink, index) =>
              `<Relationship Id="rIdExt${
                index + 1
              }" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlEscape(
                hyperlink.url,
              )}" TargetMode="External"/>`,
          )
          .join("")}</Relationships>`,
      })),
  ]);
}

export function makeXlsxBuffer(
  rows: Array<Array<string | number | null>>,
): Buffer {
  return makeXlsxWorkbookBuffer([{ name: "Products", rows }]);
}

function pdfEscape(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

export function makePdfPagesBuffer(pageContents: string[]): Buffer {
  const pageIds = pageContents.map((_, index) => 4 + index * 2);
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds
      .map((id) => `${id} 0 R`)
      .join(" ")}] /Count ${pageContents.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  pageContents.forEach((content, index) => {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;

    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    objects.push(
      `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
    );
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];

  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "latin1");

  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;

  for (let index = 1; index <= objects.length; index += 1) {
    pdf += `${String(offsets[index]).padStart(10, "0")} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}

export function makePdfBuffer(content: string): Buffer {
  return makePdfPagesBuffer([content]);
}

export function makePositionedTextPdf(
  pages: Array<Array<{ text: string; x: number; y: number }>>,
): Buffer {
  return makePdfPagesBuffer(
    pages.map((items) =>
      items
        .map(
          (item) =>
            `BT /F1 10 Tf 1 0 0 1 ${item.x} ${item.y} Tm (${pdfEscape(
              item.text,
            )}) Tj ET`,
        )
        .join("\n"),
    ),
  );
}

function textPdfPageLines(
  rows: string[][],
  options: {
    columnX?: number[];
    topY?: number;
    rowGap?: number;
  },
): string {
  const topY = options.topY ?? 740;
  const rowGap = options.rowGap ?? 24;
  const lines: string[] = [];

  rows.forEach((row, rowIndex) => {
    const y = topY - rowIndex * rowGap;

    row.forEach((cell, columnIndex) => {
      const x =
        options.columnX?.[columnIndex] ??
        50 + columnIndex * 110;
      lines.push(
        `BT /F1 10 Tf 1 0 0 1 ${x} ${y} Tm (${pdfEscape(
          cell,
        )}) Tj ET`,
      );
    });
  });

  return lines.join("\n");
}

export function makeTextPdfTable(
  rows: string[][],
  options: {
    columnX?: number[];
    topY?: number;
    rowGap?: number;
  } = {},
): Buffer {
  return makePdfBuffer(textPdfPageLines(rows, options));
}

export function makeMultiPageTextPdf(
  pagesRows: string[][][],
  options: {
    columnX?: number[];
    topY?: number;
    rowGap?: number;
  } = {},
): Buffer {
  return makePdfPagesBuffer(
    pagesRows.map((rows) => textPdfPageLines(rows, options)),
  );
}

export function makeScannedPdfBuffer(): Buffer {
  return makePdfBuffer("");
}
