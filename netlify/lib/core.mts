// TorLink core logic — storage-agnostic so it can be tested without Netlify.
// Data layout (Netlify Blobs, one site-wide store):
//   biz/<slug>                 business config
//   day/<slug>/<yyyy-mm-dd>    { bookings: Booking[] } for that day
//   tok/<token>                { slug, date } — index for the client's manage link
//   msgs/<slug>/<yyyy-mm>      { items: MsgLog[] } — WhatsApp message log per month

import { sendMail, frame, mailReady, EMAIL_RE } from "./mail.mts";
export interface KV {
  get(key: string, opts: { type: "json" }): Promise<any>;
  setJSON(key: string, value: any): Promise<unknown>;
  list(opts: { prefix: string }): Promise<{ blobs: { key: string }[] }>;
  delete(key: string): Promise<unknown>;
}
export type Env = (k: string) => string | undefined;
type L = { he: string; ar: string };

/** group: up to how many people in one booking (1 = only one); buf: minutes kept free after it (cleaning, prep); addon: can be added on top of another treatment */
export interface Service { id: string; name: L; dur: number; price: number; icon?: string; img?: number; group?: number; buf?: number; addon?: boolean }
export interface Staff { id: string; name: L; hours?: Hours[] | null }
export interface Hours { open: boolean; from: string; to: string; bFrom?: string; bTo?: string }
export interface Closure { id: string; from: string; to: string; staff: string; note: string }
/** dailyHour: when the "tomorrow" schedule is sent (Israel time); weekly + weekDay: the week-ahead schedule on that weekday at the same hour */
export interface Notify { phone: string; lang: "he" | "ar"; onBook: boolean; onCancel: boolean; daily: boolean; email?: string; onOrder?: boolean; dailyHour?: number; weekly?: boolean; weekDay?: number }
export interface PColor { id: string; hex: string; name: L; img?: number }
export interface Product { id: string; name: L; desc: L; price: number; stock: number; icon: string; active: boolean; img?: number; spin?: number; spinN?: number; sizes?: string[]; colors?: PColor[] }
export interface SPrize { id: string; label: L; weight: number; none?: boolean }
export interface Scratch { enabled: boolean; every: number; welcome: boolean; days: number; prizes: SPrize[] }
/** a scratch card a client won; the prize is drawn when the card is given and shown only once it is scratched */
export interface SCard { id: string; at: number; visit: number; auto?: boolean; join?: boolean; pid: string; label: L; none: boolean; scratched: number; used: number; exp: string }
export interface Club { enabled: boolean; rewardEvery: number; reward: L; scratch?: Scratch }
/** prepaid package the business sells, e.g. "10 haircuts" */
export interface Package { id: string; name: L; serviceId: string; count: number; price: number; validDays: number; active: boolean }
/** a package a client bought; `uses` is the redeem log */
export interface Pack { id: string; pkgId: string; name: L; serviceId: string; total: number; left: number; price: number; bought: number; expires: string; method: string; uses: { at: number; bookingId?: string }[] }
export interface Biz {
  slug: string; type: string; icon: string; name: L; pin: string; cutoff: number;
  services: Service[]; staff: Staff[]; hours: Hours[]; blocked: string[]; created: number;
  products: Product[]; club: Club; address?: string; phone?: string;
  theme: Theme; social: Social; tagline: L; logoV: number; gallery: string[]; rating: { avg: number; count: number };
  bot: { enabled: boolean; ai: boolean }; waPhoneId?: string;
  status: "pending" | "active" | "suspended"; paidUntil: string; plan: string; owner: { name: string; phone: string };
  closed: Closure[]; notify: Notify; packages: Package[];
  /** owner switches: false = online booking paused / shop closed (undefined = on) */
  bookOn?: boolean; shopOn?: boolean;
  /** "approve" = a first booking from a number that never visited waits for the owner's OK; maxOpen = upcoming bookings allowed per phone */
  verify?: "off" | "approve" | "email"; maxOpen?: number;
  /** sign-up gift: a new client's first booking comes with a scratch card holding the prize the owner set */
  joinGift?: JoinGift;
}
export interface JoinGift { enabled: boolean; label: L; teaser: L; days: number }
export interface Theme { accent: string; mode: "dark" | "light"; logoBg?: "light" | "dark" | ""; skin?: string; shop?: string }
export interface Social { instagram: string; facebook: string; tiktok: string; whatsapp: string; waze: string }
export interface Review { id: string; name: string; stars: number; text: string; at: number; service: L; reply?: string }
/** Customer-club record, kept up to date as bookings/orders change status */
export interface Client {
  phone: string; name: string; first: number; lang: "he" | "ar";
  bookings: number; visits: number; noshows: number; cancels: number; spend: number; productSpend: number;
  last: string; visitDates: string[]; services: Record<string, number>;
  notes: string; tags: string[]; birthday: string; rewardsUsed: number;
  packs?: Pack[]; card?: string; gw?: boolean; scratch?: SCard[]; email?: string; emailOk?: boolean;
}
export interface OrderItem { id: string; name: L; price: number; qty: number; icon: string; opt?: string }
export interface Order { id: string; code: string; slug: string; items: OrderItem[]; total: number; name: string; phone: string; note: string; status: "new" | "ready" | "picked" | "cancelled"; created: number; lang: "he" | "ar" }
export interface Booking {
  id: string; slug: string; date: string; time: string; dur: number;
  serviceId: string; serviceName: L; staffId: string; name: string; phone: string; price: number;
  status: "confirmed" | "arrived" | "noshow" | "cancelled"; lang: "he" | "ar";
  created: number; reminderSent?: boolean; pending?: boolean; people?: number; extras?: string[]; buf?: number; history?: { type: string; at: number }[];
}
export type MsgType = "confirm" | "reminder" | "changed" | "cancelled" | "owner" | "daily";
export interface MsgLog { id: string; at: number; type: MsgType; bookingId: string; name: string; phone: string; status: "sent" | "demo" | "failed"; text: string; error?: string }

export class HttpError extends Error { constructor(public status: number, public code: string) { super(code) } }

/* ---------------- presets ---------------- */
export const rid = (n = 8) => {
  const a = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  return Array.from(bytes, b => a[b % a.length]).join("");
};
export const newToken = () => rid(12);

