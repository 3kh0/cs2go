import { assetUrl } from "./asset-url";
import { setupControlSettings } from "./control-settings";
import type { Game } from "./game";
import { setupGraphicsSettings } from "./graphics-controls";
import { applyCrosshair, presentationDefaults } from "./presentation-settings";
import { radarRanges } from "./radar-settings";
import { coreSettingsDefaults } from "./settings-defaults";
import { promptSettingsReload, saveAndCloseSettings } from "./settings-reload";
import { settingRows, yesNo, type SettingRow } from "./settings-rows";
import { setupSettingsSearch } from "./settings-search";
import { setupSettingsTooltips } from "./settings-tooltips";
import "./settings-page.css";
import { viewmodelPresets, viewmodelRanges } from "./viewmodel-settings";

const tabs = [
  ["search", "Search"],
  ["video", "Video"],
  ["audio", "Audio"],
  ["game", "Game"],
  ["keyboard", "Keyboard / Mouse"],
  ["crosshair", "Crosshair"],
] as const;
type Tab = (typeof tabs)[number][0];
const crosshairMaps = ["dust2", "mirage", "inferno", "nuke", "cache"];
const percent = { min: 0, max: 100, step: 1, unit: "%" };

const radarSlider = (key: keyof typeof radarRanges, label: string, help?: string): SettingRow => ({
  key,
  label,
  help,
  min: radarRanges[key][0],
  max: radarRanges[key][1],
  step: 0.01,
  digits: 2,
});
const viewmodelSlider = (key: keyof typeof viewmodelRanges, label: string): SettingRow => ({
  key,
  label,
  min: viewmodelRanges[key][0],
  max: viewmodelRanges[key][1],
  step: key === "viewmodelFov" ? 1 : 0.1,
  digits: key === "viewmodelFov" ? 0 : 1,
});
const radarRows: SettingRow[] = [
  { section: "Radar" },
  {
    key: "radarCentered",
    label: "Radar Centers The Player",
    options: yesNo,
    help: "Toggles between a radar that is centered around the player or best fit.",
  },
  {
    key: "radarRotate",
    label: "Radar Is Rotating",
    options: yesNo,
    help: "Toggles between a radar that rotates and a radar with a fixed orientation.",
  },
  {
    key: "radarMapBlend",
    label: "Radar Hud Map Blends With Background",
    options: yesNo,
    help: "Blend the radar Hud map colors with the background environment.",
  },
  {
    key: "radarBlur",
    label: "Blur Background",
    options: yesNo,
    help: "Blur the background shown behind the radar.",
  },
  radarSlider(
    "radarBackgroundAlpha",
    "Radar Hud Background Opacity",
    "Adjusts the opacity of the Hud radar background environment.",
  ),
  radarSlider(
    "radarHudScale",
    "Radar Hud Size",
    "Adjusts the size of the radar relative to other Hud elements.",
  ),
  radarSlider(
    "radarScale",
    "Radar Map Zoom",
    "Map Zoom impacts the amount of the map that is visible on the radar.",
  ),
  radarSlider(
    "radarAlternateScale",
    "Radar Map Alternate Zoom",
    "An alternate level of Map Zoom that you can toggle between using a key",
  ),
  {
    key: "radarSquareScoreboard",
    label: "Toggle Square Shape With Scoreboard",
    options: yesNo,
    help: "If set to Yes, the radar will toggle to square and display the whole map when the scoreboard is visible.",
  },
  {
    key: "radarSquare",
    label: "Force Square Shape",
    options: yesNo,
    help: "Force radar shape to always be square and display the whole map.",
  },
  {
    key: "radarDynamic",
    label: "Radar Is Zooming Dynamically",
    options: yesNo,
    help: "Toggles between a radar that scales dynamically to encompass all detected elements and one with fixed scale.",
  },
  {
    key: "radarSquareSpectator",
    label: "Square Radar While Spectating",
    options: yesNo,
    help: "Display the whole map while observing a player after death.",
  },
  {
    key: "radarSpectatorAll",
    label: "Show All Players While Spectating",
    options: yesNo,
    help: "Show all players during unrestricted Casual spectating. Competitive team visibility still applies.",
  },
  radarSlider("radarIconScale", "Radar Icon Size"),
];

function viewmodelPosition(game: Game, refresh: () => void) {
  const row = document.createElement("label");
  row.className = "settings-row";
  row.innerHTML = `<span>Viewmodel Position</span><select id="viewmodel-position"><option value="desktop">Desktop</option><option value="classic">Classic</option><option value="custom" disabled>Custom</option></select>`;
  const select = row.querySelector("select")!;
  select.onchange = () => {
    Object.assign(game.settings, viewmodelPresets[select.value as keyof typeof viewmodelPresets]);
    game.saveSettings();
    refresh();
  };
  const sync = () => {
    const preset = Object.entries(viewmodelPresets).find(([, values]) =>
      Object.entries(values).every(
        ([key, value]) => game.settings[key as keyof typeof values] === value,
      ),
    );
    select.value = preset?.[0] ?? "custom";
  };
  return { row, sync };
}

