export const bindingActions = [
  ["KeyW", "Move Forward"],
  ["KeyS", "Move Backward"],
  ["KeyA", "Move Left (strafe)"],
  ["KeyD", "Move Right (strafe)"],
  ["Space", "Jump"],
  ["ControlLeft", "Duck"],
  ["KeyC", "Duck (alternate)"],
  ["ShiftLeft", "Walk"],
  ["KeyR", "Reload"],
  ["KeyE", "Use"],
  ["KeyF", "Inspect Weapon"],
  ["KeyB", "Buy Menu"],
  ["KeyT", "Team Message"],
  ["KeyY", "Chat Message"],
  ["Tab", "Scoreboard"],
  ["KeyM", "Expand Radar"],
  ["KeyH", "Toggle Radar Zoom"],
  ["Digit1", "Primary Weapon"],
  ["Digit2", "Secondary Weapon"],
  ["Digit3", "Melee Weapons"],
  ["Digit4", "Cycle Grenades"],
  ["Digit5", "Explosives & Traps"],
  ["KeyG", "Drop Weapon / Deathmatch Bonus"],
  ["F3", "Deathmatch Random Weapons"],
  ["KeyX", "Healthshot"],
] as const;
export type KeyBindings = Record<string, string>;
export const defaultBindings = (): KeyBindings =>
  Object.fromEntries(bindingActions.map(([code]) => [code, code]));
export function validBinding(code: string) {
  return /^(Key[A-Z]|F3|Digit[0-9]|Arrow(Up|Down|Left|Right)|Space|Tab|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Backquote|Minus|Equal|Bracket(Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|CapsLock|Enter|Backspace|Insert|Delete|Home|End|PageUp|PageDown|Numpad[0-9])$/.test(
    code,
  );
}
export function readBindings(value: unknown): KeyBindings {
  const result = defaultBindings();
  if (!value || typeof value !== "object") return result;
  const candidate: KeyBindings = { ...(value as KeyBindings) };
  // Migrate older saves without resetting established bindings when a new
  // action's default key is already used by the player.
  for (const action of ["Digit4", "KeyG", "KeyT", "KeyY", "Digit5", "F3", "KeyX", "KeyH"]) {
    if (Object.hasOwn(candidate, action)) continue;
    const used = new Set(Object.values(candidate));
    candidate[action] = [
      action,
      ...bindingActions.map(([code]) => code),
      "KeyH",
      "KeyJ",
      "KeyV",
      "Digit5",
      "Digit6",
      "KeyU",
      "KeyO",
      "KeyP",
    ].find((key) => !used.has(key))!;
  }
  const codes = bindingActions.map(([action]) => candidate[action]);
  if (
    codes.every((code) => typeof code === "string" && validBinding(code)) &&
    new Set(codes).size === codes.length
  )
    for (const [action] of bindingActions) result[action] = candidate[action];
  return result;
}
export function canonicalKey(code: string, bindings: KeyBindings) {
  const exact = bindingActions.find(([action]) => bindings[action] === code);
  if (exact) return exact[0];
  // Keep both-side modifier convenience only while the default is selected.
  if (code === "ControlRight" && bindings.ControlLeft === "ControlLeft") return "ControlLeft";
  if (code === "ShiftRight" && bindings.ShiftLeft === "ShiftLeft") return "ShiftLeft";
  return "";
}
export function capturesKey(event: Pick<KeyboardEvent, "code" | "metaKey">, bindings: KeyBindings) {
  return !event.metaKey && (event.code === "Tab" || canonicalKey(event.code, bindings) !== "");
}
export function keyLabel(code: string) {
  return code
    .replace(/^Key|^Digit/, "")
    .replace(/Left$/, " L")
    .replace(/Right$/, " R")
    .replace(/^Arrow/, "Arrow ");
}
