// Gateway JWT verification can be off; the function verifies the user through Auth.
import { createClient } from "npm:@supabase/supabase-js@2";
const origin = "https://verzinator.github.io";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
  "Content-Type": "application/json",
};
const send = (body: object, status = 200) =>
  new Response(JSON.stringify(body), { status, headers });
Deno.serve(async (req) => {
  if (req.headers.get("origin") !== origin) return send({}, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return send({}, 405);
  try {
    const body = await req.text();
    if (body.length > 2000) return send({}, 400);
    const { token } = JSON.parse(body);
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return send({}, 400);
    const bearer = req.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
    if (!bearer) return send({}, 401);
    const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error } = await client.auth.getUser(bearer);
    if (error || !user) return send({}, 401);
    const target = await client.rpc("turni_invite_target", { p_token: token });
    if (target.error) return send({}, 503);
    if (!target.data?.email || target.data.creator !== user.id) return send({}, 404);
    const { existing, email } = target.data;
    if (existing) return send({ result: "existing" });
    const redirectTo = new URL("/turni/invito.html", origin);
    // The pending application invite is looked up by the confirmed email after Auth redirects.
    const result = await client.auth.admin.inviteUserByEmail(email, { redirectTo: redirectTo.href });
    if (result.error) return send({ result: "mail_unavailable" });
    return send({ result: "sent" });
  } catch {
    return send({}, 400);
  }
});
