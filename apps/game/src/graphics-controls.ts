import { displayAspects } from "./display-settings";
import type { Game } from "./game";
import { graphicsPreset, graphicsPresets } from "./graphics-settings";
import { rendererDiagnostics } from "./renderer-diagnostics";
import { promptSettingsReload } from "./settings-reload";
import { settingRows } from "./settings-rows";

function element(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild as HTMLElement;
}

function displayModeRow() {
  const row = element(
    `<label class="settings-row"><span>Display Mode</span><select id="display-mode"><option value="windowed">Windowed</option><option value="fullscreen">Fullscreen</option></select></label>`,
  );
  const select = row.querySelector("select")!;
  const sync = () => (select.value = document.fullscreenElement ? "fullscreen" : "windowed");
  select.disabled = !document.fullscreenEnabled;
  select.onchange = async () => {
    try {
      if (select.value === "fullscreen") await document.documentElement.requestFullscreen();
      else if (document.fullscreenElement) await document.exitFullscreen();
    } catch {
      // the browser may refuse, sync puts the select back
    }
    sync();
  };
  document.addEventListener("fullscreenchange", sync);
  sync();
  return row;
}

function gpuStatus(game: Game) {
  const diagnostics = game.renderer
    ? rendererDiagnostics(game.renderer.getContext())
    : { name: "WebGL unavailable", software: false };
  const status = element(
    `<section id="renderer-status"><h3 class="settings-section-title">Active GPU</h3><p id="renderer-name"></p><p id="renderer-hint"></p><details><summary>Using the wrong GPU or seeing high CPU usage?</summary><p>In Edge, enable "Use graphics acceleration when available" in Settings, System and performance, then restart the browser. Open edge://gpu to check acceleration status.</p><p>On Windows laptops with multiple GPUs, open Settings, System, Display, Graphics, select your browser, choose Options, High performance, then restart the browser. The browser and OS choose the adapter; this game requests high performance.</p><p><a href="https://support.microsoft.com/en-us/windows/hardware/display-graphics/optimizations-for-windowed-games-in-windows-11" target="_blank" rel="noopener noreferrer">Windows graphics settings help</a></p></details></section>`,
  );
  status.querySelector("#renderer-name")!.textContent = diagnostics.name;
  status.querySelector("#renderer-hint")!.textContent = diagnostics.software
    ? "Software rendering detected. Enable browser graphics acceleration and check your GPU settings. The Laptop preset can reduce load in the meantime."
    : "High-performance GPU requested. This is the renderer reported by the game's WebGL context; the browser may hide its exact name.";
  return status;
}