type PSvc = [string, string, number, number, string];
type PProd = [string, string, string, string, number, number, string];
export const PRESETS: Record<string, { icon: string; name: L; services: PSvc[]; staff: [string, string][]; products: PProd[]; reward: L }> = {
  barber: {
    icon: "scissors", name: { he: "ברבר סטודיו", ar: "باربر ستوديو" },
    services: [["תספורת גבר", "قص شعر رجالي", 30, 60, "scissors"], ["תספורת + זקן", "قص شعر + لحية", 45, 80, "crown"], ["עיצוב זקן", "تصفيف لحية", 20, 40, "sparkles"], ["תספורת ילד", "قص شعر أطفال", 25, 50, "smile"], ["החלקה", "تمليس", 60, 150, "wind"]],
    staff: [["מוחמד", "محمد"]],
    products: [
      ["ווקס לשיער – אחיזה חזקה", "واكس للشعر – تثبيت قوي", "גימור מט, מחזיק כל היום", "لمسة مطفأة، يثبت طوال اليوم", 55, 12, "gem"],
      ["שמן זקן פרימיום", "زيت لحية فاخر", "מרכך ומבריק, ריח עצי", "يُنعّم ويُلمّع، برائحة خشبية", 70, 8, "droplet"],
      ["שמפו לזקן", "شامبو للحية", "ניקוי עדין ליום-יום", "تنظيف لطيف يومي", 45, 10, "flask-conical"],
      ["פומייד מבריק", "بوميد لامع", "מראה קלאסי ומסודר", "مظهر كلاسيكي مرتب", 60, 6, "sparkles"],
      ["מסרק עץ לזקן", "مشط خشبي للحية", "עבודת יד, נגד חשמל סטטי", "صناعة يدوية، ضد الكهرباء الساكنة", 35, 15, "align-justify"],
      ["אפטרשייב מרגיע", "أفترشيف مهدئ", "מרגיע את העור אחרי גילוח", "يهدئ البشرة بعد الحلاقة", 50, 9, "spray-can"],
    ],
    reward: { he: "תספורת חינם", ar: "قصة شعر مجانية" },
  },
  nails: {
    icon: "sparkles", name: { he: "סטודיו ציפורניים", ar: "ستوديو أظافر" },
    services: [["בניית ציפורניים", "تركيب أظافر", 120, 250, "gem"], ["מילוי", "تعبئة", 90, 180, "repeat"], ["לק ג׳ל", "جل", 60, 120, "droplet"], ["מניקור", "مانيكير", 45, 90, "hand"], ["פדיקור", "باديكير", 60, 130, "footprints"]],
    staff: [["לינא", "لينا"]],
    products: [
      ["שמן קוטיקולה", "زيت الجلد المحيط بالأظافر", "מזין ומרכך", "مغذٍّ ومُنعّم", 40, 12, "droplet"],
      ["קרם ידיים", "كريم لليدين", "לחות עמוקה", "ترطيب عميق", 45, 10, "hand"],
      ["פצירה מקצועית", "مبرد احترافي", "לעיצוב מדויק", "لتشكيل دقيق", 20, 20, "align-justify"],
      ["לק ג׳ל לבית", "جل للمنزل", "מגוון גוונים", "ألوان متنوعة", 35, 15, "palette"],
    ],
    reward: { he: "מניקור חינם", ar: "مانيكير مجاني" },
  },
  beauty: {
    icon: "wind", name: { he: "סלון שיער", ar: "صالون شعر" },
    services: [["תספורת נשים", "قص شعر نسائي", 45, 120, "scissors"], ["פן", "سشوار", 30, 80, "wind"], ["צבע שורשים", "صبغة جذور", 90, 250, "palette"], ["גוונים", "هايلايت", 150, 450, "sparkles"], ["החלקה", "تمليس", 180, 700, "flame"]],
    staff: [["רים", "ريم"]],
    products: [
      ["מסכה משקמת לשיער", "ماسك مرمم للشعر", "לשיער צבוע ויבש", "للشعر المصبوغ والجاف", 75, 10, "droplet"],
      ["שמפו מקצועי", "شامبو احترافي", "ללא סולפטים", "بدون سلفات", 65, 12, "flask-conical"],
      ["סרום ברק", "سيروم لمعان", "נגד קרזול", "ضد التجعد", 90, 8, "sparkles"],
      ["ספריי הגנה מחום", "سبراي حماية من الحرارة", "לפני פן ומחליק", "قبل السشوار والمكواة", 55, 10, "spray-can"],
    ],
    reward: { he: "פן חינם", ar: "سشوار مجاني" },
  },
  cosmetics: {
    icon: "leaf", name: { he: "קליניקה לקוסמטיקה", ar: "عيادة تجميل" },
    services: [["טיפול פנים קלאסי", "علاج وجه كلاسيكي", 60, 250, "sparkles"], ["ניקוי עמוק", "تنظيف عميق", 75, 300, "droplet"], ["פילינג", "تقشير", 45, 220, "leaf"], ["עיצוב גבות", "تشقير حواجب", 20, 50, "brush"], ["הסרת שיער בשעווה", "إزالة شعر بالشمع", 30, 90, "flame"]],
    staff: [["נור", "نور"]],
    products: [
      ["קרם לחות", "كريم مرطب", "לכל סוגי העור", "لكل أنواع البشرة", 120, 10, "droplet"],
      ["סרום ויטמין C", "سيروم فيتامين C", "להבהרה וזוהר", "للتفتيح والنضارة", 160, 8, "sparkles"],
      ["קרם הגנה SPF50", "واقي شمس SPF50", "קל ולא שומני", "خفيف وغير دهني", 95, 12, "shield"],
      ["מי פנים", "تونر", "מאזן ומרענן", "يوازن وينعش", 70, 10, "leaf"],
    ],
    reward: { he: "עיצוב גבות חינם", ar: "تشقير حواجب مجاني" },
  },
  lashes: {
    icon: "star", name: { he: "סטודיו ריסים וגבות", ar: "ستوديو رموش وحواجب" },
    services: [["הרמת ריסים", "رفع رموش", 60, 180, "star"], ["הארכת ריסים", "تركيب رموش", 120, 350, "sparkles"], ["מילוי ריסים", "تعبئة رموش", 75, 200, "repeat"], ["עיצוב גבות", "تشقير حواجب", 20, 50, "brush"], ["הרמת גבות", "رفع حواجب", 45, 150, "crown"]],
    staff: [["לין", "لين"]],
    products: [
      ["סרום לצמיחת ריסים", "سيروم لتطويل الرموش", "תוצאות תוך 6 שבועות", "نتائج خلال 6 أسابيع", 120, 10, "sparkles"],
      ["סרום גבות", "سيروم حواجب", "לגבות מלאות", "لحواجب كثيفة", 110, 8, "brush"],
      ["מברשות ריסים", "فراشي رموش", "סט של 10", "طقم 10 قطع", 15, 30, "align-justify"],
    ],
    reward: { he: "עיצוב גבות חינם", ar: "تشقير حواجب مجاني" },
  },
};
/** which look each industry gets automatically */
export const TYPE_ACCENT: Record<string, string> = { barber: "#c9a45c", nails: "#d58fa6", beauty: "#c8a27a", cosmetics: "#7fa58b", lashes: "#b07c9e" };
export const ICONS = ["scissors", "crown", "sparkles", "smile", "wind", "gem", "repeat", "droplet", "hand", "footprints", "flask-conical", "align-justify", "spray-can", "palette", "brush", "package", "star", "heart", "flame", "leaf", "zap", "shield"];
const safeIcon = (s: any, d = "package") => (ICONS.includes(s) ? s : d);
export const defaultScratch = (): Scratch => ({ enabled: false, every: 3, welcome: true, days: 60, prizes: [
  { id: "p10", label: { he: "10% הנחה בביקור הבא", ar: "خصم 10% بالزيارة الجاية" }, weight: 40 },
  { id: "p20", label: { he: "20% הנחה בביקור הבא", ar: "خصم 20% بالزيارة الجاية" }, weight: 15 },
  { id: "pgf", label: { he: "מוצר מתנה", ar: "منتج هدية" }, weight: 10 },
  { id: "pfr", label: { he: "טיפול חינם", ar: "خدمة مجانية" }, weight: 3 },
  { id: "pno", label: { he: "בפעם הבאה", ar: "المرّة الجاية" }, weight: 32, none: true },
] });
function sanitizeScratch(x: any, prev?: Scratch): Scratch {
  const d = prev || defaultScratch();
  if (!x || typeof x !== "object") return d;
  const L30 = (o: any): L => ({ he: String(o?.he || "").slice(0, 40), ar: String(o?.ar || "").slice(0, 40) });
  const prizes = Array.isArray(x.prizes) ? x.prizes.slice(0, 8).map((p: any) => ({ id: /^[A-Za-z0-9]{3,8}$/.test(p?.id) ? p.id : rid(5), label: L30(p?.label), weight: Math.max(0, Math.min(100, Math.round(+p?.weight || 0))), ...(p?.none ? { none: true } : {}) })) : d.prizes;
  return { enabled: !!x.enabled, every: Math.max(1, Math.min(50, Math.floor(+x.every || 3))), welcome: x.welcome !== false, days: Math.max(7, Math.min(365, Math.floor(+x.days || 60))), prizes };
}
/** draws a prize by weight (server side, so the client cannot pick its own) */
function drawPrize(prizes: SPrize[]): SPrize | null {
  const total = prizes.reduce((a, p) => a + Math.max(0, p.weight), 0);
  if (!total) return null;
  let r = (crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32) * total;
  for (const p of prizes) { r -= Math.max(0, p.weight); if (r < 0) return p }
  return prizes[prizes.length - 1];
}
export function grantScratch(biz: Biz, c: Client, auto = false): SCard | null {
  const s = biz.club.scratch; if (!s) return null;
  const p = drawPrize(s.prizes); if (!p) return null;
  const card: SCard = { id: rid(8), at: Date.now(), visit: c.visits, auto, pid: p.id, label: { ...p.label }, none: !!p.none, scratched: 0, used: 0, exp: addDays(ilNow().date, s.days) };
  (c.scratch ||= []).push(card);
  if (c.scratch.length > 30) c.scratch = c.scratch.slice(-30);
  return card;
}
/** after a visit is marked "arrived": a welcome card on the first visit, then one every N visits */
export function maybeScratch(biz: Biz, c: Client) {
  const s = biz.club.scratch;
  if (!biz.club.enabled || !s?.enabled) return;
  const v = c.visits;
  if (!((s.welcome && v === 1 && !(c.scratch || []).some(k => k.join)) || (v > 0 && v % s.every === 0))) return;
  if ((c.scratch || []).some(k => k.auto && k.visit === v)) return;
  grantScratch(biz, c, true);
}
/** the sign-up gift, once per phone, only to someone who has never visited */
export function giveJoinGift(biz: Biz, c: Client): SCard | null {
  const g = biz.joinGift;
  if (!g?.enabled || !(g.label.he || g.label.ar) || c.visits || (c.scratch || []).some(k => k.join)) return null;
  const card: SCard = { id: rid(8), at: Date.now(), visit: 0, join: true, pid: "join", label: { ...g.label }, none: false, scratched: 0, used: 0, exp: addDays(ilNow().date, g.days) };
  (c.scratch ||= []).push(card);
  if (!c.card) c.card = rid(14);
  return card;
}
export function publicScratch(c: Client, today: string) {
  return (c.scratch || []).filter(k => (!k.used && k.exp >= today) || (k.used && k.used > Date.now() - 14 * 864e5))
    .map(k => k.scratched ? { id: k.id, scratched: true, label: k.label, none: k.none, used: k.used, exp: k.exp } : { id: k.id, scratched: false, exp: k.exp });
}
export async function scratchReveal(kv: KV, token: string, id: string) {
  const { c, save } = await cardClient(kv, token);
  const k = (c.scratch || []).find(x => x.id === id);
  if (!k) throw new HttpError(404, "not_found");
  if (!k.scratched) { k.scratched = Date.now(); await save() }
  return { id: k.id, scratched: true, label: k.label, none: k.none, used: k.used, exp: k.exp };
}
export async function adminScratch(kv: KV, biz: Biz, input: any, action: "give" | "use") {
  let phone = cleanPhone(input.phone);
  if (input.card && /^[A-Za-z0-9]{10,20}$/.test(String(input.card))) { const idx = await kv.get(`card/${input.card}`, { type: "json" }); if (!idx || idx.slug !== biz.slug) throw new HttpError(404, "not_found"); phone = idx.phone }
  const items = await getClients(kv, biz.slug), c = items[phone];
  if (!c) throw new HttpError(404, "not_found");
  if (action === "give") { if (!grantScratch(biz, c)) throw new HttpError(400, "bad_input"); await ensureCard(kv, biz.slug, c) }
  else { const k = (c.scratch || []).find(x => x.id === input.id); if (!k) throw new HttpError(404, "not_found"); k.used = input.undo ? 0 : Date.now(); if (!k.scratched) k.scratched = Date.now() }
  await saveClients(kv, biz.slug, items);
  return c;
}
const defaultClub = (type: string): Club => ({ enabled: true, rewardEvery: 10, reward: { ...(PRESETS[type] || PRESETS.barber).reward } });
/** fills fields added in later versions so older saved businesses keep working */
export function normalizeBiz(b: Biz): Biz {
  const p = PRESETS[b.type] || PRESETS.barber;
  if (!Array.isArray(b.products)) b.products = [];
  if (!b.club) b.club = defaultClub(b.type);
  if (!b.club.scratch) b.club.scratch = defaultScratch();
  if (!b.theme) b.theme = { accent: TYPE_ACCENT[b.type] || "#c9a45c", mode: "dark" };
  if (!b.theme.skin) b.theme.skin = "auto";
  if (!b.social) b.social = { instagram: "", facebook: "", tiktok: "", whatsapp: "", waze: "" };
  if (!b.tagline) b.tagline = { he: "", ar: "" };
  if (typeof b.logoV !== "number") b.logoV = 0;
  if (!Array.isArray(b.gallery)) b.gallery = [];
  if (!b.rating) b.rating = { avg: 0, count: 0 };
  if (!b.bot) b.bot = { enabled: true, ai: true };
  if (!b.status) b.status = "active"; // businesses created before subscriptions existed
  if (typeof b.paidUntil !== "string") b.paidUntil = "";
  if (typeof b.plan !== "string") b.plan = "";
  if (!b.owner) b.owner = { name: "", phone: b.phone || "" };
  if (!Array.isArray(b.closed)) b.closed = [];
  if (!b.notify) b.notify = { phone: (b.phone || "").replace(/\D/g, ""), lang: "he", onBook: true, onCancel: true, daily: true };
  if (!Array.isArray(b.packages)) b.packages = defaultPackages(b);
  if (!ICONS.includes(b.icon)) b.icon = p.icon;
  b.services.forEach((s, i) => { if (!s.icon) s.icon = p.services[i]?.[4] || "scissors" });
  return b;
}
/** a starter "10 visits" package on the main service, ~15% off */
export function defaultPackages(b: Biz): Package[] {
  const s = b.services[0]; if (!s) return [];
  const n = 10, price = Math.round(s.price * n * 0.85 / 10) * 10;
  return [{ id: rid(6), name: { he: `כרטיסייה · ${n} × ${s.name.he}`, ar: `بطاقة · ${n} × ${s.name.ar}` }, serviceId: s.id, count: n, price, validDays: 365, active: true }];
}
const DEFAULT_HOURS: Hours[] = [0, 1, 2, 3, 4].map(() => ({ open: true, from: "09:00", to: "20:00" }))
  .concat([{ open: true, from: "08:00", to: "14:00" }, { open: false, from: "09:00", to: "18:00" }]);

export function buildBiz(slug: string, type: string, pin: string, name?: L): Biz {
  const p = PRESETS[type] || PRESETS.barber;
  return normalizeBiz({
    slug, type: PRESETS[type] ? type : "barber", icon: p.icon, name: name || { ...p.name }, pin, cutoff: 3,
    services: p.services.map(([he, ar, dur, price, icon]) => ({ id: rid(6), name: { he, ar }, dur, price, icon })),
    staff: p.staff.map(([he, ar]) => ({ id: rid(6), name: { he, ar } })),
    hours: DEFAULT_HOURS.map(h => ({ ...h })), blocked: [], created: Date.now(),
    products: p.products.map(([he, ar, dhe, dar, price, stock, icon]) => ({ id: rid(6), name: { he, ar }, desc: { he: dhe, ar: dar }, price, stock, icon, active: true })),
    club: defaultClub(type),
  } as Biz);
}

