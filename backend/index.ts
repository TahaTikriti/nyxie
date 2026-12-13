import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, authorization, apikey", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let pub = "";
// The notification keys are created here on first use and never leave the server.
async function vapid() {
  if (pub) return pub;
  let { data } = await sb.from("pill_secrets").select("name,value");
  if (!data || data.length < 2) {
    const k = webpush.generateVAPIDKeys();
    await sb.from("pill_secrets").upsert([{ name: "vapid_public", value: k.publicKey }, { name: "vapid_private", value: k.privateKey }], { onConflict: "name", ignoreDuplicates: true });
    data = (await sb.from("pill_secrets").select("name,value")).data;
  }
  const s = Object.fromEntries((data ?? []).map((r) => [r.name, r.value]));
  webpush.setVapidDetails("mailto:reminders@example.com", s.vapid_public, s.vapid_private);
  pub = s.vapid_public;
  return pub;
}
async function send(sub: unknown, payload: { title: string; body: string }) {
  await vapid();
  // deno-lint-ignore no-explicit-any
  return webpush.sendNotification(sub as any, JSON.stringify(payload), { TTL: 3600, urgency: "high" });
}
// The sync code is never stored; only its hash is, so the code itself can't be read back out.
async function keyOf(code: string) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("nyxie:" + code));
  return Array.from(new Uint8Array(h)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
const str = (v: unknown, max: number) => typeof v === "string" ? v.slice(0, max) : "";
const list = (v: unknown, items: number, max: number) =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).slice(0, items).map((x) => (x as string).slice(0, max)) : [];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const path = url.pathname.split("/").pop();
  try {
    if (path === "key") return json({ ok: true, key: await vapid() });
    if (path === "pics") {
      if (req.method === "GET") {
        const code = url.searchParams.get("code") ?? "";
        if (code.length < 4) return json({ ok: false, error: "the code needs at least 4 characters" }, 400);
        const { data } = await sb.from("pill_pics").select("data").eq("key", await keyOf(code)).maybeSingle();
        const d = (data?.data ?? null) as Record<string, unknown> | null;
        if (!d) return json({ ok: true, pics: null, look: null });
        // rows saved before names were synced hold the pictures at the top level
        const pics = d.pics ?? (d.look ? {} : d);
        return json({ ok: true, pics, look: d.look ?? null });
      }
      const raw = await req.text();
      if (raw.length > 6_000_000) return json({ ok: false, error: "those pictures are too big" }, 413);
      const b = JSON.parse(raw);
      if (!b.code || String(b.code).length < 4) return json({ ok: false, error: "the code needs at least 4 characters" }, 400);
      const pics: Record<string, string> = {};
      for (const [k, v] of Object.entries(b.pics && typeof b.pics === "object" ? b.pics : {})) {
        if (typeof v !== "string" || !v.startsWith("data:image/")) return json({ ok: false, error: "bad picture" }, 400);
        pics[String(k).slice(0, 20)] = v;
      }
      const L = b.look && typeof b.look === "object" ? b.look : {};
      const look = { pet: str(L.pet, 40), from: str(L.from, 40), names: list(L.names, 30, 60), notes: list(L.notes, 60, 200) };
      const { error } = await sb.from("pill_pics").upsert({ key: await keyOf(String(b.code)), data: { pics, look }, updated_at: new Date().toISOString() });
      return json({ ok: !error, error: error?.message });
    }
    if (path === "sync") {
      const b = await req.json();
      if (!UUID.test(b.id) || !Array.isArray(b.reminders) || b.reminders.length > 100) return json({ ok: false, error: "bad request" }, 400);
      const reminders = b.reminders.map((r: { at: number; title: string; body: string }) => ({ at: Number(r.at), title: String(r.title).slice(0, 80), body: String(r.body).slice(0, 200) }));
      const row: Record<string, unknown> = { id: b.id, reminders, updated_at: new Date().toISOString() };
      if (b.sub) row.sub = b.sub;
      const { error } = await sb.from("pill_devices").upsert(row);
      return json({ ok: !error, error: error?.message });
    }
    if (path === "test") {
      const b = await req.json();
      if (!UUID.test(b.id) || !b.sub) return json({ ok: false, error: "bad request" }, 400);
      await send(b.sub, { title: `Hi ${String(b.name || "cutie").slice(0, 30)}!`, body: `${String(b.pet || "Nyxie").slice(0, 30)} here. Reminders are working!` });
      return json({ ok: true });
    }
    if (path === "tick") {
      const now = Date.now();
      const { data } = await sb.from("pill_devices").select("*").not("sub", "is", null);
      let sent = 0;
      for (const d of data ?? []) {
        // newest reminder that has come due since the last one we sent (ignore anything older than 90 minutes)
        const due = (d.reminders as { at: number; title: string; body: string }[]).filter((r) => r.at <= now && r.at > d.last_sent && r.at > now - 90 * 60000).pop();
        if (!due) continue;
        try { await send(d.sub, due); sent++; await sb.from("pill_devices").update({ last_sent: now }).eq("id", d.id); }
        catch (e) {
          const code = (e as { statusCode?: number }).statusCode;
          await sb.from("pill_devices").update(code === 404 || code === 410 ? { sub: null } : { last_sent: now }).eq("id", d.id);
        }
      }
      return json({ ok: true, sent });
    }
    return json({ ok: false, error: "not found" }, 404);
  } catch (e) {
    return json({ ok: false, error: (e as Error).message }, 500);
  }
});
