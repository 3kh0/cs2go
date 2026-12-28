import { MAPS, MAP_IDS, type MapId, type MatchVote, type VoteIssue } from "@cs2go/protocol";
import { assetUrl } from "./asset-url";
import type { Game } from "./game";

const icon = (name: string) => assetUrl(`/ui/pause/${name}.svg`);
const pauseButton = (id: string, name: string, label: string) =>
  `<button id="${id}"><img src="${icon(name)}" alt="">${label}</button>`;

export const pauseToolbarMarkup =
  () => `<nav class="pause-toolbar" aria-label="Match menu">${pauseButton("resume", "resume", "Resume game")}${pauseButton("pause-teams", "choose-team", "Choose team")}${pauseButton("pause-vote", "call-vote", "Call vote ...")}${pauseButton("leave", "leave", "Exit to main menu")}</nav>
<div id="vote-menu" role="menu" aria-label="Call vote" hidden><button role="menuitem" data-vote="map"><img src="${icon("vote-map")}" alt="">Change Map...</button><button role="menuitem" data-vote="kick"><img src="${icon("vote-kick")}" alt="">Kick Player...</button></div>
<section id="vote-choices" class="popup-overlay hidden" role="dialog" aria-modal="true" aria-labelledby="vote-choices-title"><div class="home-popup"><h2 id="vote-choices-title"></h2><div class="vote-choice-list"></div><div class="home-popup-actions"><button id="vote-cancel">CANCEL</button></div></div></section>`;

export const matchVoteMarkup =
  () => `<section id="match-vote" role="status" aria-label="Vote" hidden><header><img src="${icon("vote")}" alt=""><span></span></header><div class="vote-body"><p></p><div class="vote-counts"><span class="yes"><img src="${icon("yes")}" alt="Yes"><b></b></span><span class="no"><img src="${icon("no")}" alt="No"><b></b></span></div></div>
<footer><span class="vote-keys"><button data-cast="yes"><b>F1</b> for YES</button><button data-cast="no"><b>F2</b> for NO</button></span><span class="vote-cast"></span></footer></section>`;

