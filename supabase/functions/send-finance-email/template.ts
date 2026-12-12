import translations from "./labels.json" with { type: "json" };
export type ReceiptData = {
  description: string;
  category?: string;
  type?: string;
  status?: string;
  amount: number;
  payment_date: string;
};
export function renderReceipt(itemData: ReceiptData, language = "pt-BR") {
  const lang = language.startsWith("en")
    ? "en"
    : language.startsWith("es")
      ? "es"
      : "pt";
  const labels = translations[lang];
  const locale = { pt: "pt-BR", en: "en-US", es: "es-ES" }[lang];
  const sanitize = (value: unknown) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (m) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[m] || "",
    );
  const description = sanitize(itemData.description),
    category = sanitize(itemData.category),
    type = itemData.type;
  const status = itemData.status === "PAGO" ? labels.paid : labels.pending;
  const formattedAmount = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "BRL",
  }).format(itemData.amount);
  const formattedDate = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
  }).format(new Date(itemData.payment_date));
  return `
      <div style="font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #1e293b; max-width: 600px; margin: 0 auto; background-color: #f8fafc; padding: 20px;">
        <div style="background-color: #0f172a; padding: 30px 20px; text-align: center; border-radius: 16px 16px 0 0; color: white;">
          <div style="display: inline-block; width: 40px; height: 40px; border: 3px solid #6366f1; border-radius: 50%; margin-bottom: 10px; box-shadow: 0 0 15px rgba(99, 102, 241, 0.5);"></div>
          <h2 style="margin: 0; font-size: 1.25rem; letter-spacing: 0.1em; text-transform: uppercase; font-weight: 800;">Personal Control</h2>
          <p style="margin: 5px 0 0; font-size: 0.75rem; opacity: 0.6; text-transform: uppercase;">${labels.title}</p>
        </div>

        <div style="background-color: white; padding: 30px; border-radius: 0 0 16px 16px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);">
          <p style="margin-top: 0; font-size: 0.95rem; color: #64748b;">${labels.intro}</p>

          <div style="text-align: center; margin: 30px 0; padding: 20px; background: #f1f5f9; border-radius: 12px;">
            <span style="font-size: 0.75rem; font-weight: 700; color: #64748b; text-transform: uppercase; display: block; margin-bottom: 5px;">${labels.amount}</span>
            <span style="font-size: 2.25rem; font-weight: 800; color: ${type === "RECEITA" ? "#10b981" : "#ef4444"};">${formattedAmount}</span>
          </div>

          <table style="width: 100%; border-collapse: collapse;">
            <tr>
              <td style="padding: 12px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-size: 0.85rem; font-weight: 600; text-transform: uppercase;">${labels.descriptionLabel}</td>
              <td style="padding: 12px 0; border-bottom: 1px solid #f1f5f9; text-align: right; font-weight: 600;">${description}</td>
            </tr>
            <tr>
              <td style="padding: 12px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-size: 0.85rem; font-weight: 600; text-transform: uppercase;">${labels.date}</td>
              <td style="padding: 12px 0; border-bottom: 1px solid #f1f5f9; text-align: right; font-weight: 600;">${formattedDate}</td>
            </tr>
            <tr>
              <td style="padding: 12px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; font-size: 0.85rem; font-weight: 600; text-transform: uppercase;">${labels.categoryLabel}</td>
              <td style="padding: 12px 0; border-bottom: 1px solid #f1f5f9; text-align: right; font-weight: 600;">${category}</td>
            </tr>
            <tr>
              <td style="padding: 12px 0; color: #64748b; font-size: 0.85rem; font-weight: 600; text-transform: uppercase;">${labels.statusLabel}</td>
              <td style="padding: 12px 0; text-align: right; font-weight: 600;">${status}</td>
            </tr>
          </table>

          <div style="margin-top: 40px; padding-top: 20px; border-top: 2px dashed #f1f5f9; text-align: center;">
            <p style="font-size: 1.5rem; margin-bottom: 10px;">🐈‍⬛ 🐱 🐈‍⬛</p>
            <p style="font-size: 0.85rem; font-style: italic; color: #64748b; line-height: 1.5;">
              ${labels.cats}<br>
              <strong>${labels.footer}</strong> 💸
            </p>
          </div>
        </div>

        <div style="text-align: center; margin-top: 20px;">
          <p style="font-size: 0.7rem; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.1em;">${labels.brand}</p>
        </div>
      </div>
    `;
}