function teamRow() {
  const row = document.createElement("label");
  row.className = "settings-row";
  row.innerHTML = `<span>Play As</span><select id="agent-team"><option value="ct">Counter-Terrorist</option><option value="t">Terrorist</option></select>`;
  return row;
}

function crosshairEditor() {
  const editor = document.createElement("div");
  editor.className = "crosshair-editor";
  editor.innerHTML = `<button type="button" class="crosshair-map" aria-label="Previous background"></button><div id="crosshair-preview" class="crosshair-shape"><i></i><i></i><i></i><i></i><b></b></div><button type="button" class="crosshair-map" aria-label="Next background"></button>`;
  let index = 0;
  const step = (offset: number) => {
    index = (index + offset + crosshairMaps.length) % crosshairMaps.length;
    editor.style.backgroundImage = `url("${assetUrl(`/ui/settings/crosshair-${crosshairMaps[index]}.webp`)}")`;
  };
  const [previous, next] = editor.querySelectorAll("button");
  previous.onclick = () => step(-1);
  next.onclick = () => step(1);
  step(0);
  return editor;
}

function confirmReset(name: string, onConfirm: () => void) {
  const settings = document.getElementById("settings")!;
  const overlay = document.createElement("section");
  overlay.id = "settings-reset-confirm";
  overlay.className = "popup-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "Reset");
  overlay.innerHTML = `<div class="home-popup"><h2>RESET</h2><p>Are you sure you want to reset your ${name} settings?</p><div class="home-popup-actions"><button type="button" class="confirm">RESET</button><button type="button">CANCEL</button></div></div>`;
  document.getElementById("app")!.append(overlay);
  settings.inert = true;
  const [yes, no] = overlay.querySelectorAll("button");
  const close = () => {
    settings.inert = false;
    overlay.remove();
    document.getElementById("settings-reset")!.focus();
  };
  yes.onclick = () => {
    close();
    onConfirm();
  };
  no.onclick = close;
  overlay.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.stopPropagation();
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      event.preventDefault();
      (document.activeElement === yes ? no : yes).focus();
    }
  });
  no.focus();
}

