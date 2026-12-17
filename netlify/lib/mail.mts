// Email to the business owner: new booking, change, cancellation, shop order and the evening summary.
// Works as soon as SMTP_USER and SMTP_PASS are set in Netlify (never in code).
import type { Env } from "./core.mts";

const esc = (s: any) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
type Sender = (m: { from: string; to: string; subject: string; html: string; replyTo?: string }) => Promise<unknown>;
let testSender: Sender | null = null;
export const setTestSender = (s: Sender | null) => { testSender = s };
/** every email the system sends is written to a monthly log the platform owner can see */
let logKv: any = null;
export const setMailLog = (kv: any) => { logKv = kv };
export async function logMail(kv: any, e: { to: string; subject: string; ok: boolean; error?: string; kind?: string }) {
  if (!kv) return;
  try {
    const ym = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 7), k = `maillog/${ym}`;
    const d: any = (await kv.get(k, { type: "json" })) || { items: [] };
    d.items.push({ at: Date.now(), to: e.to, subject: String(e.subject).slice(0, 140), ok: e.ok, ...(e.error ? { error: String(e.error).slice(0, 140) } : {}), ...(e.kind ? { kind: e.kind } : {}) });
    if (d.items.length > 1500) d.items = d.items.slice(-1500);
    await kv.setJSON(k, d);
  } catch { }
}

export function mailReady(env: Env) { return !!(testSender || (env("SMTP_USER") && env("SMTP_PASS"))) }
export async function sendMail(env: Env, to: string, subject: string, html: string, fromName = "TorLink", attachments?: { filename: string; content: string; contentType?: string }[]) {
  if (!EMAIL_RE.test(to)) return { ok: false, error: "bad_email" };
  const user = env("SMTP_USER") || "info@torlink.app", pass = env("SMTP_PASS");
  const msg: any = { from: `${fromName.replace(/[<>"]/g, "")} <${user}>`, to, subject, html, ...(attachments?.length ? { attachments } : {}) };
  try {
    if (testSender) { await testSender(msg); await logMail(logKv, { to, subject, ok: true }); return { ok: true } }
    if (!pass) return { ok: false, error: "smtp_not_set" };
    const nodemailer = (await import("nodemailer")).default;
    const tx = nodemailer.createTransport({ host: env("SMTP_HOST") || "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });
    await tx.sendMail(msg); await logMail(logKv, { to, subject, ok: true }); return { ok: true };
  } catch (e: any) { console.error("mail", e?.message); await logMail(logKv, { to, subject, ok: false, error: e?.message }); return { ok: false, error: "send_failed: " + String(e?.message || "").slice(0, 120) } }
}
/** the frame every owner email uses: the business's color and logo, right-to-left */
export function frame(o: { accent: string; logo?: string; bizName: string; title: string; badge?: string; rows?: [string, string][]; body?: string; buttons?: [string, string, boolean?][]; foot: string; lang: "he" | "ar" }) {
  const a = /^#[0-9a-f]{6}$/i.test(o.accent) ? o.accent : "#b0475f";
  const rows = (o.rows || []).filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:10px 0;color:#8a8079;width:110px;font-size:14px;border-bottom:1px solid #f0ebe6">${esc(k)}</td><td style="padding:10px 0;color:#1d1a17;font-weight:bold;font-size:15px;border-bottom:1px solid #f0ebe6">${v}</td></tr>`).join("");
  const btns = (o.buttons || []).map(([t, u, main]) => `<a href="${esc(u)}" style="display:inline-block;margin:6px 4px 0;padding:12px 20px;border-radius:12px;text-decoration:none;font-weight:bold;font-size:14px;${main ? `background:${a};color:#fff` : `background:#f4efeb;color:#2a2420`}">${esc(t)}</a>`).join("");
  return `<!doctype html><html dir="rtl" lang="${o.lang}"><body style="margin:0;background:#f4f1ee;font-family:Arial,Helvetica,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f1ee;padding:24px 10px"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#fff;border-radius:22px;overflow:hidden;box-shadow:0 10px 30px rgba(0,0,0,.06)">
<tr><td style="background:${a};padding:22px 24px;text-align:right">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td style="width:62px">${o.logo ? `<img src="${esc(o.logo)}" width="56" height="56" style="display:block;border-radius:50%;background:#fff;border:3px solid rgba(255,255,255,.6)" alt="">` : ""}</td>
<td style="color:#fff;font-size:18px;font-weight:bold;padding-right:12px">${esc(o.bizName)}</td></tr></table></td></tr>
<tr><td style="padding:24px 26px 8px;text-align:right">${o.badge ? `<span style="display:inline-block;background:#fdf0f3;color:${a};font-weight:bold;font-size:13px;padding:5px 12px;border-radius:999px">${esc(o.badge)}</span>` : ""}
<h1 style="margin:10px 0 6px;font-size:24px;color:#1d1a17">${o.title}</h1>${o.body || ""}
${rows ? `<table width="100%" cellpadding="0" cellspacing="0" style="margin-top:10px">${rows}</table>` : ""}
<div style="margin:16px 0 8px">${btns}</div></td></tr>
<tr><td style="padding:16px 26px 22px;color:#a39a92;font-size:12px;text-align:center;border-top:1px solid #f0ebe6">${esc(o.foot)}</td></tr>
</table></td></tr></table></body></html>`;
}
