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

/* ---------------- clearing test data before a business goes live ---------------- */
// kept: the business settings, its pictures and its admin code; everything that happened (bookings, clients, orders, messages, reviews) goes
const ACTIVITY = ["day", "clients", "cb", "ct", "vc", "orders", "msgs", "reviews", "inbox", "od", "ow"];
export async function resetActivity(kv: KV, saveTo: KV, biz: Biz) {
  const copy = await bizBackup(kv, biz);
  await saveTo.setJSON(`reset/${biz.slug}/${Date.now()}`, copy); // a full copy first, in case it was a mistake
  const { blobs } = await kv.list({ prefix: "" });
  let n = 0;
  for (const { key } of blobs) {
    const [p, s] = key.split("/");
    let drop = s === biz.slug && ACTIVITY.includes(p);
    if (!drop && (p === "tok" || p === "card")) { const v: any = await kv.get(key, { type: "json" }); drop = v?.slug === biz.slug }
    if (drop) { await kv.delete(key); n++ }
  }
  return { ok: true, removed: n };
}
/** removes one client and their sign-ins; their past bookings stay in the calendar */
export async function deleteClient(kv: KV, biz: Biz, phone: string) {
  phone = String(phone || "").replace(/\D/g, "").replace(/^972/, "0");
  const items: any = (await kv.get(`clients/${biz.slug}`, { type: "json" }) as any)?.items || {};
  const c = items[phone];
  if (!c) return { ok: true };
  delete items[phone];
  await kv.setJSON(`clients/${biz.slug}`, { items });
  await kv.delete(`cb/${biz.slug}/${phone}`); await kv.delete(`vc/${biz.slug}/${phone}`);
  if (c.card) await kv.delete(`card/${c.card}`);
  const { blobs } = await kv.list({ prefix: `ct/${biz.slug}/` });
  for (const { key } of blobs) { const v: any = await kv.get(key, { type: "json" }); if (v?.phone === phone) await kv.delete(key) }
  return { ok: true };
}
