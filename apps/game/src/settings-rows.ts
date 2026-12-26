import type { Game } from "./game";

type Settings = Game["settings"];
type Key = keyof Settings;
type Base = {
  key: Key;
  id?: string;
  label: string;
  help?: string;
  /** Runs after the value is saved. */
  onChange?: () => void;
};
export type SettingRow =
  | (Base & { options: readonly (readonly [string | number | boolean, string])[] })
  | (Base & { min: number; max: number; step: number; unit?: string; digits?: number })
  | (Base & { color: true })
  | { section: string }
  | { element: HTMLElement };

export const yesNo = [
  [true, "Yes"],
  [false, "No"],
] as const;

/** Build CS2-style rows bound to `game.settings`. Returns a refresh and the keys the rows own. */
export function settingRows(host: HTMLElement, game: Game, rows: SettingRow[]) {
  const keys: Key[] = [];
  const syncs: (() => void)[] = [];
  const values = game.settings as Record<Key, unknown>;
  const sync = () => syncs.forEach((refresh) => refresh());
  for (const row of rows) {
    if ("element" in row) {
      host.append(row.element);
      continue;
    }
    if ("section" in row) {
      const title = document.createElement("h3");
      title.className = "settings-section-title";
      title.textContent = row.section;
      host.append(title);
      continue;
    }
    const { key } = row;
    const id = row.id ?? key;
    const commit = (value: unknown) => {
      values[key] = value;
      game.saveSettings();
      sync();
      row.onChange?.();
    };
    keys.push(key);
    const label = document.createElement("label");
    label.className = "settings-row";
    if (row.help) label.dataset.settingsHelp = row.help;
    const name = document.createElement("span");
    name.textContent = row.label;
    label.append(name);
    if ("options" in row) {
      const select = document.createElement("select");
      select.id = id;
      const options = [...row.options];
      const text = (value: unknown) => (typeof value === "string" ? value : String(Number(value)));
      for (const [value, name] of options) select.add(new Option(name, text(value)));
      select.onchange = () => commit(options.find(([value]) => text(value) === select.value)![0]);
      syncs.push(() => {
        const value = values[key] as string | number | boolean;
        // saves from before a list existed can hold any number in its range
        if (!options.some(([option]) => option === value)) {
          options.push([value, String(value)]);
          select.add(new Option(String(value), text(value)));
        }
        select.value = text(value);
      });
      label.append(select);
    } else if ("color" in row) {
      const input = document.createElement("input");
      input.id = id;
      input.type = "color";
      input.oninput = () => commit(input.value);
      syncs.push(() => (input.value = String(values[key])));
      label.append(input);
    } else {
      const slider = document.createElement("input");
      slider.id = id;
      slider.type = "range";
      slider.min = String(row.min);
      slider.max = String(row.max);
      slider.step = String(row.step);
      slider.oninput = () => commit(Number(slider.value));
      const box = document.createElement("input");
      box.id = `${id}-value`;
      box.className = "settings-value";
      box.type = "text";
      box.inputMode = "decimal";
      box.setAttribute("aria-label", `${row.label} value`);
      box.onchange = () => {
        const value = Number.parseFloat(box.value.replace(",", "."));
        if (Number.isFinite(value)) commit(Math.min(row.max, Math.max(row.min, value)));
        else sync();
      };
      box.onkeydown = (event) => {
        if (event.key === "Enter") box.blur();
      };
      syncs.push(() => {
        const value = Number(values[key]);
        slider.value = String(value);
        slider.style.setProperty("--fill", `${((value - row.min) / (row.max - row.min)) * 100}%`);
        box.value = `${value.toFixed(row.digits ?? 0)}${row.unit ?? ""}`;
      });
      label.append(slider, box);
    }
    host.append(label);
  }
  sync();
  return { sync, keys };
}
