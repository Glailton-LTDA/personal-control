import {
  MANUAL_MAX_BYTES,
  boundedText,
  validManualRequest,
  manualExtractionResult,
  manualPrompt,
  manualResponseSchema,
} from "./validation.js";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status, code, result) =>
  new Response(JSON.stringify(result ? { result } : { code }), {
    status,
    headers: {
      ...cors,
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  });
const checked = ({ data, error }) => {
  if (error)
    throw new Error(
      error.message === "manual_import_limit"
        ? "manual_import_limit"
        : error.code === "42501"
          ? "not_authorized"
          : "manual_error",
    );
  return data;
};
function base64(bytes) {
  const chunks = [];
  for (let i = 0; i < bytes.length; i += 32768)
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
  return btoa(chunks.join(""));
}
export function createManualExtractHandler({
  createUserClient,
  createAdminClient,
  env,
  fetchImpl = fetch,
}) {
  return async function handler(req) {
    if (req.method === "OPTIONS")
      return new Response(null, { status: 204, headers: cors });
    if (req.method !== "POST") return reply(405, "method_not_allowed");
    const token = req.headers.get("authorization");
    if (!token || !/^Bearer \S+$/i.test(token))
      return reply(401, "auth_required");
    const url = env("SUPABASE_URL"),
      key = env("SUPABASE_ANON_KEY"),
      apiKey =
        env("GEMINI_API_KEY") ||
        env("GOOGLE_AI_KEY") ||
        env("SUPABASE_GEMINI_KEY") ||
        env("GEMINI_KEY");
    if (!url || !key || !apiKey || !env("SUPABASE_SERVICE_ROLE_KEY"))
      return reply(503, "manual_unavailable");
    let user, client, input, job;
    try {
      client = createUserClient(token);
      const identity = await client.auth.getUser();
      if (identity.error || !identity.data?.user?.id)
        return reply(401, "auth_required");
      user = identity.data.user.id;
      try {
        input = JSON.parse(await boundedText(req.body, 2048));
      } catch {
        return reply(400, "invalid_request");
      }
      if (!validManualRequest(input)) return reply(400, "invalid_request");
      const args = {
        p_car_id: input.car_id,
        p_document_id: input.document_id,
        p_mode: input.mode,
        p_language: input.language,
        p_request_id: input.request_id,
      };
      const claim = checked(await client.rpc("car_manual_import_claim", args));
      if (claim?.state === "completed")
        return reply(200, null, manualExtractionResult(claim.result));
      if (claim?.state !== "new") return reply(409, "manual_processing");
      job = claim.id;
      const file = checked(
        await client.storage.from("car-documents").download(claim.storage_path),
      );
      if (
        !file ||
        file.size !== claim.size_bytes ||
        file.size > MANUAL_MAX_BYTES
      )
        throw new Error("manual_file_invalid");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-")
        throw new Error("manual_file_invalid");
      const model = env("GEMINI_MODEL") || "gemini-flash-latest";
      const response = await fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey,
          },
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(60000)]),
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [
                  { text: manualPrompt(claim.context, input.mode) },
                  {
                    inlineData: {
                      mimeType: "application/pdf",
                      data: base64(bytes),
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: 8192,
              responseMimeType: "application/json",
              responseSchema: manualResponseSchema,
            },
          }),
        },
      );
      if (!response.ok) throw new Error("manual_provider_error");
      const envelope = JSON.parse(await boundedText(response.body, 262144));
      const candidate = envelope.candidates?.[0];
      if (candidate?.finishReason !== "STOP")
        throw new Error("manual_invalid_result");
      const text = candidate.content?.parts
        ?.map((part) => (typeof part.text === "string" ? part.text : ""))
        .join("");
      const result = manualExtractionResult(JSON.parse(text));
      // Recheck vehicle WRITE access and metadata after the external request.
      checked(await client.rpc("car_manual_import_claim", args));
      checked(
        await createAdminClient()
          .from("car_manual_imports")
          .update({
            state: "completed",
            result,
            finished_at: new Date().toISOString(),
          })
          .eq("id", job)
          .eq("user_id", user)
          .eq("state", "processing")
          .select("id")
          .single(),
      );
      return reply(200, null, result);
    } catch (err) {
      if (job) {
        try {
          await createAdminClient()
            .from("car_manual_imports")
            .update({ state: "failed", finished_at: new Date().toISOString() })
            .eq("id", job)
            .eq("user_id", user)
            .eq("state", "processing");
        } catch {
          /* No raw errors, PDF contents, tokens or provider responses are logged. */
        }
      }
      const code = [
        "manual_import_limit",
        "not_authorized",
        "manual_file_invalid",
      ].includes(err?.message)
        ? err.message
        : "manual_error";
      return reply(
        code === "not_authorized"
          ? 403
          : code === "manual_import_limit"
            ? 429
            : 422,
        code,
      );
    }
  };
}
