// Platform-level things: plans & prices, self sign-up, and the owner's (super) dashboard.
import { HttpError, getBiz, saveBiz, buildBiz, normalizeBiz, isLive, ilNow, addDays, notifyPlatform, rid, type KV, type Env, type Biz } from "./core.mts";

type L = { he: string; ar: string };
export interface Plan { id: string; name: L; price: number; bot: boolean; features: { he: string[]; ar: string[] } }
/** payLink: the payment page from the clearing company (Grow, PayPlus, Cardcom…) – businesses get a "pay now" button */
export interface Platform { plans: Plan[]; payInfo: L; contact: string; payLink?: string }

export const DEFAULT_PLATFORM: Platform = {
  plans: [
    {
      id: "basic", name: { he: "בסיסי", ar: "أساسي" }, price: 149, bot: false,
      features: {
        he: ["קביעת תורים אונליין 24/7", "אישור ותזכורת אוטומטיים בוואטסאפ", "קישור אישי ללקוח לשינוי וביטול", "מועדון לקוחות וכרטיסייה", "חנות מוצרים", "דוחות + התראות לבעל העסק"],
        ar: ["حجز دور أونلاين 24/7", "تأكيد وتذكير أوتوماتيكي بالواتساب", "رابط شخصي للزبون للتغيير والإلغاء", "نادي زبائن وبطاقة", "متجر منتجات", "تقارير + تنبيهات لصاحب المحل"],
      },
    },
    {
      id: "pro", name: { he: "פרו", ar: "برو" }, price: 249, bot: true,
      features: {
        he: ["כל מה שיש בבסיסי", "בוט וואטסאפ שקובע תורים לבד", "מבין עברית וערבית מדוברת", "מעביר אליך רק מה שצריך אותך"],
        ar: ["كل اللي بالأساسي", "بوت واتساب بحجز الدور لحاله", "بفهم عبري وعربي محكي", "بحوّل إلك بس اللي بحتاجك"],
      },
    },
  ],
  payInfo: {
    he: "ההפעלה אחרי תשלום החודש הראשון. אחרי התשלום שלח צילום בוואטסאפ, והמערכת תופעל באותו יום.",
    ar: "التفعيل بعد دفع أول شهر. بعد الدفع ابعث صورة بالواتساب، والنظام بتفعّل بنفس اليوم.",
  },
  contact: "",
};

export async function getPlatform(kv: KV): Promise<Platform> {
  const p = await kv.get("platform/settings", { type: "json" });
  return p?.plans?.length ? p : DEFAULT_PLATFORM;
}
export const planOf = (p: Platform, id: string) => p.plans.find(x => x.id === id);
/** basic plan has no bot; businesses from before plans existed keep everything */
export const hasBot = (p: Platform, biz: Biz) => !biz.plan || planOf(p, biz.plan)?.bot !== false;

