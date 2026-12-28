import { afterEach, expect, test, vi } from "vitest";
import { renderScoreboard, updateScoreboardClock } from "./scoreboard";

afterEach(() => vi.unstubAllGlobals());

function scoreboardDocument() {
  const makeNode = () => ({
    textContent: "",
    dataset: {},
    hidden: false,
    append: vi.fn(),
    setAttribute: vi.fn(),
    replaceChildren: vi.fn(),
  });
  const clock = makeNode();
  const heading = makeNode();
  const rows = makeNode();
  const root = { ...makeNode(), hidden: true, querySelector: () => heading };
  const nodes: Record<string, unknown> = {
    scoreboard: root,
    "scoreboard-clock": clock,
    "scoreboard-rows": rows,
  };
  vi.stubGlobal("document", {
    getElementById: (id: string) => nodes[id],
    createElement: makeNode,
    createDocumentFragment: makeNode,
  });
  return { clock, root, rows };
}

test("clock refresh crosses minute boundaries without replacing the scoreboard or revealing it", () => {
  const { clock, root, rows } = scoreboardDocument();
  updateScoreboardClock({ mode: "casual", seconds: 60 });
  expect(clock.textContent).toBe("1:00");
  updateScoreboardClock({ mode: "casual", seconds: 59 });
  expect(clock.textContent).toBe("0:59");
  updateScoreboardClock({ mode: "casual", seconds: 0 });
  expect(clock.textContent).toBe("0:00");
  expect(rows.replaceChildren).not.toHaveBeenCalled();
  expect(root.hidden).toBe(true);
});

test("unchanged clock refreshes preserve the text node and practice changes refresh immediately", () => {
  const { clock } = scoreboardDocument();
  let text = "1:00";
  const write = vi.fn((value: string) => {
    text = value;
  });
  Object.defineProperty(clock, "textContent", { get: () => text, set: write });
  updateScoreboardClock({ mode: "competitive", seconds: 60 });
  expect(write).not.toHaveBeenCalled();
  updateScoreboardClock({ mode: "practice", seconds: 60 });
  expect(text).toBe("∞");
  updateScoreboardClock({ mode: "practice", seconds: 59 });
  expect(write).toHaveBeenCalledTimes(1);
  updateScoreboardClock({ mode: "deathmatch", seconds: 59 });
  expect(text).toBe("0:59");
  expect(write).toHaveBeenCalledTimes(2);
});

test("full scoreboard renders still initialize the clock for callers without a separate refresh", () => {
  const { clock, rows } = scoreboardDocument();
  renderScoreboard({
    rows: [],
    mode: "deathmatch",
    teamMode: false,
    competitive: false,
    teamSize: 10,
    winTarget: 8,
    round: 1,
    seconds: 125,
    roundPause: false,
    scores: { ct: 0, t: 0 },
    history: [],
    planted: false,
  });
  expect(clock.textContent).toBe("2:05");
  expect(rows.replaceChildren).toHaveBeenCalledOnce();
});

test("missed rounds read as unknown and half scores come from the match score", () => {
  scoreboardDocument();
  type Node = { className: string; textContent: string; title?: string; children: Node[] };
  const nodes: Node[] = [];
  const base = document.createElement.bind(document);
  document.createElement = ((tag: string) => {
    const node = base(tag) as unknown as Node & { append(...items: Node[]): void };
    node.children = [];
    node.append = (...items) => void node.children.push(...items);
    Object.assign(node, {
      classList: { add() {} },
      style: { setProperty() {} },
      querySelector: () => null,
    });
    nodes.push(node);
    return node;
  }) as unknown as typeof document.createElement;
  const render = (
    round: number,
    scores: { ct: number; t: number },
    history: ({ winner: "ct" | "t"; reason: string } | undefined)[],
  ) => {
    nodes.length = 0;
    renderScoreboard({
      rows: [],
      mode: "competitive",
      teamMode: true,
      competitive: true,
      teamSize: 5,
      winTarget: 13,
      round,
      seconds: 10,
      roundPause: false,
      scores,
      history,
      planted: false,
    });
    return {
      halves: nodes
        .filter((node) => node.className === "half-score")
        .map((node) => node.children.map(({ textContent }) => textContent).join(" ")),
      titles: nodes.filter((n) => n.className.startsWith("round-slot ")).map((n) => n.title),
    };
  };
  const ct = { winner: "ct" as const, reason: "Time expired" };
  const late: (typeof ct | undefined)[] = [];
  late[3] = ct;
  const first = render(5, { ct: 3, t: 1 }, late);
  expect(first.halves).toEqual(["3 1st 1", "0 2nd 0"]);
  expect(first.titles.slice(0, 6)).toEqual([
    "Round 1: Result unknown",
    "Round 2: Result unknown",
    "Round 3: Result unknown",
    "Round 4: CT won - Time expired",
    "Round 5: In progress",
    "Round 6: Unplayed",
  ]);
  const second: (typeof ct | undefined)[] = [];
  second[12] = second[13] = ct;
  expect(render(15, { ct: 9, t: 5 }, second).halves).toEqual(["7 1st 5", "2 2nd 0"]);
  second[12] = undefined;
  expect(render(15, { ct: 9, t: 5 }, second).halves).toEqual(["- 1st -", "- 2nd -"]);
});
