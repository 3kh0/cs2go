import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const DAY = 86400_000;
// browsers accept a pinned certificate only when it is ECDSA and valid for at most 14 days
const LIFETIME_DAYS = 13;

function der(tag: number, ...parts: Uint8Array[]) {
  const body = Buffer.concat(parts);
  const length =
    body.length < 128
      ? [body.length]
      : body.length < 256
        ? [0x81, body.length]
        : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}
const sequence = (...parts: Uint8Array[]) => der(0x30, ...parts);
const oid = (...bytes: number[]) => der(0x06, Buffer.from(bytes));
const utcTime = (at: number) =>
  der(0x17, Buffer.from(new Date(at).toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"));

/** A short-lived self-signed certificate. Browsers trust it by the hash sent in `welcome`. */
export function createCertificate(now = Date.now()) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const ecdsaSha256 = sequence(oid(0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02));
  const commonName = oid(0x55, 0x04, 0x03);
  const subjectAltName = oid(0x55, 0x1d, 0x11);
  const name = sequence(der(0x31, sequence(commonName, der(0x0c, Buffer.from("cs2go")))));
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40;
  const body = sequence(
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, serial),
    ecdsaSha256,
    name,
    sequence(utcTime(now - DAY), utcTime(now + (LIFETIME_DAYS - 1) * DAY)),
    name,
    publicKey.export({ type: "spki", format: "der" }),
    der(
      0xa3,
      sequence(sequence(subjectAltName, der(0x04, sequence(der(0x82, Buffer.from("cs2go")))))),
    ),
  );
  const signature = sign("sha256", body, privateKey);
  const certificate = sequence(body, ecdsaSha256, der(0x03, Buffer.from([0]), signature));
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${certificate
      .toString("base64")
      .match(/.{1,64}/g)!
      .join("\n")}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    hash: createHash("sha256").update(certificate).digest("hex"),
  };
}
