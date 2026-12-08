const words = new Intl.Segmenter(undefined, { granularity: "word" });

type Part = [text: string, changed: boolean];
type Highlights = [Part[], Part[]];

interface HighlightInput {
  key?: string;
  before?: string;
  after?: string;
  changeKind: string;
  canExpand?: boolean;
  creators?: [string[], string[]];
}

function wordParts(value: string): Part[] {
  return Array.from(words.segment(value), ({ segment }) => [segment, !/^\s+$/.test(segment)]);
}

function matchWords(before: Part[], after: Part[]): void {
  // Separators stay visible but do not influence which words or names match.
  const left = before.filter(([, changed]) => changed);
  const right = after.filter(([, changed]) => changed);
  let leftEnd = left.length;
  let rightEnd = right.length;
  let start = 0;
  while (start < leftEnd && start < rightEnd && left[start][0] === right[start][0]) {
    left[start][1] = right[start][1] = false;
    start++;
  }
  while (leftEnd > start && rightEnd > start && left[leftEnd - 1][0] === right[rightEnd - 1][0]) {
    left[--leftEnd][1] = right[--rightEnd][1] = false;
  }

  const a = left.slice(start, leftEnd);
  const b = right.slice(start, rightEnd);
  if (a.length && b.length) {
    // Each cell records the longest common subsequence of the two remaining ranges.
    const matches = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        matches[i][j] = a[i][0] === b[j][0] ? 1 + matches[i + 1][j + 1]
          : Math.max(matches[i + 1][j], matches[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i][0] === b[j][0]) {
        a[i][1] = b[j][1] = false;
        i++;
        j++;
      } else if (matches[i + 1][j] >= matches[i][j + 1]) {
        i++;
      } else {
        j++;
      }
    }
  }
}

function changedLines(value: string, other: string): Part[] {
  if (!value) return [];
  const counts = new Map<string, number>();
  for (const line of other ? other.split("\n") : []) counts.set(line, (counts.get(line) ?? 0) + 1);
  return value.split("\n").flatMap<Part>((line, index) => {
    const remaining = counts.get(line) ?? 0;
    counts.set(line, remaining - 1);
    return [[index ? "\n" : "", false], [line, remaining <= 0]];
  });
}

function mergeWordHighlights(parts: Part[]): Part[] {
  const result: Part[] = [];
  let run = "";
  let space = "";
  for (const [text, changed] of parts) {
    if (changed) {
      run += space + text;
      space = "";
    } else if (run && /^\s+$/.test(text)) {
      space += text;
    } else {
      if (run) result.push([run, true]);
      result.push([space + text, false]);
      run = "";
      space = "";
    }
  }
  if (run) result.push([run, true]);
  if (space) result.push([space, false]);
  return result;
}

interface CreatorMatch {
  oldIndex: number;
  newIndex: number;
  previous?: CreatorMatch;
}

function matchCreators(before: string[], after: string[]): Highlights {
  const positions = new Map<string, number[]>();
  before.forEach((name, index) => {
    const indexes = positions.get(name);
    if (indexes) indexes.push(index);
    else positions.set(name, [index]);
  });
  const cursors = new Map<string, number>();
  const tails: CreatorMatch[] = [];
  // Pair repeated display names by occurrence, then match the longest ordered
  // sequence of those pairs in O((N + M) log M) time and linear space.
  after.forEach((name, newIndex) => {
    const occurrence = cursors.get(name) ?? 0;
    cursors.set(name, occurrence + 1);
    const oldIndex = positions.get(name)?.[occurrence];
    if (oldIndex === undefined) return;
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const middle = Math.floor((lo + hi) / 2);
      if (tails[middle].oldIndex < oldIndex) lo = middle + 1;
      else hi = middle;
    }
    tails[lo] = { oldIndex, newIndex, previous: tails[lo - 1] };
  });
  const oldMatches = new Set<number>();
  const newMatches = new Set<number>();
  for (let pair = tails.at(-1); pair; pair = pair.previous) {
    oldMatches.add(pair.oldIndex);
    newMatches.add(pair.newIndex);
  }
  const parts = (names: string[], matches: Set<number>) => names.flatMap<Part>((name, index) => {
    const part: Part = [name, !matches.has(index)];
    return index ? [["; ", false], part] : [part];
  });
  return [parts(before, oldMatches), parts(after, newMatches)];
}

export function diffHighlights({
  key, before = "", after = "", changeKind, canExpand, creators
}: HighlightInput): Highlights | undefined {
  if (key === "extra") {
    if (!before || !after) return undefined;
    return [changedLines(before, after), changedLines(after, before)];
  }
  if (changeKind !== "replaced") return undefined;
  if (creators) return matchCreators(...creators);
  if (canExpand) return undefined;
  const left = wordParts(before);
  const right = wordParts(after);
  matchWords(left, right);
  return [mergeWordHighlights(left), mergeWordHighlights(right)];
}
