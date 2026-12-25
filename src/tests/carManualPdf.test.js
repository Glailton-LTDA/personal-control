// @vitest-environment node
import { it, expect, vi } from "vitest";
import * as pdf from "pdf-lib";
import {
  createManualPdfPreparer,
  originalManualPages,
} from "../../supabase/functions/car-manual-extract/pdf.js";
const { PDFDocument, PDFName, PDFString, PDFHexString } = pdf;
const prepare = createManualPdfPreparer(pdf);
async function fixture({
  titles = ["Introduction", "Services e manutenção", "Specifications"],
  pages = [1, 5, 9],
  total = 12,
  format = "direct",
  cycle = false,
  compress = false,
} = {}) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < total; i++) {
    const page = doc.addPage([300 + i, 500]);
    page.drawText(`Synthetic original page ${i + 1}`);
  }
  // Make skipping unrelated pages observable even with copyPages serialization.
  doc.getPage(total - 1).drawText("unused ".repeat(2000), { size: 1 });
  const ctx = doc.context,
    outline = ctx.obj({ Type: "Outlines" }),
    root = ctx.register(outline);
  doc.catalog.set(PDFName.of("Outlines"), root);
  const destinations = [];
  const nodes = titles.map((title, i) => {
    const dest = ctx.obj([doc.getPage(pages[i] - 1).ref, PDFName.of("Fit")]);
    const name = PDFHexString.fromText(`destination-${i}`);
    destinations.push(name, ctx.obj({ D: dest }));
    const target = format === "direct" ? dest : name;
    return ctx.obj({
      Title: PDFHexString.fromText(title),
      Parent: root,
      ...(format === "action"
        ? { A: ctx.obj({ S: "GoTo", D: dest }) }
        : { Dest: target }),
    });
  });
  const refs = nodes.map((node) => ctx.register(node));
  for (let i = 0; i < nodes.length - 1; i++)
    nodes[i].set(PDFName.of("Next"), refs[i + 1]);
  if (cycle) nodes[nodes.length - 1].set(PDFName.of("Next"), refs[0]);
  outline.set(PDFName.of("First"), refs[0]);
  if (format === "named")
    doc.catalog.set(
      PDFName.of("Names"),
      ctx.obj({ Dests: { Kids: [{ Names: destinations }] } }),
    );
  if (format === "legacy") {
    const dict = ctx.obj({});
    for (let i = 0; i < nodes.length; i++) {
      dict.set(PDFName.of(`destination-${i}`), destinations[i * 2 + 1]);
      nodes[i].set(PDFName.of("Dest"), PDFName.of(`destination-${i}`));
    }
    doc.catalog.set(PDFName.of("Dests"), dict);
  }
  return { doc, bytes: await doc.save({ useObjectStreams: compress }), nodes };
}