export function sanitizePlatform(c: any): Platform {
  const s = (v: any, n: number) => String(v || "").slice(0, n);
  const plans: Plan[] = (Array.isArray(c.plans) ? c.plans : []).slice(0, 4).map((x: any) => ({
    id: /^[a-z0-9-]{2,20}$/.test(x.id) ? x.id : rid(5).toLowerCase(),
    name: { he: s(x.name?.he, 30), ar: s(x.name?.ar, 30) }, price: Math.max(0, Math.round(+x.price || 0)), bot: !!x.bot,
    features: { he: (x.features?.he || []).slice(0, 10).map((f: any) => s(f, 80)).filter(Boolean), ar: (x.features?.ar || []).slice(0, 10).map((f: any) => s(f, 80)).filter(Boolean) },
  }));
  if (!plans.length) throw new HttpError(400, "no_plans");
  const link = String(c.payLink || "").trim();
  return { plans, payInfo: { he: s(c.payInfo?.he, 600), ar: s(c.payInfo?.ar, 600) }, contact: String(c.contact || "").replace(/\D/g, "").slice(0, 13), payLink: /^https:\/\/[^\s"<>]{4,300}$/.test(link) ? link : "" };
}

const RESERVED = new Set(["demo", "admin", "api", "super", "join", "www", "app", "torlink", "b", "m", "wa", "test"]);
export async function slugFree(kv: KV, slug: string) {
  return /^[a-z0-9-]{3,30}$/.test(slug) && !RESERVED.has(slug) && !slug.startsWith("demo") && !(await getBiz(kv, slug));
}

export async function signup(kv: KV, env: Env, input: any) {
  const p = await getPlatform(kv);
  const slug = String(input.slug || "").toLowerCase().trim();
  if (!(await slugFree(kv, slug))) throw new HttpError(409, "slug_taken");
  const type = ["barber", "nails", "beauty", "cosmetics", "lashes"].includes(input.type) ? input.type : "barber";
  const he = String(input.name?.he || "").trim().slice(0, 60), ar = String(input.name?.ar || "").trim().slice(0, 60);
  if (!he && !ar) throw new HttpError(400, "bad_name");
  const ownerName = String(input.ownerName || "").trim().slice(0, 60);
  if (ownerName.length < 2) throw new HttpError(400, "bad_name");
  const phone = String(input.phone || "").replace(/\D/g, "").replace(/^972/, "0");
  if (!/^05\d{8}$/.test(phone)) throw new HttpError(400, "bad_phone");
  const pin = String(input.pin || "");
  if (!/^\d{4,8}$/.test(pin)) throw new HttpError(400, "bad_pin_format");
  const plan = planOf(p, String(input.plan || "")) || p.plans[0];
  const biz = buildBiz(slug, type, pin, { he: he || ar, ar: ar || he });
  Object.assign(biz, {
    status: "pending", paidUntil: "", plan: plan.id, owner: { name: ownerName, phone }, phone,
    address: String(input.address || "").slice(0, 120),
    notify: { phone, lang: input.lang === "ar" ? "ar" : "he", onBook: true, onCancel: true, daily: true },
  });
  if (!plan.bot) biz.bot.enabled = false;
  await saveBiz(kv, biz);
  await notifyPlatform(env, biz, plan.name.he, plan.price).catch(() => { });
  return { slug, plan, payInfo: p.payInfo, contact: p.contact };
}

const addMonths = (date: string, n: number) => {
  const [y, m, d] = date.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1 + n, d));
  if (x.getUTCDate() !== d) x.setUTCDate(0); // 31 Jan + 1 month → 28/29 Feb
  return x.toISOString().slice(0, 10);
};

export async function superList(kv: KV) {
  const p = await getPlatform(kv);
  const today = ilNow().date, from = addDays(today, -60);
  const series: Record<string, number> = {};
  const { blobs } = await kv.list({ prefix: "biz/" });
  const items = await Promise.all(blobs.map(async ({ key }) => {
    const raw = await kv.get(key, { type: "json" }); if (!raw) return null;
    const b = normalizeBiz(raw);
    const days = (await kv.list({ prefix: `day/${b.slug}/` })).blobs.map(x => x.key.split("/")[2]).filter(d => d >= from && d <= addDays(today, 60));
    const docs = await Promise.all(days.map(d => kv.get(`day/${b.slug}/${d}`, { type: "json" })));
    const all = docs.flatMap(d => d?.bookings || []).filter((x: any) => x.status !== "cancelled");
    const bk = all.filter((x: any) => x.date <= today && x.date > addDays(today, -30)), upcoming = all.filter((x: any) => x.date > today && x.status === "confirmed").length;
    const clients = Object.keys((await kv.get(`clients/${b.slug}`, { type: "json" }))?.items || {}).length;
    const plan = planOf(p, b.plan);
    const pays = ((await kv.get(`pay/${b.slug}`, { type: "json" }))?.items || []) as any[];
    for (const x of docs.flatMap((d: any) => d?.bookings || [])) if (x.status !== "cancelled") { const k = x.date; (series as any)[k] = ((series as any)[k] || 0) + 1 }
    return {
      slug: b.slug, name: b.name, type: b.type, status: b.status, live: isLive(b, today), paidUntil: b.paidUntil, plan: b.plan,
      planName: plan?.name || null, price: plan?.price ?? 0, owner: b.owner, phone: b.phone || "", pin: b.pin, created: b.created,
      bookings30: bk.length, upcoming, revenue30: bk.filter((x: any) => x.status === "arrived").reduce((s: number, x: any) => s + (x.price || 0), 0), clients,
      email: b.notify?.email || "", payments: pays, paid: pays.reduce((s: number, x: any) => s + (x.amount || 0), 0),
    };
  }));
  const list = items.filter(Boolean).sort((a: any, b: any) => b.created - a.created);
  const mrr = list.filter((x: any) => x.live && !x.slug.startsWith("demo")).reduce((s: number, x: any) => s + x.price, 0);
  // leads from the website form, and every email the system sent (this month and last)
  const leads: any[] = [];
  for (const { key } of (await kv.list({ prefix: "leads/" })).blobs) { const v = await kv.get(key, { type: "json" }); if (v) leads.push({ id: key.slice(6), ...v }) }
  leads.sort((a, b) => b.at - a.at);
  const ym = today.slice(0, 7), pym = addDays(today.slice(0, 8) + "01", -1).slice(0, 7);
  const mails = [...((await kv.get(`maillog/${pym}`, { type: "json" }))?.items || []), ...((await kv.get(`maillog/${ym}`, { type: "json" }))?.items || [])].reverse().slice(0, 400);
  const days = Array.from({ length: 60 }, (_, i) => addDays(today, i - 59));
  return { items: list, platform: p, mrr, today, leads, mails, series: days.map(k => ({ k, v: series[k] || 0 })) };
}