/* ---------------- Israel time helpers ---------------- */
const TZ = "Asia/Jerusalem";
const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
export function ilNow(ts = Date.now()) {
  const p: Record<string, string> = {};
  for (const x of fmt.formatToParts(new Date(ts))) p[x.type] = x.value;
  const h = p.hour === "24" ? 0 : +p.hour;
  return { date: `${p.year}-${p.month}-${p.day}`, min: h * 60 + +p.minute, hour: h };
}
export const toMin = (s: string) => { const [h, m] = s.split(":").map(Number); return h * 60 + m };
export const toHM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export function addDays(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}
export const weekday = (date: string) => { const [y, m, d] = date.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
/** epoch ms of a wall-clock time in Israel */
export function ilEpoch(date: string, time: string) {
  const [y, m, d] = date.split("-").map(Number); const mins = toMin(time);
  const guess = Date.UTC(y, m - 1, d, 0, mins);
  const p = ilNow(guess); const [py, pm, pd] = p.date.split("-").map(Number);
  const off = Date.UTC(py, pm - 1, pd, 0, p.min) - guess;
  return guess - off;
}
export const isDate = (s: any) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
export const isTime = (s: any) => typeof s === "string" && /^\d{2}:\d{2}$/.test(s);

/* ---------------- storage helpers ---------------- */
export async function getBiz(kv: KV, slug: string): Promise<Biz | null> {
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return null;
  const b = await kv.get(`biz/${slug}`, { type: "json" });
  return b ? normalizeBiz(b) : null;
}
/** one live demo per industry: /b/demo, /b/demo-nails, /b/demo-beauty, /b/demo-cosmetics, /b/demo-lashes */
export const DEMOS: Record<string, string> = { demo: "barber", "demo-nails": "nails", "demo-beauty": "beauty", "demo-cosmetics": "cosmetics", "demo-lashes": "lashes" };
/** real pilot businesses created on first visit; the PIN comes from a secret env var, never from the code */
export const SEEDS: Record<string, { type: string; name: L; staff: L; pinEnv: string; logo?: string; accent?: string }> = {
  ayah: { type: "nails", name: { he: "AYAH Nails Studio", ar: "آية – ستوديو أظافر" }, staff: { he: "איה", ar: "آية" }, pinEnv: "AYAH_PIN", logo: "/media/seed/ayah-logo.png", accent: "#b0475f" },
};
/** one time only: give a seeded business its logo and colour (the owner can change both later) */
async function seedLook(kv: KV, env: Env, b: Biz) {
  const s = SEEDS[b.slug], v = (b as any).seedLook || 0;
  if (!s?.logo || v >= 3) return b;
  (b as any).seedLook = 3;
  try {
    // v2 stored a heavy 200 KB logo; swap it for the light one unless the owner has uploaded their own since
    let swap = !b.logoV || v === 1;
    if (!swap && v === 2) { const cur = await kv.get(`media/${b.slug}/logo`, { type: "json" }); swap = String(cur?.src || "").length === 22 + Math.ceil(199789 / 3) * 4 }
    if (swap) {
      const r = await fetch((env("PUBLIC_URL") || "https://torlink.app") + s.logo);
      if (r.ok) { const buf = Buffer.from(await r.arrayBuffer()); await kv.setJSON(`media/${b.slug}/logo`, { src: "data:image/png;base64," + buf.toString("base64") }); b.logoV = Date.now() }
    }
    if (v < 2) b.theme = { ...b.theme, ...(s.accent && !v ? { accent: s.accent } : {}), logoBg: "light" };
  } catch (e) { console.error("seedLook", e) }
  await kv.setJSON(`biz/${b.slug}`, b);
  return b;
}
export async function ensureSeed(kv: KV, env: Env, slug: string) {
  const b0 = await getBiz(kv, slug);
  if (b0 && SEEDS[slug] && ((b0 as any).seedLook || 0) < 3) return seedLook(kv, env, b0);
  if (b0 || !SEEDS[slug]) return b0;
  const s = SEEDS[slug], pin = String(env(s.pinEnv) || "");
  if (!/^\d{4,8}$/.test(pin)) return null;
  const b = buildBiz(slug, s.type, pin, { ...s.name });
  if (b.staff[0]) b.staff[0].name = { ...s.staff };
  b.status = "active";
  await kv.setJSON(`biz/${slug}`, b);
  return seedLook(kv, env, b);
}
export async function ensureDemo(kv: KV, env: Env, slug = "demo") {
  if (!DEMOS[slug]) slug = "demo";
  let b = await getBiz(kv, slug);
  if (!b) { b = buildBiz(slug, DEMOS[slug], env("ADMIN_PIN") || "1234"); await kv.setJSON(`biz/${slug}`, b) }
  return b;
}

/* ---------------- customer club ---------------- */
export async function getClients(kv: KV, slug: string): Promise<Record<string, Client>> {
  return (await kv.get(`clients/${slug}`, { type: "json" }))?.items || {};
}
export const saveClients = (kv: KV, slug: string, items: Record<string, Client>) => kv.setJSON(`clients/${slug}`, { items });
export function blankClient(phone: string, name: string, lang: "he" | "ar" = "he"): Client {
  return { phone, name, first: Date.now(), lang, bookings: 0, visits: 0, noshows: 0, cancels: 0, spend: 0, productSpend: 0, last: "", visitDates: [], services: {}, notes: "", tags: [], birthday: "", rewardsUsed: 0 };
}
/** moves a booking's effect on the client from status `prev` to `next` */
export function applyStatus(c: Client, b: Booking, prev: string | null, next: string | null) {
  if (prev === next) return;
  const sid = b.serviceId;
  if (prev === "arrived") {
    c.visits = Math.max(0, c.visits - 1); c.spend = Math.max(0, c.spend - b.price);
    const i = c.visitDates.lastIndexOf(b.date); if (i >= 0) c.visitDates.splice(i, 1);
    c.services[sid] = Math.max(0, (c.services[sid] || 1) - 1);
  } else if (prev === "noshow") c.noshows = Math.max(0, c.noshows - 1);
  else if (prev === "cancelled") c.cancels = Math.max(0, c.cancels - 1);
  if (next === "arrived") {
    c.visits++; c.spend += b.price; c.visitDates.push(b.date); c.visitDates.sort();
    if (c.visitDates.length > 60) c.visitDates = c.visitDates.slice(-60);
    c.services[sid] = (c.services[sid] || 0) + 1;
  } else if (next === "noshow") c.noshows++;
  else if (next === "cancelled") c.cancels++;
  c.last = c.visitDates[c.visitDates.length - 1] || "";
}
export async function touchClient(kv: KV, slug: string, phone: string, fn: (c: Client) => void, name?: string, lang?: "he" | "ar") {
  const items = await getClients(kv, slug);
  const c = items[phone] || (items[phone] = blankClient(phone, name || "", lang));
  if (name && !c.name) c.name = name;
  fn(c);
  await saveClients(kv, slug, items);
  return c;
}
export function clubCard(biz: Biz, c: Client | undefined) {
  const visits = c?.visits || 0, every = Math.max(2, biz.club.rewardEvery);
  const earned = Math.floor(visits / every), available = Math.max(0, earned - (c?.rewardsUsed || 0));
  const tier = visits >= 30 ? "vip" : visits >= 15 ? "gold" : visits >= 5 ? "silver" : "member";
  return { enabled: biz.club.enabled, visits, every, progress: visits % every, available, reward: biz.club.reward, tier, name: c?.name || "" };
}
/** rebuilds every client record from bookings (used for imports / sample data) */
export function buildClients(bookings: Booking[]): Record<string, Client> {
  const items: Record<string, Client> = {};
  for (const b of [...bookings].sort((a, z) => a.created - z.created)) {
    const c = items[b.phone] || (items[b.phone] = blankClient(b.phone, b.name, b.lang));
    c.first = Math.min(c.first, b.created); c.bookings++;
    applyStatus(c, b, null, b.status === "confirmed" ? null : b.status);
  }
  return items;
}

/* ---------------- media: logo + work gallery (data URLs kept as separate blobs) ---------------- */
const IMG_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
export async function setLogo(kv: KV, biz: Biz, dataUrl: string) {
  if (dataUrl === "") { await kv.delete(`media/${biz.slug}/logo`); biz.logoV = 0 }
  else {
    if (!IMG_RE.test(dataUrl) || dataUrl.length > 700_000) throw new HttpError(400, "bad_image");
    await kv.setJSON(`media/${biz.slug}/logo`, { src: dataUrl }); biz.logoV = Date.now();
  }
  await saveBiz(kv, biz); return biz;
}
export async function addGalleryImage(kv: KV, biz: Biz, dataUrl: string) {
  if (!IMG_RE.test(dataUrl) || dataUrl.length > 700_000) throw new HttpError(400, "bad_image");
  if (biz.gallery.length >= 12) throw new HttpError(400, "gallery_full");
  const id = rid(10);
  await kv.setJSON(`media/${biz.slug}/g/${id}`, { src: dataUrl });
  biz.gallery.unshift(id); await saveBiz(kv, biz); return biz;
}
export async function removeGalleryImage(kv: KV, biz: Biz, id: string) {
  biz.gallery = biz.gallery.filter(x => x !== id);
  await kv.delete(`media/${biz.slug}/g/${id}`); await saveBiz(kv, biz); return biz;
}
/** photo of a product (kind "p") or service (kind "s"); best as a transparent PNG cut-out for the 3D catalog */
export async function setItemImage(kv: KV, biz: Biz, kind: string, id: string, dataUrl: string) {
  let it: { img?: number } | undefined;
  if (kind === "c") { const [pid, cid] = id.split("-"); it = biz.products.find(x => x.id === pid)?.colors?.find(c => c.id === cid) }
  else { const list: (Product | Service)[] = kind === "p" ? biz.products : kind === "s" ? biz.services : []; it = list.find(x => x.id === id) }
  if (!it || !/^[A-Za-z0-9-]{3,22}$/.test(id)) throw new HttpError(404, "not_found");
  const key = `media/${biz.slug}/${kind}/${id}`;
  if (dataUrl === "") { await kv.delete(key); it.img = 0 }
  else {
    if (!IMG_RE.test(dataUrl) || dataUrl.length > 900_000) throw new HttpError(400, "bad_image");
    await kv.setJSON(key, { src: dataUrl }); it.img = Date.now();
  }
  await saveBiz(kv, biz); return biz;
}
/** 360° view: frames cut from a short video of the product turning */
export async function setSpin(kv: KV, biz: Biz, id: string, frames: any) {
  const p = biz.products.find(x => x.id === id);
  if (!p) throw new HttpError(404, "not_found");
  const key = `media/${biz.slug}/r/${id}`;
  if (!Array.isArray(frames) || !frames.length) { await kv.delete(key); p.spin = 0; p.spinN = 0 }
  else {
    if (frames.length < 8 || frames.length > 48 || frames.some(f => typeof f !== "string" || !IMG_RE.test(f) || f.length > 160_000)) throw new HttpError(400, "bad_image");
    await kv.setJSON(key, { frames }); p.spin = Date.now(); p.spinN = frames.length;
  }
  await saveBiz(kv, biz); return biz;
}
export async function getSpin(kv: KV, slug: string, id: string) {
  if (!/^[A-Za-z0-9]{3,12}$/.test(id)) return null;
  return (await kv.get(`media/${slug}/r/${id}`, { type: "json" }))?.frames || null;
}
export async function getImage(kv: KV, slug: string, which: string): Promise<string | null> {
  if (!/^(logo|g\/[A-Za-z0-9]{6,14}|[ps]\/[A-Za-z0-9]{3,12}|c\/[A-Za-z0-9]{3,12}-[A-Za-z0-9]{3,8})$/.test(which)) return null;
  return (await kv.get(`media/${slug}/${which}`, { type: "json" }))?.src || null;
}
export function decodeDataUrl(src: string) {
  const m = src.match(/^data:(image\/[a-z]+);base64,(.*)$/)!;
  const bin = atob(m[2]); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { type: m[1], bytes };
}

/* ---------------- reviews ---------------- */
export async function getReviews(kv: KV, slug: string): Promise<Review[]> {
  return (await kv.get(`reviews/${slug}`, { type: "json" }))?.items || [];
}
export async function addReview(kv: KV, token: string, input: any) {
  const { biz, day, b } = await findByToken(kv, token);
  if (b.status !== "arrived") throw new HttpError(403, "not_visited");
  if ((b as any).reviewed) throw new HttpError(409, "already_reviewed");
  const stars = Math.round(+input.stars);
  if (!(stars >= 1 && stars <= 5)) throw new HttpError(400, "bad_stars");
  const items = await getReviews(kv, biz.slug);
  const r: Review = { id: b.id, name: b.name.split(" ")[0], stars, text: String(input.text || "").trim().slice(0, 400), at: Date.now(), service: b.serviceName };
  items.unshift(r);
  await kv.setJSON(`reviews/${biz.slug}`, { items: items.slice(0, 1000) });
  (b as any).reviewed = stars; await saveDay(kv, biz.slug, b.date, day);
  const all = items.length, sum = items.reduce((a, x) => a + x.stars, 0);
  biz.rating = { avg: Math.round(sum / all * 10) / 10, count: all }; await saveBiz(kv, biz);
  return r;
}
/** what the public page shows: best recent reviews with text */
export const publicReviews = (items: Review[]) => items.filter(r => r.text && r.stars >= 4).slice(0, 12).map(({ id, ...r }) => r);

/* ---------------- store ---------------- */
export async function createOrder(kv: KV, biz: Biz, input: any) {
  if (biz.shopOn === false) throw new HttpError(403, "shop_closed");
  const name = String(input.name || "").trim().slice(0, 60);
  const phone = cleanPhone(input.phone);
  if (!name) throw new HttpError(400, "bad_name");
  if (!/^05\d{8}$/.test(phone)) throw new HttpError(400, "bad_phone");
  if (!Array.isArray(input.items) || !input.items.length) throw new HttpError(400, "empty_cart");
  const items: OrderItem[] = [];
  const used: Record<string, number> = {};
  const ol = input.lang === "ar" ? "ar" : "he";
  for (const it of input.items.slice(0, 30)) {
    const p = biz.products.find(x => x.id === it.id && x.active);
    const qty = Math.max(1, Math.min(20, Math.floor(+it.qty || 1)));
    if (!p) throw new HttpError(400, "bad_product");
    used[p.id] = (used[p.id] || 0) + qty;
    if (p.stock < used[p.id]) throw new HttpError(409, "out_of_stock");
    const opts: string[] = [];
    if (p.sizes?.length) { const sz = String(it.size || ""); if (!p.sizes.includes(sz)) throw new HttpError(400, "bad_product"); opts.push(sz) }
    if (p.colors?.length) { const c = p.colors.find(x => x.id === it.color); if (!c) throw new HttpError(400, "bad_product"); opts.push(c.name[ol] || c.name.he || c.name.ar || c.hex) }
    items.push({ id: p.id, name: { ...p.name }, price: p.price, qty, icon: p.icon, ...(opts.length ? { opt: opts.join(" · ") } : {}) });
  }
  items.forEach(it => { biz.products.find(x => x.id === it.id)!.stock -= it.qty });
  await saveBiz(kv, biz);
  const o: Order = {
    id: rid(10), code: String(1000 + Math.floor(Math.random() * 9000)), slug: biz.slug, items,
    total: items.reduce((a, i) => a + i.price * i.qty, 0), name, phone, note: String(input.note || "").slice(0, 200),
    status: "new", created: Date.now(), lang: input.lang === "ar" ? "ar" : "he",
  };
  const key = `orders/${biz.slug}/${ilNow(o.created).date.slice(0, 7)}`;
  const doc = (await kv.get(key, { type: "json" })) || { items: [] };
  doc.items.push(o); await kv.setJSON(key, doc);
  await touchClient(kv, biz.slug, phone, () => { }, name, o.lang);
  return o;
}
const monthKeys = (n: number) => {
  const out: string[] = []; let [y, m] = ilNow().date.slice(0, 7).split("-").map(Number);
  for (let i = 0; i < n; i++) { out.push(`${y}-${String(m).padStart(2, "0")}`); m--; if (!m) { m = 12; y-- } }
  return out;
};
export async function adminOrders(kv: KV, slug: string, months = 3): Promise<Order[]> {
  const docs = await Promise.all(monthKeys(Math.min(12, months)).map(k => kv.get(`orders/${slug}/${k}`, { type: "json" })));
  return docs.flatMap(d => d?.items || []).sort((a: Order, b: Order) => b.created - a.created);
}
export async function adminOrderStatus(kv: KV, biz: Biz, id: string, status: string) {
  if (!["new", "ready", "picked", "cancelled"].includes(status)) throw new HttpError(400, "bad_status");
  for (const k of monthKeys(12)) {
    const key = `orders/${biz.slug}/${k}`;
    const doc = await kv.get(key, { type: "json" });
    const o: Order | undefined = doc?.items?.find((x: Order) => x.id === id);
    if (!o) continue;
    const prev = o.status; o.status = status as Order["status"];
    await kv.setJSON(key, doc);
    if (prev !== "cancelled" && status === "cancelled" || prev === "cancelled" && status !== "cancelled") {
      const sign = status === "cancelled" ? 1 : -1; // return to stock / take again
      o.items.forEach(it => { const p = biz.products.find(x => x.id === it.id); if (p) p.stock = Math.max(0, p.stock + sign * it.qty) });
      await saveBiz(kv, biz);
    }
    if ((prev === "picked") !== (status === "picked"))
      await touchClient(kv, biz.slug, o.phone, c => { c.productSpend = Math.max(0, c.productSpend + (status === "picked" ? o.total : -o.total)) }, o.name);
    return o;
  }
  throw new HttpError(404, "not_found");
}
export const saveBiz = (kv: KV, b: Biz) => kv.setJSON(`biz/${b.slug}`, b);
export async function getDay(kv: KV, slug: string, date: string): Promise<Booking[]> {
  const d = await kv.get(`day/${slug}/${date}`, { type: "json" });
  return d?.bookings || [];
}
export const saveDay = (kv: KV, slug: string, date: string, bookings: Booking[]) => kv.setJSON(`day/${slug}/${date}`, { bookings });

export function publicBiz(b: Biz) {
  const { pin, blocked, waPhoneId, owner, notify, paidUntil, ...rest } = b;
  return { ...rest, club: { ...b.club, scratch: b.club.scratch ? { enabled: b.club.scratch.enabled, every: b.club.scratch.every, welcome: b.club.scratch.welcome, days: b.club.scratch.days, prizes: b.club.scratch.prizes.map(p => ({ id: p.id, label: p.label, weight: 0, ...(p.none ? { none: true } : {}) })) } : undefined }, joinGift: b.joinGift?.enabled && (b.joinGift.label.he || b.joinGift.label.ar) ? { enabled: true, teaser: b.joinGift.teaser } : undefined, live: isLive(b), bookOn: b.bookOn !== false, shopOn: b.shopOn !== false, closed: b.closed.map(c => ({ from: c.from, to: c.to, staff: c.staff })), products: b.shopOn === false ? [] : b.products.filter(p => p.active).map(p => ({ ...p, stock: Math.min(p.stock, 10) })) };
}
export function publicBooking(b: Booking) {
  const { phone, ...rest } = b; return { ...rest, phoneTail: phone.slice(-4) };
}

/* ---------------- availability ---------------- */
/** working hours of one staff member on a date (their own hours if set, else the business'), or null when off */
export function workHours(biz: Biz, date: string, staffId: string): Hours | null {
  const st = biz.staff.find(s => s.id === staffId);
  const h = (st?.hours && st.hours.length === 7 ? st.hours : biz.hours)[weekday(date)];
  if (!h || !h.open) return null;
  if (biz.closed.some(c => date >= c.from && date <= c.to && (c.staff === "all" || c.staff === staffId))) return null;
  return h;
}
/** is anyone working on this date? */
export const dayOpen = (biz: Biz, date: string) => biz.staff.some(s => workHours(biz, date, s.id));
export function isLive(biz: Biz, today = ilNow().date) {
  return biz.status === "active" && (!biz.paidUntil || biz.paidUntil >= addDays(today, -3)); // 3 days grace
}
export function freeSlots(biz: Biz, dayBookings: Booking[], date: string, staffId: string, dur: number, ignoreId?: string, nowTs = Date.now(), buf = 0) {
  const h = workHours(biz, date, staffId);
  if (!h) return [];
  const now = ilNow(nowTs);
  if (date < now.date) return [];
  const start = toMin(h.from), end = toMin(h.to);
  const busy = dayBookings.filter(b => b.staffId === staffId && b.status !== "cancelled" && b.id !== ignoreId).map(b => [toMin(b.time), toMin(b.time) + b.dur + (b.buf || 0)]);
  if (h.bFrom && h.bTo && isTime(h.bFrom) && isTime(h.bTo) && toMin(h.bTo) > toMin(h.bFrom)) busy.push([toMin(h.bFrom), toMin(h.bTo)]); // break
  const out: number[] = [];
  for (let m = start; m + dur <= end; m += 15) {
    if (date === now.date && m <= now.min + 10) continue;
    if (busy.some(([a, z]) => m < z && m + dur + buf > a)) continue;
    out.push(m);
  }
  return out;
}
/** one booking can hold several people and extra treatments: total time, price and name */
export function planFor(biz: Biz, serviceId: string, extras: any = [], people: any = 1) {
  const svc = biz.services.find(s => s.id === serviceId);
  if (!svc) return null;
  const ex = (Array.isArray(extras) ? extras : String(extras || "").split(",")).map(String).filter((id, i, a) => id && id !== svc.id && a.indexOf(id) === i)
    .map(id => biz.services.find(s => s.id === id && s.addon)).filter(Boolean).slice(0, 4) as Service[];
  const n = Math.max(1, Math.min(svc.group || 1, Math.floor(+people) || 1));
  const all = [svc, ...ex];
  const one = all.reduce((a, s) => a + s.dur, 0);
  return { svc, extras: ex, people: n, dur: one * n, price: all.reduce((a, s) => a + s.price, 0) * n, buf: Math.max(0, Math.min(60, svc.buf || 0)),
    name: { he: all.map(s => s.name.he).join(" + "), ar: all.map(s => s.name.ar || s.name.he).join(" + ") } as L };
}
export function slotsFor(biz: Biz, day: Booking[], date: string, dur: number, staffId: string, ignoreId?: string, nowTs = Date.now(), buf = 0) {
  if (staffId && staffId !== "any") return freeSlots(biz, day, date, staffId, dur, ignoreId, nowTs, buf).map(m => ({ time: toHM(m), staffId }));
  const map = new Map<number, string>();
  for (const s of biz.staff) for (const m of freeSlots(biz, day, date, s.id, dur, ignoreId, nowTs, buf)) if (!map.has(m)) map.set(m, s.id);
  return [...map.entries()].sort((a, b) => a[0] - b[0]).map(([m, staffId]) => ({ time: toHM(m), staffId }));
}

/* ---------------- WhatsApp ---------------- */
const DAYS = { he: ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"], ar: ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"] };
export const dateText = (date: string, lang: "he" | "ar") => {
  const [, m, d] = date.split("-").map(Number);
  return `${lang === "ar" ? "" : "יום "}${DAYS[lang][weekday(date)]} ${d}/${m}`;
};
// Must match the templates submitted to Meta (see SETUP-WHATSAPP.md). {{1}} name {{2}} business {{3}} service {{4}} date {{5}} time {{6}} link
export const TEMPLATES: Record<"he" | "ar", Record<MsgType, string>> = {
  he: {
    confirm: "שלום {{1}}, התור שלך ב{{2}} נקבע ✅\n{{3}} · {{4}} בשעה {{5}}\nלשינוי או ביטול התור: {{6}}\nתודה!",
    reminder: "שלום {{1}} 👋 תזכורת: מחר, {{4}} בשעה {{5}}, יש לך תור ב{{2}} ({{3}}).\nלשינוי או ביטול: {{6}}\nנתראה!",
    changed: "שלום {{1}}, התור שלך ב{{2}} עודכן ✅\n{{3}} · {{4}} בשעה {{5}}\nלשינוי נוסף: {{6}}\nתודה!",
    cancelled: "שלום {{1}}, התור שלך ב{{2}} ({{3}}) ב{{4}} בשעה {{5}} בוטל.\nלקביעת תור חדש: {{6}}\nתודה!",
  },
  ar: {
    confirm: "مرحبا {{1}}، تم حجز موعدك في {{2}} ✅\n{{3}} · {{4}} الساعة {{5}}\nلتغيير أو إلغاء الموعد: {{6}}\nشكرًا!",
    reminder: "مرحبا {{1}} 👋 تذكير: غدًا، {{4}} الساعة {{5}}، لديك موعد في {{2}} ({{3}}).\nللتغيير أو الإلغاء: {{6}}\nنراك قريبًا!",
    changed: "مرحبا {{1}}، تم تعديل موعدك في {{2}} ✅\n{{3}} · {{4}} الساعة {{5}}\nلتغيير آخر: {{6}}\nشكرًا!",
    cancelled: "مرحبا {{1}}، تم إلغاء موعدك في {{2}} ({{3}}) يوم {{4}} الساعة {{5}}.\nلحجز موعد جديد: {{6}}\nشكرًا!",
  },
};
export function msgParams(b: Booking, biz: Biz, type: MsgType, siteUrl: string) {
  const lang = b.lang === "ar" ? "ar" : "he";
  const link = type === "cancelled" ? `${siteUrl}/b/${biz.slug}` : `${siteUrl}/m/${b.id}`;
  return [b.name, biz.name[lang] || biz.name.he, b.serviceName[lang] || b.serviceName.he, dateText(b.date, lang), b.time, link]
    .map(s => String(s).replace(/[\n\t]+/g, " ").replace(/ {4,}/g, " ").trim());
}
export const renderText = (type: MsgType, lang: "he" | "ar", params: string[]) =>
  TEMPLATES[lang][type].replace(/\{\{(\d)\}\}/g, (_, i) => params[+i - 1] ?? "");