export function setupSettingsTabs(game: Game) {
  const settings = document.getElementById("settings")!;
  const host = settings.querySelector<HTMLElement>(".settings")!;
  const list = document.createElement("div");
  list.className = "settings-tabs";
  list.setAttribute("role", "tablist");
  list.setAttribute("aria-label", "Settings categories");
  host.append(list);
  const panels = {} as Record<Tab, HTMLElement>;
  const buttons = {} as Record<Tab, HTMLButtonElement>;
  for (const [id, name] of tabs) {
    const panel = document.createElement("section");
    panel.id = `settings-${id}`;
    panel.className = "settings-panel";
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", `tab-${id}`);
    host.append(panel);
    panels[id] = panel;
    const button = document.createElement("button");
    button.id = `tab-${id}`;
    button.type = "button";
    if (id === "search") {
      button.setAttribute("aria-label", name);
      button.innerHTML = `<img src="${assetUrl("/ui/settings/search.svg")}" alt="">`;
    } else button.textContent = name;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", panel.id);
    button.onclick = () => activate(id);
    list.append(button);
    buttons[id] = button;
  }
  const actions = document.createElement("div");
  actions.className = "settings-actions";
  actions.innerHTML = `<button type="button" id="settings-reset">Reset</button><button type="button" id="graphics-save">Apply Changes</button>`;
  host.append(actions);

  const defaults = { ...presentationDefaults, ...coreSettingsDefaults() } as Record<
    string,
    unknown
  >;
  const video = setupGraphicsSettings(panels.video, game);
  const audio = settingRows(panels.audio, game, [
    { section: "Audio" },
    { key: "volume", label: "Master Volume", ...percent },
    { key: "effectsVolume", label: "Effects Volume", ...percent },
    { section: "Music" },
    {
      key: "musicVolume",
      label: "Master Music Volume",
      help: "Overall music volume. Scales every music volume, for every game mode.",
      ...percent,
    },
  ]);
  const position = viewmodelPosition(game, () => gameRows.sync());
  const gameRows = settingRows(panels.game, game, [
    { section: "Hud" },
    {
      key: "hudHue",
      label: "HUD Color",
      help: "This color is applied to selected parts of the HUD, including health, armor and ammo.",
      min: 0,
      max: 360,
      step: 1,
      unit: "°",
    },
    { section: "Team" },
    { element: teamRow() },
    {
      key: "radarTeammateColors",
      label: "Show Player Colors in Competitive",
      options: [
        [1, "Show Colors"],
        [2, "Colors and Letters"],
        [0, "No"],
      ],
    },
    { section: "Item" },
    { element: position.row },
    viewmodelSlider("viewmodelFov", "Viewmodel Field of View"),
    viewmodelSlider("viewmodelOffsetX", "Viewmodel Offset X"),
    viewmodelSlider("viewmodelOffsetY", "Viewmodel Offset Y"),
    viewmodelSlider("viewmodelOffsetZ", "Viewmodel Offset Z"),
    ...radarRows,
    { section: "Game" },
    {
      key: "fov",
      label: "Field of View",
      help: "CS2 locks this to 90.",
      min: 75,
      max: 110,
      step: 1,
      unit: "°",
    },
    {
      key: "autoBunnyhop",
      id: "auto-bunnyhop",
      label: "Auto Bunnyhop",
      options: yesNo,
      help: "Hold Space to jump as soon as you land.",
    },
  ]);
  panels.game.addEventListener("input", (event) => {
    if (event.target instanceof HTMLInputElement) position.sync();
  });
  panels.game.addEventListener("change", position.sync);
  position.sync();
  const mouse = settingRows(panels.keyboard, game, [
    { section: "Keyboard & Mouse Settings" },
    {
      key: "sensitivity",
      label: "Mouse Sensitivity",
      min: 0.1,
      max: 8,
      step: 0.01,
      digits: 2,
    },
    {
      key: "rawInput",
      id: "raw-input",
      label: "Raw Input",
      options: yesNo,
      help: "Read mouse counts without OS acceleration, like CS2. Off by default on macOS, where browsers drop most raw mouse reports; for CS2-like aim there, turn off Pointer acceleration in System Settings, Mouse, Advanced.",
    },
  ]);
  const controls = setupControlSettings(panels.keyboard, game);
  const crosshair = settingRows(panels.crosshair, game, [
    { element: crosshairEditor() },
    { section: "Style Settings" },
    {
      key: "crosshairDynamic",
      label: "Style",
      options: [
        [false, "Static Cross"],
        [true, "Dynamic Cross"],
      ],
    },
    { key: "crosshairColor", label: "Color", color: true },
    { key: "crosshairOpacity", label: "Alpha", min: 10, max: 100, step: 1, unit: "%" },
    {
      key: "crosshairOutline",
      label: "Outline",
      options: [
        [true, "Full Outline"],
        [false, "No Outline"],
      ],
    },
    { key: "crosshairThickness", label: "Thickness", min: 1, max: 8, step: 1 },
    { key: "crosshairDot", label: "Center Dot", options: yesNo },
    { key: "crosshairLength", label: "Length", min: 1, max: 30, step: 1 },
    { key: "crosshairGap", label: "Gap", min: 0, max: 20, step: 1 },
    { key: "crosshairTStyle", label: "T Style", options: yesNo },
  ]);

  const resettable: Partial<
    Record<Tab, { name: string; parts: { sync: () => void; keys: string[]; reset?: () => void }[] }>
  > = {
    video: { name: "video", parts: [video] },
    audio: { name: "audio", parts: [audio] },
    game: { name: "game", parts: [gameRows, { sync: position.sync, keys: [] }] },
    keyboard: { name: "Keyboard / Mouse", parts: [mouse, controls] },
    crosshair: { name: "crosshair", parts: [crosshair] },
  };
  let current: Tab = "video";
  actions.querySelector<HTMLButtonElement>("#settings-reset")!.onclick = () => {
    const target = resettable[current];
    if (!target) return;
    confirmReset(target.name, () => {
      for (const { keys, reset } of target.parts) {
        for (const key of keys) (game.settings as Record<string, unknown>)[key] = defaults[key];
        reset?.();
      }
      game.saveSettings();
      target.parts.forEach(({ sync }) => sync());
      if (current === "video") promptSettingsReload(game);
    });
  };
  actions.querySelector<HTMLButtonElement>("#graphics-save")!.onclick = () =>
    saveAndCloseSettings(game, true);

  const focusSearch = setupSettingsSearch(panels.search, host, (row) => {
    const tab = tabs.find(([id]) => panels[id].contains(row))![0];
    activate(tab);
    if (tab === "video") video.reveal(row);
    row.scrollIntoView({ block: "center" });
    row.classList.remove("highlight");
    void row.offsetWidth;
    row.classList.add("highlight");
    row.querySelector<HTMLElement>("select, input, button")?.focus({ preventScroll: true });
  });
  function activate(tab: Tab) {
    current = tab;
    settings.dataset.category = tab;
    for (const [id] of tabs) {
      panels[id].hidden = id !== tab;
      buttons[id].setAttribute("aria-selected", String(id === tab));
      buttons[id].tabIndex = id === tab ? 0 : -1;
    }
    actions.hidden = tab === "search";
    actions.querySelector<HTMLElement>("#graphics-save")!.hidden = tab !== "video";
  }
  buttons.search.addEventListener("click", focusSearch);
  list.addEventListener("keydown", (event) => {
    const index = tabs.findIndex(([id]) => buttons[id] === document.activeElement);
    if (index < 0 || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    activate(tabs[next][0]);
    buttons[tabs[next][0]].focus();
  });
  setupSettingsTooltips(host);
  applyCrosshair(game.settings);
  activate("video");
}
