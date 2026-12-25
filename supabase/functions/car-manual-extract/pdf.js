// Read the outline only: do not render/OCR hundreds of pages on the Edge worker.
// The PDF itself (including tables, symbols and footnotes) goes to the provider.
const normalize = (text) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
const maintenance =
  /servicos e manutencao|service and maintenance|servicio[s]? y mantenimiento|manutencao (?:programada|preventiva)|maintenance schedule|scheduled maintenance|mantenimiento (?:programado|preventivo)/;
const oilLife = /vida util do oleo|oil life|vida util del aceite/;
const MAX_NODES = 2048,
  MAX_SELECTED_PAGES = 32;

export function createManualPdfPreparer({
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFString,
  PDFHexString,
}) {
  return async function preparePdf(bytes) {
    let doc;
    try {
      doc = await PDFDocument.load(bytes, { updateMetadata: false });
    } catch {
      throw new Error("manual_file_invalid");
    }
    const count = doc.getPageCount();
    if (!count || count > 10000) throw new Error("manual_file_invalid");
    const original = () => ({
      bytes,
      pages: Array.from({ length: count }, (_, i) => i + 1),
    });
    const resolve = (value) => doc.context.lookup(value);
    const get = (dict, key) =>
      dict instanceof PDFDict ? resolve(dict.get(PDFName.of(key))) : undefined;
    const text = (value) =>
      value instanceof PDFString || value instanceof PDFHexString
        ? value.decodeText()
        : value instanceof PDFName
          ? value.decodeText()
          : "";
    const refs = new Map(
      doc.getPages().map((page, index) => [page.ref.toString(), index + 1]),
    );
    const names = new Map();
    try {
      const legacy = get(doc.catalog, "Dests");
      if (legacy instanceof PDFDict) {
        if (legacy.keys().length > MAX_NODES) return original();
        for (const [key, value] of legacy.entries())
          names.set(text(key), value);
      }
      const stack = [get(get(doc.catalog, "Names"), "Dests")],
        seen = new Set();
      while (stack.length) {
        const node = resolve(stack.pop());
        if (!(node instanceof PDFDict) || seen.has(node)) continue;
        if (seen.size >= MAX_NODES) return original();
        seen.add(node);
        const values = get(node, "Names"),
          kids = get(node, "Kids");
        if (values instanceof PDFArray) {
          if (
            values.size() > MAX_NODES * 2 ||
            names.size + values.size() / 2 > MAX_NODES
          )
            return original();
          for (let i = 0; i + 1 < values.size(); i += 2)
            names.set(text(resolve(values.get(i))), values.get(i + 1));
        }
        if (kids instanceof PDFArray) {
          if (kids.size() > MAX_NODES) return original();
          for (let i = 0; i < kids.size(); i++) stack.push(kids.get(i));
        }
      }
      const destination = (value, visited = new Set()) => {
        const resolved = resolve(value);
        if (!resolved || visited.has(resolved) || visited.size >= 16)
          return null;
        visited.add(resolved);
        if (resolved instanceof PDFArray)
          return refs.get(String(resolved.get(0))) || null;
        if (resolved instanceof PDFDict)
          return destination(resolved.get(PDFName.of("D")), visited);
        return destination(names.get(text(resolved)), visited);
      };
      const entries = [],
        visited = new Set();
      const pending = [
        { node: get(get(doc.catalog, "Outlines"), "First"), depth: 0 },
      ];
      while (pending.length) {
        const { node, depth } = pending.pop();
        if (!(node instanceof PDFDict) || visited.has(node)) continue;
        if (visited.size >= MAX_NODES || depth > 32) return original();
        visited.add(node);
        const action = get(node, "A");
        const page =
          destination(node.get(PDFName.of("Dest"))) ||
          (text(get(action, "S")) === "GoTo"
            ? destination(get(action, "D"))
            : null);
        const title = normalize(text(get(node, "Title")));
        if (!page && (maintenance.test(title) || oilLife.test(title)))
          return original();
        entries.push({ title, page, depth });
        pending.push({ node: get(node, "Next"), depth });
        pending.push({ node: get(node, "First"), depth: depth + 1 });
      }
      const selected = new Set([1, 2, 3].filter((n) => n <= count));
      let found = false;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i];
        if (
          !entry.page ||
          !(maintenance.test(entry.title) || oilLife.test(entry.title))
        )
          continue;
        const next = entries
          .slice(i + 1)
          .find(
            (other) => other.depth <= entry.depth && other.page > entry.page,
          );
        const end = next ? next.page : count;
        // Never cut a chapter at an arbitrary page: unknown/large ranges use the original.
        if (end - entry.page + 1 > MAX_SELECTED_PAGES) return original();
        for (let page = entry.page; page <= end; page++) selected.add(page);
        if (maintenance.test(entry.title)) found = true;
      }
      if (
        !found ||
        selected.size >= count ||
        selected.size > MAX_SELECTED_PAGES
      )
        return original();
      const pages = [...selected].sort((a, b) => a - b);
      const excerpt = await PDFDocument.create();
      const copied = await excerpt.copyPages(
        doc,
        pages.map((n) => n - 1),
      );
      for (const page of copied) excerpt.addPage(page);
      const reduced = await excerpt.save();
      return reduced.length < bytes.length
        ? { bytes: reduced, pages }
        : original();
    } catch {
      // A valid PDF with an unsupported outline still works via the full-PDF path.
      return original();
    }
  };
}

export function originalManualPages(result, pages) {
  return {
    ...result,
    items: result.items.map((item) => {
      const page = pages[item.source_page - 1];
      if (!Number.isInteger(page)) throw new Error("manual_invalid_result");
      return { ...item, source_page: page };
    }),
  };
}