export async function sendWhatsApp(env: Env, b: Booking, biz: Biz, type: MsgType, siteUrl: string, fetchImpl: typeof fetch = fetch): Promise<MsgLog> {
  const lang = b.lang === "ar" ? "ar" : "he";
  const params = msgParams(b, biz, type, siteUrl);
  const log: MsgLog = { id: rid(8), at: Date.now(), type, bookingId: b.id, name: b.name, phone: b.phone, status: "demo", text: renderText(type, lang, params) };
  const token = env("WA_TOKEN"), phoneId = biz.waPhoneId || env("WA_PHONE_ID");
  if (!token || !phoneId) return log; // demo mode: nothing is sent until Meta credentials are configured
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${env("WA_API_VERSION") || "v23.0"}/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp", to: "972" + b.phone.replace(/^0/, ""), type: "template",
        template: {
          name: env(`WA_TPL_${type.toUpperCase()}`) || `torlink_${type}`,
          language: { code: lang },
          components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }],
        },
      }),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) { log.status = "failed"; log.error = j?.error?.message || `HTTP ${res.status}` }
    else log.status = "sent";
  } catch (e: any) { log.status = "failed"; log.error = String(e?.message || e) }
  return log;
}
/* ---------- messages to the business owner ---------- */
// Meta templates: torlink_owner {{1}} what happened {{2}} client {{3}} service {{4}} date {{5}} time {{6}} client phone
//                 torlink_daily {{1}} date {{2}} business {{3}} count {{4}} list {{5}} dashboard link
export const OWNER_TEMPLATES: Record<"he" | "ar", { owner: string; daily: string }> = {
  he: { owner: "🔔 {{1}}\n{{2}} · {{3}}\n{{4}} בשעה {{5}}\nטלפון: {{6}}", daily: "📋 מחר, {{1}}, יש ב{{2}} {{3}} תורים:\n{{4}}\nליומן: {{5}}" },
  ar: { owner: "🔔 {{1}}\n{{2}} · {{3}}\n{{4}} الساعة {{5}}\nهاتف: {{6}}", daily: "📋 بكرا، {{1}}، في {{2}} عندك {{3}} مواعيد:\n{{4}}\nلليومية: {{5}}" },
};
const OWNER_KIND = { he: { new: "תור חדש", changed: "תור הוזז", cancelled: "תור בוטל", signup: "עסק חדש נרשם ל-TorLink" }, ar: { new: "دور جديد", changed: "تم تغيير موعد", cancelled: "تم إلغاء موعد", signup: "محل جديد سجّل بـ TorLink" } };
const intl = (p: string) => { const d = p.replace(/\D/g, ""); return d.startsWith("0") ? "972" + d.slice(1) : d };
const cleanParam = (s: any) => String(s ?? "").replace(/[\n\t]+/g, " ").replace(/ {4,}/g, " ").trim() || "-";
export async function sendTemplate(env: Env, phoneId: string | undefined, to: string, name: string, lang: "he" | "ar", params: string[], fetchImpl: typeof fetch = fetch) {
  const token = env("WA_TOKEN"); phoneId ||= env("WA_PHONE_ID");
  if (!token || !phoneId) return { status: "demo" as const };
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${env("WA_API_VERSION") || "v23.0"}/${phoneId}/messages`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to: intl(to), type: "template", template: { name, language: { code: lang }, components: [{ type: "body", parameters: params.map(text => ({ type: "text", text })) }] } }),
    });
    const j: any = await res.json().catch(() => ({}));
    return res.ok ? { status: "sent" as const } : { status: "failed" as const, error: j?.error?.message || `HTTP ${res.status}` };
  } catch (e: any) { return { status: "failed" as const, error: String(e?.message || e) } }
}
export async function notifyOwner(kv: KV, env: Env, biz: Biz, kind: "new" | "changed" | "cancelled", b: Booking, fetchImpl?: typeof fetch) {
  const n = biz.notify;
  if (!n) { console.log(`owner-notify ${biz.slug}: no settings`); return }
  if (kind === "new" ? n.onBook === false : n.onCancel === false) { console.log(`owner-notify ${biz.slug}: ${kind} switched off`); return }
  if (n.email) {
    const r: any = await ownerBookingMail(env, biz, kind, b).catch(e => ({ ok: false, error: String(e?.message || e) }));
    console.log(`owner-mail ${biz.slug} ${kind}: ${r?.ok ? "sent" : "failed " + r?.error}`);
    await logMsg(kv, biz.slug, { id: rid(8), at: Date.now(), type: "owner", bookingId: b.id, name: b.name, phone: n.email, status: r?.ok ? "sent" : "failed", text: `📧 ${OWNER_KIND[n.lang === "ar" ? "ar" : "he"][kind]} · ${b.name} · ${b.date} ${b.time}`, error: r?.ok ? undefined : r?.error } as any);
  } else console.log(`owner-notify ${biz.slug}: no email saved`);
  if (!n.phone) return;
  const lang = n.lang === "ar" ? "ar" : "he";
  const params = [OWNER_KIND[lang][kind], b.name, b.serviceName[lang] || b.serviceName.he, dateText(b.date, lang), b.time, b.phone].map(cleanParam);
  const r = await sendTemplate(env, biz.waPhoneId, n.phone, env("WA_TPL_OWNER") || "torlink_owner", lang, params, fetchImpl);
  await logMsg(kv, biz.slug, { id: rid(8), at: Date.now(), type: "owner", bookingId: b.id, name: b.name, phone: n.phone, status: r.status, text: OWNER_TEMPLATES[lang].owner.replace(/\{\{(\d)\}\}/g, (_, i) => params[+i - 1]), error: (r as any).error });
}
const hx = (v: any) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" } as any)[c]);
const site = (env: Env) => env("PUBLIC_URL") || "https://torlink.app";
const logoUrl = (env: Env, biz: Biz) => biz.logoV ? `${site(env)}/api/img/${biz.slug}/logo?v=${biz.logoV}` : undefined;
const MAILK = {
  he: { new: "תור חדש נקבע", pending: "תור חדש ממתין לאישור שלך", changed: "תור הוזז", cancelled: "תור בוטל", client: "לקוח", service: "טיפול", when: "מתי", phone: "טלפון", price: "מחיר", staff: "אצל", cal: "פתיחת היומן", wa: "וואטסאפ ללקוח", foot: "נשלח אוטומטית מ-TorLink · אפשר לכבות בניהול ← הגדרות ← התראות", order: "הזמנה חדשה מהחנות", items: "פריטים", total: "סה״כ", daily: "התורים של מחר", none: "אין עדיין תורים למחר", count: "תורים" },
  ar: { new: "دور جديد انحجز", pending: "دور جديد بستنى تأكيدك", changed: "تغيّر موعد دور", cancelled: "دور انلغى", client: "زبون", service: "خدمة", when: "إمتى", phone: "هاتف", price: "سعر", staff: "عند", cal: "فتح اليومية", wa: "واتساب للزبون", foot: "انبعت تلقائيًا من TorLink · بتقدر تطفيه من الإدارة ← الإعدادات ← تنبيهات", order: "طلب جديد من المتجر", items: "أغراض", total: "المجموع", daily: "أدوار بكرا", none: "لسا ما في أدوار لبكرا", count: "أدوار" },
};
async function ownerBookingMail(env: Env, biz: Biz, kind: "new" | "changed" | "cancelled", b: Booking) {
  const lang = biz.notify.lang === "ar" ? "ar" : "he", M = MAILK[lang], k = kind === "new" && b.pending ? "pending" : kind;
  const bn = biz.name[lang] || biz.name.he, svc = b.serviceName[lang] || b.serviceName.he, when = `${dateText(b.date, lang)} · ${b.time}`;
  const staff = biz.staff.length > 1 ? (biz.staff.find(s => s.id === b.staffId)?.name[lang] || "") : "";
  const wa = intl(b.phone);
  const html = frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: M[k], title: `${M.client}: ${hx(b.name)}`,
    rows: [[M.service, hx(svc)], [M.when, hx(when)], [M.staff, hx(staff)], [M.phone, `<a href="tel:${hx(b.phone)}" style="color:#1d1a17" dir="ltr">${hx(b.phone)}</a>`], [M.price, `₪${b.price}`]],
    buttons: [[M.cal, `${site(env)}/admin/${biz.slug}`, true], [M.wa, `https://wa.me/${wa}`]], foot: M.foot });
  return sendMail(env, biz.notify.email!, `${M[k]} · ${b.name} · ${when}`, html, bn);
}
export async function ownerOrderMail(env: Env, biz: Biz, o: any) {
  const n = biz.notify;
  if (!n?.email || n.onOrder === false) return;
  const lang = n.lang === "ar" ? "ar" : "he", M = MAILK[lang], bn = biz.name[lang] || biz.name.he;
  const items = (o.items || []).map((i: any) => `${+i.qty || 1}× ${hx(i.name?.[lang] || i.name?.he || i.name || "")}${i.opt ? ` (${hx(i.opt)})` : ""}`).join("<br>");
  const html = frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: M.order, title: `${M.client}: ${hx(o.name)}`,
    rows: [[M.items, items], [M.total, `₪${o.total}`], [M.phone, `<span dir="ltr">${hx(o.phone)}</span>`]], buttons: [[M.cal, `${site(env)}/admin/${biz.slug}`, true], [M.wa, `https://wa.me/${intl(String(o.phone || ""))}`]], foot: M.foot });
  return sendMail(env, n.email, `${M.order} · ${o.name || ""} · ₪${o.total}`, html, bn).catch(() => null);
}
async function ownerDailyMail(env: Env, biz: Biz, tomorrow: string, list: Booking[]) {
  const lang = biz.notify.lang === "ar" ? "ar" : "he", M = MAILK[lang], bn = biz.name[lang] || biz.name.he;
  const sum = list.reduce((a, b) => a + b.price, 0);
  const body = list.length ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:8px">${list.map(b => `<tr><td style="padding:9px 0;border-bottom:1px solid #f0ebe6;font-weight:bold;width:60px" dir="ltr">${b.time}</td><td style="padding:9px 0;border-bottom:1px solid #f0ebe6">${hx(b.name)}<div style="color:#8a8079;font-size:13px">${hx(b.serviceName[lang] || b.serviceName.he)}</div></td><td style="padding:9px 0;border-bottom:1px solid #f0ebe6;text-align:left;color:#8a8079">₪${b.price}</td></tr>`).join("")}</table>` : `<p style="color:#8a8079">${M.none}</p>`;
  const html = frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: dateText(tomorrow, lang), title: `${M.daily}: ${list.length} ${M.count}${sum ? ` · ₪${sum}` : ""}`, body, buttons: [[M.cal, `${site(env)}/admin/${biz.slug}`, true]], foot: M.foot });
  return sendMail(env, biz.notify.email!, `${M.daily} · ${list.length} ${M.count} · ${bn}`, html, bn);
}
export async function testOwnerMail(env: Env, biz: Biz, to: string) {
  if (!mailReady(env)) return { ok: false, error: "smtp_not_set" };
  const lang = biz.notify?.lang === "ar" ? "ar" : "he", bn = biz.name[lang] || biz.name.he;
  const html = frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: lang === "ar" ? "تجربة" : "בדיקה", title: lang === "ar" ? "الإيميلات شغّالة!" : "המיילים עובדים!", body: `<p style="color:#4a443f">${lang === "ar" ? "من هلأ رح توصلك هون كل الأدوار الجديدة والتغييرات." : "מעכשיו יגיעו לכאן כל התורים החדשים והשינויים."}</p>`, buttons: [[lang === "ar" ? "فتح اليومية" : "פתיחת היומן", `${site(env)}/admin/${biz.slug}`, true]], foot: "TorLink" });
  return sendMail(env, to, lang === "ar" ? `تجربة تنبيهات · ${bn}` : `בדיקת התראות · ${bn}`, html, bn);
}
const maskEmail = (e: string) => e.replace(/^(.).*?(@.*)$/, "$1•••$2");
/** a client's sign-in, kept on their phone; lasts a year from the last use */
export async function issueClientToken(kv: KV, slug: string, phone: string) {
  const t = rid(24); await kv.setJSON(`ct/${slug}/${t}`, { phone, at: Date.now() }); return t;
}
export async function clientByToken(kv: KV, slug: string, t: string) {
  if (!/^[A-Za-z0-9]{16,40}$/.test(t)) return null;
  const r: any = await kv.get(`ct/${slug}/${t}`, { type: "json" });
  if (!r || Date.now() - r.at > 365 * 864e5) return null;
  const c = (await getClients(kv, slug))[r.phone];
  if (!c || !c.emailOk) return null;
  if (Date.now() - r.at > 864e5) await kv.setJSON(`ct/${slug}/${t}`, { ...r, at: Date.now() });
  return { phone: r.phone, name: c.name, email: c.email || "" };
}
/** sign in on a new phone (or after clearing it) with the email the client signed up with */
export async function clientLogin(kv: KV, env: Env, biz: Biz, input: any) {
  const email = String(input.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw new HttpError(400, "bad_email");
  const cl = await getClients(kv, biz.slug);
  const c = Object.values(cl).find(x => x.emailOk && x.email === email);
  if (!c) throw new HttpError(404, "no_account");
  const v = await checkOrSendCode(kv, env, biz, c.phone, email, String(input.code || ""), input.lang === "ar" ? "ar" : "he");
  if (v !== "ok") return { needCode: true, sent: v === "sent", to: maskEmail(email) };
  return { account: { t: await issueClientToken(kv, biz.slug, c.phone), name: c.name, phone: c.phone, email } };
}
export async function clientMe(kv: KV, biz: Biz, t: string) {
  const a = await clientByToken(kv, biz.slug, t);
  if (!a) throw new HttpError(401, "bad_token");
  const today = ilNow().date;
  const bookings = (await clientBookings(kv, biz.slug, a.phone)).filter(b => b.status === "confirmed" && b.date >= today)
    .sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time)).slice(0, 6).map(b => ({ id: b.id, date: b.date, time: b.time, s: b.serviceName }));
  return { account: { ...a, t }, bookings };
}
export async function clientLogout(kv: KV, slug: string, t: string) { if (/^[A-Za-z0-9]{16,40}$/.test(t)) await kv.delete(`ct/${slug}/${t}`); return { ok: true } }
/** the full backup by email, as files – on iPhone the most reliable way to keep a copy */
export async function backupMail(kv: KV, env: Env, biz: Biz, data: any) {
  const to = biz.notify?.email;
  if (!to) throw new HttpError(400, "no_owner_email");
  const lang = biz.notify.lang === "ar" ? "ar" : "he", bn = biz.name[lang] || biz.name.he, day = ilNow().date;
  const q = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const cl = Object.values(await getClients(kv, biz.slug));
  const csv = "\ufeff" + [["שם", "טלפון", "מייל", "ביקורים", "ביקור אחרון", "הערות"], ...cl.map(c => [c.name, c.phone, c.email || "", c.visits, c.last, c.notes])].map(r => r.map(q).join(",")).join("\r\n");
  const r = await sendMail(env, to, `${lang === "ar" ? "نسخة احتياطية" : "גיבוי"} · ${bn} · ${day}`,
    frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: lang === "ar" ? "نسخة احتياطية" : "גיבוי", title: lang === "ar" ? "النسخة الاحتياطية مرفقة" : "הגיבוי מצורף", body: `<p style="color:#4a443f">${lang === "ar" ? `مرفق ملفين: كل معطيات المحل (JSON) وقائمة الزباين (${cl.length}) لـ Excel. احتفظ فيهم بمكان آمن.` : `מצורפים שני קבצים: כל נתוני העסק (JSON) ורשימת הלקוחות (${cl.length}) לאקסל. שמור אותם במקום בטוח.`}</p>`, foot: "TorLink" }), bn,
    [{ filename: `${biz.slug}-backup-${day}.json`, content: JSON.stringify(data, null, 1), contentType: "application/json" }, { filename: `${biz.slug}-clients-${day}.csv`, content: csv, contentType: "text/csv; charset=utf-8" }]);
  if (!r.ok) throw new HttpError(503, "mail_failed");
  return { ok: true, to: maskEmail(to) };
}
/** the owner clears a client's sign-up (new email or lost access); every phone they were signed in on is signed out */
export async function resetClientAccount(kv: KV, slug: string, phone: string) {
  phone = cleanPhone(phone);
  if (!(await getClients(kv, slug))[phone]) throw new HttpError(404, "not_found");
  await touchClient(kv, slug, phone, c => { delete c.email; delete c.emailOk }, "", "he");
  const l: any = await kv.list({ prefix: `ct/${slug}/` });
  for (const { key } of l.blobs || []) { const r: any = await kv.get(key, { type: "json" }); if (r?.phone === phone) await kv.delete(key) }
  return { ok: true };
}
/** 6-digit code by email the first time a number books; 15 minutes, 5 tries, 3 codes an hour */
async function checkOrSendCode(kv: KV, env: Env, biz: Biz, phone: string, email: string, code: string, lang: "he" | "ar"): Promise<"ok" | "sent" | "wait"> {
  const k = `vc/${biz.slug}/${phone}`, now = Date.now();
  const r: any = (await kv.get(k, { type: "json" })) || { sends: [] };
  if (code) {
    if (!r.code || r.email !== email || r.exp < now) throw new HttpError(400, "code_expired");
    if ((r.tries || 0) >= 5) throw new HttpError(429, "too_many_tries");
    if (code.replace(/\D/g, "") !== r.code) { r.tries = (r.tries || 0) + 1; await kv.setJSON(k, r); throw new HttpError(400, "bad_code") }
    await kv.setJSON(k, { sends: r.sends }); return "ok";
  }
  r.sends = (r.sends || []).filter((t: number) => now - t < 3600e3);
  if (r.code && r.email === email && r.exp > now && now - (r.sends.at(-1) || 0) < 60e3) return "wait"; // just sent one
  if (r.sends.length >= 3) throw new HttpError(429, "too_many_codes");
  const cd = String(Math.floor(100000 + Math.random() * 900000));
  Object.assign(r, { code: cd, email, exp: now + 15 * 60e3, tries: 0 }); r.sends.push(now);
  await kv.setJSON(k, r);
  const bn = biz.name[lang] || biz.name.he, M = lang === "ar"
    ? { b: "رمز التحقق", t: `رمزك: <span dir="ltr" style="letter-spacing:6px">${cd}</span>`, p: "اكتبه بصفحة الحجز لتأكيد الدور. الرمز صالح 15 دقيقة.", s: `رمز التحقق ${cd} · ${bn}` }
    : { b: "קוד אימות", t: `הקוד שלך: <span dir="ltr" style="letter-spacing:6px">${cd}</span>`, p: "הקלידו אותו בעמוד ההזמנה כדי לאשר את התור. הקוד בתוקף 15 דקות.", s: `קוד האימות שלך ${cd} · ${bn}` };
  const res = await sendMail(env, email, M.s, frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: M.b, title: M.t, body: `<p style="color:#4a443f">${M.p}</p>`, foot: "TorLink" }), bn);
  if (!res.ok) throw new HttpError(503, "mail_failed");
  return "sent";
}
/** the client's own confirmation by email, with the link to change or cancel */
async function clientBookingMail(env: Env, biz: Biz, b: Booking, to: string, siteUrl: string) {
  const lang = b.lang === "ar" ? "ar" : "he", bn = biz.name[lang] || biz.name.he, svc = b.serviceName[lang] || b.serviceName.he;
  const M = lang === "ar" ? { ok: b.pending ? "طلبك وصل – بستنى تأكيد المحل" : "دورك تأكّد", hi: `أهلا ${hx(b.name)}`, svc: "خدمة", when: "إمتى", addr: "العنوان", price: "سعر", man: "تغيير أو إلغاء", foot: `${bn} · حجز عبر TorLink` }
    : { ok: b.pending ? "הבקשה התקבלה – ממתינה לאישור העסק" : "התור שלך נקבע", hi: `היי ${hx(b.name)}`, svc: "טיפול", when: "מתי", addr: "כתובת", price: "מחיר", man: "שינוי או ביטול", foot: `${bn} · נקבע דרך TorLink` };
  const html = frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: M.ok, title: M.hi,
    rows: [[M.svc, hx(svc)], [M.when, `${hx(dateText(b.date, lang))} · <span dir="ltr">${b.time}</span>`], [M.addr, hx(biz.address || "")], [M.price, `₪${b.price}`]],
    buttons: [[M.man, `${siteUrl}/m/${b.id}`, true]], foot: M.foot });
  return sendMail(env, to, `${M.ok} · ${bn} · ${dateText(b.date, lang)} ${b.time}`, html, bn);
}
async function ownerWeekMail(env: Env, biz: Biz, from: string, days: { date: string; list: Booking[] }[]) {
  const lang = biz.notify.lang === "ar" ? "ar" : "he", bn = biz.name[lang] || biz.name.he;
  const total = days.reduce((a, d) => a + d.list.length, 0), sum = days.reduce((a, d) => a + d.list.reduce((x, b) => x + b.price, 0), 0);
  const body = days.map(d => `<div style="margin:16px 0 4px;font-weight:bold;color:#1d1a17;border-bottom:2px solid #f0ebe6;padding-bottom:4px">${hx(dateText(d.date, lang))} <span style="color:#8a8079;font-weight:normal">· ${d.list.length}</span></div>` +
    (d.list.length ? d.list.map(b => `<div style="padding:6px 0;font-size:14px"><b dir="ltr">${b.time}</b> &nbsp; ${hx(b.name)} <span style="color:#8a8079">· ${hx(b.serviceName[lang] || b.serviceName.he)}${b.people && b.people > 1 ? ` ×${b.people}` : ""}</span></div>`).join("") : `<div style="color:#b0a79f;font-size:13px">${lang === "ar" ? "ما في أدوار" : "אין תורים"}</div>`)).join("");
  const t = lang === "ar" ? `جدول الأسبوع: ${total} أدوار${sum ? ` · ₪${sum}` : ""}` : `סידור השבוע: ${total} תורים${sum ? ` · ₪${sum}` : ""}`;
  const html = frame({ accent: biz.theme.accent, logo: logoUrl(env, biz), bizName: bn, lang, badge: lang === "ar" ? "الأسبوع الجاي" : "השבוע הקרוב", title: t, body, buttons: [[lang === "ar" ? "فتح اليومية" : "פתיחת היומן", `${site(env)}/admin/${biz.slug}`, true]], foot: lang === "ar" ? "بتقدر تغيّر الساعة واليوم من الإعدادات ← تنبيهات" : "אפשר לשנות את השעה והיום בהגדרות ← התראות" });
  return sendMail(env, biz.notify.email!, `${t} · ${bn}`, html, bn);
}
/** tells the platform owner (PLATFORM_PHONE) that a new business signed up */
export async function notifyPlatform(env: Env, biz: Biz, planName: string, price: number, fetchImpl?: typeof fetch) {
  const to = env("PLATFORM_PHONE"); if (!to) return;
  const params = [OWNER_KIND.he.signup, biz.owner.name, biz.name.he || biz.name.ar, planName, `₪${price}`, biz.owner.phone].map(cleanParam);
  await sendTemplate(env, undefined, to, env("WA_TPL_OWNER") || "torlink_owner", "he", params, fetchImpl);
}
export async function logMsg(kv: KV, slug: string, m: MsgLog) {
  const key = `msgs/${slug}/${ilNow(m.at).date.slice(0, 7)}`;
  const doc = (await kv.get(key, { type: "json" })) || { items: [] };
  doc.items.push(m);
  if (doc.items.length > 3000) doc.items = doc.items.slice(-3000);
  await kv.setJSON(key, doc);
}
async function notify(kv: KV, env: Env, b: Booking, biz: Biz, type: MsgType, siteUrl: string, fetchImpl?: typeof fetch) {
  const m = await sendWhatsApp(env, b, biz, type, siteUrl, fetchImpl);
  await logMsg(kv, biz.slug, m);
  return { status: m.status, text: m.text, error: m.error };
}

