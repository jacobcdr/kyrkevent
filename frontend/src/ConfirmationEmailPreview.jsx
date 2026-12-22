import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { sanitizeConfirmationNoteHtml } from "./sanitizeEventHtml";
import { calcServiceFeeAmount } from "./serviceFee";

const EXAMPLE_NAME = "Anna Andersson";
const EXAMPLE_ORDER = "EXEMPEL-20261222-001";
const ISSUER_NAME = "Lonetec AB";
const ISSUER_ORG_NUMBER = "556907-4189";
const PAYMENT_METHOD = "Online";
const SERVICE_FEE_VAT_RATE_PERCENT = 25;
const FALLBACK_SELLER = "Lonetec AB";

const formatSek = (value) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  return `${value.toLocaleString("sv-SE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} SEK`;
};

const calcVatFromGrossIncl = (grossInclVat, ratePercent) => {
  if (typeof grossInclVat !== "number" || !Number.isFinite(grossInclVat) || grossInclVat <= 0) {
    return 0;
  }
  const rate = ratePercent / 100;
  return Math.round(((grossInclVat * rate) / (1 + rate)) * 100) / 100;
};

const formatOrgNumberDisplay = (value) => {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `${digits.slice(0, 6)}-${digits.slice(6)}`;
  }
  const trimmed = String(value || "").trim();
  return trimmed;
};

const canIncludeFieldInConfirmation = (type) =>
  type === "checkbox" ||
  type === "checkbox_multi" ||
  type === "select" ||
  type === "radio" ||
  type === "text" ||
  type === "textarea";

export const exampleConfirmationChoiceLines = (fields) => {
  const lines = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    if (field?.include_in_confirmation !== true) continue;
    if (!canIncludeFieldInConfirmation(field.field_type)) continue;
    const label = String(field.label || "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    if (field.field_type === "checkbox") {
      lines.push(label);
      continue;
    }
    if (field.field_type === "checkbox_multi" || field.field_type === "select" || field.field_type === "radio") {
      const firstOption = Array.isArray(field.options)
        ? String(field.options.find((item) => String(item || "").trim()) || "").trim()
        : "";
      if (firstOption) lines.push(`${label}: ${firstOption}`);
      continue;
    }
    lines.push(`${label}: Exempelsvar`);
  }
  return lines;
};

const pickPreviewTicket = (prices) => {
  const list = Array.isArray(prices) ? prices : [];
  const active = list.filter((price) => price?.is_active !== false);
  const paid = active.find((price) => {
    const amount = Number(price?.current_amount ?? price?.amount);
    return Number.isFinite(amount) && amount > 0;
  });
  if (paid) {
    return {
      name: String(paid.name || "Biljett").trim() || "Biljett",
      amount: Number(paid.current_amount ?? paid.amount)
    };
  }
  return null;
};

const buildPriceTable = ({ ticketAmount, serviceFee, vatExempt, vatRatePercent }) => {
  const ticket = typeof ticketAmount === "number" && Number.isFinite(ticketAmount) ? ticketAmount : 0;
  const fee = typeof serviceFee === "number" && Number.isFinite(serviceFee) && serviceFee > 0 ? serviceFee : 0;
  const ticketVat = vatExempt ? 0 : calcVatFromGrossIncl(ticket, vatRatePercent);
  const serviceFeeVat = calcVatFromGrossIncl(fee, SERVICE_FEE_VAT_RATE_PERCENT);
  const ticketNet = vatExempt ? ticket : Math.round((ticket - ticketVat) * 100) / 100;
  const serviceFeeNet = Math.round((fee - serviceFeeVat) * 100) / 100;
  const rows = [];
  if (ticket > 0) {
    rows.push({
      label: "Biljett",
      net: ticketNet,
      vatAmount: ticketVat,
      vatRatePercent: vatExempt ? 0 : vatRatePercent,
      total: ticket
    });
  }
  if (fee > 0) {
    rows.push({
      label: "Serviceavgift",
      net: serviceFeeNet,
      vatAmount: serviceFeeVat,
      vatRatePercent: SERVICE_FEE_VAT_RATE_PERCENT,
      total: fee
    });
  }
  return {
    rows,
    netAmount: Math.round((ticketNet + serviceFeeNet) * 100) / 100,
    totalAmount: Math.round((ticket + fee) * 100) / 100,
    showVatExemptNote: vatExempt === true && ticket > 0
  };
};

const NoteBlock = ({ note }) => {
  const html = sanitizeConfirmationNoteHtml(note);
  if (!html) return null;
  return <div className="confirmation-email-preview__note" dangerouslySetInnerHTML={{ __html: html }} />;
};

