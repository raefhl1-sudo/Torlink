// Protection against guessing a business's admin code, and safe code comparison.
import { createHash, timingSafeEqual } from "node:crypto";
import type { KV } from "./core.mts";

const WIN = 15 * 60e3;
/** wrong codes allowed before a pause: per device (IP) and, as a backstop, for the whole business */
const PER_IP = 5, PER_BIZ = 30, LOCK_IP = 15 * 60e3, LOCK_BIZ = 30 * 60e3;
const ipKey = (ip: string) => createHash("sha256").update(ip).digest("hex").slice(0, 16);

export function sameCode(a: string, b: string) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
type Rec = { n: number; first: number; until?: number };
async function rec(kv: KV, k: string): Promise<Rec> { return (await kv.get(k, { type: "json" })) || { n: 0, first: Date.now() } }
/** null when the device may try; otherwise how many minutes it has to wait */
export async function lockedFor(kv: KV, scope: string, ip: string): Promise<number | null> {
  const now = Date.now();
  for (const k of [`sec/fail/${scope}/${ipKey(ip)}`, `sec/fail/${scope}/all`]) {
    const r = await rec(kv, k);
    if (r.until && r.until > now) return Math.ceil((r.until - now) / 60e3);
  }
  return null;
}
export async function failed(kv: KV, scope: string, ip: string) {
  const now = Date.now();
  for (const [k, max, lock] of [[`sec/fail/${scope}/${ipKey(ip)}`, PER_IP, LOCK_IP], [`sec/fail/${scope}/all`, PER_BIZ, LOCK_BIZ]] as const) {
    let r = await rec(kv, k);
    if (now - r.first > WIN || (r.until && r.until <= now)) r = { n: 0, first: now };
    r.n++;
    if (r.n >= max) r.until = now + lock;
    await kv.setJSON(k, r);
  }
}
export async function succeeded(kv: KV, scope: string, ip: string) {
  await kv.setJSON(`sec/fail/${scope}/${ipKey(ip)}`, { n: 0, first: Date.now() });
}