it.each(["direct", "action", "named", "legacy"])(
  "selects a whole maintenance chapter through %s destinations and keeps original page mapping",
  async (format) => {
    const { bytes } = await fixture({
      titles: ["Introduction", "Serviços e manutenção", "Specifications"],
      format,
    });
    const result = await prepare(bytes);
    expect(result.pages).toEqual([1, 2, 3, 5, 6, 7, 8, 9]);
    expect(result.bytes.length).toBeLessThan(bytes.length);
    const excerpt = await PDFDocument.load(result.bytes);
    expect(excerpt.getPages().map((page) => page.getWidth())).toEqual(
      result.pages.map((n) => 299 + n),
    );
    expect(
      originalManualPages(
        { items: [{ source_page: 4, evidence: "Synthetic" }] },
        result.pages,
      ),
    ).toEqual({ items: [{ source_page: 5, evidence: "Synthetic" }] });
  },
);
it("includes oil life context, nested chapters, repeated page destinations and a shared boundary page", async () => {
  const { doc, nodes } = await fixture({
    titles: [
      "Oil life system",
      "Other",
      "Maintenance schedule",
      "Specifications",
    ],
    pages: [4, 5, 8, 10],
    total: 14,
  });
  const child = doc.context.obj({
    Title: PDFString.of("Manutenção programada"),
    Dest: [doc.getPage(8).ref, PDFName.of("Fit")],
  });
  nodes[2].set(PDFName.of("First"), doc.context.register(child));
  const result = await prepare(await doc.save({ useObjectStreams: false }));
  expect(result.pages).toEqual([1, 2, 3, 4, 5, 8, 9, 10]);
});
it.each([
  "Mantenimiento programado",
  "Scheduled maintenance",
  "Manutenção preventiva",
  "Servicios y mantenimiento",
])("recognizes %s without guessing by numeric page offsets", async (title) => {
  const { bytes } = await fixture({ titles: ["Introduction", title, "Next"] });
  expect((await prepare(bytes)).pages).toContain(5);
  expect((await prepare(bytes)).pages).not.toContain(11);
});
it("keeps the original for missing/unknown outlines, excessive ranges, whole-document selections and unresolved names", async () => {
  for (const options of [
    { titles: ["Introduction", "Unrelated", "Other"] },
    { titles: ["Introduction", "Oil life system", "Other"] },
    { titles: ["Intro", "Maintenance schedule", "Next"], pages: [1, 2, 12] },
    {
      titles: ["Intro", "Maintenance schedule", "Next"],
      pages: [1, 5, 45],
      total: 48,
    },
  ]) {
    const { bytes } = await fixture(options);
    expect((await prepare(bytes)).bytes).toBe(bytes);
  }
  const { doc, nodes } = await fixture({
    titles: ["Intro", "Maintenance schedule", "Next"],
  });
  nodes[1].set(PDFName.of("Dest"), PDFString.of("missing-destination"));
  const bytes = await doc.save();
  expect((await prepare(bytes)).bytes).toBe(bytes);
  doc.catalog.delete(PDFName.of("Outlines"));
  const plain = await doc.save();
  expect((await prepare(plain)).pages).toHaveLength(12);
});
it("stops traversal of cyclic names/destinations and safely falls back on unsupported outline objects", async () => {
  const { doc, nodes } = await fixture({
    cycle: true,
    titles: ["Intro", "Maintenance schedule", "Next"],
  });
  const self = doc.context.obj({}),
    selfRef = doc.context.register(self);
  self.set(PDFName.of("D"), selfRef);
  nodes[1].set(PDFName.of("Dest"), selfRef);
  const tree = doc.context.obj({});
  tree.set(PDFName.of("Kids"), doc.context.obj([doc.context.register(tree)]));
  doc.catalog.set(PDFName.of("Names"), doc.context.obj({ Dests: tree }));
  const bytes = await doc.save();
  expect((await prepare(bytes)).bytes).toBe(bytes);
});
it("bounds outline/name traversal and selected page counts instead of cutting a chapter silently", async () => {
  const { doc } = await fixture({
    titles: ["Intro", "Maintenance schedule", "Next"],
  });
  const many = Array.from({ length: 4098 }, () => PDFString.of("synthetic"));
  doc.catalog.set(
    PDFName.of("Names"),
    doc.context.obj({ Dests: { Names: many } }),
  );
  const bytes = await doc.save();
  expect((await prepare(bytes)).bytes).toBe(bytes);
});

it("falls back for deeply nested outlines and malformed destination structures", async () => {
  const { doc, nodes } = await fixture({
    titles: ["Intro", "Maintenance schedule", "Next"],
  });
  let parent = nodes[0];
  for (let i = 0; i < 35; i++) {
    const child = doc.context.obj({
      Title: PDFString.of("Synthetic nested section"),
      Dest: [doc.getPage(0).ref, PDFName.of("Fit")],
    });
    parent.set(PDFName.of("First"), doc.context.register(child));
    parent = child;
  }
  const deep = await doc.save();
  expect((await prepare(deep)).bytes).toBe(deep);
  doc.catalog.set(
    PDFName.of("Outlines"),
    doc.context.obj({ First: PDFString.of("unsupported") }),
  );
  const malformed = await doc.save();
  expect((await prepare(malformed)).bytes).toBe(malformed);
});

it("retains the original when copying fails or serialization would increase the payload", async () => {
  const { bytes } = await fixture({
    titles: ["Intro", "Maintenance schedule", "Next"],
  });
  for (const create of [
    async () => {
      throw new Error("copy failure");
    },
    async () => ({
      copyPages: async () => [],
      save: async () => new Uint8Array(bytes.length + 1),
    }),
  ]) {
    const prepareWithFailure = createManualPdfPreparer({
      ...pdf,
      PDFDocument: { load: PDFDocument.load.bind(PDFDocument), create },
    });
    expect((await prepareWithFailure(bytes)).bytes).toBe(bytes);
  }
});
it("rejects unreadable/encrypted PDFs and impossible page counts before the provider request", async () => {
  await expect(
    prepare(new TextEncoder().encode("%PDF-broken")),
  ).rejects.toThrow("manual_file_invalid");
  for (const count of [0, 10001]) {
    const loader = { load: vi.fn(async () => ({ getPageCount: () => count })) };
    await expect(
      createManualPdfPreparer({ ...pdf, PDFDocument: loader })(
        new Uint8Array(),
      ),
    ).rejects.toThrow("manual_file_invalid");
  }
});
it("rejects a model page outside the excerpt rather than linking the wrong original page", () => {
  for (const source_page of [0, 3, 999])
    expect(() =>
      originalManualPages({ items: [{ source_page }] }, [214, 215]),
    ).toThrow("manual_invalid_result");
  expect(originalManualPages({ items: [] }, [1])).toEqual({ items: [] });
});