/** Video tab, split into CS2's Video and Advanced Video pages. */
export function setupGraphicsSettings(panel: HTMLElement, game: Game) {
  const nav = element(
    `<div class="settings-subtabs" role="group" aria-label="Video settings pages"><button type="button">Video</button><button type="button">Advanced Video</button></div>`,
  );
  const pages = [document.createElement("div"), document.createElement("div")];
  const buttons = [...nav.querySelectorAll("button")];
  const open = (index: number) =>
    pages.forEach((page, i) => {
      page.hidden = i !== index;
      buttons[i].setAttribute("aria-pressed", String(i === index));
    });
  buttons.forEach((button, index) => (button.onclick = () => open(index)));
  panel.append(nav, ...pages);

  const reload = () => promptSettingsReload(game);
  const video = settingRows(pages[0], game, [
    { section: "Video" },
    {
      key: "aspectRatio",
      id: "aspect-ratio",
      label: "Aspect Ratio",
      options: [
        ["native", "Native"],
        ...Object.keys(displayAspects).map((aspect) => [aspect, `${aspect} Stretched`] as const),
      ],
      help: "Render the entire game, including the world, weapons, HUD and menus, at this ratio and stretch it to fill your display. Requires a reload.",
      onChange: reload,
    },
    {
      key: "resolutionLimit",
      label: "Resolution",
      options: [
        ...[720, 1080, 1440, 2160].map((lines) => [lines, `Up to ${lines}p`] as const),
        [0, "Native"],
      ],
      help: "Limit the rendering resolution while keeping the HUD sharp.",
    },
    { element: displayModeRow() },
    {
      key: "resolutionScale",
      label: "Render Scale",
      min: 50,
      max: 100,
      step: 5,
      unit: "%",
      help: "Render scale adjusts the resolution budget, keeping the HUD sharp. Lower this first if the game is slow at high screen resolutions.",
    },
  ]);

  const preset = element(
    `<label class="settings-row" data-settings-help="Apply a graphics preset. Individual changes switch the preset to Custom."><span>Current Video Values Preset</span><select id="quality"><option value="laptop">Laptop</option><option value="performance">Low</option><option value="balanced">Medium</option><option value="quality">High</option><option value="custom" disabled>Custom</option></select></label>`,
  );
  const quality = preset.querySelector("select")!;
  const vsync = element(
    `<label class="settings-row" data-settings-help="The browser synchronizes presentation to your display. Disabling VSync is not available here."><span>V-Sync</span><select disabled aria-label="VSync"><option>Browser Controlled</option></select></label>`,
  );
  const advanced = settingRows(pages[1], game, [
    { section: "Presets" },
    { element: preset },
    { section: "Advanced Video" },
    {
      key: "antialias",
      label: "Multisampling Anti-Aliasing Mode",
      options: [
        ["off", "None"],
        ["msaa", "MSAA"],
      ],
      help: "Smooth geometry edges. The browser picks the sample count. Requires a reload.",
      onChange: reload,
    },
    {
      key: "shadowDetail",
      label: "Global Shadow Quality",
      options: [
        ["off", "Off"],
        ["low", "Low"],
        ["medium", "Medium"],
        ["high", "High"],
      ],
      help: "Adjust shadow resolution. Lower settings reduce GPU usage.",
    },
    {
      key: "shadowFilter",
      label: "Shadow Filtering",
      options: [
        ["hard", "Hard"],
        ["soft", "Soft"],
      ],
      help: "Soften shadow edges. Available when shadows are enabled.",
    },
    {
      key: "textureQuality",
      id: "texture-quality",
      label: "Model / Texture Detail",
      options: [
        ["low", "Low"],
        ["medium", "Medium"],
        ["high", "High"],
      ],
      help: "Reduce texture resolution to lower GPU memory use. Original downloads and baked lighting stay unchanged.",
    },
    {
      key: "textureFiltering",
      label: "Texture Filtering Mode",
      options: [
        [1, "Bilinear"],
        ...[2, 4, 8, 16].map((samples) => [samples, `Anisotropic ${samples}X`] as const),
      ],
      help: "Sharpen textures on angled surfaces. Filtering is limited by your GPU.",
    },
    {
      key: "effectsDetail",
      label: "Smoke Detail",
      options: [
        ["low", "Low"],
        ["high", "High"],
      ],
      help: "Adjust smoke rendering quality. Gameplay obstruction and grenade physics stay unchanged.",
    },
    {
      key: "occlusionCulling",
      label: "Occlusion Culling",
      options: [
        ["on", "Enabled"],
        ["off", "Disabled"],
      ],
      help: "Skip map geometry that is hidden behind walls from your position. Turn off only if parts of the map flicker or vanish.",
    },
    {
      key: "startupLoad",
      label: "Startup CPU Use",
      options: [
        ["gentle", "Gentle"],
        ["standard", "Standard"],
      ],
      help: "Gentle limits model, texture and audio decoding concurrency. Applies on the next page load; it can take longer but reduces simultaneous CPU and memory work.",
    },
    { section: "Frame Pacing" },
    { element: vsync },
    {
      key: "fpsCap",
      id: "fps-cap",
      label: "Maximum FPS In Game",
      options: [
        [0, "Display Refresh"],
        ...[30, 60, 90, 120, 144, 165, 240, 360, 500].map((fps) => [fps, String(fps)] as const),
      ],
      help: "Set an upper limit for the frame rate while playing. Frame limits reduce GPU usage without changing the 128 Hz simulation.",
    },
    {
      key: "menuFpsCap",
      label: "Maximum FPS In Menus",
      options: [15, 30, 60, 120].map((fps) => [fps, String(fps)] as const),
      help: "Set an upper limit for the frame rate in menus to reduce GPU usage.",
    },
    { element: gpuStatus(game) },
  ]);

  const syncPreset = () => {
    quality.value = graphicsPreset(game.settings);
    pages[1].querySelector<HTMLSelectElement>("#shadowFilter")!.disabled =
      game.settings.shadowDetail === "off";
  };
  const sync = () => {
    video.sync();
    advanced.sync();
    syncPreset();
  };
  quality.onchange = () => {
    const selected = graphicsPresets[quality.value as keyof typeof graphicsPresets];
    const previousAntialias = game.settings.antialias;
    Object.assign(game.settings, selected);
    game.saveSettings();
    sync();
    if (game.settings.antialias !== previousAntialias) reload();
  };
  // rows save before change bubbles this far. a select fires input first, before its change handler
  // has read the new value, so only sliders may refresh the preset on input
  panel.addEventListener("change", syncPreset);
  panel.addEventListener("input", (event) => {
    if (event.target instanceof HTMLInputElement) syncPreset();
  });
  sync();
  open(0);
  return {
    sync,
    keys: [...video.keys, ...advanced.keys],
    reveal: (row: HTMLElement) => open(pages.findIndex((page) => page.contains(row))),
  };
}