const MetaTable = ({ rows }) => (
  <table className="confirmation-email-preview__meta">
    <tbody>
      {rows.map(([label, value]) => (
        <tr key={label}>
          <td>{label}</td>
          <td>{value}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

export default function ConfirmationEmailPreview({
  confirmationNote,
  eventName,
  prices,
  customFields,
  sellerName,
  sellerOrgNumber,
  vatExempt,
  vatRatePercent
}) {
  const [qrSrc, setQrSrc] = useState("");
  const ticket = useMemo(() => pickPreviewTicket(prices), [prices]);
  const hasPaidTicket = Boolean(ticket);
  const createdLabel = useMemo(() => new Date().toLocaleString("sv-SE"), []);
  const organizerName = String(sellerName || "").trim();
  const resolvedSellerName = organizerName || FALLBACK_SELLER;
  const orgNumber = formatOrgNumberDisplay(sellerOrgNumber);
  const rate = [6, 12, 25].includes(Number(vatRatePercent)) ? Number(vatRatePercent) : 25;
  const serviceFee = hasPaidTicket ? calcServiceFeeAmount(ticket.amount) : 0;
  const priceTable = hasPaidTicket
    ? buildPriceTable({
        ticketAmount: ticket.amount,
        serviceFee,
        vatExempt: vatExempt === true,
        vatRatePercent: rate
      })
    : null;
  const choiceLines = useMemo(() => exampleConfirmationChoiceLines(customFields), [customFields]);
  const displayEventName = String(eventName || "").trim() || "Exempelevent";
  const subject = hasPaidTicket ? "Bokningsbekräftelse & kvitto" : "Bokningsbekräftelse";

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(EXAMPLE_ORDER, { margin: 1, width: 160, errorCorrectionLevel: "M" })
      .then((url) => {
        if (!cancelled) setQrSrc(url);
      })
      .catch(() => {
        if (!cancelled) setQrSrc("");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const paidMetaRows = [
    ["Ordernummer", EXAMPLE_ORDER],
    ["Datum & tid", createdLabel],
    ["Event", displayEventName],
    ["Betalning", PAYMENT_METHOD],
    ["Säljare/Arrangör", resolvedSellerName],
    ...(orgNumber ? [["Organisationsnummer", orgNumber]] : []),
    ...(ticket?.name ? [["Biljett", ticket.name]] : [])
  ];

  const freeMetaRows = [
    ["Ordernummer", EXAMPLE_ORDER],
    ["Datum & tid", createdLabel],
    ["Namn", EXAMPLE_NAME],
    ["Event", displayEventName],
    ...(organizerName ? [["Arrangör", organizerName]] : [])
  ];

  return (
    <aside className="confirmation-email-preview" aria-label="Förhandsvisning av bekräftelsemail">
      <div className="confirmation-email-preview__head">
        <h3>Förhandsvisning</h3>
        <p>
          Exempel på hur utskicket ser ut
          {hasPaidTicket ? " med kvitto" : ""}. Tillvalstexten uppdateras medan du skriver.
        </p>
      </div>
      <div className="confirmation-email-preview__mail">
        <div className="confirmation-email-preview__subject">
          <span>Ämne</span>
          <strong>{subject}</strong>
        </div>
        <div className="confirmation-email-preview__body">
          <p>Hej {EXAMPLE_NAME}!</p>
          <NoteBlock note={confirmationNote} />
          {choiceLines.length ? (
            <div className="confirmation-email-preview__choices">
              <p>
                <strong>Dina val i anmälan:</strong>
              </p>
              <ul>
                {choiceLines.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {hasPaidTicket ? (
            <>
              <p>
                Tack för din bokning. Här är ditt kvitto för hela bokningen (har du flera biljetter, är de
                inkluderade i kvittot nedan):
              </p>
              <MetaTable rows={paidMetaRows} />
              <div className="confirmation-email-preview__rule" />
              <table className="confirmation-email-preview__price">
                <thead>
                  <tr>
                    <th>Beskrivning</th>
                    <th>Exkl.moms</th>
                    <th>Moms</th>
                    <th>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {priceTable.rows.map((row) => (
                    <tr key={row.label}>
                      <td>
                        <strong>{row.label}</strong>
                      </td>
                      <td>{formatSek(row.net)}</td>
                      <td>
                        {formatSek(row.vatAmount)}
                        {typeof row.vatRatePercent === "number" ? ` (${row.vatRatePercent} %)` : ""}
                      </td>
                      <td>{formatSek(row.total)}</td>
                    </tr>
                  ))}
                  <tr className="confirmation-email-preview__price-total">
                    <td>
                      <strong>Totalt att betala</strong>
                    </td>
                    <td>
                      <strong>{formatSek(priceTable.netAmount)}</strong>
                    </td>
                    <td />
                    <td>
                      <strong>{formatSek(priceTable.totalAmount)}</strong>
                    </td>
                  </tr>
                </tbody>
              </table>
              {priceTable.showVatExemptNote ? (
                <p className="confirmation-email-preview__footnote">* Momsbefriad verksamhet (biljett).</p>
              ) : null}
            </>
          ) : (
            <>
              <p>
                Tack för din anmälan till <strong>{displayEventName}</strong>.
              </p>
              <MetaTable rows={freeMetaRows} />
            </>
          )}
          <div className="confirmation-email-preview__fade" aria-hidden="true">
            {hasPaidTicket ? (
              <>
                <div className="confirmation-email-preview__rule" />
                <table className="confirmation-email-preview__issuer">
                  <tbody>
                    <tr>
                      <td>Biljett såld genom</td>
                      <td>{ISSUER_NAME}</td>
                    </tr>
                    <tr>
                      <td>Organisationsnummer</td>
                      <td>{ISSUER_ORG_NUMBER}</td>
                    </tr>
                  </tbody>
                </table>
              </>
            ) : null}
            <p className="confirmation-email-preview__signoff">
              Vänliga hälsningar
              {organizerName ? (
                <>
                  <br />
                  {organizerName}
                </>
              ) : null}
            </p>
            <p className="confirmation-email-preview__calendar">
              En kalenderfil (<strong>event.ics</strong>) är bifogad så att du enkelt kan lägga till eventet i din
              kalender.
            </p>
            <div className="confirmation-email-preview__ticket">
              <p>
                Detta e-postmeddelande och QR-koden nedan gäller som biljett och ska visas vid eventuell
                incheckning.
              </p>
              {qrSrc ? <img src={qrSrc} width="140" height="140" alt="" /> : null}
            </div>
            <p className="confirmation-email-preview__footer">
              Använd <span>kyrkevent.se</span> för att skapa anmälningar till dina evenemang.
            </p>
          </div>
        </div>
      </div>
    </aside>
  );
}
