import { renderReceipt } from "./template.ts";
export type EmailPayload = {
  to: string;
  subject: string;
  html: string;
  bcc?: string;
};
// Dependency injection keeps authorization and delivery tests entirely local.
export function createEmailHandler(deps: {
  authenticate: (authorization: string) => Promise<string | null>;
  diagnose?: (authorization: string) => Promise<Record<string, unknown> | null>;
  deliver: (
    payload: EmailPayload,
    owner: string,
    authorization: string,
  ) => Promise<boolean>;
}) {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Content-Type": "application/json",
  };
  const reply = (status: number, code: string) =>
    new Response(
      JSON.stringify(status === 200 ? { status: "success" } : { error: code }),
      { status, headers },
    );
  return async (req: Request) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers });
    if (req.method === 'GET' && new URL(req.url).searchParams.get('diagnostic') === 'provider' && deps.diagnose) {
      try {
        const report = await deps.diagnose(req.headers.get('Authorization') || '');
        return report ? new Response(JSON.stringify(report), {status:200,headers:{...headers,'Cache-Control':'no-store'}}) : reply(401,'auth_required');
      } catch { return reply(503,'service_unavailable'); }
    }
    if (req.method !== "POST") return reply(405, "method_not_allowed");
    try {
      const authorization = req.headers.get("Authorization") || "";
      if (!/^Bearer\s+\S+$/i.test(authorization))
        return reply(401, "auth_required");
      const owner = await deps.authenticate(authorization);
      if (!owner) return reply(401, "auth_required");
      const reader = req.body?.getReader();
      if (!reader) return reply(400, "invalid_input");
      const chunks: Uint8Array[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          bytes += value.byteLength;
          if (bytes > 65536) {
            await reader.cancel();
            return reply(413, "input_too_large");
          }
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
      }
      const buffer = new Uint8Array(bytes);
      let offset = 0;
      for (const part of chunks) {
        buffer.set(part, offset);
        offset += part.length;
      }
      let input;
      try {
        input = JSON.parse(new TextDecoder().decode(buffer));
      } catch {
        return reply(400, "invalid_input");
      }
      const email = (v: unknown) =>
        typeof v === "string" &&
        v.length <= 254 &&
        /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(v);
      if (
        !input ||
        !email(input.to) ||
        (input.bcc && !email(input.bcc)) ||
        typeof input.subject !== "string" ||
        !input.subject.trim() ||
        input.subject.length > 500 ||
        !input.data ||
        typeof input.data.description !== "string" ||
        input.data.description.length > 2000 ||
        typeof input.data.amount !== "number" ||
        !Number.isFinite(input.data.amount) ||
        typeof input.data.payment_date !== "string" ||
        !/^\d{4}-\d{2}-\d{2}$/.test(input.data.payment_date) ||
        !Number.isFinite(Date.parse(input.data.payment_date)) ||
        new Date(input.data.payment_date).toISOString().slice(0, 10) !==
          input.data.payment_date ||
        (input.data.category != null &&
          (typeof input.data.category !== "string" ||
            input.data.category.length > 255))
      )
        return reply(400, "invalid_input");
      // Do not forward extra fields, recipients, or caller-selected endpoints.
      const payload = {
        to: input.to,
        subject: input.subject,
        html: renderReceipt(
          input.data,
          typeof input.language === "string" ? input.language : "pt-BR",
        ),
        ...(input.bcc ? { bcc: input.bcc } : {}),
      };
      return (await deps.deliver(payload, owner, authorization))
        ? reply(200, "sent")
        : reply(502, "delivery_unavailable");
    } catch {
      return reply(503, "service_unavailable");
    }
  };
}