export async function superLead(kv: KV, input: any) {
  const id = String(input.id || "");
  if (!/^[0-9a-z-]{6,40}$/.test(id)) throw new HttpError(400, "bad_input");
  const k = `leads/${id}`, v: any = await kv.get(k, { type: "json" });
  if (!v) throw new HttpError(404, "not_found");
  if (input.remove) { await kv.delete(k); return { ok: true } }
  if (["new", "talked", "demo", "won", "lost"].includes(input.status)) v.status = input.status;
  if (typeof input.note === "string") v.note = input.note.slice(0, 300);
  await kv.setJSON(k, v); return { ok: true, lead: v };
}
export async function superAction(kv: KV, input: any) {
  const biz = await getBiz(kv, String(input.slug || ""));
  if (!biz) throw new HttpError(404, "not_found");
  const today = ilNow().date;
  let pin: string | undefined;
  switch (input.action) {
    case "activate": {
      const months = Math.min(24, Math.max(1, Math.floor(+input.months || 1)));
      const base = biz.paidUntil && biz.paidUntil >= today ? biz.paidUntil : today;
      biz.paidUntil = addMonths(base, months); biz.status = "active"; break;
    }
    case "suspend": biz.status = "suspended"; break;
    case "resume": biz.status = "active"; break;
    case "plan": {
      const p = await getPlatform(kv), plan = planOf(p, String(input.plan));
      if (!plan) throw new HttpError(400, "bad_plan");
      biz.plan = plan.id; if (!plan.bot) biz.bot.enabled = false; break;
    }
    case "pin": pin = biz.pin = String(Math.floor(1000 + Math.random() * 9000)); break;
    case "pay": {
      // a payment the owner received (bank transfer, Bit, card…); optional months extend the subscription
      const amount = Math.round(+input.amount || 0);
      if (amount <= 0 || amount > 100000) throw new HttpError(400, "bad_amount");
      const k = `pay/${biz.slug}`, d: any = (await kv.get(k, { type: "json" })) || { items: [] };
      const date = /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : today;
      d.items.push({ id: rid(6), at: Date.now(), date, amount, method: String(input.method || "").slice(0, 20), note: String(input.note || "").slice(0, 120) });
      await kv.setJSON(k, d);
      const months = Math.min(24, Math.max(0, Math.floor(+input.months || 0)));
      if (months) { const base = biz.paidUntil && biz.paidUntil >= today ? biz.paidUntil : today; biz.paidUntil = addMonths(base, months); biz.status = "active" }
      break;
    }
    case "unpay": {
      const k = `pay/${biz.slug}`, d: any = (await kv.get(k, { type: "json" })) || { items: [] };
      d.items = d.items.filter((x: any) => x.id !== input.id); await kv.setJSON(k, d); break;
    }
    default: throw new HttpError(400, "bad_action");
  }
  await saveBiz(kv, biz);
  return { ok: true, status: biz.status, paidUntil: biz.paidUntil, plan: biz.plan, pin };
}
