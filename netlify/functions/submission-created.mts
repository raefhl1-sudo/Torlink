// Runs automatically on every verified Netlify Forms submission (event-triggered function).
// Sends: (1) the lead to the TorLink inbox, (2) a branded welcome email to the lead, if they left an email.
// Needs env vars set in Netlify (never in code): SMTP_USER (e.g. info@torlink.app) and SMTP_PASS (Google app password).
import nodemailer from "nodemailer";
import { getStore, connectLambda } from "@netlify/blobs";

const env = (k: string) => (globalThis as any).Netlify?.env?.get(k) ?? process.env[k] ?? "";
const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function frame(dir: "rtl" | "ltr", inner: string) {
  return `<!doctype html><html dir="${dir}"><body style="margin:0;background:#0b0a09;font-family:Arial,Helvetica,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#0b0a09;padding:28px 12px"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#15120e;border:1px solid #4a3a22;border-radius:20px;overflow:hidden">
<tr><td style="padding:26px 28px;background:#1c1813;border-bottom:1px solid #3a2f20;text-align:center">
<span style="font-size:26px;font-weight:bold;color:#f4efe6;letter-spacing:-.5px" dir="ltr">Tor<span style="color:#e2bb72">Link</span></span></td></tr>
<tr><td style="padding:28px;color:#e9e1d2;font-size:16px;line-height:1.7;text-align:${dir === "rtl" ? "right" : "left"}">${inner}</td></tr>
<tr><td style="padding:18px 28px;border-top:1px solid #3a2f20;text-align:center;color:#8c7f6a;font-size:13px" dir="ltr">torlink.app · info@torlink.app</td></tr>
</table></td></tr></table></body></html>`;
}

function ownerMail(d: Record<string, string>) {
  const rows = [["שם", d.name], ["עסק", d.business], ["טלפון", d.phone], ["אימייל", d.email], ["סוג עסק", d.type], ["עיר", d.city], ["שפה", d.lang === "ar" ? "ערבית" : "עברית"]]
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td style="padding:8px 0;color:#a99d86;width:110px">${k}</td><td style="padding:8px 0;color:#f4efe6;font-weight:bold">${esc(v)}</td></tr>`).join("");
  const wa = String(d.phone || "").replace(/\D/g, "").replace(/^0/, "972");
  const btn = wa ? `<p style="margin:24px 0 0;text-align:center"><a href="https://wa.me/${wa}" style="display:inline-block;background:#d6a35c;color:#1a140a;text-decoration:none;font-weight:bold;padding:13px 26px;border-radius:12px">שליחת וואטסאפ לליד</a></p>` : "";
  return frame("rtl", `<h2 style="margin:0 0 16px;color:#f6dfae;font-size:22px">🔔 ליד חדש נרשם להשקה</h2><table width="100%" cellpadding="0" cellspacing="0">${rows}</table>${btn}`);
}

function leadMail(d: Record<string, string>) {
  const ar = d.lang === "ar", n = esc((d.name || "").split(" ")[0]);
  const inner = ar
    ? `<h2 style="margin:0 0 14px;color:#f6dfae;font-size:24px">أهلا ${n}، تم تسجيلك! 🎉</h2>
<p style="margin:0 0 14px">شكرًا إنك انضميت لقائمة الانتظار تبع <b>TorLink</b>. مكانك محفوظ بالإطلاق.</p>
<p style="margin:0 0 6px;color:#e2bb72;font-weight:bold">شو الجاي؟</p>
<p style="margin:0 0 14px">✓ منتواصل معك شخصيًا قبل الإطلاق<br>✓ بتاخد وصول قبل الكل<br>✓ هدية خاصة للمنضمين الأوائل</p>
<p style="margin:0">بتحجز. بتدير. بتكبر.<br>فريق TorLink</p>`
    : `<h2 style="margin:0 0 14px;color:#f6dfae;font-size:24px">היי ${n}, נרשמת! 🎉</h2>
<p style="margin:0 0 14px">תודה שהצטרפת לרשימת ההמתנה של <b>TorLink</b>. המקום שלך בהשקה שמור.</p>
<p style="margin:0 0 6px;color:#e2bb72;font-weight:bold">מה הלאה?</p>
<p style="margin:0 0 14px">✓ ניצור איתך קשר אישי לפני ההשקה<br>✓ תקבל גישה לפני כולם<br>✓ הטבה מיוחדת למצטרפים הראשונים</p>
<p style="margin:0">קובעים. מנהלים. גדלים.<br>צוות TorLink</p>`;
  return { subject: ar ? "تم تسجيلك بـ TorLink 🎉" : "נרשמת ל-TorLink 🎉", html: frame("rtl", inner) };
}

/** keeps the lead where the platform owner's dashboard can list it */
async function store(event: any, d: Record<string, string>, mails: { to: string; subject: string; ok: boolean; error?: string }[]) {
  try {
    connectLambda(event);
    const kv: any = getStore({ name: "torlink", consistency: "strong" });
    const at = Date.now();
    await kv.setJSON(`leads/${at}-${Math.random().toString(36).slice(2, 7)}`, { at, ...d, status: "new" });
    const ym = new Date(at + 2 * 3600e3).toISOString().slice(0, 7), k = `maillog/${ym}`;
    const log: any = (await kv.get(k, { type: "json" })) || { items: [] };
    for (const m of mails) log.items.push({ at, ...m, kind: "lead" });
    await kv.setJSON(k, log);
  } catch (e) { console.error("lead store", e) }
}

export const handler = async (event: any) => {
  const mails: { to: string; subject: string; ok: boolean; error?: string }[] = [];
  let d: Record<string, string> = {};
  try {
    const payload = JSON.parse(event.body || "{}").payload || {};
    if (payload.form_name !== "leads") return { statusCode: 200, body: "skip" };
    for (const [k, v] of Object.entries(payload.data || {})) if (!["ip", "user_agent", "referrer", "bot-field"].includes(k)) d[k] = String(v ?? "").slice(0, 200);
    const user = env("SMTP_USER"), pass = env("SMTP_PASS");
    if (!user || !pass) { console.log("submission-created: SMTP not configured"); await store(event, d, mails); return { statusCode: 200, body: "no smtp" }; }
    const tx = nodemailer.createTransport({ host: env("SMTP_HOST") || "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
    const from = `TorLink <${user}>`;
    const email = EMAIL_RE.test(d.email || "") ? d.email : "";
    const subj = `🔔 ליד חדש: ${d.business || d.name || ""}`, to0 = env("LEADS_TO") || user;
    await tx.sendMail({ from, to: to0, replyTo: email || undefined, subject: subj, html: ownerMail(d) }).then(() => mails.push({ to: to0, subject: subj, ok: true }), (e: any) => mails.push({ to: to0, subject: subj, ok: false, error: String(e?.message || e) }));
    if (email) { const m = leadMail(d); await tx.sendMail({ from, to: email, replyTo: user, subject: m.subject, html: m.html }).then(() => mails.push({ to: email, subject: m.subject, ok: true }), (e: any) => mails.push({ to: email, subject: m.subject, ok: false, error: String(e?.message || e) })); }
    await store(event, d, mails);
    return { statusCode: 200, body: "ok" };
  } catch (e) {
    console.error("submission-created", e);
    if (Object.keys(d).length) await store(event, d, mails);
    return { statusCode: 200, body: "error" };
  }
};
