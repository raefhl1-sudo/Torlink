// Backups: a full copy of every business's data, and a download of one business's data for its owner.
import type { KV, Biz } from "./core.mts";

const OWN = (slug: string) => (k: string) => k.split("/")[1] === slug && !k.startsWith("media/") && !k.startsWith("sec/");
/** everything that belongs to one business, without its admin code */
export async function bizBackup(kv: KV, biz: Biz) {
  const { blobs } = await kv.list({ prefix: "" });
  const data: Record<string, unknown> = {};
  for (const { key } of blobs.filter(b => OWN(biz.slug)(b.key))) {
    if (key === `biz/${biz.slug}`) continue;
    data[key] = await kv.get(key, { type: "json" });
  }
  const { pin, ...info } = biz as any;
  return { kind: "torlink-backup", version: 1, slug: biz.slug, at: new Date().toISOString(), business: info, data };
}
/** copy of the whole store, kept 30 days, one folder per day */
export async function snapshotAll(src: KV, dst: KV, day: string, keepDays = 30) {
  const { blobs } = await src.list({ prefix: "" });
  let n = 0;
  for (const { key } of blobs) {
    if (key.startsWith("sec/")) continue;
    const v = await src.get(key, { type: "json" });
    if (v != null) { await dst.setJSON(`${day}/${key}`, v); n++ }
  }
  await dst.setJSON(`index/${day}`, { day, keys: n, at: Date.now() });
  // drop snapshots older than keepDays
  const cutoff = new Date(Date.parse(day) - keepDays * 864e5).toISOString().slice(0, 10);
  const { blobs: idx } = await dst.list({ prefix: "index/" });
  for (const { key } of idx) {
    const d = key.slice(6);
    if (d < cutoff) {
      const { blobs: old } = await dst.list({ prefix: `${d}/` });
      for (const o of old) await dst.delete(o.key);
      await dst.delete(key);
    }
  }
  return n;
}
