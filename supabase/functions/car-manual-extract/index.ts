import { createClient } from "npm:@supabase/supabase-js@2.119.0";
import {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFString,
  PDFHexString,
} from "npm:pdf-lib@1.17.1";
import { createManualExtractHandler } from "./handler.js";
import { createManualPdfPreparer } from "./pdf.js";
const env = (key: string) => Deno.env.get(key);
Deno.serve(
  createManualExtractHandler({
    env,
    preparePdf: createManualPdfPreparer({
      PDFDocument,
      PDFName,
      PDFDict,
      PDFArray,
      PDFString,
      PDFHexString,
    }),
    createUserClient: (token: string) =>
      createClient(env("SUPABASE_URL")!, env("SUPABASE_ANON_KEY")!, {
        global: { headers: { Authorization: token } },
        auth: { persistSession: false, autoRefreshToken: false },
      }),
    createAdminClient: () =>
      createClient(env("SUPABASE_URL")!, env("SUPABASE_SERVICE_ROLE_KEY")!, {
        auth: { persistSession: false, autoRefreshToken: false },
      }),
  }),
);
