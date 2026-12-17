// Every night: a full copy of all businesses' data into a separate backup store, 30 days kept.
import type { Config } from "@netlify/functions";
import { getStore } from "@netlify/blobs";
import { snapshotAll } from "../lib/backup.mts";
import type { KV } from "../lib/core.mts";

export default async () => {
  const src = getStore({ name: "torlink", consistency: "strong" }) as unknown as KV;
  const dst = getStore({ name: "torlink-backup", consistency: "strong" }) as unknown as KV;
  const day = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10);
  const n = await snapshotAll(src, dst, day);
  console.log(`backup ${day}: ${n} items`);
};

export const config: Config = { schedule: "20 1 * * *" };