/** context_menu_vote.vjs and hudvote.vxml from CS2 1.42.0.1. */
export function setupMatchVote(game: Game, changeMap: (map: MapId) => void) {
  const el = (id: string) => document.getElementById(id)!;
  const opener = el("pause-vote");
  const menu = el("vote-menu");
  const popup = el("vote-choices");
  const list = popup.querySelector<HTMLElement>(".vote-choice-list")!;
  const panel = el("match-vote");
  let active = false;
  let hide: ReturnType<typeof setTimeout> | undefined;

  const kickTargets = () => {
    const connection = game.network?.connection;
    if (!connection) return [];
    return connection.players.filter(
      (player) =>
        !player.bot &&
        player.id !== connection.id &&
        (game.mode === "deathmatch" || player.team === game.team),
    );
  };
  const closeMenu = () => {
    menu.hidden = true;
    opener.setAttribute("aria-expanded", "false");
  };
  const closeChoices = () => popup.classList.add("hidden");

  function call(issue: VoteIssue) {
    if (!game.network) {
      if (issue.kind === "map") changeMap(issue.map);
      return;
    }
    if (!game.network.connection.callVote(issue))
      game.notices.showAlert("Wait for the connection to recover before calling a vote.");
    void game.lock();
  }
  function choose(kind: VoteIssue["kind"]) {
    closeMenu();
    el("vote-choices-title").textContent = kind === "map" ? "Change Map..." : "Kick Player...";
    const choices: { name: string; image: string; issue: VoteIssue }[] =
      kind === "map"
        ? MAP_IDS.filter((map) => map !== game.mapId).map((map) => ({
            name: MAPS[map].name,
            image: assetUrl(`/ui/home/${map}-emblem.svg`),
            issue: { kind, map },
          }))
        : kickTargets().map(({ id, name }) => ({
            name,
            image: icon("player"),
            issue: { kind, player: id },
          }));
    list.replaceChildren(
      ...choices.map(({ name, image, issue }) => {
        const button = document.createElement("button");
        const picture = document.createElement("img");
        picture.src = image;
        picture.alt = "";
        button.append(picture, name);
        button.onclick = () => {
          closeChoices();
          call(issue);
        };
        return button;
      }),
    );
    popup.classList.remove("hidden");
    (list.querySelector("button") ?? el("vote-cancel")).focus();
  }

  opener.setAttribute("aria-haspopup", "menu");
  opener.setAttribute("aria-expanded", "false");
  opener.onclick = () => {
    if (!menu.hidden) {
      closeMenu();
      return;
    }
    menu.querySelector<HTMLButtonElement>('[data-vote="kick"]')!.disabled = !kickTargets().length;
    menu.hidden = false;
    opener.setAttribute("aria-expanded", "true");
    const bar = opener.getBoundingClientRect();
    menu.style.left = `${bar.left}px`;
    menu.style.top = `${bar.bottom}px`;
    menu.querySelector("button")!.focus();
  };
  for (const button of menu.querySelectorAll<HTMLButtonElement>("[data-vote]"))
    button.onclick = () => choose(button.dataset.vote as VoteIssue["kind"]);
  document.addEventListener("pointerdown", (event) => {
    if (!(event.target as Element).closest("#vote-menu, #pause-vote")) closeMenu();
  });
  const cancel = () => {
    closeChoices();
    opener.focus();
  };
  el("vote-cancel").onclick = cancel;
  const cycle = (event: KeyboardEvent, root: HTMLElement, by: number) => {
    event.preventDefault();
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button:enabled")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + by + buttons.length) % buttons.length]!.focus();
  };
  for (const [root, close] of [
    [
      menu,
      () => {
        closeMenu();
        opener.focus();
      },
    ],
    [popup, cancel],
  ] as const)
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (["Tab", "ArrowDown", "ArrowUp"].includes(event.key))
        cycle(event, root, event.key === "ArrowUp" || event.shiftKey ? -1 : 1);
    });

  const cast = (yes: boolean) => {
    if (active && !panel.dataset.cast) game.network?.connection.castVote(yes);
  };
  for (const button of panel.querySelectorAll<HTMLButtonElement>("[data-cast]"))
    button.onclick = () => cast(button.dataset.cast === "yes");
  document.addEventListener("keydown", (event) => {
    if (!active || (event.code !== "F1" && event.code !== "F2")) return;
    event.preventDefault();
    cast(event.code === "F1");
  });

  function close() {
    clearTimeout(hide);
    active = false;
    panel.hidden = true;
    closeMenu();
    closeChoices();
  }
  return {
    close,
    update(vote: MatchVote) {
      clearTimeout(hide);
      active = !vote.result;
      panel.hidden = false;
      panel.dataset.result = vote.result ?? "";
      panel.dataset.cast = vote.choice === undefined ? "" : vote.choice ? "yes" : "no";
      panel
        .querySelector("header img")!
        .setAttribute(
          "src",
          icon(vote.result ? (vote.result === "passed" ? "yes" : "no") : "vote"),
        );
      panel.querySelector("header span")!.textContent = vote.result
        ? vote.result === "passed"
          ? "Vote Passed!"
          : "Vote Failed"
        : `Vote by: ${vote.caller}`;
      const map = vote.issue.kind === "map";
      panel.querySelector("p")!.textContent =
        vote.reason ??
        (vote.result
          ? `${map ? "Changing level to" : "Kicking player:"} ${vote.target}...`
          : `${map ? "Change current level to" : "Kick player:"} ${vote.target}?`);
      panel.querySelector(".yes b")!.textContent = String(vote.yes);
      panel.querySelector(".no b")!.textContent = String(vote.no);
      panel.querySelector(".vote-cast")!.textContent =
        vote.choice === undefined ? "" : `You voted: ${vote.choice ? "Yes" : "No"}`;
      // the panel outlives a dropped connection only until the vote would have closed
      hide = setTimeout(
        () => {
          active = false;
          panel.hidden = true;
        },
        vote.result ? 4000 : (vote.remaining + 2) * 1000,
      );
    },
  };
}