/* ---------------- booking actions ---------------- */
export const cleanPhone = (p: any) => String(p || "").replace(/\D/g, "").replace(/^972/, "0");

export async function createBooking(kv: KV, env: Env, biz: Biz, input: any, siteUrl: string, fetchImpl?: typeof fetch) {
  if (!isLive(biz)) throw new HttpError(403, "inactive");
  if (biz.bookOn === false) throw new HttpError(403, "booking_paused");
  const plan = planFor(biz, input.serviceId, input.extras, input.people);
  if (!plan) throw new HttpError(400, "bad_service");
  const svc = plan.svc;
  if (!isDate(input.date) || !isTime(input.time)) throw new HttpError(400, "bad_time");
  // a signed-in client (saved on their device) books as themselves
  const acct = biz.verify === "email" && input.token ? await clientByToken(kv, biz.slug, String(input.token)) : null;
  if (biz.verify === "email" && input.token && !acct) throw new HttpError(401, "bad_token");
  const name = acct?.name || String(input.name || "").trim().slice(0, 60);
  const phone = acct?.phone || cleanPhone(input.phone);
  if (!name) throw new HttpError(400, "bad_name");
  if (!/^05\d{8}$/.test(phone)) throw new HttpError(400, "bad_phone");
  if (biz.blocked.includes(phone)) throw new HttpError(403, "blocked");
  // a hidden field that people never see; form-filling bots do
  if (input.hp) throw new HttpError(400, "bad_input");
  const email = acct?.email || String(input.email || "").trim().toLowerCase().slice(0, 80);
  if (email && !EMAIL_RE.test(email)) throw new HttpError(400, "bad_email");
  let acctToken = "";
  if (biz.verify === "email" && input.via !== "bot" && !acct) {
    // every client signs up once with a code sent to their email; the phone then stays signed in
    if (!email) throw new HttpError(400, "need_email");
    const known = (await getClients(kv, biz.slug))[phone];
    if (known?.emailOk && known.email && known.email !== email) throw new HttpError(409, "email_mismatch:" + maskEmail(known.email));
    // one email = one client: an email already signed up with another number signs in instead
    const all = await getClients(kv, biz.slug);
    if (Object.values(all).some(x => x.phone !== phone && x.emailOk && x.email === email)) throw new HttpError(409, "email_taken");
    const v = await checkOrSendCode(kv, env, biz, phone, email, String(input.code || ""), input.lang === "ar" ? "ar" : "he");
    if (v !== "ok") return { needCode: true, sent: v === "sent", to: maskEmail(email) } as any;
    acctToken = await issueClientToken(kv, biz.slug, phone);
  }
  const today = ilNow().date;
  if (input.date < today || input.date > addDays(today, 60)) throw new HttpError(400, "bad_time");
  {
    const nowMin = ilNow().min;
    const open = (await clientBookings(kv, biz.slug, phone)).filter(x => x.status === "confirmed" && (x.date > today || x.date === today && toMin(x.time) >= nowMin)).length;
    if (open >= (biz.maxOpen || 2)) throw new HttpError(429, "too_many");
  }
  const day = await getDay(kv, biz.slug, input.date);
  const free = slotsFor(biz, day, input.date, plan.dur, input.staffId || "any", undefined, Date.now(), plan.buf);
  const slot = free.find(s => s.time === input.time && (!input.staffId || input.staffId === "any" || s.staffId === input.staffId));
  if (!slot) throw new HttpError(409, "taken");
  const b: Booking = {
    id: newToken(), slug: biz.slug, date: input.date, time: input.time, dur: plan.dur,
    serviceId: svc.id, serviceName: plan.name, staffId: slot.staffId, name, phone, price: plan.price,
    ...(plan.people > 1 ? { people: plan.people } : {}), ...(plan.extras.length ? { extras: plan.extras.map(x => x.id) } : {}), ...(plan.buf ? { buf: plan.buf } : {}),
    status: "confirmed", lang: input.lang === "ar" ? "ar" : "he", created: Date.now(), history: [{ type: "confirm", at: Date.now() }],
  };
  let gift: SCard | null = null;
  const c = await touchClient(kv, biz.slug, phone, c => { c.bookings++; if (!c.name) c.name = name; gift = giveJoinGift(biz, c); if (email) { if (input.code || !c.email) c.email = email; if (input.code) c.emailOk = true } }, name, b.lang);
  if (gift && c.card) await kv.setJSON(`card/${c.card}`, { slug: biz.slug, phone: c.phone });
  if (biz.verify === "approve" && !c.visits) b.pending = true;
  day.push(b);
  await saveDay(kv, biz.slug, b.date, day);
  await kv.setJSON(`tok/${b.id}`, { slug: biz.slug, date: b.date });
  await indexBooking(kv, biz.slug, phone, b.id);
  // the WhatsApp bot answers inside the open chat itself, so no template is needed; a pending booking is confirmed to the client only once the owner approves it
  const message = input.via === "bot" || b.pending ? null : await notify(kv, env, b, biz, "confirm", siteUrl, fetchImpl);
  await notifyOwner(kv, env, biz, "new", b, fetchImpl);
  const to = email || c.email;
  if (to && mailReady(env)) await clientBookingMail(env, biz, b, to, siteUrl).catch(e => console.error("client mail", e));
  return { booking: publicBooking(b), message, club: clubCard(biz, c), ...(acctToken ? { account: { t: acctToken, name: c.name || name, phone, email: c.email || email } } : {}), ...(gift ? { gift: { tok: c.card, id: (gift as SCard).id } } : {}) };
}

