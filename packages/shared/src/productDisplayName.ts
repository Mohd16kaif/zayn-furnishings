const TOKEN_EXPANSIONS: Readonly<Record<string, string>> = {
  PCRLS: "Power Console Reclining Loveseat",
  FPLC: "Fireplace",
  PRS: "Power Reclining Sofa",
  CRLS: "Console Reclining Loveseat",
  BRWN: "Brown",
  KBG: "King Bed Group",
  QBG: "Queen Bed Group",
  FBG: "Full Bed Group",
  TBG: "Twin Bed Group",
  PR: "Power Recliner",
  RS: "Reclining Sofa",
  PWR: "Power",
  CON: "Console",
  LS: "Loveseat",
  SPKR: "Speaker",
  DDT: "Drop-Down Table",
  EU: "Entertainment Unit",
  FP: "Fireplace",
  DWR: "Drawer",
  OTT: "Ottoman",
  RAF: "Right Arm Facing",
  SEC: "Sectional",
  CHS: "Chaise",
  REV: "Reversible",
  "W/O": "Without",
  "W/": "With",
  BLK: "Black",
  WHT: "White",
  GRY: "Grey",
  BRN: "Brown",
  DRK: "Dark",
  NAT: "Natural",
  CHAR: "Charcoal",
  DC: "Dining Chair",
  DT: "Dining Table",
  BS: "Bar Stool",
  BT: "Bar Table",
  NS: "Nightstand",
  DR: "Dresser",
  MR: "Mirror",
  CH: "Chest",
  QB: "Queen Bed",
  KB: "King Bed",
  FB: "Full Bed",
  TB: "Twin Bed",
  CT: "Coffee Table",
  ET: "End Table",
};

const TOKEN_KEYS = Object.keys(TOKEN_EXPANSIONS).sort(
  (left, right) => right.length - left.length,
);

const BOUNDARY_CHARACTERS = new Set(["+", "/", "-", "(", ")"]);

function isBoundary(value: string | undefined): boolean {
  return (
    value === undefined ||
    BOUNDARY_CHARACTERS.has(value) ||
    /\s/.test(value)
  );
}

function matchToken(
  input: string,
  index: number,
): { token: string; end: number } | null {
  for (const token of TOKEN_KEYS) {
    const end = index + token.length;

    if (end > input.length) {
      continue;
    }

    if (input.slice(index, end).toUpperCase() !== token) {
      continue;
    }

    if (token === "W/" || token === "W/O") {
      if (!isBoundary(input[index - 1])) {
        continue;
      }

      if (token === "W/O" && !isBoundary(input[end])) {
        continue;
      }

      return { token, end };
    }

    if (isBoundary(input[index - 1]) && isBoundary(input[end])) {
      return { token, end };
    }
  }

  return null;
}

function matchPieceCount(
  input: string,
  index: number,
): { end: number; count: string } | null {
  if (!isBoundary(input[index - 1]) || !/\d/.test(input[index] ?? "")) {
    return null;
  }

  const match = /^(\d+)[\s-]*PC(?![A-Za-z0-9])/i.exec(input.slice(index));

  if (!match) {
    return null;
  }

  return { count: match[1], end: index + match[0].length };
}

export function formatProductDisplayName(name: string): string {
  if (!name) {
    return "";
  }

  const titleCase = /[a-z]/.test(name);
  let output = "";
  let index = 0;

  while (index < name.length) {
    const piece = matchPieceCount(name, index);

    if (piece) {
      output += `${piece.count}-${titleCase ? "Piece" : "PIECE"}`;
      index = piece.end;
      continue;
    }

    const token = matchToken(name, index);

    if (token) {
      const expansion = TOKEN_EXPANSIONS[token.token];
      output += titleCase ? expansion : expansion.toUpperCase();

      if (
        (token.token === "W/" || token.token === "W/O") &&
        name[token.end] !== undefined &&
        !/\s/.test(name[token.end])
      ) {
        output += " ";
      }

      index = token.end;
      continue;
    }

    output += name[index];
    index += 1;
  }

  return output
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s*\+\s*/g, " + ")
    .trim();
}
