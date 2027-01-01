export type HtmlTextNode = {
  type: "text";
  text: string;
};

export type HtmlElementNode = {
  type: "element";
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  parent: HtmlElementNode | null;
};

export type HtmlNode = HtmlTextNode | HtmlElementNode;

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

export function decodeHtmlEntities(value: string): string {
  return String(value ?? "")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);

      return Number.isFinite(code) && code > 0
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#([0-9]+);/g, (_, digits: string) => {
      const code = Number.parseInt(digits, 10);

      return Number.isFinite(code) && code > 0
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#0*39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&");
}

function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let index = 0;

  while (index < source.length) {
    while (index < source.length && /\s/.test(source[index])) {
      index += 1;
    }

    if (index >= source.length || source[index] === "/") {
      break;
    }

    const nameStart = index;

    while (
      index < source.length &&
      !/[\s=/>]/.test(source[index])
    ) {
      index += 1;
    }

    const name = source.slice(nameStart, index).toLowerCase();

    if (!name) {
      index += 1;
      continue;
    }

    while (index < source.length && /\s/.test(source[index])) {
      index += 1;
    }

    if (source[index] !== "=") {
      attrs[name] = "";
      continue;
    }

    index += 1;

    while (index < source.length && /\s/.test(source[index])) {
      index += 1;
    }

    let value = "";

    if (source[index] === '"' || source[index] === "'") {
      const quote = source[index];
      index += 1;
      const valueStart = index;

      while (index < source.length && source[index] !== quote) {
        index += 1;
      }

      value = source.slice(valueStart, index);

      if (source[index] === quote) {
        index += 1;
      }
    } else {
      const valueStart = index;

      while (
        index < source.length &&
        !/[\s>]/.test(source[index])
      ) {
        index += 1;
      }

      value = source.slice(valueStart, index);
    }

    attrs[name] = decodeHtmlEntities(value);
  }

  return attrs;
}

function findTagEnd(html: string, start: number): number {
  let index = start;
  let quote: string | null = null;
  let lastNonSpace = "";

  while (index < html.length) {
    const character = html[index];

    if (quote) {
      if (character === quote) {
        quote = null;
      }
    } else if (
      (character === '"' || character === "'") &&
      lastNonSpace === "="
    ) {
      quote = character;
    } else if (character === ">") {
      return index;
    }

    if (!/\s/.test(character)) {
      lastNonSpace = character;
    }

    index += 1;
  }

  return -1;
}

export function parseHtml(html: string): HtmlElementNode {
  const root: HtmlElementNode = {
    type: "element",
    tag: "#document",
    attrs: {},
    children: [],
    parent: null,
  };
  const stack: HtmlElementNode[] = [root];
  let index = 0;

  const currentParent = (): HtmlElementNode =>
    stack[stack.length - 1] ?? root;

  while (index < html.length) {
    if (html.startsWith("<!--", index)) {
      const end = html.indexOf("-->", index + 4);
      index = end === -1 ? html.length : end + 3;
      continue;
    }

    if (html.startsWith("<!", index) || html.startsWith("<?", index)) {
      const end = html.indexOf(">", index + 2);
      index = end === -1 ? html.length : end + 1;
      continue;
    }

    if (html[index] === "<") {
      if (html[index + 1] === "/") {
        const end = html.indexOf(">", index + 2);
        const closingName = html
          .slice(index + 2, end === -1 ? html.length : end)
          .trim()
          .toLowerCase();

        if (closingName) {
          for (let depth = stack.length - 1; depth >= 1; depth -= 1) {
            if (stack[depth].tag === closingName) {
              stack.length = depth;
              break;
            }
          }
        }

        index = end === -1 ? html.length : end + 1;
        continue;
      }

      if (/[A-Za-z]/.test(html[index + 1] ?? "")) {
        const end = findTagEnd(html, index + 1);

        if (end === -1) {
          break;
        }

        const inner = html.slice(index + 1, end);
        const selfClosing = /\/\s*$/.test(inner);
        const cleanInner = selfClosing
          ? inner.replace(/\/\s*$/, "")
          : inner;
        const nameMatch = /^([A-Za-z][A-Za-z0-9:-]*)/.exec(cleanInner);
        const tag = nameMatch?.[1]?.toLowerCase() ?? "";

        if (tag) {
          const attrs = parseAttributes(
            cleanInner.slice(nameMatch?.[0]?.length ?? 0),
          );
          const element: HtmlElementNode = {
            type: "element",
            tag,
            attrs,
            children: [],
            parent: currentParent(),
          };

          currentParent().children.push(element);
          index = end + 1;

          if (!selfClosing && (tag === "script" || tag === "style")) {
            const closePattern = new RegExp(`</${tag}\\s*>`, "i");
            const rest = html.slice(index);
            const closeMatch = closePattern.exec(rest);

            if (closeMatch) {
              const text = rest.slice(0, closeMatch.index);
              element.children.push({ type: "text", text });
              index += closeMatch.index + closeMatch[0].length;
            } else {
              element.children.push({ type: "text", text: rest });
              index = html.length;
            }

            continue;
          }

          if (!selfClosing && !VOID_TAGS.has(tag)) {
            stack.push(element);
          }

          continue;
        }
      }
    }

    const nextTag = html.indexOf(
      "<",
      html[index] === "<" ? index + 1 : index,
    );
    const end = nextTag === -1 ? html.length : nextTag;
    const text = html.slice(index, end);

    if (text) {
      currentParent().children.push({ type: "text", text });
    }

    index = end;
  }

  return root;
}