/** per-client list of booking tokens (lets the bot find "my bookings") + which business the phone used last */
export async function indexBooking(kv: KV, slug: string, phone: string, token: string) {
  const key = `cb/${slug}/${phone}`;
  const d = (await kv.get(key, { type: "json" })) || { items: [] };
  d.items = [...d.items.filter((t: string) => t !== token), token].slice(-30);
  await kv.setJSON(key, d);
  await kv.setJSON(`who/${phone}`, { slug, at: Date.now() });
}
export async function clientBookings(kv: KV, slug: string, phone: string) {
  const d = await kv.get(`cb/${slug}/${phone}`, { type: "json" });
  const out: Booking[] = [];
  for (const t of (d?.items || []).slice().reverse()) {
    try { const { b } = await findByToken(kv, t); if (b.slug === slug) out.push(b) } catch { }
  }
  return out;
}
export async function findByToken(kv: KV, token: string) {
  if (!/^[A-Za-z0-9]{8,20}$/.test(token)) throw new HttpError(404, "not_found");
  const idx = await kv.get(`tok/${token}`, { type: "json" });
  if (!idx) throw new HttpError(404, "not_found");
  const biz = await getBiz(kv, idx.slug);
  if (!biz) throw new HttpError(404, "not_found");
  const day = await getDay(kv, biz.slug, idx.date);
  const b = day.find(x => x.id === token);
  if (!b) throw new HttpError(404, "not_found");
  return { biz, day, b };
}
export function changeState(biz: Biz, b: Booking, nowTs = Date.now()) {
  if (b.status !== "confirmed") return { canChange: false, reason: b.status, canReview: b.status === "arrived" && !(b as any).reviewed };
  const left = (ilEpoch(b.date, b.time) - nowTs) / 3600e3;
  if (left <= 0) return { canChange: false, reason: "passed" };
  if (left < biz.cutoff) return { canChange: false, reason: "too_late" };
  return { canChange: true, reason: "" };
}
export async function reschedule(kv: KV, env: Env, token: string, input: any, siteUrl: string, fetchImpl?: typeof fetch) {
  const { biz, day, b } = await findByToken(kv, token);
  const st = changeState(biz, b);
  if (!st.canChange) throw new HttpError(403, st.reason);
  if (!isDate(input.date) || !isTime(input.time)) throw new HttpError(400, "bad_time");
  const today = ilNow().date;
  if (input.date < today || input.date > addDays(today, 60)) throw new HttpError(400, "bad_time");
  const target = input.date === b.date ? day : await getDay(kv, biz.slug, input.date);
  const staffId = biz.staff.some(s => s.id === input.staffId) ? input.staffId : b.staffId;
  const ok = freeSlots(biz, target, input.date, staffId, b.dur, b.id, Date.now(), b.buf || 0).includes(toMin(input.time));
  if (!ok) throw new HttpError(409, "taken");
  const oldDate = b.date;
  b.date = input.date; b.time = input.time; b.staffId = staffId; b.reminderSent = false;
  (b.history ||= []).push({ type: "changed", at: Date.now() });
  if (oldDate === b.date) await saveDay(kv, biz.slug, b.date, day);
  else {
    await saveDay(kv, biz.slug, oldDate, day.filter(x => x.id !== b.id));
    target.push(b); await saveDay(kv, biz.slug, b.date, target);
    await kv.setJSON(`tok/${b.id}`, { slug: biz.slug, date: b.date });
  }
  const message = input.via === "bot" ? null : await notify(kv, env, b, biz, "changed", siteUrl, fetchImpl);
  await notifyOwner(kv, env, biz, "changed", b, fetchImpl);
  return { booking: publicBooking(b), message };
}
export async function cancelByClient(kv: KV, env: Env, token: string, siteUrl: string, fetchImpl?: typeof fetch, silent = false) {
  const { biz, day, b } = await findByToken(kv, token);
  const st = changeState(biz, b);
  if (!st.canChange) throw new HttpError(403, st.reason);
  b.status = "cancelled"; (b.history ||= []).push({ type: "cancelled", at: Date.now() });
  await saveDay(kv, biz.slug, b.date, day);
  await touchClient(kv, biz.slug, b.phone, c => applyStatus(c, b, null, "cancelled"), b.name);
  const message = silent ? null : await notify(kv, env, b, biz, "cancelled", siteUrl, fetchImpl);
  await notifyOwner(kv, env, biz, "cancelled", b, fetchImpl);
  return { booking: publicBooking(b), message };
}

