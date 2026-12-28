// The QUIC library ships its native code as a GitHub release file that its own install script
// fetches unchecked, or else spends 20 minutes compiling. This takes the same file by hash.
import { createRequire } from "node:module";
import { dirname } from "node:path";

const NAME = "webtransport-transport-http3-quiche";
const VERSION = "1.6.14";
const HASHES: Record<string, string> = {
  "darwin-arm64": "cf7fb7cd626440bcb2806691fe297c5efbfa64d3264d22ac688194a5ea837669",
  "darwin-x64": "a86142947fb1d5fde957e8347f98bde6d7404f3a42381ad955c6d330122bac00",
  "linux-arm64": "1c158f210e8021c2abadfcc28e0bf5d38a5b393d5d548638ee08b5afd9a8b74a",
  "linux-x64": "558e86837964d12599b58f0aa3b1fb35864ab7b3f871c7db115aa463be2b160b",
  "win32-x64": "40688788706f84a6821559bd433f3478f1440bea24e6d9a42a2cde2a6c1c87d5",
};
const platform = `${process.platform}-${process.arch}`;
const expected = HASHES[platform];
if (!expected) throw new Error(`No prebuilt QUIC library for ${platform}`);
const manifest = createRequire(import.meta.url).resolve(`@fails-components/${NAME}/package.json`);
const { version } = (await Bun.file(manifest).json()) as { version: string };
if (version !== VERSION) throw new Error(`Update the hashes in this script for ${version}`);
const response = await fetch(
  `https://github.com/fails-components/webtransport/releases/download/v${VERSION}/${NAME}-v${VERSION}-napi-v6-${platform}.tar.gz`,
);
if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}`);
const archive = await response.bytes();
const actual = new Bun.CryptoHasher("sha256").update(archive).digest("hex");
if (actual !== expected) throw new Error(`Unexpected file: SHA-256 ${actual}`);
await new Bun.Archive(archive).extract(dirname(manifest));
console.log(`Installed the QUIC library for ${platform}`);
