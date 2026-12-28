import { inflateSync, strFromU8, strToU8 } from "fflate";
import {
  DATAGRAM_INPUTS,
  encodeInputDatagram,
  FragmentAssembler,
  MAX_DATAGRAM,
  readFragment,
  SNAPSHOT_DICTIONARY,
  type DatagramDelta,
  type DatagramOffer,
  type Input,
} from "@cs2go/protocol";

const dictionary = strToU8(SNAPSHOT_DICTIONARY);
/** Resends over the WebSocket within this many seconds that mean datagrams are not arriving. */
const REPAIR_LIMIT = 6;
const REPAIR_WINDOW_MS = 10_000;
const MAX_WAITING = 8;

/** Optional UDP path beside the match WebSocket. A lost datagram never holds up the next one:
 * snapshots build on whichever one was confirmed, and inputs repeat until the server has them. */
export class DatagramLink {
  private transport?: WebTransport;
  private writer?: WritableStreamDefaultWriter<Uint8Array>;
  private waiting = 0;
  private assembler = new FragmentAssembler();
  /** Inputs the server has not confirmed receiving. */
  private unreceived: Input[] = [];
  private received = 0;
  private repairs: number[] = [];
  private repairedAt = -Infinity;
  ready = false;
  private readonly onSnapshot: (tick: number, delta: DatagramDelta) => void;
  private readonly sendReliably: (inputs: Input[]) => void;

  constructor(
    offer: DatagramOffer,
    onSnapshot: (tick: number, delta: DatagramDelta) => void,
    sendReliably: (inputs: Input[]) => void,
  ) {
    this.onSnapshot = onSnapshot;
    this.sendReliably = sendReliably;
    if (typeof WebTransport === "undefined") return;
    void this.open(offer).catch(() => this.close());
  }
  private async open(offer: DatagramOffer) {
    const value = Uint8Array.from(offer.certificate.match(/../g) ?? [], (hex) => parseInt(hex, 16));
    const transport = new WebTransport(offer.url, {
      serverCertificateHashes: [{ algorithm: "sha-256", value }],
      requireUnreliable: true,
      congestionControl: "low-latency",
    });
    this.transport = transport;
    transport.closed.then(
      () => this.close(),
      () => this.close(),
    );
    await transport.ready;
    if (this.transport !== transport) return;
    const datagrams = transport.datagrams as WebTransportDatagramDuplexStream & {
      createWritable?: () => WritableStream<Uint8Array>;
    };
    this.writer = (datagrams.createWritable?.() ?? datagrams.writable).getWriter();
    this.ready = true;
    console.log("[network] Using datagrams");
    const reader = datagrams.readable.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    for (;;) {
      const { value: bytes, done } = await reader.read();
      if (done) break;
      this.receive(bytes);
    }
    this.close();
  }
  private receive(bytes: Uint8Array) {
    const fragment = readFragment(bytes);
    if (!fragment) return;
    this.confirm(fragment.received);
    const payload = this.assembler.add(fragment);
    if (!payload) return;
    const text = strFromU8(inflateSync(payload, { dictionary }));
    this.onSnapshot(fragment.tick, JSON.parse(text) as DatagramDelta);
  }
  confirm(seq: number) {
    if (seq <= this.received) return;
    this.received = seq;
    this.unreceived = this.unreceived.filter((input) => input.seq > seq);
  }
  send(inputs: Input[], ack: number, ping: number) {
    this.unreceived.push(...inputs);
    const now = performance.now();
    const patience = ping + 150;
    const oldest = this.unreceived[0].seq;
    const overdue = (this.unreceived.at(-1)!.seq - oldest) * (1000 / 128) > patience;
    if (overdue && now - this.repairedAt > patience) {
      this.repairedAt = now;
      this.repairs = this.repairs.filter((at) => now - at < REPAIR_WINDOW_MS);
      this.repairs.push(now);
      this.sendReliably(this.unreceived);
      if (this.repairs.length >= REPAIR_LIMIT) return this.close();
    }
    if (this.waiting >= MAX_WAITING) return;
    let window = this.unreceived.slice(-DATAGRAM_INPUTS);
    let bytes = strToU8(encodeInputDatagram(ack, window));
    if (bytes.length > MAX_DATAGRAM) {
      window = window.slice(-inputs.length);
      bytes = strToU8(encodeInputDatagram(ack, window));
    }
    this.waiting++;
    const settle = () => void this.waiting--;
    this.writer!.write(bytes).then(settle, settle);
  }
  /** Hands everything unconfirmed to the WebSocket, for messages that must follow it. */
  flush() {
    if (this.unreceived.length) this.sendReliably(this.unreceived);
  }
  close() {
    const transport = this.transport;
    if (!transport) return;
    this.transport = undefined;
    if (this.ready) {
      console.log("[network] Datagrams closed, using the WebSocket");
      this.ready = false;
      this.flush();
    }
    this.unreceived = [];
    try {
      transport.close();
    } catch {
      // it never opened
    }
  }
}