/* ---------------- admin ---------------- */
export async function adminBookings(kv: KV, slug: string, from: string, to: string) {
  if (!isDate(from) || !isDate(to) || from > to) throw new HttpError(400, "bad_range");
  const dates: string[] = [];
  for (let d = from; d <= to && dates.length < 125; d = addDays(d, 1)) dates.push(d);
  const days = await Promise.all(dates.map(d => getDay(kv, slug, d)));
  return days.flat();
}
/** owner approves a booking that was waiting for approval: the client now gets the normal confirmation */
export async function adminApprove(kv: KV, env: Env, biz: Biz, date: string, id: string, siteUrl: string, fetchImpl?: typeof fetch) {
  const day = await getDay(kv, biz.slug, date);
  const b = day.find(x => x.id === id);
  if (!b) throw new HttpError(404, "not_found");
  if (!b.pending) return { booking: b, message: null };
  b.pending = false; (b.history ||= []).push({ type: "approved", at: Date.now() });
  await saveDay(kv, biz.slug, date, day);
  const message = b.status === "confirmed" ? await notify(kv, env, b, biz, "confirm", siteUrl, fetchImpl) : null;
  return { booking: b, message };
}
export async function adminSetStatus(kv: KV, env: Env, biz: Biz, date: string, id: string, status: string, siteUrl: string, fetchImpl?: typeof fetch) {
  if (!["confirmed", "arrived", "noshow", "cancelled"].includes(status)) throw new HttpError(400, "bad_status");
  const day = await getDay(kv, biz.slug, date);
  const b = day.find(x => x.id === id);
  if (!b) throw new HttpError(404, "not_found");
  const prev = b.status;
  b.status = status as Booking["status"];
  if (prev !== status) await touchClient(kv, biz.slug, b.phone, c => { applyStatus(c, b, prev === "confirmed" ? null : prev, status === "confirmed" ? null : status); if (status === "arrived" && prev !== "arrived") maybeScratch(biz, c) }, b.name);
  let message = null;
  if (status === "cancelled" && prev !== "cancelled") {
    (b.history ||= []).push({ type: "cancelled", at: Date.now() });
    await saveDay(kv, biz.slug, date, day);
    if (ilEpoch(b.date, b.time) > Date.now()) message = await notify(kv, env, b, biz, "cancelled", siteUrl, fetchImpl);
  } else await saveDay(kv, biz.slug, date, day);
  return { booking: b, message };
}
export function sanitizeConfig(biz: Biz, c: any): Biz {
  const L = (o: any): L => ({ he: String(o?.he || "").slice(0, 60), ar: String(o?.ar || "").slice(0, 60) });
  const out = { ...biz };
  if (c.name) out.name = L(c.name);
  const okId = (id: any) => /^[A-Za-z0-9]{3,12}$/.test(id) ? id : rid(6);
  if (Array.isArray(c.services) && c.services.length) out.services = c.services.slice(0, 40).map((s: any) => ({ id: okId(s.id), name: L(s.name), dur: Math.min(480, Math.max(5, Math.round(+s.dur / 5) * 5 || 30)), price: Math.max(0, Math.round(+s.price || 0)), icon: safeIcon(s.icon, "scissors"), img: biz.services.find(o => o.id === s.id)?.img || 0, ...(+s.group > 1 ? { group: Math.min(8, Math.floor(+s.group)) } : {}), ...(+s.buf > 0 ? { buf: Math.min(60, Math.round(+s.buf / 5) * 5) } : {}), ...(s.addon ? { addon: true } : {}) }));
  if (Array.isArray(c.products)) out.products = c.products.slice(0, 60).map((p: any) => ({ id: okId(p.id), name: L(p.name), desc: L(p.desc), price: Math.max(0, Math.round(+p.price || 0)), stock: Math.max(0, Math.floor(+p.stock || 0)), icon: safeIcon(p.icon), active: p.active !== false, img: biz.products.find(o => o.id === p.id)?.img || 0, spin: biz.products.find(o => o.id === p.id)?.spin || 0, spinN: biz.products.find(o => o.id === p.id)?.spinN || 0,
    sizes: Array.isArray(p.sizes) ? [...new Set(p.sizes.map((x: any) => String(x || "").trim().slice(0, 8)).filter(Boolean))].slice(0, 10) as string[] : [],
    colors: Array.isArray(p.colors) ? p.colors.slice(0, 8).map((c: any) => { const id = /^[A-Za-z0-9]{3,8}$/.test(c?.id) ? c.id : rid(5); return { id, hex: /^#[0-9a-fA-F]{6}$/.test(c?.hex) ? c.hex.toLowerCase() : "#c9a45c", name: { he: String(c?.name?.he || "").slice(0, 30), ar: String(c?.name?.ar || "").slice(0, 30) }, img: biz.products.find(o => o.id === p.id)?.colors?.find(o => o.id === id)?.img || 0 } }) : [] }));
  if (c.club) out.club = { enabled: c.club.enabled !== false, rewardEvery: Math.min(50, Math.max(2, Math.floor(+c.club.rewardEvery || 10))), reward: L(c.club.reward), scratch: c.club.scratch ? sanitizeScratch(c.club.scratch, biz.club.scratch) : biz.club.scratch };
  if (c.theme) out.theme = { accent: /^#[0-9a-fA-F]{6}$/.test(c.theme.accent) ? c.theme.accent.toLowerCase() : out.theme.accent, mode: c.theme.mode === "light" ? "light" : "dark", logoBg: ["light", "dark"].includes(c.theme.logoBg) ? c.theme.logoBg : "", skin: ["auto", "noir", "blush", "luxe", "fresh"].includes(c.theme.skin) ? c.theme.skin : "auto", shop: ["grid", "shelf", "rail"].includes(c.theme.shop) ? c.theme.shop : (out.theme.shop || "shelf") };
  if (c.tagline) out.tagline = L(c.tagline);
  if (c.social) {
    // keep only plain https links / handles; anything else is dropped
    const url = (v: any) => { const s = String(v || "").trim().slice(0, 200); return !s ? "" : /^https:\/\/[^\s"'<>]+$/.test(s) ? s : /^@?[\w.]{1,40}$/.test(s) ? s.replace(/^@/, "") : "" };
    out.social = { instagram: url(c.social.instagram), facebook: url(c.social.facebook), tiktok: url(c.social.tiktok), whatsapp: String(c.social.whatsapp || "").replace(/\D/g, "").slice(0, 13), waze: url(c.social.waze) };
  }
  if (typeof c.address === "string") out.address = c.address.slice(0, 120);
  if (typeof c.phone === "string") out.phone = c.phone.replace(/[^\d-]/g, "").slice(0, 15);
  const hrs = (arr: any) => arr.map((h: any) => ({ open: !!h.open, from: isTime(h.from) ? h.from : "09:00", to: isTime(h.to) ? h.to : "18:00", bFrom: isTime(h.bFrom) ? h.bFrom : "", bTo: isTime(h.bTo) ? h.bTo : "" }));
  if (Array.isArray(c.staff) && c.staff.length) out.staff = c.staff.slice(0, 20).map((s: any) => ({ id: /^[A-Za-z0-9]{3,12}$/.test(s.id) ? s.id : rid(6), name: L(s.name), hours: Array.isArray(s.hours) && s.hours.length === 7 ? hrs(s.hours) : null }));
  if (Array.isArray(c.hours) && c.hours.length === 7) out.hours = hrs(c.hours);
  if (Array.isArray(c.closed)) out.closed = c.closed.filter((x: any) => isDate(x.from) && isDate(x.to) && x.to >= x.from).slice(0, 100)
    .map((x: any) => ({ id: /^[A-Za-z0-9]{3,12}$/.test(x.id) ? x.id : rid(6), from: x.from, to: x.to, staff: x.staff === "all" || out.staff.some(s => s.id === x.staff) ? x.staff : "all", note: String(x.note || "").slice(0, 60) }))
    .filter((x: Closure) => x.to >= addDays(ilNow().date, -30));
  if (c.notify) { const em = String(c.notify.email || "").trim().toLowerCase().slice(0, 80); out.notify = { phone: String(c.notify.phone || "").replace(/\D/g, "").slice(0, 13), lang: c.notify.lang === "ar" ? "ar" : "he", onBook: c.notify.onBook !== false, onCancel: c.notify.onCancel !== false, daily: c.notify.daily !== false, email: EMAIL_RE.test(em) ? em : "", onOrder: c.notify.onOrder !== false, dailyHour: Math.min(23, Math.max(5, Math.floor(+c.notify.dailyHour) || 20)), weekly: !!c.notify.weekly, weekDay: Math.min(6, Math.max(0, Math.floor(+c.notify.weekDay) || 0)) } }
  if (Array.isArray(c.packages)) out.packages = c.packages.slice(0, 20).map((k: any) => ({
    id: okId(k.id), name: L(k.name), serviceId: k.serviceId === "any" || out.services.some(x => x.id === k.serviceId) ? k.serviceId : "any",
    count: Math.min(100, Math.max(1, Math.floor(+k.count || 10))), price: Math.max(0, Math.round(+k.price || 0)),
    validDays: Math.min(1095, Math.max(0, Math.floor(+k.validDays || 0))), active: k.active !== false,
  }));
  if (c.bot) out.bot = { enabled: c.bot.enabled !== false, ai: c.bot.ai !== false };
  if (c.cutoff != null) out.cutoff = Math.min(72, Math.max(0, +c.cutoff || 0));
  if (Array.isArray(c.blocked)) out.blocked = c.blocked.map(cleanPhone).filter((p: string) => /^05\d{8}$/.test(p)).slice(0, 500);
  if (typeof c.pin === "string" && /^\d{4,8}$/.test(c.pin)) out.pin = c.pin;
  if (typeof c.bookOn === "boolean") out.bookOn = c.bookOn;
  if (typeof c.shopOn === "boolean") out.shopOn = c.shopOn;
  if (c.verify === "approve" || c.verify === "off" || c.verify === "email") out.verify = c.verify;
  if (c.joinGift && typeof c.joinGift === "object") { const g = c.joinGift, L40 = (o: any): L => ({ he: String(o?.he || "").slice(0, 50), ar: String(o?.ar || "").slice(0, 50) }); out.joinGift = { enabled: !!g.enabled, label: L40(g.label), teaser: L40(g.teaser), days: Math.max(7, Math.min(365, Math.floor(+g.days || 30))) } }
  if (c.maxOpen != null) out.maxOpen = Math.min(5, Math.max(1, Math.round(+c.maxOpen) || 2));
  return out;
}
export async function adminUpdateClient(kv: KV, slug: string, input: any) {
  const phone = cleanPhone(input.phone);
  const items = await getClients(kv, slug);
  const c = items[phone];
  if (!c) throw new HttpError(404, "not_found");
  if (typeof input.name === "string" && input.name.trim()) c.name = input.name.trim().slice(0, 60);
  if (typeof input.notes === "string") c.notes = input.notes.slice(0, 1000);
  if (Array.isArray(input.tags)) c.tags = input.tags.map((x: any) => String(x).slice(0, 20)).slice(0, 10);
  if (typeof input.birthday === "string") c.birthday = /^\d{2}-\d{2}$/.test(input.birthday) ? input.birthday : "";
  if (input.redeem === true) {
    // shop staff gives the reward: only if one is actually available
    const biz = await getBiz(kv, slug);
    if (!biz || clubCard(biz, c).available < 1) throw new HttpError(400, "no_reward");
    c.rewardsUsed++;
  }
  await saveClients(kv, slug, items);
  return c;
}
/* ---------------- packages + "my card" (wallet-style page per client) ---------------- */
const packLive = (k: Pack, today = ilNow().date) => k.left > 0 && (!k.expires || k.expires >= today);
/** packs that can pay for a service (same service or "any"), soonest-expiring first */
export function usablePacks(c: Client | undefined, serviceId?: string) {
  return (c?.packs || []).filter(k => packLive(k) && (!serviceId || k.serviceId === "any" || k.serviceId === serviceId))
    .sort((a, z) => (a.expires || "9999").localeCompare(z.expires || "9999"));
}
async function ensureCard(kv: KV, slug: string, c: Client) {
  if (!c.card) { c.card = rid(14); await kv.setJSON(`card/${c.card}`, { slug, phone: c.phone }) }
  return c.card;
}
export async function sellPack(kv: KV, biz: Biz, input: any) {
  const phone = cleanPhone(input.phone);
  const pkg = biz.packages.find(k => k.id === input.pkgId);
  if (!pkg) throw new HttpError(400, "bad_package");
  if (!/^05\d{8}$/.test(phone)) throw new HttpError(400, "bad_phone");
  const items = await getClients(kv, biz.slug);
  const c = items[phone] || (items[phone] = blankClient(phone, String(input.name || "").trim().slice(0, 60)));
  const now = Date.now();
  (c.packs ||= []).push({
    id: rid(8), pkgId: pkg.id, name: { ...pkg.name }, serviceId: pkg.serviceId, total: pkg.count, left: pkg.count, price: pkg.price,
    bought: now, expires: pkg.validDays ? addDays(ilNow(now).date, pkg.validDays) : "",
    method: ["cash", "bit", "card", "transfer"].includes(input.method) ? input.method : "cash", uses: [],
  });
  c.productSpend += pkg.price;
  await ensureCard(kv, biz.slug, c);
  await saveClients(kv, biz.slug, items);
  return c;
}
/** use one entry; packId optional (picks the best pack for the service) */
export async function redeemPack(kv: KV, biz: Biz, input: any) {
  let phone = cleanPhone(input.phone);
  if (input.card) { // from the client's card page, opened on the owner's phone
    const idx = /^[A-Za-z0-9]{10,20}$/.test(input.card) && await kv.get(`card/${input.card}`, { type: "json" });
    if (!idx || idx.slug !== biz.slug) throw new HttpError(404, "not_found");
    phone = idx.phone;
  }
  const items = await getClients(kv, biz.slug), c = items[phone];
  if (!c) throw new HttpError(404, "not_found");
  const bookingId = typeof input.bookingId === "string" ? input.bookingId.slice(0, 20) : undefined;
  if (input.undo) {
    const k = (c.packs || []).find(x => x.id === input.packId);
    if (!k || !k.uses.length) throw new HttpError(400, "nothing_to_undo");
    k.uses.pop(); k.left = Math.min(k.total, k.left + 1);
  } else {
    if (bookingId && (c.packs || []).some(k => k.uses.some(u => u.bookingId === bookingId))) throw new HttpError(409, "already_used");
    const k = input.packId ? usablePacks(c).find(x => x.id === input.packId) : usablePacks(c, input.serviceId)[0];
    if (!k) throw new HttpError(400, "no_pack");
    k.left--; k.uses.push({ at: Date.now(), ...(bookingId ? { bookingId } : {}) });
  }
  await saveClients(kv, biz.slug, items);
  return c;
}
export async function cardLink(kv: KV, slug: string, phone: string) {
  phone = cleanPhone(phone);
  const items = await getClients(kv, slug), c = items[phone];
  if (!c) throw new HttpError(404, "not_found");
  const had = !!c.card, tok = await ensureCard(kv, slug, c);
  if (!had) await saveClients(kv, slug, items);
  return tok;
}
/** resolve a card token to its business + client record (for wallet passes) */
export async function cardClient(kv: KV, token: string) {
  if (!/^[A-Za-z0-9]{10,20}$/.test(token)) throw new HttpError(404, "not_found");
  const idx = await kv.get(`card/${token}`, { type: "json" });
  const biz = idx && await getBiz(kv, idx.slug);
  if (!biz) throw new HttpError(404, "not_found");
  const items = await getClients(kv, biz.slug), c = items[idx.phone];
  if (!c || c.card !== token) throw new HttpError(404, "not_found");
  return { biz, c, items, save: () => saveClients(kv, biz.slug, items) };
}
/** public card view: no phone number, only what the client needs to see */
export async function getCard(kv: KV, token: string) {
  if (!/^[A-Za-z0-9]{10,20}$/.test(token)) throw new HttpError(404, "not_found");
  const idx = await kv.get(`card/${token}`, { type: "json" });
  const biz = idx && await getBiz(kv, idx.slug);
  if (!biz) throw new HttpError(404, "not_found");
  const c = (await getClients(kv, biz.slug))[idx.phone];
  if (!c || c.card !== token) throw new HttpError(404, "not_found");
  const today = ilNow().date, nowMin = ilNow().min;
  const next = (await clientBookings(kv, biz.slug, c.phone))
    .filter(b => b.status === "confirmed" && (b.date > today || b.date === today && toMin(b.time) >= nowMin))
    .sort((a, z) => (a.date + a.time).localeCompare(z.date + z.time))[0];
  return {
    biz: publicBiz(biz), today,
    client: { name: c.name, since: c.first, phoneTail: c.phone.slice(-4), visits: c.visits },
    club: clubCard(biz, c),
    scratch: publicScratch(c, today),
    packs: (c.packs || []).filter(k => packLive(k, today) || k.bought > Date.now() - 90 * 864e5)
      .map(({ id, name, serviceId, total, left, expires, uses, bought }) => ({ id, name, serviceId, total, left, expires, bought, last: uses[uses.length - 1]?.at || 0, live: packLive({ left, expires } as Pack, today) })),
    next: next ? { token: next.id, date: next.date, time: next.time, service: next.serviceName, staffId: next.staffId } : null,
  };
}
/** messages the bot passed on to the business (questions it could not answer, "talk to a person") */
export async function addInbox(kv: KV, slug: string, item: { phone: string; name: string; text: string; kind: string }) {
  const d = (await kv.get(`inbox/${slug}`, { type: "json" })) || { items: [] };
  d.items.unshift({ ...item, id: rid(8), at: Date.now(), done: false });
  d.items = d.items.slice(0, 200);
  await kv.setJSON(`inbox/${slug}`, d);
}
export async function getInbox(kv: KV, slug: string) { return (await kv.get(`inbox/${slug}`, { type: "json" }))?.items || [] }
export async function inboxDone(kv: KV, slug: string, id: string) {
  const d = (await kv.get(`inbox/${slug}`, { type: "json" })) || { items: [] };
  const it = d.items.find((x: any) => x.id === id); if (it) it.done = true;
  await kv.setJSON(`inbox/${slug}`, d);
}
export async function adminMessages(kv: KV, slug: string) {
  const ym = ilNow().date.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
  const docs = await Promise.all([ym, prev].map(k => kv.get(`msgs/${slug}/${k}`, { type: "json" })));
  return docs.flatMap(d => d?.items || []).sort((a: MsgLog, b: MsgLog) => b.at - a.at).slice(0, 150);
}

/* ---------------- reminders (run hourly) ---------------- */
export async function runReminders(kv: KV, env: Env, siteUrl: string, nowTs = Date.now(), fetchImpl?: typeof fetch) {
  const now = ilNow(nowTs);
  const remindHour = +(env("REMINDER_HOUR") || 18), dailyHour = +(env("OWNER_DAILY_HOUR") || 20);

  const tomorrow = addDays(now.date, 1);
  const { blobs } = await kv.list({ prefix: "biz/" });
  let sent = 0, daily = 0;
  for (const { key } of blobs) {
    const raw: Biz = await kv.get(key, { type: "json" });
    if (!raw) continue;
    const biz = normalizeBiz(raw);
    if (!isLive(biz, now.date)) continue;
    const day = await getDay(kv, biz.slug, tomorrow);
    // week-ahead schedule by email, on the owner's day and hour
    const nn = biz.notify, hr = nn?.dailyHour ?? dailyHour;
    if (nn?.email && nn.weekly && weekday(now.date) === (nn.weekDay ?? 0) && now.hour >= hr && !(await kv.get(`ow/${biz.slug}/${now.date}`, { type: "json" }))) {
      await kv.setJSON(`ow/${biz.slug}/${now.date}`, { at: nowTs });
      const days = [];
      for (let i = 1; i <= 7; i++) { const d = addDays(now.date, i); days.push({ date: d, list: (await getDay(kv, biz.slug, d)).filter(b => b.status === "confirmed").sort((a, b) => a.time.localeCompare(b.time)) }) }
      await ownerWeekMail(env, biz, addDays(now.date, 1), days).catch(e => console.error("week mail", e));
    }
    if (now.hour >= remindHour) {
      let changed = false;
      for (const b of day) {
        if (b.status !== "confirmed" || b.reminderSent || b.pending) continue;
        b.reminderSent = true; changed = true;
        if (nowTs - b.created < 3 * 3600e3) continue; // just booked — the confirmation is enough
        const m = await sendWhatsApp(env, b, biz, "reminder", siteUrl, fetchImpl);
        await logMsg(kv, biz.slug, m); sent++;
      }
      if (changed) await saveDay(kv, biz.slug, tomorrow, day);
    }
    // evening summary for the owner: tomorrow's list, once per day
    const n = biz.notify;
    if (now.hour >= (n.dailyHour ?? dailyHour) && n.daily && (n.phone || n.email) && !(await kv.get(`od/${biz.slug}/${tomorrow}`, { type: "json" }))) {
      await kv.setJSON(`od/${biz.slug}/${tomorrow}`, { at: nowTs });
      const lang = n.lang === "ar" ? "ar" : "he";
      const list = day.filter(b => b.status === "confirmed").sort((a, b) => a.time.localeCompare(b.time));
      if (!list.length && !dayOpen(biz, tomorrow)) continue;
      if (n.email) await ownerDailyMail(env, biz, tomorrow, list).catch(e => console.error("daily mail", e));
      if (!n.phone) continue;
      let txt = list.map(b => `${b.time} ${b.name} (${b.serviceName[lang] || b.serviceName.he})`).join(" | ");
      if (txt.length > 900) txt = txt.slice(0, 897) + "…";
      const params = [dateText(tomorrow, lang), biz.name[lang] || biz.name.he, String(list.length), txt || (lang === "ar" ? "ما في مواعيد بعد" : "אין עדיין תורים"), `${siteUrl}/admin/${biz.slug}`].map(cleanParam);
      const r = await sendTemplate(env, biz.waPhoneId, n.phone, env("WA_TPL_DAILY") || "torlink_daily", lang, params, fetchImpl);
      await logMsg(kv, biz.slug, { id: rid(8), at: nowTs, type: "daily", bookingId: "", name: biz.name[lang] || biz.name.he, phone: n.phone, status: r.status, text: OWNER_TEMPLATES[lang].daily.replace(/\{\{(\d)\}\}/g, (_, i) => params[+i - 1]), error: (r as any).error });
      daily++;
    }
  }
  return { sent, daily };
}
