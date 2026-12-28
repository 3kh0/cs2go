import { afterEach, expect, test, vi } from "vitest";
import { MatchChat } from "./chat";
import type { Game } from "./game";
import { classList, stub, stubDom } from "./fixtures/stub-dom";

afterEach(() => vi.unstubAllGlobals());

test("pasted control characters are cleaned before a chat message is sent", () => {
  const { document } = stubDom();
  const nodes: Record<string, any> = {};
  document.createElement = (tag: string) => {
    const listeners: Record<string, (event: unknown) => void> = {};
    return (nodes[tag] = stub({
      listeners,
      classList: classList(),
      addEventListener: (type: string, run: () => void) => (listeners[type] = run),
    }));
  };
  const sendChat = vi.fn(() => true);
  new MatchChat({ keys: new Set(), network: { connection: { sendChat } } } as unknown as Game);
  const submit = (text: string) => {
    nodes.input.value = text;
    nodes.form.listeners.submit({ preventDefault() {} });
  };
  submit("rate\t3-1");
  expect(sendChat).toHaveBeenCalledWith("team", "rate 3-1");
  submit("\u0085");
  expect(sendChat).toHaveBeenCalledOnce();
});
