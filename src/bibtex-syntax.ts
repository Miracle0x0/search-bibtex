// Delimiters inside braced or quoted values are part of the field text. In
// particular, the quote in a TeX accent such as G{\"o}del is not a string quote.
function* topLevelDelimiters(text: string, start: number, delimiter: string): Generator<number> {
  let braces = 0;
  let parentheses = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      i++;
      continue;
    }
    if (char === "{") {
      braces++;
    } else if (braces > 0) {
      if (char === "}") braces--;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (!quoted) {
      if (char === "(" && delimiter !== "}") parentheses++;
      else if (char === ")" && parentheses > 0) parentheses--;
      else if (char === delimiter && parentheses === 0) yield i;
    }
  }
}

// Decode accent commands for display and title comparison. The citation itself
// keeps the publisher's original TeX spelling.
const combiningAccent: Record<string, string> = {
  "'": "\u0301", '"': "\u0308", "\x60": "\u0300", "^": "\u0302", "~": "\u0303",
  "=": "\u0304", ".": "\u0307", u: "\u0306", v: "\u030c", H: "\u030b",
  c: "\u0327", k: "\u0328", r: "\u030a", b: "\u0331", d: "\u0323"
};

const texSymbols: Record<string, string> = {
  textquoteright: "’", textquoteleft: "‘", textquotedblright: "”", textquotedblleft: "“",
  textquotesingle: "'", textquotedbl: '"', textendash: "–", textemdash: "—",
  textasciitilde: "~", textasciicircum: "^", textbackslash: "\\",
  ae: "æ", AE: "Æ", oe: "œ", OE: "Œ", aa: "å", AA: "Å", o: "ø", O: "Ø", ss: "ß",
  l: "ł", L: "Ł", LaTeX: "LaTeX", TeX: "TeX"
};

export function bibtexDisplayText(value: string): string {
  return value
    .replace(/\\(["'\x60^~=.]|[uvHckrbd]\b)\s*(?:\{(\\[ij]|[a-zA-Z])\}|([a-zA-Z]))/g,
      (_match, accent: string, braced: string | undefined, bare: string) =>
        (braced ?? bare).replace("\\", "") + combiningAccent[accent])
    .replace(/\\(?:text(?:tt|rm|bf|it|sf|sc)|emph)(?=\{)/g, "")
    .replace(/\\([A-Za-z]+)(?:\{\})?/g, (command, name: string) =>
      Object.hasOwn(texSymbols, name) ? texSymbols[name] : command)
    .replace(/\\([&_%#$])/g, "$1")
    .replace(/[{}]/g, "")
    .normalize("NFC");
}

export function findFirstEntryEnd(text: string, bodyStart: number, openDelimiter: string): number {
  const end = topLevelDelimiters(text, bodyStart, openDelimiter === "{" ? "}" : ")").next();
  return end.done ? -1 : end.value;
}

export function findTopLevelComma(text: string): number {
  const comma = topLevelDelimiters(text, 0, ",").next();
  return comma.done ? -1 : comma.value;
}

export function parseBibtexFieldPairs(text: string): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  let start = 0;
  for (const end of [...topLevelDelimiters(text, 0, ","), text.length]) {
    const field = text.slice(start, end);
    start = end + 1;
    const equals = field.indexOf("=");
    if (equals < 0) continue;
    const name = field.slice(0, equals).trim().toLowerCase();
    const value = field.slice(equals + 1).trim();
    if (name && value) pairs.push([name, value]);
  }
  return pairs;
}

export function parseBibtexLikeText(value: string): { entryType: string; citationKey?: string; fields: Array<[string, string]> } | undefined {
  const header = value.match(/^@([A-Za-z][A-Za-z0-9_-]*)\s*([({])/);
  if (!header || findFirstEntryEnd(value, header[0].length, header[2]) !== value.length - 1) {
    return undefined;
  }
  const body = value.slice(header[0].length, -1);
  const comma = findTopLevelComma(body);
  const key = comma < 0 ? body : body.slice(0, comma);
  return {
    entryType: header[1],
    citationKey: key.trim() || undefined,
    fields: comma < 0 ? [] : parseBibtexFieldPairs(body.slice(comma + 1))
  };
}
