// Link previews (WhatsApp, Facebook, Instagram, Telegram, iMessage…) read the page without running its script,
// so for a business page we put the business's own name, line and logo into the HTML those crawlers receive.
// People get the page untouched, so this never slows down a real visit.
import type { Context } from "@netlify/edge-functions";

const BOT = /whatsapp|facebookexternalhit|facebot|twitterbot|telegrambot|slackbot|linkedinbot|discordbot|skypeuripreview|googlebot|bingbot|applebot|pinterest|vkshare|redditbot|embedly|snapchat|instagram|viber|line\//i;
const esc = (s: string) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export default async (req: Request, context: Context) => {
  if (!BOT.test(req.headers.get("user-agent") || "")) return context.next();
  const url = new URL(req.url);
  const m = url.pathname.match(/^\/b\/([a-z0-9-]{2,40})\/?$/i);
  if (!m) return context.next();
  const slug = m[1].toLowerCase();
  const [page, info] = await Promise.all([
    context.next(),
    fetch(`${url.origin}/api/biz/${slug}`).then(r => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const b = info?.biz;
  if (!b || !(page.headers.get("content-type") || "").includes("text/html")) return page;
  const name = b.name?.he || b.name?.ar || "";
  const line = b.tagline?.he || b.tagline?.ar || "";
  const gift = b.joinGift?.enabled ? (b.joinGift.teaser?.he || "הטבת הצטרפות ללקוחות חדשים") : "";
  const desc = [line, "קביעת תור אונליין בקליק", gift].filter(Boolean).join(" · ");
  const img = b.logoV ? `${url.origin}/api/img/${slug}/logo?v=${b.logoV}` : `${url.origin}/icon-512.png`;
  const link = `${url.origin}/b/${slug}`;
  const tags = `<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(name)}"><meta property="og:title" content="${esc(name)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${esc(link)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="320"><meta property="og:image:height" content="320"><meta property="og:locale" content="he_IL"><meta name="twitter:card" content="summary"><meta name="twitter:title" content="${esc(name)}"><meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(img)}"><meta name="description" content="${esc(desc)}">`;
  let html = await page.text();
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(name)}</title>`).replace(/<head>/i, `<head>${tags}`);
  const headers = new Headers(page.headers);
  headers.delete("content-length");
  headers.set("cache-control", "public, max-age=0, must-revalidate");
  return new Response(html, { status: page.status, headers });
};

// runs only for link-preview crawlers; people never pass through this function
export const config = {
  path: "/b/*",
  header: { "user-agent": "(WhatsApp|facebookexternalhit|Facebot|Twitterbot|TelegramBot|Slackbot|LinkedInBot|Discordbot|SkypeUriPreview|Googlebot|bingbot|Applebot|Pinterest|vkShare|redditbot|Embedly|Snapchat|Instagram|Viber)" },
};
