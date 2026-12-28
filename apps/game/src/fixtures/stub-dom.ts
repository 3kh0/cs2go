import { vi } from "vitest";

export function stub(members: Record<PropertyKey, unknown> = {}): any {
  return new Proxy(function () {}, {
    get(_, key) {
      if (key in members) return members[key];
      if (key === Symbol.iterator) return () => [][Symbol.iterator]();
      if (key === Symbol.toPrimitive) return () => "";
      if (key === "then") return undefined;
      return (members[key] = stub());
    },
    set(_, key, value) {
      members[key] = value;
      return true;
    },
    deleteProperty(_, key) {
      delete members[key];
      return true;
    },
    apply: () => stub(),
    construct: () => stub(),
  });
}
export function classList(...names: string[]) {
  const classes = new Set(names);
  return {
    contains: (name: string) => classes.has(name),
    add: (name: string) => void classes.add(name),
    remove: (name: string) => void classes.delete(name),
    toggle: (name: string, on: boolean) => {
      if (on) classes.add(name);
      else classes.delete(name);
    },
  };
}
export function stubDom() {
  const elements = new Map<string, any>();
  const element = (id: string) => {
    if (!elements.has(id)) elements.set(id, stub({ value: "", dataset: {} }));
    return elements.get(id);
  };
  const data = new Map<string, string>();
  const events: string[] = [];
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const document = stub({
    getElementById: element,
    dispatchEvent: (event: Event) => events.push(event.type),
  });
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", stub({ setTimeout, clearTimeout }));
  vi.stubGlobal("matchMedia", () => stub({ matches: true }));
  vi.stubGlobal("location", new URL("http://127.0.0.1/"));
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  for (const name of ["ResizeObserver", "MutationObserver"]) vi.stubGlobal(name, stub());
  for (const name of ["Node", "HTMLElement", "HTMLButtonElement"]) vi.stubGlobal(name, class {});
  return { data, document, element, events };
}
