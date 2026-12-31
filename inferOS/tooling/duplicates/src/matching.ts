// The rules for deciding what counts as a duplicate. No I/O: everything here is a pure function.

/** The law this tool enforces, and the name of its CI check. */
export const RULE_ID = "inferOS-workflow-02-no-duplicates";

/** A function found in the current source tree. */
export interface IndexedFunction {
  /** Path from the repository root, with forward slashes. */
  readonly file: string;
  /** Name qualified by what encloses it, such as `Cart.total`. Unique within the file. */
  readonly symbol: string;
  /** First line, counted from 1. */
  readonly line: number;
  /** Last line, counted from 1. */
  readonly endLine: number;
  /** Source without comments or original formatting, with local names replaced. */
  readonly text: string;
  /** SHA-256 of `text`. */
  readonly fingerprint: string;
}

/** An existing function that a checked function resembles. */
export interface Match {
  readonly existing: IndexedFunction;
  /** Cosine similarity, at most 1. */
  readonly similarity: number;
}

/** A checked function and everything it resembles, best match first. */
export interface Finding {
  readonly checked: IndexedFunction;
  readonly matches: readonly Match[];
}

/** One reviewed exception: this pair may stay as it is while neither function changes. */
export interface Acceptance {
  readonly functions: readonly [string, string];
  readonly fingerprints: readonly [string, string];
  readonly reason: string;
}

/** Looks up the unit-length embedding of a function by its fingerprint. */
export type VectorLookup = (fingerprint: string) => Float32Array;

/** Names a function the way findings and acceptances do: `path/to/file.ts#Class.method`. */
export function functionId(fn: IndexedFunction): string {
  return `${fn.file}#${fn.symbol}`;
}

/** Cosine similarity of two unit-length vectors. */
export function similarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length) throw new RangeError(`vector lengths differ: ${a.length} and ${b.length}`);
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

/** True when the two are the same function, or one is written inside the other. */
function overlaps(a: IndexedFunction, b: IndexedFunction): boolean {
  if (a.file !== b.file) return false;
  return (a.line <= b.line && a.endLine >= b.endLine) || (b.line <= a.line && b.endLine >= a.endLine);
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\n${b}` : `${b}\n${a}`;
}

/** Identifies a pair by both names and both contents, so an acceptance lapses when any of them changes. */
function reviewedPairKey(a: IndexedFunction, b: IndexedFunction): string {
  return pairKey(`${functionId(a)}@${a.fingerprint}`, `${functionId(b)}@${b.fingerprint}`);
}

/**
 * Compares each checked function with the whole tree.
 *
 * A pair is reported once, even when both of its functions are being checked. Pairs covered by an
 * acceptance are left out.
 */
export function findDuplicates(options: {
  readonly checked: readonly IndexedFunction[];
  readonly tree: readonly IndexedFunction[];
  readonly vectorOf: VectorLookup;
  readonly threshold: number;
  readonly acceptances: readonly Acceptance[];
}): Finding[] {
  const { checked, tree, vectorOf, threshold, acceptances } = options;
  const accepted = new Set(
    acceptances.map(({ functions: [a, b], fingerprints: [x, y] }) => pairKey(`${a}@${x}`, `${b}@${y}`)),
  );
  const reported = new Set<string>();
  const candidates = tree.map((existing) => ({ existing, vector: vectorOf(existing.fingerprint) }));

  const findings: Finding[] = [];
  for (const fn of checked) {
    const vector = vectorOf(fn.fingerprint);
    const matches: Match[] = [];
    for (const candidate of candidates) {
      const score = similarity(vector, candidate.vector);
      if (score < threshold || overlaps(fn, candidate.existing)) continue;
      const key = reviewedPairKey(fn, candidate.existing);
      if (accepted.has(key) || reported.has(key)) continue;
      reported.add(key);
      matches.push({ existing: candidate.existing, similarity: Math.min(score, 1) });
    }
    if (matches.length > 0) {
      matches.sort((a, b) => b.similarity - a.similarity);
      findings.push({ checked: fn, matches });
    }
  }
  return findings;
}

/** Separates the matches at or above `threshold` from the ones below it. */
export function splitAtThreshold(findings: readonly Finding[], threshold: number): { above: Finding[]; below: Finding[] } {
  const keep = (wanted: (match: Match) => boolean) =>
    findings
      .map(({ checked, matches }) => ({ checked, matches: matches.filter(wanted) }))
      .filter(({ matches }) => matches.length > 0);
  return { above: keep(({ similarity }) => similarity >= threshold), below: keep(({ similarity }) => similarity < threshold) };
}

/** Acceptances that no longer describe two functions in the tree, and so should be deleted. */
export function lapsedAcceptances(
  acceptances: readonly Acceptance[],
  tree: readonly IndexedFunction[],
): Acceptance[] {
  const current = new Set(tree.map((fn) => `${functionId(fn)}@${fn.fingerprint}`));
  return acceptances.filter(({ functions, fingerprints }) =>
    functions.some((id, i) => !current.has(`${id}@${fingerprints[i]}`)),
  );
}
