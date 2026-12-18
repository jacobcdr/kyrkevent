import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { EventAnalyticsMap } from "./EventAnalyticsMap";

const countryDisplayNames =
  typeof Intl !== "undefined" && Intl.DisplayNames
    ? new Intl.DisplayNames(["sv"], { type: "region" })
    : null;

function countryLabel(code) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized || normalized === "XX") {
    return "Okänd plats";
  }
  try {
    return countryDisplayNames?.of(normalized) || normalized;
  } catch {
    return normalized;
  }
}

const DEVICE_LABELS = {
  mobile: "Mobil",
  desktop: "Dator",
  tablet: "Surfplatta",
  bot: "Bot",
  unknown: "Okänd"
};

const REFERRER_LABELS = {
  direct: "Direkt",
  search: "Sökmotor",
  social: "Sociala medier",
  external: "Extern webbplats",
  unknown: "Okänd"
};

const SOCIAL_CLICK_LABELS = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn"
};

const SECTION_ATTENTION_LABELS = {
  hero: "Startbild",
  text: "Eventbeskrivning",
  formButton: "Call to action",
  program: "Program",
  faq: "FAQ",
  form: "Anmäl dig här",
  speakers: "Personer",
  partners: "Partner",
  gallery: "Galleri",
  social: "Sociala medier",
  place: "Plats",
  contact: "Kontakt"
};

function formatDayLabel(isoDate) {
  if (!isoDate) return "";
  const d = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("sv-SE", { month: "short", day: "numeric" });
}

