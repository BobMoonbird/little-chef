import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import sharp from "sharp";
import { type DB, newId, now } from "./db";

const run = promisify(execFile);

export interface ImageRow {
  id: string;
  path: string;
  thumb_path: string;
  mime: string;
  width: number | null;
  height: number | null;
  phash: string | null;
  sha256: string;
  origin: "screenshot" | "web" | "upload";
  source_url: string | null;
}

const isHeic = (mime: string, name = "") => /hei[cf]/i.test(mime) || /\.hei[cf]$/i.test(name);

/** HEIC to JPEG with macOS sips, which ships with every Mac. */
async function heicToJpeg(input: Buffer): Promise<Buffer> {
  if (process.platform !== "darwin") {
    // sharp's prebuilt binaries cannot decode HEIC; Safari normally converts on upload anyway.
    throw new Error("HEIC images can only be converted on macOS. Pick the screenshot as JPEG or PNG.");
  }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lc-heic-"));
  try {
    const src = path.join(dir, "in.heic");
    const out = path.join(dir, "out.jpg");
    await fs.writeFile(src, input);
    await run("sips", ["-s", "format", "jpeg", src, "--out", out]);
    return await fs.readFile(out);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/** 64-bit difference hash: near-identical screenshots get hashes a few bits apart. */
export async function dHash(buf: Buffer): Promise<string> {
  const px = await sharp(buf).rotate().greyscale().resize(9, 8, { fit: "fill" }).raw().toBuffer();
  let bits = 0n;
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits = (bits << 1n) | (px[y * 9 + x]! > px[y * 9 + x + 1]! ? 1n : 0n);
    }
  }
  return bits.toString(16).padStart(16, "0");
}

export function hamming(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x) {
    n += Number(x & 1n);
    x >>= 1n;
  }
  return n;
}

/**
 * Store an image: keep the original bytes (converted from HEIC if needed), make a
 * thumbnail, and hash it. Originals are never modified afterwards, which keeps
 * the nightly backup an append-only copy.
 */
export async function storeImage(
  db: DB,
  mediaDir: string,
  input: Buffer,
  opts: { mime: string; name?: string; origin: ImageRow["origin"]; sourceUrl?: string | null },
): Promise<ImageRow> {
  let buf = input;
  let mime = opts.mime || "application/octet-stream";
  if (isHeic(mime, opts.name)) {
    buf = await heicToJpeg(buf);
    mime = "image/jpeg";
  }
  const sha256 = createHash("sha256").update(buf).digest("hex");
  const existing = db.prepare("SELECT * FROM images WHERE sha256 = ?").get(sha256) as ImageRow | undefined;
  if (existing) return existing;

  const meta = await sharp(buf).metadata();
  const fmt = meta.format === "png" ? "png" : meta.format === "webp" ? "webp" : "jpg";
  if (!["jpeg", "png", "webp", "gif", "avif"].includes(meta.format ?? "")) {
    // Normalise anything unusual to JPEG so every browser can show it.
    buf = await sharp(buf).rotate().jpeg({ quality: 90 }).toBuffer();
    mime = "image/jpeg";
  } else {
    mime = `image/${meta.format === "jpeg" ? "jpeg" : meta.format}`;
  }

  const id = newId();
  const month = new Date().toISOString().slice(0, 7);
  const rel = path.join(month, `${id}.${fmt === "jpg" && mime === "image/jpeg" ? "jpg" : fmt}`);
  const thumbRel = path.join(month, `${id}.thumb.webp`);
  await fs.mkdir(path.join(mediaDir, month), { recursive: true });
  await fs.writeFile(path.join(mediaDir, rel), buf);
  await sharp(buf).rotate().resize(640, 640, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toFile(path.join(mediaDir, thumbRel));

  const row: ImageRow = {
    id,
    path: rel,
    thumb_path: thumbRel,
    mime,
    width: meta.width ?? null,
    height: meta.height ?? null,
    phash: await dHash(buf),
    sha256,
    origin: opts.origin,
    source_url: opts.sourceUrl ?? null,
  };
  db.prepare(
    `INSERT INTO images (id, path, thumb_path, mime, width, height, phash, sha256, origin, source_url, created_at)
     VALUES (@id, @path, @thumb_path, @mime, @width, @height, @phash, @sha256, @origin, @source_url, @created_at)`,
  ).run({ ...row, created_at: now() });
  return row;
}

export function getImage(db: DB, id: string): ImageRow | null {
  return (db.prepare("SELECT * FROM images WHERE id = ?").get(id) as ImageRow | undefined) ?? null;
}

/** Images (other than these) already used by a saved recipe that look the same. */
export function findDuplicateRecipe(db: DB, imageIds: string[]): string | null {
  const recipes = db.prepare("SELECT id, source_image_ids FROM recipes WHERE archived = 0").all() as Array<{ id: string; source_image_ids: string }>;
  const mine = imageIds.map((id) => getImage(db, id)).filter((x): x is ImageRow => !!x?.phash);
  for (const r of recipes) {
    const theirs = (JSON.parse(r.source_image_ids) as string[]).map((id) => getImage(db, id)).filter((x): x is ImageRow => !!x?.phash);
    for (const a of mine) for (const b of theirs) if (a.id === b.id || hamming(a.phash!, b.phash!) <= 4) return r.id;
  }
  return null;
}

/** Download an image from a recipe page, with a size cap. */
export async function fetchImage(url: string, maxBytes = 15 * 1024 * 1024): Promise<{ buf: Buffer; mime: string } | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "image/*" }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) return null;
    const mime = res.headers.get("content-type") ?? "";
    if (!mime.startsWith("image/")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return null;
    return { buf, mime };
  } catch {
    return null;
  }
}

export const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