export function getAttr(
  node: HtmlElementNode,
  name: string,
): string | null {
  const key = name.toLowerCase();

  return Object.prototype.hasOwnProperty.call(node.attrs, key)
    ? node.attrs[key]
    : null;
}

export function hasAttr(node: HtmlElementNode, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    node.attrs,
    name.toLowerCase(),
  );
}

export function elementLabel(node: HtmlElementNode): string {
  return `${getAttr(node, "id") ?? ""} ${getAttr(node, "class") ?? ""}`.trim();
}

export function textContent(node: HtmlNode): string {
  if (node.type === "text") {
    return decodeHtmlEntities(node.text);
  }

  if (node.tag === "script" || node.tag === "style") {
    return "";
  }

  return node.children
    .map((child) => textContent(child))
    .filter((part) => part !== "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

export function rawTextContent(node: HtmlNode): string {
  if (node.type === "text") {
    return decodeHtmlEntities(node.text);
  }

  if (node.tag === "script" || node.tag === "style") {
    return "";
  }

  return node.children.map((child) => rawTextContent(child)).join("");
}

export function walkElements(
  node: HtmlNode,
  visit: (element: HtmlElementNode) => void,
): void {
  if (node.type !== "element") {
    return;
  }

  visit(node);

  for (const child of node.children) {
    walkElements(child, visit);
  }
}

export function findElements(
  root: HtmlNode,
  predicate: (element: HtmlElementNode) => boolean,
): HtmlElementNode[] {
  const found: HtmlElementNode[] = [];

  walkElements(root, (element) => {
    if (element.tag !== "#document" && predicate(element)) {
      found.push(element);
    }
  });

  return found;
}

export function closestElement(
  node: HtmlNode,
  predicate: (element: HtmlElementNode) => boolean,
): HtmlElementNode | null {
  let current: HtmlElementNode | null =
    node.type === "element" ? node : null;

  while (current) {
    if (current.tag !== "#document") {
      if (predicate(current)) {
        return current;
      }
    }

    current = current.parent;
  }

  return null;
}

export function isHiddenElement(element: HtmlElementNode): boolean {
  for (let node: HtmlElementNode | null = element; node; node = node.parent) {
    if (node.tag === "#document") {
      break;
    }

    if (hasAttr(node, "hidden")) {
      return true;
    }

    if ((getAttr(node, "aria-hidden") ?? "").toLowerCase() === "true") {
      return true;
    }

    const style = (getAttr(node, "style") ?? "").toLowerCase();

    if (
      /display\s*:\s*none/.test(style) ||
      /visibility\s*:\s*hidden/.test(style)
    ) {
      return true;
    }
  }

  return false;
}
