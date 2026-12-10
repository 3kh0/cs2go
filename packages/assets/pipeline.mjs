import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, relative, extname } from "node:path";
import { gzip, gunzip, brotliCompress, brotliDecompress, constants } from "node:zlib";
import { promisify } from "node:util";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

export const BROTLI_QUALITY = 11;
const compressGzip = promisify(gzip);
const decompressGzip = promisify(gunzip);
const decompressBrotli = promisify(brotliDecompress);
// Compression and hashing are CPU-bound inside libuv's worker pool. Keep
// enough tasks queued to fill the cores without buffering every large asset.
export const ASSET_WORKERS = Math.max(
  1,
  Number(process.env.CS2GO_ASSET_WORKERS) || Math.min(availableParallelism(), 8),
);
const compressBrotli = promisify(brotliCompress);
export const transportPath = (directory, hash) =>
  join(directory, ".cache", `${hash}.q${BROTLI_QUALITY}.br`);

export const root = fileURLToPath(new URL("./", import.meta.url));
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export async function files(directory) {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await files(path)));
    else if (entry.isFile()) found.push(path);
    else throw new Error(`Unsupported asset: ${path}`);
  }
  return found.sort();
}
export const releaseId = (entries) => sha256(JSON.stringify(entries));
export async function readManifest(directory = root) {
  try {
    const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
    if (manifest.version !== 2 || manifest.release !== releaseId(manifest.files))
      throw new Error("Invalid asset manifest");
    return manifest;
  } catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
}
// Include media type and HTTP encoding in the identity: equal bytes can need
// different response headers. Filenames and releases do not affect reuse.
export const objectKey = (path, entry) => {
  const wire = entry.transport ?? entry;
  return `objects/${wire.sha256}${extname(path)}${wire.encoding ? `.${wire.encoding}` : ""}`;
};
const RACY_NS = 2_000_000_000n;
// Like Git's index, reuse content identities only while size, mtime, ctime and
// inode are unchanged. Userland cannot set ctime, so any rewrite invalidates an
// entry; files changed within the last two seconds are always rehashed.
async function identities(directory, reuse) {
  const path = join(directory, ".cache", "identities.json");
  let saved = {};
  if (reuse)
    try {
      const memo = JSON.parse(await readFile(path, "utf8"));
      if (memo.version === 1) saved = memo.entries;
    } catch {}
  const next = {};
  return {
    async lookup(file) {
      const name = relative(directory, file).replaceAll("\\", "/");
      let info;
      try {
        info = await stat(file, { bigint: true });
      } catch {
        return { remember: (value) => value };
      }
      const key = `${info.size}:${info.mtimeNs}:${info.ctimeNs}:${info.ino}`;
      return {
        value: saved[name]?.key === key ? saved[name].value : undefined,
        remember(value) {
          next[name] = { key, value };
          return value;
        },
      };
    },
    // `keep` retains unvisited entries for passes that only read some files.
    // Racy entries are dropped at save time, after long passes have had time
    // to settle, so freshly generated wire bytes are remembered too.
    async save(keep = false) {
      const now = BigInt(Date.now()) * 1_000_000n;
      // Cache payloads are pruned between releases; drop their dead identities
      // without statting every source file on the warm path.
      let reachable;
      if (keep) {
        reachable = new Set();
        try {
          for (const name of await readdir(join(directory, ".cache")))
            reachable.add(`.cache/${name}`);
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      const entries = {};
      for (const [name, entry] of Object.entries(keep ? { ...saved, ...next } : next)) {
        if (reachable && name.startsWith(".cache/") && !reachable.has(name)) continue;
        const ctime = BigInt(entry.key.split(":")[2]);
        if (now - ctime > RACY_NS) entries[name] = entry;
      }
      const temporary = `${path}.tmp-${process.pid}-${Date.now()}`;
      // A fresh clone has no cache folder yet; check runs before any prepare.
      await mkdir(dirname(path), { recursive: true });
      await writeFile(temporary, JSON.stringify({ version: 1, entries }));
      await rename(temporary, path);
    },
  };
}
export async function prepare(
  directory = root,
  expectedEntries,
  onProgress,
  reuseTransport = false,
  { reuseIdentities = true, verifyWire = false } = {},
) {
  const publicDir = join(directory, "public");
  const cache = join(directory, ".cache");
  await mkdir(cache, { recursive: true });
  const memo = await identities(directory, reuseIdentities);
  const entries = {};
  let writeId = 0;
  let processed = 0;
  const compressions = new Map();
  const processFile = async (file) => {
    const path = relative(publicDir, file).replaceAll("\\", "/");
    const source = await memo.lookup(file);
    const known = source.value;
    let raw;
    const readRaw = async () => (raw ??= await readFile(file));
    const input = known?.sha256 ?? sha256(await readRaw());
    const size = known?.bytes ?? raw.length;
    let target = path;
    let readWire = readRaw;
    const entry = { sha256: input, bytes: size };
    if (path.endsWith(".glb")) {
      target += ".gz";
      const packed = join(cache, `${input}.glb.gz`);
      const cached = await memo.lookup(packed);
      const expectedGlb = expectedEntries?.[target];
      const unchangedGlb = expectedGlb?.input === path && expectedGlb.inputSha256 === input;
      let gz;
      readWire = async () => (gz ??= await readFile(packed));
      const expectedIdentity = unchangedGlb
        ? { sha256: expectedGlb.sha256, bytes: expectedGlb.bytes, decodedSha256: input }
        : undefined;
      let wire;
      if (unchangedGlb && reuseTransport) {
        // Generation needs the identity only. Re-gzipping ~1 GB of models to
        // reproduce bytes the manifest already pins would dominate every pass.
        wire = expectedIdentity;
      } else if (unchangedGlb && verifyWire) {
        // Identity verification hashes a present payload; a missing local copy
        // is fine because publication reuses the object R2 already holds.
        let payload = cached.value?.decodedSha256 === input ? cached.value : undefined;
        if (!payload)
          try {
            gz = await readFile(packed);
            payload = { sha256: sha256(gz), bytes: gz.length, decodedSha256: input };
          } catch (error) {
            if (error.code !== "ENOENT") throw error;
          }
        if (!payload) wire = expectedIdentity;
        else if (payload.sha256 !== expectedGlb.sha256 || payload.bytes !== expectedGlb.bytes) {
          // A cache written by another zlib build is unusable but harmless:
          // the manifest remains authoritative for unchanged source bytes.
          console.warn(`Discarding cached compression that differs from the manifest: ${path}`);
          await rm(packed, { force: true });
          wire = expectedIdentity;
        } else wire = cached.remember(payload);
      } else if (cached.value?.decodedSha256 === input) {
        wire = cached.remember(cached.value);
      } else {
        try {
          gz = await readFile(packed);
          if (sha256(await decompressGzip(gz)) !== input)
            throw new Error("Invalid cached compression");
        } catch {
          gz = await compressGzip(await readRaw(), { level: 9 });
          await writeFile(packed, gz);
        }
        // RFC 1952 OS byte is informational. Bun emits 19 on macOS and 3 on Linux;
        // normalize it so identical compressed content has one portable wire hash.
        if (gz[9] !== 255) {
          gz[9] = 255;
          await writeFile(packed, gz);
        }
        wire = { sha256: sha256(gz), bytes: gz.length, decodedSha256: input };
        // A rewritten file gets a new ctime, so remember its fresh identity.
        (await memo.lookup(packed)).remember(wire);
      }
      entry.sha256 = wire.sha256;
      entry.bytes = wire.bytes;
      entry.decodedSha256 = input;
      entry.input = path;
      entry.inputSha256 = input;
    } else if (path.endsWith(".gz")) {
      // Inflation is deterministic for identical bytes, so generation and
      // identity verification may reuse the manifest's decoded hash instead of
      // re-inflating the archived map payloads on every run.
      const expectedDecoded =
        expectedEntries?.[path]?.sha256 === input ? expectedEntries[path].decodedSha256 : undefined;
      entry.decodedSha256 =
        known?.decodedSha256 ??
        (reuseTransport || verifyWire ? expectedDecoded : undefined) ??
        sha256(await decompressGzip(await readRaw()));
    }
    source.remember(
      entry.decodedSha256 && !entry.input
        ? { sha256: input, bytes: size, decodedSha256: entry.decodedSha256 }
        : { sha256: input, bytes: size },
    );
    const expected = expectedEntries?.[target];
    // Music loops seek by codec byte offsets. HTTP content encoding would make
    // Range requests address a different representation (and often force a full
    // download), so kit MP3/FLAC/Opus objects must retain their original wire bytes.
    const streamedMusic = path.startsWith("audio/music-kits/") && /\.(mp3|flac|opus)$/.test(path);
    // Local builds and manifest generation need identities, not encoded copies
    // of unchanged assets. Publishing still materializes and verifies wire bytes.
    const unchangedTransport =
      expected?.sha256 === entry.sha256 &&
      expected.bytes === entry.bytes &&
      expected.transport?.encoding === "br" &&
      expected.transport.quality === BROTLI_QUALITY;
    const reusable = reuseTransport && !streamedMusic && unchangedTransport;
    if (reusable) entry.transport = { ...expected.transport };
    else if (verifyWire && !streamedMusic && unchangedTransport) {
      // The manifest pins the published wire identity. Verify a cached payload
      // when it is present, but do not rebuild ~7 GB of Brotli to prove it.
      entry.transport = { ...expected.transport };
      const packed = transportPath(directory, entry.sha256);
      const cached = await memo.lookup(packed);
      let payload = cached.value?.decodedSha256 === entry.sha256 ? cached.value : undefined;
      if (!payload)
        try {
          const encoded = await readFile(packed);
          payload = { sha256: sha256(encoded), bytes: encoded.length, decodedSha256: entry.sha256 };
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      if (
        payload &&
        (payload.sha256 !== expected.transport.sha256 || payload.bytes !== expected.transport.bytes)
      ) {
        // Another Brotli build can emit a different valid stream for the same
        // input. Drop it: unchanged objects are already published under the
        // manifest identity, and new wire is generated when source bytes change.
        console.warn(`Discarding cached Brotli payload that differs from the manifest: ${path}`);
        await rm(packed, { force: true });
        payload = undefined;
      }
      if (payload) cached.remember(payload);
    } else if (
      !streamedMusic &&
      (!expected || expected.transport || expected.sha256 !== entry.sha256)
    ) {
      // HTTP transport compression is independent of the file format. A .gz
      // response still decodes to the exact gzip bytes expected by game loaders.
      let work = compressions.get(entry.sha256);
      if (!work) {
        work = (async () => {
          const packed = transportPath(directory, entry.sha256);
          const cached = await memo.lookup(packed);
          if (cached.value?.decodedSha256 === entry.sha256) return cached.remember(cached.value);
          const identity = (encoded) => ({
            sha256: sha256(encoded),
            bytes: encoded.length,
            decodedSha256: entry.sha256,
          });
          try {
            const encoded = await readFile(packed);
            if (sha256(await decompressBrotli(encoded)) !== entry.sha256)
              throw new Error("Invalid cached Brotli compression");
            return cached.remember(identity(encoded));
          } catch {
            const bytes = await readWire();
            const encoded = await compressBrotli(bytes, {
              params: {
                [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
                [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length,
              },
            });
            const temporary = `${packed}.tmp-${process.pid}-${writeId++}`;
            await writeFile(temporary, encoded);
            await rename(temporary, packed);
            const written = identity(encoded);
            (await memo.lookup(packed)).remember(written);
            return written;
          }
        })();
        compressions.set(entry.sha256, work);
      }
      const encoded = await work;
      compressions.delete(entry.sha256);
      // Already compressed media occasionally grows; never increase wire size.
      // Non-streaming candidates use quality 11, including gzip and KTX2 payloads.
      if (encoded.bytes < entry.bytes)
        entry.transport = {
          encoding: "br",
          quality: BROTLI_QUALITY,
          sha256: encoded.sha256,
          bytes: encoded.bytes,
        };
    }
    entry.object = objectKey(target, entry);
    if (entries[target]) throw new Error(`Duplicate generated asset: ${target}`);
    entries[target] = entry;
    if (process.argv[1] === fileURLToPath(import.meta.url) && ++processed % 250 === 0)
      console.log(
        `${expectedEntries ? "Verified" : "Compressed"} ${processed} assets (Brotli quality ${BROTLI_QUALITY})`,
      );
  };
  const inputs = await files(publicDir);
  let cursor = 0,
    completed = 0;
  onProgress?.({ completed, total: inputs.length });
  // Fill the libuv compression pool while preserving a deterministic manifest.
  await Promise.all(
    Array.from({ length: ASSET_WORKERS }, async () => {
      while (cursor < inputs.length) {
        const file = inputs[cursor++];
        await processFile(file);
        onProgress?.({ completed: ++completed, total: inputs.length });
      }
    }),
  );
  await memo.save(true);
  // Filesystem enumeration order never affects the release identity.
  const ordered = Object.fromEntries(
    Object.entries(entries).sort(([a], [b]) => a.localeCompare(b, "en")),
  );
  return { version: 2, release: releaseId(ordered), files: ordered };
}
const hashBlob = (directory, path) =>
  new Promise((resolve, reject) => {
    const git = spawn("git", ["cat-file", "blob", `HEAD:./${path}`], {
      cwd: directory,
      stdio: ["ignore", "pipe", "inherit"],
    });
    const hash = createHash("sha256");
    let bytes = 0;
    git.stdout.on("data", (chunk) => {
      hash.update(chunk);
      bytes += chunk.length;
    });
    git.on("error", reject);
    git.on("close", (code) =>
      code === 0
        ? resolve({ sha256: hash.digest("hex"), bytes })
        : reject(new Error(`git cat-file failed for ${path}`)),
    );
  });
// Compare source paths and bytes with the manifest without compressing
// anything, so a stale manifest fails in seconds rather than on the server.
// `verify` remains the full wire-byte check. With `base`, read Git's HEAD tree:
// every path is checked, and contents changed since `base` are hashed from
// blobs, which suits a blobless CI checkout.
export async function staleSources(manifest, { directory = root, base } = {}) {
  const expected = new Map(
    Object.entries(manifest.files).map(([path, entry]) => [entry.input ?? path, entry]),
  );
  const publicDir = join(directory, "public");
  const git = (...args) =>
    execFileSync("git", args, { cwd: directory, encoding: "utf8", maxBuffer: 1 << 30 })
      .split("\0")
      .filter((path) => path && !path.split("/").some((part) => part.startsWith(".")));
  const inputs = base
    ? git("ls-tree", "-r", "-z", "--name-only", "HEAD", "--", "public")
    : (await files(publicDir)).map((file) => relative(directory, file).replaceAll("\\", "/"));
  const changed = base
    ? new Set(
        git(
          "diff",
          "-z",
          "--name-only",
          "--relative",
          "--no-renames",
          base,
          "HEAD",
          "--",
          "public",
        ),
      )
    : undefined;
  const memo = base ? undefined : await identities(directory, true);
  const problems = [];
  let cursor = 0;
  await Promise.all(
    Array.from({ length: ASSET_WORKERS }, async () => {
      while (cursor < inputs.length) {
        const input = inputs[cursor++];
        const path = input.slice("public/".length);
        const entry = expected.get(path);
        expected.delete(path);
        if (!entry) {
          problems.push(`unlisted: ${path}`);
          continue;
        }
        let actual;
        if (changed) {
          if (!changed.has(input)) continue;
          actual = await hashBlob(directory, input);
        } else {
          const source = await memo.lookup(join(directory, input));
          if (source.value) actual = source.value;
          else {
            const raw = await readFile(join(directory, input));
            actual = { sha256: sha256(raw), bytes: raw.length };
          }
          source.remember(actual);
        }
        // A .glb entry describes its gzip wire file; only its input hash is raw.
        if (
          actual.sha256 !== (entry.inputSha256 ?? entry.sha256) ||
          (!entry.input && actual.bytes !== entry.bytes)
        )
          problems.push(`changed: ${path}`);
      }
    }),
  );
  await memo?.save(true);
  for (const path of expected.keys()) problems.push(`missing: ${path}`);
  return problems.sort();
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === "check") {
  const manifest = await readManifest();
  if (!manifest) throw new Error("Missing asset manifest");
  const since = process.argv.indexOf("--since");
  const problems = await staleSources(manifest, {
    base: since > 0 ? process.argv[since + 1] : undefined,
  });
  if (problems.length) {
    console.error(problems.slice(0, 20).join("\n"));
    console.error(
      `Asset manifest is stale for ${problems.length} source file(s). Run bun run assets:prepare and commit packages/assets/manifest.json.`,
    );
    process.exit(1);
  }
  console.log(`Asset manifest matches ${Object.keys(manifest.files).length} source files`);
}
if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] !== "check") {
  const destination = join(root, "manifest.json");
  const verifying = process.argv[2] === "verify";
  const expected = await readManifest();
  const expectedBytes = verifying ? await readFile(destination, "utf8") : undefined;
  if (verifying && expected) {
    // Fail before hashing when files were added or removed without regenerating.
    const publicDir = join(root, "public");
    const present = new Set(
      (await files(publicDir)).map((file) => {
        const path = relative(publicDir, file).replaceAll("\\", "/");
        return path.endsWith(".glb") ? `${path}.gz` : path;
      }),
    );
    const missing = Object.keys(expected.files).filter((path) => !present.delete(path));
    if (missing.length || present.size)
      throw new Error(
        `Asset manifest is stale (missing: ${JSON.stringify(missing.slice(0, 5))}, unlisted: ${JSON.stringify([...present].slice(0, 5))}). Run bun run assets:prepare and commit manifest.json.`,
      );
  }
  // --full ignores remembered identities, rehashes every source and cache
  // file, inflates every .gz and re-encodes every wire payload.
  const full = process.argv.includes("--full");
  if (full)
    console.log("Full verification: ignoring cached identities and re-encoding every asset");
  const manifest = await prepare(root, expected?.files, undefined, !verifying, {
    reuseIdentities: !full,
    // Ordinary verification trusts the manifest's wire identities and checks
    // cached payloads in place. --full proves the encodings are reproducible.
    verifyWire: verifying && !full,
  });
  const bytes = JSON.stringify(manifest, null, 2) + "\n";
  if (verifying) {
    if (expectedBytes !== bytes) {
      const changed = Object.keys({ ...expected.files, ...manifest.files }).filter(
        (path) => JSON.stringify(expected.files[path]) !== JSON.stringify(manifest.files[path]),
      );
      console.error(
        "Mismatched assets:",
        changed
          .slice(0, 3)
          .map((path) => ({ path, expected: expected.files[path], actual: manifest.files[path] })),
      );
      throw new Error(
        "Asset manifest is stale. Run bun run assets:prepare and commit manifest.json.",
      );
    }
  } else {
    const temporary = `${destination}.tmp-${process.pid}`;
    await writeFile(temporary, bytes);
    await rename(temporary, destination);
  }
  console.log(`${Object.keys(manifest.files).length} assets; release ${manifest.release}`);
}
