import { randomBytes } from "node:crypto";
import type { DatagramOffer } from "@cs2go/protocol";
import { createCertificate } from "./certificate";

export type DatagramOptions = {
  /** Address players connect to. It must reach this server directly, not through a proxy. */
  host: string;
  port: number;
  /** Local address to listen on. */
  bind?: string;
};
export type DatagramSession = {
  send(bytes: Uint8Array): void;
  close: () => void;
  onDatagram?: (bytes: Uint8Array) => void;
  onClose?: () => void;
};
type NativeSession = {
  header?: Record<string, string>;
  ready: Promise<unknown>;
  closed: Promise<unknown>;
  close(): void;
  datagrams: {
    readable: ReadableStream<Uint8Array>;
    createWritable(): WritableStream<Uint8Array>;
  };
};
type NativeServer = {
  ready: Promise<unknown>;
  startServer(): void;
  stopServer(): void;
  setRequestCallback(
    callback: (request: {
      header: Record<string, string>;
    }) => Promise<{ status: number; path: string }>,
  ): void;
  sessionStream(path: string): ReadableStream<NativeSession>;
};
const PATH = "/datagrams";
/** Certificates last 12 days from creation; sessions fall back to WebSocket while they change. */
const RENEW_MS = 9 * 86400_000;
const MAX_QUEUED = 32;

/** An optional QUIC listener next to the WebSocket server. Throws when the native library is
 * missing or the port is taken, and the caller then carries on with WebSocket only. */
export async function startDatagrams(options: DatagramOptions, log: (message: string) => void) {
  // @ts-expect-error its types resolve only under the "node" export condition
  const { Http3Server } = (await import("@fails-components/webtransport")) as unknown as {
    Http3Server: new (options: object) => NativeServer;
  };
  const waiting = new Map<string, (session: DatagramSession) => void>();
  const open = new Set<NativeSession>();
  let server: NativeServer;
  let certificate = "";

  const tokenOf = (path = "") => new URL(path, "https://server").searchParams.get("token") ?? "";
  async function serve(native: NativeSession) {
    const token = tokenOf(native.header?.[":path"]);
    const accept = waiting.get(token);
    waiting.delete(token);
    if (!accept) return native.close();
    open.add(native);
    const writer = native.datagrams.createWritable().getWriter();
    let queued = 0;
    const session: DatagramSession = {
      send(bytes) {
        if (queued >= MAX_QUEUED) return;
        queued++;
        writer.write(bytes).then(
          () => queued--,
          () => session.close(),
        );
      },
      close: () => {
        if (!open.delete(native)) return;
        session.onClose?.();
        try {
          native.close();
        } catch {
          // already gone
        }
      },
    };
    native.closed.then(session.close, session.close);
    try {
      await native.ready;
      accept(session);
      const reader = native.datagrams.readable.getReader();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        session.onDatagram?.(value);
      }
    } catch {
      // the WebSocket carries on without this session
    }
    session.close();
  }
  async function listen() {
    const { cert, key, hash } = createCertificate();
    const next = new Http3Server({
      port: options.port,
      host: options.bind ?? "0.0.0.0",
      secret: randomBytes(32).toString("hex"),
      cert,
      privKey: key,
    });
    // the one-use token came over a WebSocket that already checked the page's origin
    next.setRequestCallback(async ({ header }) => {
      const url = new URL(header[":path"] ?? "/", "https://server");
      const allowed = url.pathname === PATH && waiting.has(url.searchParams.get("token") ?? "");
      return { status: allowed ? 200 : 403, path: PATH };
    });
    const sessions = next.sessionStream(PATH).getReader();
    next.startServer();
    await Promise.race([
      next.ready,
      Bun.sleep(5000).then(() => Promise.reject(new Error("QUIC listener did not start"))),
    ]);
    server = next;
    certificate = hash;
    void (async () => {
      for (;;) {
        const { value, done } = await sessions.read();
        if (done) return;
        void serve(value);
      }
    })().catch(() => {});
  }
  function close() {
    for (const native of open) native.close();
    server.stopServer();
  }
  await listen();
  const renew = setInterval(() => {
    close();
    certificate = "";
    listen().then(
      () => log("Datagram certificate renewed"),
      (error: unknown) => log(`Datagrams stopped - ${String(error)}`),
    );
  }, RENEW_MS);
  renew.unref();
  return {
    /** Undefined for the moment a renewal takes. */
    offer(accept: (session: DatagramSession) => void) {
      if (!certificate) return;
      const token = randomBytes(16).toString("hex");
      waiting.set(token, accept);
      const host = options.host.includes(":") ? `[${options.host}]` : options.host;
      const offer: DatagramOffer = {
        url: `https://${host}:${options.port}${PATH}?token=${token}`,
        certificate,
      };
      return { offer, cancel: () => waiting.delete(token) };
    },
    stop() {
      clearInterval(renew);
      close();
    },
  };
}
export type Datagrams = Awaited<ReturnType<typeof startDatagrams>>;
