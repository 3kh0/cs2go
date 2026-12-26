import { assetUrl } from "./asset-url";

/** CS2 searches every settings label by regular expression per word, then jumps to the row. */
export function setupSettingsSearch(
  panel: HTMLElement,
  host: HTMLElement,
  open: (row: HTMLElement) => void,
) {
  panel.innerHTML = `<div class="settings-search"><img src="${assetUrl("/ui/settings/search.svg")}" alt=""><input id="settings-query" type="text" placeholder="Type search here" aria-label="Search settings" autocomplete="off" spellcheck="false"></div><div class="settings-results"></div>`;
  const input = panel.querySelector<HTMLInputElement>("input")!;
  const results = panel.querySelector<HTMLElement>(".settings-results")!;
  input.oninput = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    results.replaceChildren();
    if (!words.length) return;
    for (const row of host.querySelectorAll<HTMLElement>(".settings-row")) {
      const text = row.querySelector("span")!.textContent!;
      if (!words.every((word) => text.toLowerCase().includes(word))) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text;
      button.onclick = () => open(row);
      results.append(button);
    }
  };
  return () => input.focus();
}
