// Turns a verdict into text for people and agents, or JSON for the pipeline. Neither contains source code.

import type { CheckResult } from "./check.ts";
import { type Finding, functionId, type IndexedFunction, type Match, RULE_ID } from "./matching.ts";

/** Matches listed per function. The rest are counted. */
const SHOWN_MATCHES = 3;

const seconds = (milliseconds: number) => `${(milliseconds / 1000).toFixed(1)} s`;
const place = ({ file, line, symbol }: IndexedFunction) => ({ file, line, symbol });
const location = (fn: IndexedFunction) => `${fn.file}:${fn.line} ${fn.symbol}`;

/** The accepted.json entry that would permit a pair, with the reason left to fill in. */
function acceptanceFor(checked: IndexedFunction, { existing }: Match) {
  return {
    functions: [functionId(checked), functionId(existing)],
    fingerprints: [checked.fingerprint, existing.fingerprint],
    reason: "",
  };
}

function describeFinding({ checked, matches }: Finding): string[] {
  const lines = [location(checked)];
  for (const match of matches.slice(0, SHOWN_MATCHES)) {
    lines.push(`  resembles ${location(match.existing)} (similarity ${match.similarity.toFixed(3)})`);
  }
  if (matches.length > SHOWN_MATCHES) lines.push(`  and ${matches.length - SHOWN_MATCHES} more`);
  const [first] = matches;
  if (first) lines.push(`  to accept the first: ${JSON.stringify(acceptanceFor(checked, first))}`);
  return lines;
}

/** One line per pair. The pipeline shows lines that start with `note: ` even when the check passes. */
function describeNearLimit({ checked, matches }: Finding): string[] {
  return matches.map(({ existing, similarity }) =>
    `note: near the limit, CI may flag this: ${location(checked)} resembles ${location(existing)} (similarity ${similarity.toFixed(3)})`);
}

/** Formats a completed check for a terminal. */
export function formatText(result: CheckResult): string {
  const { findings, nearLimit, lapsed, index, compareMilliseconds } = result;
  const lines = findings.flatMap(describeFinding);
  if (findings.length > 0) {
    lines.push("Reuse the existing function, or see inferOS/docs/duplicates.md for how to accept a match.");
  }
  lines.push(...nearLimit.flatMap(describeNearLimit));
  for (const { functions } of lapsed) {
    lines.push(`accepted.json: the entry for ${functions.join(" and ")} no longer applies; delete it`);
  }
  lines.push(
    `${RULE_ID}: ${findings.length === 0 ? "passed" : `failed, ${findings.length} with duplicates`}` +
      ` (${index.distinct} functions, ${index.embedded} embedded in ${seconds(index.milliseconds)},` +
      ` compared in ${seconds(compareMilliseconds)})`,
  );
  return lines.join("\n");
}

const summarize = ({ checked, matches }: Finding) => ({
  ...place(checked),
  matches: matches.map(({ existing, similarity }) => ({ ...place(existing), similarity })),
});

/** Formats a completed check for the verification pipeline. */
export function formatJson(result: CheckResult): string {
  return JSON.stringify({
    rule: RULE_ID,
    status: result.findings.length === 0 ? "passed" : "failed",
    findings: result.findings.map(summarize),
    nearLimit: result.nearLimit.map(summarize),
    lapsedAcceptances: result.lapsed.map(({ functions }) => functions),
    index: result.index,
    compareMilliseconds: result.compareMilliseconds,
  });
}

/** Formats a check that reached no verdict. */
export function formatIncomplete(reason: string, json: boolean): string {
  return json
    ? JSON.stringify({ rule: RULE_ID, status: "incomplete", reason })
    : `${RULE_ID}: incomplete, ${reason}`;
}
