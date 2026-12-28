import type { VoteIssue } from "@cs2go/protocol";

export type Ballot = {
  issue: VoteIssue;
  caller: string;
  target: string;
  /** Players on the caller's side when a kick was called; undefined opens the vote to everyone. */
  voters?: Set<string>;
  choices: Map<string, boolean>;
  remaining: number;
  result?: "passed" | "failed";
  reason?: string;
};
/** Resolves a yes/no vote as soon as the outcome is certain, or when time runs out. */
export function decideBallot(yes: number, no: number, voters: number, expired: boolean) {
  if (yes * 2 > voters) return { result: "passed" } as const;
  if (yes + no < voters && !expired && no * 2 < voters) return undefined;
  if ((yes + no) * 2 <= voters)
    return { result: "failed", reason: "Not enough players voted." } as const;
  return yes > no
    ? ({ result: "passed" } as const)
    : ({ result: "failed", reason: "Yes votes must exceed No votes." } as const);
}