function formatDayLong(isoDate) {
  if (!isoDate) return "";
  const d = new Date(`${isoDate}T12:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("sv-SE", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric"
  });
}

function addDaysYmd(ymd, days) {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function todayYmd() {
  return new Date().toISOString().slice(0, 10);
}

const TICKET_DONUT_COLORS = [
  "#2ecc71",
  "#f1c40f",
  "#c17f4a",
  "#ee8b8b",
  "#5b8def",
  "#9b59b6",
  "#1abc9c",
  "#e67e22",
  "#34495e",
  "#7f8c8d"
];

const CHECKIN_SLICE_COLORS = {
  checked: "#2ecc71",
  open: "#cbd5e1"
};

const STATS_CARD_HELP = {
  paid: {
    title: "Antal betalande Online",
    body: "Biljetter som är betalda Online och som fortfarande har en intäkt kvar efter eventuella återbetalningar. En delåterbetald biljett räknas med så länge det återstår ett belopp. Manuellt tillagda poster, externt betalda biljetter och makulerade anmälningar räknas inte med."
  },
  free: {
    title: "Antal gratis",
    body: "Bekräftade anmälningar med biljettpris 0 kr, helt återbetalda biljetter och manuellt tillagda poster med pris 0 kr som inte är markerade som betalda externt. Makulerade anmälningar räknas inte med."
  },
  total: {
    title: "Totalt antal",
    body: "Summan av antal betalande Online, antal manuellt betalande och antal gratis. Makulerade anmälningar räknas inte med."
  },
  revenue: {
    title: "Totala intäkter online",
    body: "Summan av biljetter betalda Online, minus återbetalningar. Samma belopp används som underlag för utbetalning. Makulering påverkar inte summan. Manuellt tillagda belopp, även när de är betalda externt, ingår inte."
  },
  manualCount: {
    title: "Antal manuellt betalande",
    body: "Manuellt tillagda bokningar med ett biljettpris över 0 kr som inte är makulerade. De ingår inte i antal betalande Online. Beloppet kan inte återbetalas och betalas inte ut."
  },
  manual: {
    title: "Manuella betalningar",
    body: "Det sammanlagda biljettpriset för manuellt tillagda bokningar som inte är makulerade. Beloppet ingår inte i totala intäkter online, betalas inte ut och kan inte återbetalas."
  },
  vat: {
    title: "Momssats",
    body: "Momssatsen som gäller för biljetter till det här eventet. Om arrangören är momsbefriad står det Momsbefriad."
  },
  views: {
    title: "Besök på eventsidan",
    body: "Antal gånger eventsidan har öppnats. Samma besökare kan räknas flera gånger."
  }
};

export function EventOverviewStats({
  paidCount = 0,
  freeCount = 0,
  totalCount = 0,
  revenueText = "0,00",
  manualPaidCount = null,
  manualRevenueText = null,
  vatLabel = "–",
  pageViews = 0,
  includeKeys,
  onMoreClick
}) {
  const [helpKey, setHelpKey] = useState(null);
  const help = helpKey ? STATS_CARD_HELP[helpKey] : null;
  const items = [
    { key: "paid", label: "Antal betalande Online", value: Number(paidCount).toLocaleString("sv-SE"), tone: "green" },
    ...(manualPaidCount
      ? [
          {
            key: "manualCount",
            label: "Antal manuellt betalande",
            value: Number(manualPaidCount).toLocaleString("sv-SE"),
            tone: "orange"
          }
        ]
      : []),
    { key: "free", label: "Antal gratis", value: Number(freeCount).toLocaleString("sv-SE"), tone: "slate" },
    { key: "total", label: "Totalt antal", value: Number(totalCount).toLocaleString("sv-SE"), tone: "blue" },
    { key: "revenue", label: "Totala intäkter online", value: `${revenueText} SEK`, tone: "gold" },
    ...(manualRevenueText
      ? [
          {
            key: "manual",
            label: "Manuella betalningar",
            value: `${manualRevenueText} SEK`,
            tone: "orange"
          }
        ]
      : []),
    { key: "vat", label: "Momssats", value: vatLabel || "–", tone: "slate" },
    { key: "views", label: "Besök på eventsidan", value: Number(pageViews).toLocaleString("sv-SE"), tone: "teal" }
  ].filter((item) => !includeKeys || includeKeys.includes(item.key));

  return (
    <div className={`stats-overview${includeKeys ? " stats-overview--tab" : onMoreClick ? "" : " stats-overview--divided"}`}>
      <div className={`stats-overview-grid${onMoreClick ? " stats-overview-grid--with-more" : ""}`}>
        {items.map((item) => (
          <div key={item.key} className={`stats-overview-card stats-overview-card--${item.tone}`}>
            <span>{item.label}</span>
            <strong>{item.value}</strong>
            {STATS_CARD_HELP[item.key] ? (
              <button
                type="button"
                className="stats-overview-card-info"
                aria-label={`Vad betyder ${item.label}?`}
                title="Vad betyder det här?"
                onClick={() => setHelpKey(item.key)}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="16" x2="12" y2="12" />
                  <line x1="12" y1="8" x2="12.01" y2="8" />
                </svg>
              </button>
            ) : null}
          </div>
        ))}
        {onMoreClick ? (
          <button
            type="button"
            className="stats-overview-card stats-overview-card--more"
            onClick={onMoreClick}
          >
            <span>Visa mer statistik</span>
            <strong>→</strong>
          </button>
        ) : null}
      </div>
      {help ? (
        <div className="toaster-overlay" onClick={() => setHelpKey(null)}>
          <div
            className="toaster"
            role="dialog"
            aria-modal="true"
            aria-labelledby="stats-card-help-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h3 id="stats-card-help-title" className="toaster-title">
              {help.title}
            </h3>
            <p className="toaster-message">{help.body}</p>
            <div className="toaster-actions">
              <button type="button" className="button" onClick={() => setHelpKey(null)}>
                Stäng
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function CheckInChart({ checkIn }) {
  const checkedIn = Number(checkIn?.checkedIn) || 0;
  const total = Number(checkIn?.total) || 0;
  const notCheckedIn = Math.max(0, Number(checkIn?.notCheckedIn) || total - checkedIn);
  const slices = [
    {
      key: "checked",
      name: "Incheckade",
      count: checkedIn,
      percent: Number(checkIn?.checkedPercent) || 0,
      color: CHECKIN_SLICE_COLORS.checked
    },
    {
      key: "open",
      name: "Ej incheckade",
      count: notCheckedIn,
      percent: Number(checkIn?.notCheckedPercent) || 0,
      color: CHECKIN_SLICE_COLORS.open
    }
  ].filter((row) => row.count > 0);
  const [activeIndex, setActiveIndex] = useState(0);
  const highlighted = slices[activeIndex] || slices[0] || null;

  useEffect(() => {
    setActiveIndex(0);
  }, [checkedIn, total]);

  return (
    <div className="ticket-checkin">
      <h3 className="admin-subsection-title">Incheckning</h3>
      {checkedIn <= 0 ? (
        <p className="muted" style={{ marginTop: 0 }}>
          Ingen incheckning har skett.
        </p>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0 }}>
            {checkedIn.toLocaleString("sv-SE")} av {total.toLocaleString("sv-SE")} biljetter är incheckade (
            {Number(checkIn?.checkedPercent) || 0}%).
          </p>
          <div className="ticket-donut">
            <div className="ticket-donut-chart" aria-hidden="true">
                <PieChart width={220} height={220} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                  <Pie
                    data={slices}
                    dataKey="count"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius="68%"
                    outerRadius="92%"
                    paddingAngle={slices.length > 1 ? 3 : 0}
                    startAngle={90}
                    endAngle={-270}
                    stroke="#ffffff"
                    strokeWidth={3}
                    cornerRadius={slices.length > 1 ? 4 : 0}
                    style={{ cursor: "pointer", outline: "none" }}
                    onMouseEnter={(_, index) => setActiveIndex(index)}
                  >
                    {slices.map((row, index) => (
                      <Cell
                        key={row.key}
                        fill={row.color}
                        fillOpacity={index === activeIndex ? 1 : 0.88}
                      />
                    ))}
                  </Pie>
                </PieChart>
              {highlighted ? (
                <div className="ticket-donut-center">
                  <strong>{highlighted.percent}%</strong>
                  <span>{highlighted.name}</span>
                </div>
              ) : null}
            </div>
            <ul className="ticket-donut-legend">
              {slices.map((row, index) => (
                <li key={row.key}>
                  <button
                    type="button"
                    className={`ticket-donut-legend-item${index === activeIndex ? " is-active" : ""}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onFocus={() => setActiveIndex(index)}
                    onClick={() => setActiveIndex(index)}
                  >
                    <span className="ticket-donut-legend-swatch" style={{ background: row.color }} />
                    <span className="ticket-donut-legend-count">
                      {row.count.toLocaleString("sv-SE")}
                      <span className="ticket-checkin-of"> av {total.toLocaleString("sv-SE")}</span>
                    </span>
                    <span className="ticket-donut-legend-label">{row.name}</span>
                    <span className="ticket-donut-legend-percent">{row.percent}%</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

function TicketSalesDonut({ ticketSales, checkIn }) {
  const types = Array.isArray(ticketSales?.types) ? ticketSales.types : [];
  const total = Number(ticketSales?.total) || 0;
  const [activeIndex, setActiveIndex] = useState(0);
  const highlighted = types[activeIndex] || types[0] || null;

  useEffect(() => {
    setActiveIndex(0);
  }, [ticketSales]);

  return (
    <div className="ticket-donut-section">
      <h2>Biljettstatistik</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Fördelning av bekräftade biljetter per typ. Makulerade och helt återbetalda räknas inte
        {total > 0 ? ` (${total.toLocaleString("sv-SE")} st totalt)` : ""}.
      </p>
      {types.length === 0 || total <= 0 ? (
        <p className="muted">Inga sålda biljetter ännu.</p>
      ) : (
        <div className="ticket-donut">
          <div className="ticket-donut-chart" aria-hidden="true">
              <PieChart width={220} height={220} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                <Pie
                  data={types}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius="68%"
                  outerRadius="92%"
                  paddingAngle={types.length > 1 ? 3 : 0}
                  startAngle={90}
                  endAngle={-270}
                  stroke="#ffffff"
                  strokeWidth={3}
                  cornerRadius={types.length > 1 ? 4 : 0}
                  style={{ cursor: "pointer", outline: "none" }}
                  onMouseEnter={(_, index) => setActiveIndex(index)}
                >
                  {types.map((row, index) => (
                    <Cell
                      key={`${row.name}-${index}`}
                      fill={TICKET_DONUT_COLORS[index % TICKET_DONUT_COLORS.length]}
                      fillOpacity={index === activeIndex ? 1 : 0.88}
                    />
                  ))}
                </Pie>
              </PieChart>
            {highlighted ? (
              <div className="ticket-donut-center">
                <strong>{highlighted.percent}%</strong>
                <span>{highlighted.name}</span>
              </div>
            ) : null}
          </div>
          <ul className="ticket-donut-legend">
            {types.map((row, index) => (
              <li key={`${row.name}-${index}`}>
                <button
                  type="button"
                  className={`ticket-donut-legend-item${index === activeIndex ? " is-active" : ""}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onFocus={() => setActiveIndex(index)}
                  onClick={() => setActiveIndex(index)}
                >
                  <span
                    className="ticket-donut-legend-swatch"
                    style={{ background: TICKET_DONUT_COLORS[index % TICKET_DONUT_COLORS.length] }}
                  />
                  <span className="ticket-donut-legend-count">{row.count.toLocaleString("sv-SE")}</span>
                  <span className="ticket-donut-legend-label">{row.name}</span>
                  <span className="ticket-donut-legend-percent">{row.percent}%</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <CheckInChart checkIn={checkIn} />
    </div>
  );
}

function SectionAttentionDonut({ rows }) {
  const slices = (Array.isArray(rows) ? rows : [])
    .filter((row) => Number(row.percent) > 0)
    .map((row) => ({
      key: row.key,
      name: SECTION_ATTENTION_LABELS[row.key] || row.key,
      percent: Number(row.percent) || 0
    }));
  const [activeIndex, setActiveIndex] = useState(0);
  const highlighted = slices[activeIndex] || slices[0] || null;

  useEffect(() => {
    setActiveIndex(0);
  }, [rows]);

  return (
    <div className="ticket-donut-section">
      <h2>Sektioner besökarna tittar på</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Andel av tiden en sektion är synlig på skärmen i vald period. Siffrorna uppdateras medan besökare tittar.
      </p>
      {slices.length === 0 ? (
        <p className="muted">Ingen sektionsdata för valt filter ännu.</p>
      ) : (
        <div className="ticket-donut">
          <div className="ticket-donut-chart" aria-hidden="true">
              <PieChart width={220} height={220} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                <Pie
                  data={slices}
                  dataKey="percent"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius="68%"
                  outerRadius="92%"
                  paddingAngle={slices.length > 1 ? 3 : 0}
                  startAngle={90}
                  endAngle={-270}
                  stroke="#ffffff"
                  strokeWidth={3}
                  cornerRadius={slices.length > 1 ? 4 : 0}
                  style={{ cursor: "pointer", outline: "none" }}
                  onMouseEnter={(_, index) => setActiveIndex(index)}
                >
                  {slices.map((row, index) => (
                    <Cell
                      key={row.key}
                      fill={TICKET_DONUT_COLORS[index % TICKET_DONUT_COLORS.length]}
                      fillOpacity={index === activeIndex ? 1 : 0.88}
                    />
                  ))}
                </Pie>
              </PieChart>
            {highlighted ? (
              <div className="ticket-donut-center">
                <strong>{highlighted.percent}%</strong>
                <span>{highlighted.name}</span>
              </div>
            ) : null}
          </div>
          <ul className="ticket-donut-legend">
            {slices.map((row, index) => (
              <li key={row.key}>
                <button
                  type="button"
                  className={`ticket-donut-legend-item${index === activeIndex ? " is-active" : ""}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onFocus={() => setActiveIndex(index)}
                  onClick={() => setActiveIndex(index)}
                >
                  <span
                    className="ticket-donut-legend-swatch"
                    style={{ background: TICKET_DONUT_COLORS[index % TICKET_DONUT_COLORS.length] }}
                  />
                  <span className="ticket-donut-legend-label">{row.name}</span>
                  <span className="ticket-donut-legend-percent">{row.percent}%</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function bookingCustomEntry(booking, fieldId) {
  const entries = Array.isArray(booking?.custom_fields) ? booking.custom_fields : [];
  return entries.find((entry) => String(entry.id) === String(fieldId)) || null;
}

function formChoiceRows(field, activeBookings) {
  if (field.field_type === "checkbox") {
    let checked = 0;
    for (const booking of activeBookings) {
      if (bookingCustomEntry(booking, field.id)?.value === true) checked += 1;
    }
    return [
      { name: "Ikryssad", count: checked },
      { name: "Inte ikryssad", count: Math.max(0, activeBookings.length - checked) }
    ];
  }
  if (field.field_type === "select" || field.field_type === "radio") {
    const defined = Array.isArray(field.options) ? field.options.filter(Boolean) : [];
    const counts = new Map(defined.map((option) => [option, 0]));
    let none = 0;
    for (const booking of activeBookings) {
      const text = String(bookingCustomEntry(booking, field.id)?.value ?? "").trim();
      if (!text) {
        none += 1;
        continue;
      }
      const existing = [...counts.keys()].find(
        (option) => option.toLocaleLowerCase("sv") === text.toLocaleLowerCase("sv")
      );
      const key = existing || text;
      if (!counts.has(key)) counts.set(key, 0);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const rows = [...counts.entries()].map(([name, count]) => ({ name, count }));
    if (none > 0) rows.push({ name: "Inget valt", count: none });
    return rows;
  }
  const defined = Array.isArray(field.options) ? field.options.filter(Boolean) : [];
  const counts = new Map(defined.map((option) => [option, 0]));
  let none = 0;
  for (const booking of activeBookings) {
    const raw = bookingCustomEntry(booking, field.id)?.value;
    const picked = Array.isArray(raw) ? raw.map((item) => String(item || "").trim()).filter(Boolean) : [];
    if (picked.length === 0) {
      none += 1;
      continue;
    }
    const seen = new Set();
    for (const value of picked) {
      const existing = [...counts.keys()].find(
        (option) => option.toLocaleLowerCase("sv") === value.toLocaleLowerCase("sv")
      );
      const key = existing || value;
      if (!counts.has(key)) counts.set(key, 0);
      if (seen.has(key)) continue;
      seen.add(key);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
  }
  const rows = [...counts.entries()].map(([name, count]) => ({ name, count }));
  if (none > 0) rows.push({ name: "Inget valt", count: none });
  return rows;
}

function FormChoiceStats({ bookings, formFields, apiBase, token, eventId }) {
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");

  const downloadFormStats = async () => {
    if (!token || !eventId || exporting) return;
    setExportError("");
    setExporting(true);
    try {
      const response = await fetch(`${apiBase}/admin/events/${eventId}/form-stats.pdf`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) {
        throw new Error("Kunde inte skapa PDF.");
      }
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const disposition = response.headers.get("Content-Disposition") || "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || "formularsvar.pdf";
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setExportError(err?.message || "Kunde inte skapa PDF.");
    } finally {
      setExporting(false);
    }
  };
  const fields = (Array.isArray(formFields) ? formFields : []).filter(
    (field) =>
      field.field_type === "checkbox" ||
      field.field_type === "checkbox_multi" ||
      field.field_type === "select" ||
      field.field_type === "radio"
  );
  const activeBookings = (Array.isArray(bookings) ? bookings : []).filter((booking) => !booking?.voided_at);
  const [selectedId, setSelectedId] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = fields.find((field) => String(field.id) === String(selectedId)) || fields[0] || null;
  const total = activeBookings.length;
  const rows = selected
    ? formChoiceRows(selected, activeBookings).map((row) => ({
        ...row,
        percent: total > 0 ? Math.round((row.count / total) * 100) : 0
      }))
    : [];
  const slices = rows.filter((row) => row.count > 0);
  const highlighted = slices[activeIndex] || slices[0] || null;
  const cardTones = ["green", "blue", "teal", "gold", "slate"];

  useEffect(() => {
    if (!fields.length) {
      if (selectedId) setSelectedId("");
      return;
    }
    if (!fields.some((field) => String(field.id) === String(selectedId))) {
      setSelectedId(String(fields[0].id));
    }
  }, [formFields, selectedId, fields]);

  useEffect(() => {
    setActiveIndex(0);
  }, [selectedId]);

  return (
    <section className="form-choice-stats">
      <div className="form-choice-stats-head">
        <div>
          <h2>Formulärsvar</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Alla anmälningar, oberoende av datumfiltret för besöksstatistiken. Procenten är andel av anmälningarna. Makulerade anmälningar räknas inte.
          </p>
        </div>
        <button
          type="button"
          className="button form-choice-stats-export"
          onClick={downloadFormStats}
          disabled={!token || !eventId || exporting}
        >
          {exporting ? "Skapar PDF…" : "Exportera PDF"}
        </button>
      </div>
      {exportError ? <p className="admin-error">{exportError}</p> : null}
      {fields.length === 0 ? (
        <p className="muted">Inga kryssrutor, flervalsfält, rullgardinsmenyer eller radioknappar i formuläret.</p>
      ) : (
        <>
          <label className="field form-choice-stat-select">
            <span className="field-label">Fält</span>
            <select
              value={selected ? String(selected.id) : ""}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {fields.map((field) => (
                <option key={field.id} value={String(field.id)}>
                  {field.label || "Fält"} (
                  {field.field_type === "checkbox_multi"
                    ? "Flerval"
                    : field.field_type === "select"
                      ? "Rullgardin"
                      : field.field_type === "radio"
                        ? "Radioknappar"
                        : "Kryssruta"}
                  )
                </option>
              ))}
            </select>
          </label>
          {selected ? (
            <>
              <p className="muted form-choice-stat-note">
                {total.toLocaleString("sv-SE")} anmälningar
                {selected.field_type === "checkbox_multi"
                  ? ". En person kan räknas i flera alternativ, så procenten kan bli mer än 100 tillsammans."
                  : "."}
              </p>
              {slices.length === 0 ? (
                <p className="muted">Inga svar ännu.</p>
              ) : (
                <div className="ticket-donut form-choice-donut">
                  <div className="ticket-donut-chart" aria-hidden="true">
                      <PieChart width={220} height={220} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
                        <Pie
                          data={slices}
                          dataKey="count"
                          nameKey="name"
                          cx="50%"
                          cy="50%"
                          innerRadius="68%"
                          outerRadius="92%"
                          paddingAngle={slices.length > 1 ? 3 : 0}
                          startAngle={90}
                          endAngle={-270}
                          stroke="#ffffff"
                          strokeWidth={3}
                          cornerRadius={slices.length > 1 ? 4 : 0}
                          style={{ cursor: "pointer", outline: "none" }}
                          onMouseEnter={(_, index) => setActiveIndex(index)}
                        >
                          {slices.map((row, index) => (
                            <Cell
                              key={row.name}
                              fill={TICKET_DONUT_COLORS[index % TICKET_DONUT_COLORS.length]}
                              fillOpacity={index === activeIndex ? 1 : 0.88}
                            />
                          ))}
                        </Pie>
                      </PieChart>
                    {highlighted ? (
                      <div className="ticket-donut-center">
                        <strong>{highlighted.percent}%</strong>
                        <span>{highlighted.name}</span>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
              <div className="stats-overview-grid form-choice-stat-grid">
                {rows.map((row, index) => (
                  <div
                    key={row.name}
                    className={`stats-overview-card stats-overview-card--${cardTones[index % cardTones.length]} form-choice-stat-card${
                      highlighted && highlighted.name === row.name ? " is-active" : ""
                    }`}
                    onMouseEnter={() => {
                      const sliceIndex = slices.findIndex((slice) => slice.name === row.name);
                      if (sliceIndex >= 0) setActiveIndex(sliceIndex);
                    }}
                  >
                    <span>{row.name}</span>
                    <strong>{row.count.toLocaleString("sv-SE")}</strong>
                    <em className="form-choice-stat-percent">{row.percent}%</em>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

export function EventAnalytics({ apiBase, token, eventId, overview, bookings = [], formFields = [] }) {
  const [preset, setPreset] = useState("30d");
  const [fromDate, setFromDate] = useState(addDaysYmd(todayYmd(), -29));
  const [toDate, setToDate] = useState(todayYmd());
  const [deviceFilter, setDeviceFilter] = useState("all");
  const [referrerFilter, setReferrerFilter] = useState("all");
  const [drillDay, setDrillDay] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reportExporting, setReportExporting] = useState(false);
  const [reportError, setReportError] = useState("");
  const [statsTab, setStatsTab] = useState("tickets");

  const analyticsParams = useCallback(() => {
    const params = new URLSearchParams({
      eventId: String(eventId),
      device: deviceFilter,
      referrer: referrerFilter
    });
    if (drillDay) {
      params.set("from", drillDay);
      params.set("to", drillDay);
    } else if (preset === "custom") {
      params.set("from", fromDate);
      params.set("to", toDate);
    } else {
      params.set("preset", preset);
    }
    return params;
  }, [eventId, deviceFilter, referrerFilter, drillDay, preset, fromDate, toDate]);

  const applyPreset = (nextPreset) => {
    setPreset(nextPreset);
    setDrillDay(null);
    const today = todayYmd();
    if (nextPreset === "7d") {
      setFromDate(addDaysYmd(today, -6));
      setToDate(today);
    } else if (nextPreset === "30d") {
      setFromDate(addDaysYmd(today, -29));
      setToDate(today);
    } else if (nextPreset === "90d") {
      setFromDate(addDaysYmd(today, -89));
      setToDate(today);
    }
  };

  const loadAnalytics = useCallback(async () => {
    if (!token || !eventId) return;
    setLoading(true);
    setError("");
    try {
      const params = analyticsParams();
      const response = await fetch(`${apiBase}/admin/event-analytics?${params}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const json = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(json.error || "Kunde inte ladda statistik.");
      }
      setData(json.analytics || null);
    } catch (err) {
      setData(null);
      setError(err.message || "Kunde inte ladda statistik.");
    } finally {
      setLoading(false);
    }
  }, [apiBase, token, analyticsParams]);

  const downloadVisitReport = async () => {
    if (!token || !eventId || reportExporting) return;
    setReportError("");
    setReportExporting(true);
    try {
      const params = analyticsParams();
      params.delete("eventId");
      const response = await fetch(
        `${apiBase}/admin/events/${eventId}/visit-report.pdf?${params.toString()}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!response.ok) {
        throw new Error("Kunde inte skapa PDF.");
      }
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const disposition = response.headers.get("Content-Disposition") || "";
      const filename = disposition.match(/filename="([^"]+)"/)?.[1] || "besoksstatistik.pdf";
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (err) {
      setReportError(err?.message || "Kunde inte skapa PDF.");
    } finally {
      setReportExporting(false);
    }
  };

  useEffect(() => {
    setData(null);
  }, [eventId]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const chartData = useMemo(() => {
    if (!data?.series) return [];
    return data.series.map((row) => ({
      ...row,
      name:
        data.granularity === "hour"
          ? row.label
          : formatDayLabel(row.label)
    }));
  }, [data]);

  const locationRows = useMemo(() => {
    if (!data?.locations?.length) return [];
    const total = data.locations.reduce((sum, row) => sum + (Number(row.count) || 0), 0);
    return data.locations.map((row) => ({
      ...row,
      label: countryLabel(row.countryCode),
      percent: total > 0 ? Math.round((Number(row.count) / total) * 100) : 0
    }));
  }, [data]);

  const handleBarClick = (bar) => {
    if (!bar?.payload || data?.granularity !== "day") return;
    const day = bar.payload.label;
    if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
    setDrillDay(day);
    setPreset("custom");
    setFromDate(day);
    setToDate(day);
  };

  const title =
    data?.granularity === "hour" && data?.from
      ? `Unika besökare per timme – ${formatDayLong(data.from)}`
      : "Unika besökare över tid";

  const ticketOverviewKeys = ["paid", "free", "total", "revenue", "manualCount", "manual", "vat"];

  return (
    <>
      <div className="admin-tabbed-frame__bar">
        <nav className="admin-main-tabs" role="tablist" aria-label="Statistik">
          {[
            { id: "tickets", label: "Biljettval" },
            { id: "form", label: "Formulärsvar" },
            { id: "visitors", label: "Besökare" }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              className={`admin-main-tab ${statsTab === tab.id ? "is-active" : ""}`}
              aria-selected={statsTab === tab.id}
              onClick={() => setStatsTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>
      <div className="admin-tabbed-frame__body">

      {statsTab === "tickets" ? (
        <>
        {overview ? <EventOverviewStats {...overview} includeKeys={ticketOverviewKeys} /> : null}
        {data ? (
          <TicketSalesDonut ticketSales={data.ticketSales} checkIn={data.checkIn} />
        ) : loading ? (
          <div className="ticket-donut-section">
            <h2>Biljettstatistik</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              Laddar biljettfördelning…
            </p>
          </div>
        ) : error ? (
          <p className="field-hint field-hint-error">{error}</p>
        ) : null}
        </>
      ) : null}

      {statsTab === "form" ? (
        <FormChoiceStats
          bookings={bookings}
          formFields={formFields}
          apiBase={apiBase}
          token={token}
          eventId={eventId}
        />
      ) : null}

      {statsTab === "visitors" ? (
      <section className="event-analytics-visit">
      <div className="event-analytics-visit-head">
        <h2>Besöksstatistik på sidan</h2>
        <button
          type="button"
          className="button event-analytics-report"
          onClick={downloadVisitReport}
          disabled={!token || !eventId || reportExporting}
        >
          {reportExporting ? "Skapar PDF…" : "Generera rapport i PDF"}
        </button>
      </div>
      {reportError ? <p className="field-hint field-hint-error">{reportError}</p> : null}
      <p className="muted event-analytics-visit-note">
        Datumvalet styr diagrammet, sektionerna besökarna tittar på, besökarnas plats, partnerklick och
        klick på sociala medier i perioden. Enhet och källa påverkar diagram, plats, enhet och
        trafikkälla. Biljetter och formulärsvar ovan följer inte det här filtret.
      </p>
      <p className="muted" style={{ marginTop: 0 }}>
        Unika besökare räknas per webbläsare och dag. Uppdatering av sidan ökar sidvisningar men inte
        antalet unika besökare. Klicka på en dag i diagrammet för att se fördelning per timme. Historik
        samlas in från och med att denna funktion är aktiv. Plats på kartan baseras på ungefärlig
        IP-geolokalisering.
      </p>

      <div className="stats-overview stats-overview--tab">
        <div className="stats-overview-grid">
          <div className="stats-overview-card stats-overview-card--teal">
            <span>Totalt besök på eventsidan</span>
            <strong>{Number(overview?.pageViews ?? data?.lifetimeViews ?? 0).toLocaleString("sv-SE")}</strong>
          </div>
          <div className="stats-overview-card stats-overview-card--slate">
            <span>Totalt unika sedan start</span>
            <strong>
              {data ? (data.lifetimeUniqueVisitors?.toLocaleString("sv-SE") ?? "0") : "–"}
            </strong>
          </div>
        </div>
      </div>

      <div className="event-analytics-presets">
        {[
          { id: "7d", label: "7 dagar" },
          { id: "30d", label: "30 dagar" },
          { id: "90d", label: "90 dagar" },
          { id: "custom", label: "Anpassat" }
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            className={`event-analytics-preset${preset === item.id && !drillDay ? " is-active" : ""}`}
            onClick={() => applyPreset(item.id)}
          >
            {item.label}
          </button>
        ))}
        {drillDay ? (
          <button
            type="button"
            className="event-analytics-preset event-analytics-preset--back"
            onClick={() => {
              setDrillDay(null);
              applyPreset("30d");
            }}
          >
            ← Tillbaka till översikt
          </button>
        ) : null}
      </div>

      {preset === "custom" && !drillDay ? (
        <div className="event-analytics-dates">
          <label className="field">
            <span className="field-label">Från</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setPreset("custom");
                setFromDate(e.target.value);
              }}
            />
          </label>
          <label className="field">
            <span className="field-label">Till</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => {
                setPreset("custom");
                setToDate(e.target.value);
              }}
            />
          </label>
          <button type="button" className="button button-outline button-small" onClick={loadAnalytics}>
            Uppdatera
          </button>
        </div>
      ) : null}

      <div className="event-analytics-filters">
        <span className="event-analytics-filter-label">Enhet</span>
        <div className="event-analytics-chips">
          {[
            { id: "all", label: "Alla" },
            { id: "mobile", label: "Mobil" },
            { id: "desktop", label: "Dator" },
            { id: "tablet", label: "Surfplatta" }
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={`event-analytics-chip${deviceFilter === chip.id ? " is-active" : ""}`}
              onClick={() => setDeviceFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <span className="event-analytics-filter-label">Källor</span>
        <div className="event-analytics-chips">
          {[
            { id: "all", label: "Alla" },
            { id: "direct", label: "Direkt" },
            { id: "search", label: "Sökmotor" },
            { id: "social", label: "Socialt" },
            { id: "external", label: "Extern" }
          ].map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={`event-analytics-chip${referrerFilter === chip.id ? " is-active" : ""}`}
              onClick={() => setReferrerFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      </div>

      {loading ? <p className="muted">Laddar statistik…</p> : null}
      {error ? <p className="field-hint field-hint-error">{error}</p> : null}

      {!loading && data ? (
        <>
          <div className="stats-overview-grid event-analytics-summary">
            <div className="stats-overview-card stats-overview-card--blue">
              <span>Unika besökare i perioden</span>
              <strong>{data.totalUniqueVisitors?.toLocaleString("sv-SE") ?? 0}</strong>
            </div>
            <div className="stats-overview-card stats-overview-card--teal">
              <span>Sidvisningar i perioden</span>
              <strong>{data.totalViews?.toLocaleString("sv-SE") ?? 0}</strong>
            </div>
            {data.peak?.count > 0 ? (
              <div className="stats-overview-card stats-overview-card--gold event-analytics-summary-peak">
                <span>Mest trafik</span>
                <strong>
                  {data.granularity === "hour"
                    ? `${data.peak.label} (${data.peak.count} unika`
                    : `${formatDayLong(data.peak.label)} (${data.peak.count} unika`}
                  {data.peak.viewCount != null ? `, ${data.peak.viewCount} visningar)` : ")"}
                </strong>
              </div>
            ) : null}
          </div>

          {chartData.length > 0 ? (
            <div className="event-analytics-chart-wrap">
              <h3 className="admin-subsection-title">{title}</h3>
              <ResponsiveContainer width="100%" height={300} minWidth={0} initialDimension={{ width: 640, height: 300 }}>
                <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={36} />
                  <Tooltip
                    formatter={(value, name, item) => {
                      if (name === "Unika besökare") {
                        const views = item?.payload?.count;
                        return views != null
                          ? [`${value} unika (${views} visningar)`, "Unika besökare"]
                          : [value, "Unika besökare"];
                      }
                      return [value, name];
                    }}
                    labelFormatter={(label, payload) => {
                      if (data.granularity === "day" && payload?.[0]?.payload?.label) {
                        return formatDayLong(payload[0].payload.label);
                      }
                      return label;
                    }}
                  />
                  <Bar
                    dataKey="uniqueCount"
                    fill="var(--accent)"
                    radius={[4, 4, 0, 0]}
                    name="Unika besökare"
                    cursor={data.granularity === "day" ? "pointer" : "default"}
                    onClick={handleBarClick}
                  />
                </BarChart>
              </ResponsiveContainer>
              {data.granularity === "day" ? (
                <p className="muted event-analytics-hint">Tips: klicka på en stapel för att zooma in på timmar.</p>
              ) : null}
            </div>
          ) : (
            <p className="muted">Inga besökare i valt filter ännu.</p>
          )}

          <SectionAttentionDonut rows={data.sectionAttention} />

          <div className="event-analytics-breakdown">
            <div className="event-analytics-breakdown-col event-analytics-breakdown-col--wide">
              <h3 className="admin-subsection-title">Besökares plats (unika)</h3>
              {locationRows.length > 0 ? (
                <>
                  <EventAnalyticsMap locations={locationRows} />
                  <ul className="event-analytics-breakdown-list event-analytics-location-list">
                    {locationRows.map((row) => (
                      <li key={row.countryCode}>
                        <span>{row.label}</span>
                        <span>
                          {row.count} ({row.percent}%)
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="muted">Ingen platsdata för valt filter ännu.</p>
              )}
            </div>
            <div className="event-analytics-breakdown-col">
              <h3 className="admin-subsection-title">Enhet (unika)</h3>
              {data.devices?.length ? (
                <ul className="event-analytics-breakdown-list">
                  {data.devices.map((row) => (
                    <li key={row.type}>
                      <span>{DEVICE_LABELS[row.type] || row.type}</span>
                      <span>
                        {row.count} ({row.percent}%)
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Ingen data.</p>
              )}
            </div>
            <div className="event-analytics-breakdown-col">
              <h3 className="admin-subsection-title">Trafikkälla (unika)</h3>
              {data.referrers?.length ? (
                <ul className="event-analytics-breakdown-list">
                  {data.referrers.map((row) => (
                    <li key={row.type}>
                      <span>{REFERRER_LABELS[row.type] || row.type}</span>
                      <span>
                        {row.count} ({row.percent}%)
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Ingen data.</p>
              )}
            </div>
          </div>

          <section className="event-analytics-partners">
            <h3 className="admin-subsection-title">Partnerklick</h3>
            <p className="muted event-analytics-partners-note">
              Antal klick på partnerloggor som har en länk. Klick i perioden följer datumfiltret ovan.
            </p>
            {data.partnerClicks?.length ? (
              <ul className="event-analytics-partner-list">
                {data.partnerClicks.map((partner) => (
                  <li key={partner.id} className="event-analytics-partner-card">
                    <div className="event-analytics-partner-head">
                      <strong>{partner.name.trim() || "Partner"}</strong>
                      <span className="event-analytics-partner-url">{partner.url}</span>
                    </div>
                    <div className="event-analytics-partner-metrics">
                      <div>
                        <span>I perioden</span>
                        <strong>{(partner.periodClicks || 0).toLocaleString("sv-SE")}</strong>
                      </div>
                      <div>
                        <span>Totalt</span>
                        <strong>{(partner.totalClicks || 0).toLocaleString("sv-SE")}</strong>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Inga partner med länk på sidan.</p>
            )}
          </section>

          <section className="event-analytics-partners">
            <h3 className="admin-subsection-title">Sociala medier</h3>
            <p className="muted event-analytics-partners-note">
              Antal klick på ikonerna för sociala medier som har en länk. Klick i perioden följer datumfiltret ovan.
            </p>
            {data.socialClicks?.length ? (
              <ul className="event-analytics-partner-list">
                {data.socialClicks.map((item) => (
                  <li key={item.platform} className="event-analytics-partner-card">
                    <div className="event-analytics-partner-head">
                      <strong>{SOCIAL_CLICK_LABELS[item.platform] || item.platform}</strong>
                      <span className="event-analytics-partner-url">{item.url}</span>
                    </div>
                    <div className="event-analytics-partner-metrics">
                      <div>
                        <span>I perioden</span>
                        <strong>{(item.periodClicks || 0).toLocaleString("sv-SE")}</strong>
                      </div>
                      <div>
                        <span>Totalt</span>
                        <strong>{(item.totalClicks || 0).toLocaleString("sv-SE")}</strong>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Inga sociala medier med länk på sidan.</p>
            )}
          </section>
        </>
      ) : null}
      </section>
      ) : null}
      </div>
    </>
  );
}
