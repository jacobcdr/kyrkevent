import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Html5Qrcode } from "html5-qrcode";
import QRCode from "qrcode";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  PieChart,
  Pie,
  Cell
} from "recharts";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./App.css";
import { EventGallery } from "./EventGallery";
import { EventAnalytics, EventOverviewStats } from "./EventAnalytics";
import { EventAnalyticsMap } from "./EventAnalyticsMap";
import { EventActivityLog } from "./EventActivityLog";
import { getOrCreateVisitorId } from "./visitorId";
import { HOME, SITE_ORIGIN, findSitePage, setCanonical, setMetaDescription, setMetaRobots } from "../siteSeo.js";
import { AboutKyrkeventPage, LandingDetails, LandingHero, LandingPricing, SiteFooter } from "./SitePages.jsx";
import {
  buildServiceFeeTierLines,
  calcServiceFeeAmount,
  fetchServiceFeeTiers,
  serviceFeeTiersFromFormRows,
  serviceFeeTiersToFormRows,
  setServiceFeeTiers
} from "./serviceFee";

const API_BASE = import.meta.env.VITE_API_URL || "";
const API_BASE_NORMALIZED = API_BASE.replace(/\/+$/, "");
const MAX_GALLERY_IMAGES_PER_EVENT = 10;
const HERO_IMAGE_MIN_HEIGHT_RATIO = 0.35;
const HERO_IMAGE_PORTRAIT_ERROR =
  "Eventbilden får inte vara högre än den är bred. Välj en liggande eller kvadratisk bild (t.ex. 1200×600 eller 1000×1000).";
const HERO_IMAGE_TOO_WIDE_ERROR =
  "Eventbilden är för låg i förhållande till bredden. Höjden måste vara minst 35 % av bredden (t.ex. minst 420 px på en 1200 px bred bild).";

function stockholmDateInputValue(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

/** Räkenskapsår som börjar 1 november, samma regel som i SIE-exporten. */
function sieFiscalPeriodLabel(isoDate) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || ""));
  if (!match) return "";
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const startYear = month > 11 || (month === 11 && day >= 1) ? year : year - 1;
  return `${startYear}-11-01 – ${startYear + 1}-10-31`;
}

function getHeroImageDimensionError({ width, height }) {
  if (height > width) {
    return HERO_IMAGE_PORTRAIT_ERROR;
  }
  if (height < width * HERO_IMAGE_MIN_HEIGHT_RATIO) {
    return HERO_IMAGE_TOO_WIDE_ERROR;
  }
  return null;
}

function measureElementLineCount(el, fallbackLineHeightRatio = 1.12) {
  const style = window.getComputedStyle(el);
  let lineHeight = parseFloat(style.lineHeight);
  if (!Number.isFinite(lineHeight)) {
    lineHeight = parseFloat(style.fontSize) * fallbackLineHeightRatio;
  }
  return Math.max(1, Math.round(el.getBoundingClientRect().height / lineHeight));
}

function syncHeroBannerTitleSize(el) {
  if (!el) return;
  el.classList.remove("hero-banner-title--compact", "hero-banner-title--compact-extra");
  void el.offsetHeight;
  let lines = measureElementLineCount(el, 1.12);
  if (lines >= 3) {
    el.classList.add("hero-banner-title--compact");
    void el.offsetHeight;
    lines = measureElementLineCount(el, 1.14);
    if (lines >= 3) {
      el.classList.add("hero-banner-title--compact-extra");
    }
  }
}

function syncHeroScrollHintPosition(contentEl, anchorEl, hintEl) {
  if (!contentEl || !hintEl || hintEl.classList.contains("is-hidden")) {
    return;
  }
  if (!anchorEl) {
    hintEl.style.visibility = "hidden";
    return;
  }
  hintEl.style.visibility = "visible";
  const contentRect = contentEl.getBoundingClientRect();
  const anchorRect = anchorEl.getBoundingClientRect();
  hintEl.style.top = `${anchorRect.bottom - contentRect.top + 2}px`;
  hintEl.style.left = `${anchorRect.left - contentRect.left + anchorRect.width / 2}px`;
}

function readImageFileDimensions(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Kunde inte läsa bilden."));
    };
    img.src = url;
  });
}

const HERO_VIDEO_MAX_BYTES = 40 * 1024 * 1024;

function parseHeroBackgroundKind(value) {
  return String(value || "").toLowerCase() === "video" ? "video" : "image";
}

function parseHeroCtaWidth(value) {
  const normalized = String(value || "").toLowerCase();
  return normalized === "small" || normalized === "large" ? normalized : "medium";
}

function sanitizeHeroEventTime(value) {
  const match = String(value ?? "")
    .trim()
    .match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  return match ? `${match[1]}:${match[2]}` : "";
}

function heroOverlayFromData(data) {
  return {
    showEventName: data?.showEventName !== false,
    showCtaButton: data?.showCtaButton !== false,
    showDatePlace: data?.showDatePlace !== false,
    ctaButtonWidth: parseHeroCtaWidth(data?.ctaButtonWidth),
    showEventTime: data?.showEventTime === true,
    eventTime: sanitizeHeroEventTime(data?.eventTime)
  };
}

function buildHeroOverlayMeta(dateLabel, placeLabel, overlay) {
  const time = overlay?.showEventTime ? sanitizeHeroEventTime(overlay.eventTime) : "";
  return [dateLabel, time, placeLabel].filter(Boolean).join(" • ");
}

function resolveHeroBackground({ imageUrl, videoUrl, backgroundKind } = {}) {
  const kind = parseHeroBackgroundKind(backgroundKind);
  const video = String(videoUrl || "").trim();
  const image = String(imageUrl || "").trim();
  if (kind === "video" && video) return { type: "video", url: video };
  if (image) return { type: "image", url: image };
  if (video) return { type: "video", url: video };
  return { type: null, url: "" };
}

function readVideoFileDimensions(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      const width = video.videoWidth;
      const height = video.videoHeight;
      URL.revokeObjectURL(url);
      if (!width || !height) {
        reject(new Error("Kunde inte läsa videons mått."));
        return;
      }
      resolve({ width, height });
    };
    video.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Kunde inte läsa videon."));
    };
    video.src = url;
  });
}

function getOrCreateAdminDeviceToken() {
  const key = "adminDeviceToken";
  try {
    const existing = String(localStorage.getItem(key) || "").trim().toLowerCase();
    if (/^[a-f0-9]{64}$/.test(existing)) {
      return existing;
    }
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const token = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(key, token);
    return token;
  } catch {
    return "";
  }
}

function persistAdminDeviceToken(token) {
  const normalized = String(token || "").trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalized)) {
    return;
  }
  try {
    localStorage.setItem("adminDeviceToken", normalized);
  } catch {
    // ignore storage errors
  }
}

const PASSWORD_STRENGTH_HINT =
  "Minst 8 tecken, minst en siffra samt både stora och små bokstäver.";
const PASSWORD_STRENGTH_ERROR =
  "Lösenordet måste vara minst 8 tecken och innehålla minst en siffra samt både stora och små bokstäver.";

function getPasswordStrengthError(password) {
  const value = String(password || "");
  if (
    value.length < 8 ||
    !/\d/.test(value) ||
    !/\p{Ll}/u.test(value) ||
    !/\p{Lu}/u.test(value)
  ) {
    return PASSWORD_STRENGTH_ERROR;
  }
  return "";
}

function formatStorageBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function roundCartMoney(value) {
  const amount = typeof value === "number" && Number.isFinite(value) ? value : 0;
  return Math.round(amount * 100) / 100;
}

/** 0 kr stannar på 0. Bara ett belopp över 0 får ett öresgolv så att Mollie kan ta betalt. */
function discountedTicketAmount(priceAmount, percentOff) {
  const price = Number(priceAmount);
  const percent = Number(percentOff) || 0;
  if (!Number.isFinite(price) || price <= 0 || percent >= 100) return 0;
  const raw = roundCartMoney(price * (1 - percent / 100));
  if (raw <= 0) return 0;
  return Math.max(0.01, raw);
}

function ticketPriceCapToastMessage(maxAmount) {
  const max = Number(maxAmount);
  if (!Number.isFinite(max)) {
    return "Biljettpriset överskrider det angivna pristaket.";
  }
  return `Biljettpriset får högst vara ${max.toLocaleString("sv-SE")} kr enligt angivet pristak.`;
}

function formatUptime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d} d ${h} h`;
  if (h > 0) return `${h} h ${m} min`;
  return `${m} min`;
}

function localDateYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function visitorRangeForDays(days) {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - (days - 1));
  return { from: localDateYmd(from), to: localDateYmd(to) };
}

function formatVisitorDay(ymd) {
  const match = String(ymd || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return ymd || "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
}

function formatVisitorChartName(label, granularity) {
  if (granularity === "hour") {
    const match = String(label || "").match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2})$/);
    if (!match) return label || "";
    return `${match[4]}:00`;
  }
  return formatVisitorDay(label);
}

function formatVisitorTwoDayHour(label) {
  const match = String(label || "").match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2})$/);
  if (!match) return label || "";
  return `${Number(match[3])}/${Number(match[2])} ${match[4]}`;
}

function formatVisitorChartTooltip(label, granularity) {
  if (granularity === "hour") {
    const match = String(label || "").match(/^(\d{4})-(\d{2})-(\d{2}) (\d{2})$/);
    if (!match) return label || "";
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const day = date.toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
    return `${day}, ${match[4]}:00`;
  }
  return formatVisitorDay(label);
}

function visitorRangeDayCountClient(range) {
  const from = String(range?.from || "");
  const to = String(range?.to || "");
  const start = from.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const end = to.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!start || !end) return 0;
  const fromUtc = Date.UTC(Number(start[1]), Number(start[2]) - 1, Number(start[3]));
  const toUtc = Date.UTC(Number(end[1]), Number(end[2]) - 1, Number(end[3]));
  return Math.round((toUtc - fromUtc) / 86400000) + 1;
}

const HOME_DEVICE_LABELS = {
  mobile: "Mobil",
  desktop: "Dator",
  tablet: "Surfplatta",
  bot: "Bot",
  unknown: "Okänd"
};

const HOME_REFERRER_LABELS = {
  direct: "Direkt",
  search: "Sökmotor",
  social: "Sociala medier",
  external: "Extern webbplats",
  unknown: "Okänd"
};

const homeCountryNames =
  typeof Intl !== "undefined" && Intl.DisplayNames ? new Intl.DisplayNames(["sv"], { type: "region" }) : null;

function homeCountryLabel(code) {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized || normalized === "XX") return "Okänd plats";
  try {
    return homeCountryNames?.of(normalized) || normalized;
  } catch {
    return normalized;
  }
}

const VISITOR_EVENT_PAGE_SIZE = 8;
const TEST_EMAIL_OPTIONS = [
  { id: "booking_receipt", label: "Bokningsbekräftelse och kvitto" },
  { id: "booking_free", label: "Bokningsbekräftelse (gratis anmälan)" },
  { id: "subscription_bas", label: "Kvitto för Bas-eventkrediter" },
  { id: "subscription_premium", label: "Kvitto för Premium-abonnemang" },
  { id: "verify_account", label: "Aktivera konto" },
  { id: "password_reset", label: "Återställ lösenord" },
  { id: "login_code", label: "Inloggningskod" },
  { id: "demo_request", label: "Önskemål om live-demo" },
  { id: "payout_request", label: "Begäran om utbetalning" },
  { id: "payout_paid", label: "Bekräftelse – utbetalning på väg" },
  { id: "payout_final", label: "Bekräftelse – slututbetalning" },
  { id: "payout_partial", label: "Delutbetalning registrerad" },
  { id: "unread_message", label: "Nytt meddelande" },
  { id: "check_in", label: "Incheckningslänk" }
];

const HOME_VISITOR_PRESETS = [
  { id: "1d", label: "Idag", days: 1 },
  { id: "2d", label: "2 dagar", days: 2 },
  { id: "7d", label: "Senaste 7 dagarna", days: 7 },
  { id: "30d", label: "Senaste 30 dagarna", days: 30 },
  { id: "90d", label: "Senaste 90 dagarna", days: 90 }
];

function AdminBackupPanel({ title, status }) {
  const level = status?.level;
  const pill =
    level === "ok" ? "ok" : level === "warning" ? "warn" : "bad";
  const pillLabel = level === "ok" ? "Körd" : level === "warning" ? "Försenad" : "Saknas";
  const note =
    level === "ok"
      ? "En fil har uppdaterats det senaste dygnet."
      : level === "warning"
        ? "Ingen fil de senaste 26 timmarna."
        : "Ingen fil de senaste 48 timmarna.";
  return (
    <div className="admin-status-backup-block">
      <h4 className="admin-subsection-title">{title}</h4>
      <p className="muted">Prefix {status?.prefix || "—"}</p>
      {level === "error" ? (
        <p className="admin-error">{status?.error || "Kunde inte hämta backupstatus från R2."}</p>
      ) : (
        <>
          <div className="admin-system-status-grid">
            <div className="admin-system-stat-card">
              <span className="admin-system-stat-label">Status</span>
              <span className={`admin-system-pill admin-system-pill--${pill}`}>{pillLabel}</span>
              <span className="muted">{note}</span>
            </div>
            <div className="admin-system-stat-card">
              <span className="admin-system-stat-label">Senaste fil</span>
              <strong>{formatStatusTimestamp(status?.latest?.lastModified)}</strong>
              <span className="muted admin-status-backup-name">{status?.latest?.name || "Ingen fil"}</span>
            </div>
            <div className="admin-system-stat-card">
              <span className="admin-system-stat-label">Storlek</span>
              <strong>{formatStorageBytes(status?.totalBytes || 0)}</strong>
              <span className="muted">{status?.count ?? 0} filer totalt</span>
            </div>
            <div className="admin-system-stat-card">
              <span className="admin-system-stat-label">Senaste 7 dagarna</span>
              <strong>{status?.last7Days ?? 0}</strong>
              <span className="muted">filer som ändrats</span>
            </div>
          </div>
          {Array.isArray(status?.recent) && status.recent.length > 0 ? (
            <>
              <p className="muted">
                {status.count > status.recent.length
                  ? `Visar de ${status.recent.length} senaste av ${status.count} filer.`
                  : `${status.recent.length} filer.`}
              </p>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fil</th>
                      <th>Senast ändrad</th>
                      <th>Storlek</th>
                    </tr>
                  </thead>
                  <tbody>
                    {status.recent.map((file) => (
                      <tr key={`${file.name}-${file.lastModified}`}>
                        <td className="admin-status-backup-name">{file.name}</td>
                        <td>{formatStatusTimestamp(file.lastModified)}</td>
                        <td>{formatStorageBytes(file.size)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

function formatStatusTimestamp(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("sv-SE", {
    dateStyle: "short",
    timeStyle: "short"
  });
}

function formatAdminEventDateLabel(startDate, endDate) {
  const formatShort = (dateStr) => {
    if (!dateStr) return null;
    const d = new Date(`${String(dateStr).slice(0, 10)}T12:00:00`);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" });
  };
  const startLabel = formatShort(startDate);
  const endLabel = formatShort(endDate);
  if (startLabel && endLabel && String(startDate).slice(0, 10) !== String(endDate).slice(0, 10)) {
    return `${startLabel} – ${endLabel}`;
  }
  return startLabel || endLabel || "–";
}

function formatAdminEventUpdatedAt(iso) {
  if (!iso) return "–";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return d.toLocaleString("sv-SE", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function adminEventLinksSortKey(row, key) {
  if (key === "eventName") return String(row.eventName || "");
  if (key === "eventDate") {
    const d = row.eventStartDate || row.eventEndDate || "";
    return d ? String(d).slice(0, 10) : "";
  }
  if (key === "updatedAt") return row.updatedAt || "";
  return String(row.customer || "");
}

function compareAdminEventLinks(a, b, key, dir) {
  const va = adminEventLinksSortKey(a, key);
  const vb = adminEventLinksSortKey(b, key);
  const asc = dir === "asc";
  if (key === "eventDate" || key === "updatedAt") {
    const emptyA = !va;
    const emptyB = !vb;
    if (emptyA && emptyB) return 0;
    if (emptyA) return 1;
    if (emptyB) return -1;
    const ta = key === "eventDate" ? new Date(`${va}T12:00:00`).getTime() : new Date(va).getTime();
    const tb = key === "eventDate" ? new Date(`${vb}T12:00:00`).getTime() : new Date(vb).getTime();
    const cmp = ta - tb;
    return asc ? cmp : -cmp;
  }
  const cmp = String(va).localeCompare(String(vb), "sv", { sensitivity: "base" });
  return asc ? cmp : -cmp;
}

const FAQ_COLLAPSE_LINES = 20;

function FaqCollapsible({ html, enabled }) {
  const content = String(html || "").trim();
  const wrapRef = useRef(null);
  const contentRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);

  const toggleExpanded = () => {
    if (expanded) {
      const section = wrapRef.current?.closest(".section") || wrapRef.current;
      setExpanded(false);
      requestAnimationFrame(() => {
        section?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      return;
    }
    setExpanded(true);
  };

  useLayoutEffect(() => {
    setExpanded(false);
  }, [content]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || !content || !enabled) {
      setHasOverflow(false);
      return undefined;
    }
    const measure = () => {
      if (expanded) return;
      const style = getComputedStyle(el);
      let lineHeight = parseFloat(style.lineHeight);
      if (Number.isNaN(lineHeight)) {
        lineHeight = parseFloat(style.fontSize) * 1.6;
      }
      setHasOverflow(el.scrollHeight > lineHeight * FAQ_COLLAPSE_LINES + 2);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [content, enabled, expanded]);

  if (!content) return null;

  if (!enabled) {
    return <div className="hero-body faq-body" dangerouslySetInnerHTML={{ __html: content }} />;
  }

  const showClamp = hasOverflow && !expanded;

  return (
    <div
      ref={wrapRef}
      className={`faq-collapse-wrap${showClamp ? " is-clamped" : ""}${expanded ? " is-expanded" : ""}`}
    >
      <div
        ref={contentRef}
        className={`hero-body faq-body faq-collapse-body${showClamp ? " is-clamped" : ""}`}
        dangerouslySetInnerHTML={{ __html: content }}
      />
      {hasOverflow ? (
        <div className="faq-collapse-footer">
          {showClamp ? <div className="faq-collapse-fade" aria-hidden="true" /> : null}
          <button
            type="button"
            className="faq-collapse-toggle"
            onClick={toggleExpanded}
            aria-expanded={expanded}
          >
            <span>{expanded ? "Visa mindre" : "Visa mer"}</span>
            <svg
              className={`faq-collapse-chevron${expanded ? " is-up" : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.25"
              aria-hidden="true"
            >
              <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function SpeakerBio({ bio }) {
  const text = String(bio || "").trim();
  const contentRef = useRef(null);
  const [expanded, setExpanded] = useState(false);
  const [hasOverflow, setHasOverflow] = useState(false);

  useLayoutEffect(() => {
    setExpanded(false);
  }, [text]);

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || !text) {
      setHasOverflow(false);
      return undefined;
    }
    const measure = () => {
      if (expanded) return;
      const hadClamp = el.classList.contains("speaker-bio--clamped");
      if (hadClamp) el.classList.remove("speaker-bio--clamped");
      const fullHeight = el.scrollHeight;
      const style = getComputedStyle(el);
      let lineHeight = parseFloat(style.lineHeight);
      if (Number.isNaN(lineHeight)) {
        lineHeight = parseFloat(style.fontSize) * 1.5;
      }
      const needsClamp = fullHeight > lineHeight * 10 + 2;
      if (hadClamp && needsClamp) el.classList.add("speaker-bio--clamped");
      setHasOverflow(needsClamp);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [text, expanded]);

  if (!text) return null;

  const showClamp = hasOverflow && !expanded;

  return (
    <div className={`speaker-bio-wrap${showClamp ? " is-clamped" : ""}${expanded ? " is-expanded" : ""}`}>
      <div ref={contentRef} className={`speaker-bio${showClamp ? " speaker-bio--clamped" : ""}`}>
        {text}
      </div>
      {hasOverflow ? (
        <>
          {showClamp ? <div className="speaker-bio-fade" aria-hidden="true" /> : null}
          <button
            type="button"
            className="speaker-bio-toggle"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
          >
            {expanded ? "Visa mindre" : "Visa mer"}
          </button>
        </>
      ) : null}
    </div>
  );
}

function stripHtmlText(html) {
  const div = document.createElement("div");
  div.innerHTML = String(html || "");
  return div.textContent || div.innerText || "";
}

function insertPlainClipboardText(event, { singleLine = false } = {}) {
  if (!event.clipboardData) {
    return;
  }
  event.preventDefault();
  let text = event.clipboardData.getData("text/plain") ?? "";
  if (singleLine) {
    text = text.replace(/[\r\n]+/g, " ");
  }
  const inserted = document.execCommand("insertText", false, text);
  if (inserted) {
    return;
  }
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return;
  }
  const range = selection.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

function normalizeProgramHtml(html) {
  const trimmed = String(html || "").trim();
  if (!stripHtmlText(trimmed).trim()) {
    return "";
  }
  return trimmed;
}

const PROGRAM_DIVIDER_MARKER = "__evento_divider__";

function isProgramDivider(item) {
  return String(item?.time_text || "").trim() === PROGRAM_DIVIDER_MARKER;
}

const SOCIAL_PLATFORMS = [
  { key: "instagram", label: "Instagram" },
  { key: "facebook", label: "Facebook" },
  { key: "linkedin", label: "LinkedIn" }
];

const SOCIAL_BRAND_COLORS = {
  instagram: "#E4405F",
  facebook: "#1877F2",
  linkedin: "#0A66C2"
};

const SOCIAL_BRAND_BACKGROUNDS = {
  instagram:
    "radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)",
  facebook: "#1877F2",
  linkedin: "#0A66C2"
};

const SOCIAL_GLYPH_PATHS = {
  instagram:
    "M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z",
  facebook:
    "M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z",
  linkedin:
    "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.225 0z"
};

function normalizeSocialHref(url) {
  const trimmed = String(url || "").trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function SocialGlyph({ platform }) {
  const path = SOCIAL_GLYPH_PATHS[platform];
  if (!path) return null;
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={path} fill="currentColor" />
    </svg>
  );
}

function SocialLinks({ items, iconStyle, iconShape, caption, onPlatformClick }) {
  const links = (items || []).filter((item) => item && item.url && item.url.trim());
  if (links.length === 0) {
    return null;
  }
  const style = ["color", "mono", "grayscale"].includes(iconStyle) ? iconStyle : "color";
  const shape = ["circle", "rounded", "square", "plain"].includes(iconShape) ? iconShape : "rounded";
  const hasBackground = shape !== "plain";
  const captionText = typeof caption === "string" ? caption.trim() : "";
  return (
    <div className="social-links-wrap">
      <div className={`social-links social-links--${shape} social-links--${style}`}>
        {links.map((item) => {
          const inlineStyle = {};
          if (style === "color") {
            if (hasBackground) {
              inlineStyle.background = SOCIAL_BRAND_BACKGROUNDS[item.platform];
              inlineStyle.color = "#ffffff";
            } else {
              inlineStyle.color = SOCIAL_BRAND_COLORS[item.platform];
            }
          }
          return (
            <a
              key={item.platform}
              className={`social-link social-link--${item.platform}`}
              href={normalizeSocialHref(item.url)}
              target="_blank"
              rel="noreferrer"
              style={inlineStyle}
              aria-label={item.label}
              onClick={() => {
                if (typeof onPlatformClick === "function") onPlatformClick(item.platform);
              }}
            >
              <SocialGlyph platform={item.platform} />
              <span className="sr-only">{item.label}</span>
            </a>
          );
        })}
      </div>
      {captionText ? <p className="social-caption">{captionText}</p> : null}
    </div>
  );
}

function mergeSectionOrder(order, defaults) {
  if (!Array.isArray(order)) {
    return [...defaults];
  }
  const valid = new Set(defaults);
  const result = order.filter((key) => valid.has(key));
  // Lägg till nycklar som saknas på sin standardposition (t.ex. efter
  // den föregående standardsektionen) istället för sist.
  defaults.forEach((key, defIndex) => {
    if (result.includes(key)) {
      return;
    }
    const preceding = defaults
      .slice(0, defIndex)
      .filter((prevKey) => result.includes(prevKey));
    const insertAt =
      preceding.length > 0 ? result.indexOf(preceding[preceding.length - 1]) + 1 : 0;
    result.splice(insertAt, 0, key);
  });
  return result;
}

const parseFormButtonWidth = (value) => {
  const normalized = String(value || "wide").toLowerCase();
  return normalized === "medium" || normalized === "small" ? normalized : "wide";
};

function contactWebsiteHref(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

const CONTACT_FIELDS = [
  { key: "organization", label: "Organisation" },
  { key: "street", label: "Gatuadress" },
  { key: "postalCode", label: "Postnummer" },
  { key: "city", label: "Ort" },
  { key: "phone", label: "Tel.nummer" },
  { key: "email", label: "E-post" },
  { key: "website", label: "Hemsida" }
];

const emptyContact = () => ({
  organization: "",
  street: "",
  postalCode: "",
  city: "",
  phone: "",
  email: "",
  website: "",
  note: ""
});

function contactFromSections(sections) {
  return {
    organization: sections?.contactOrganization ?? "",
    street: sections?.contactStreet ?? "",
    postalCode: sections?.contactPostalCode ?? "",
    city: sections?.contactCity ?? "",
    phone: sections?.contactPhone ?? "",
    email: sections?.contactEmail ?? "",
    website: sections?.contactWebsite ?? "",
    note: sections?.contactNote ?? ""
  };
}

function contactHasDetails(contact) {
  return (
    CONTACT_FIELDS.some((field) => String(contact?.[field.key] || "").trim()) ||
    Boolean(String(contact?.note || "").trim())
  );
}

function formatContactPostalCode(value) {
  const digits = String(value || "").replace(/\D/g, "").slice(0, 5);
  if (digits.length <= 3) return digits;
  return `${digits.slice(0, 3)} ${digits.slice(3)}`;
}

function ContactDetails({ contact }) {
  const postalCode = String(contact?.postalCode || "").replace(/\D/g, "").slice(0, 5);
  const city = String(contact?.city || "").trim();
  const locality = [formatContactPostalCode(postalCode), city].filter(Boolean).join(" ");
  const rows = CONTACT_FIELDS.filter((field) => field.key !== "postalCode" && field.key !== "city")
    .map((field) => ({
      ...field,
      value: String(contact?.[field.key] || "").trim()
    }))
    .filter((row) => row.value);
  const streetIndex = rows.findIndex((row) => row.key === "street");
  if (locality) {
    rows.splice(streetIndex >= 0 ? streetIndex + 1 : 0, 0, {
      key: "locality",
      label: postalCode && city ? "Postnummer och ort" : postalCode ? "Postnummer" : "Ort",
      value: locality
    });
  }
  const note = String(contact?.note || "").trim();
  if (rows.length === 0 && !note) return null;
  return (
    <div className="contact-card">
      {rows.length > 0 ? (
        <dl className="contact-fields">
          {rows.map((row) => {
            let content = row.value;
            if (row.key === "email" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.value)) {
              content = <a href={`mailto:${row.value}`}>{row.value}</a>;
            } else if (row.key === "phone") {
              const tel = row.value.replace(/[^\d+]/g, "");
              content = tel ? <a href={`tel:${tel}`}>{row.value}</a> : row.value;
            } else if (row.key === "website") {
              const href = contactWebsiteHref(row.value);
              content = href ? (
                <a href={href} target="_blank" rel="noreferrer">
                  {row.value}
                </a>
              ) : (
                row.value
              );
            }
            return (
              <div className="contact-row" key={row.key}>
                <dt>{row.label}</dt>
                <dd>{content}</dd>
              </div>
            );
          })}
        </dl>
      ) : null}
      {note ? <p className="contact-note">{note}</p> : null}
    </div>
  );
}

function PlaceCard({ address, description }) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const [mapCoords, setMapCoords] = useState(null);
  const [mapError, setMapError] = useState("");
  const trimmedAddress = String(address || "").trim();
  const trimmedDescription = String(description || "").trim();

  useEffect(() => {
    if (!trimmedAddress) {
      setMapCoords(null);
      setMapError("");
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(trimmedAddress)}`,
        {
          signal: controller.signal,
          headers: { Accept: "application/json", "User-Agent": "EventoBokning/1.0 (https://kyrkevent.se)" }
        }
      )
        .then((response) => {
          if (!response.ok) throw new Error("Geocode failed");
          return response.json();
        })
        .then((data) => {
          const result = data[0];
          if (!result) throw new Error("No results");
          setMapCoords({ lat: Number(result.lat), lon: Number(result.lon) });
          setMapError("");
        })
        .catch((error) => {
          if (error.name === "AbortError") return;
          setMapCoords(null);
          setMapError("Kartan kunde inte laddas.");
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedAddress]);

  useEffect(() => {
    if (!mapCoords || !mapContainerRef.current) {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
      }
      return undefined;
    }

    if (!mapRef.current) {
      mapRef.current = L.map(mapContainerRef.current, {
        zoomControl: false,
        attributionControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        keyboard: false,
        tap: false,
        touchZoom: false
      });
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19
      }).addTo(mapRef.current);
      markerRef.current = L.circleMarker([mapCoords.lat, mapCoords.lon], {
        radius: 10,
        color: "#111827",
        weight: 2,
        fillColor: "#c95a1a",
        fillOpacity: 1
      }).addTo(mapRef.current);
    }

    mapRef.current.setView([mapCoords.lat, mapCoords.lon], 15);
    if (markerRef.current) {
      markerRef.current.setLatLng([mapCoords.lat, mapCoords.lon]);
    }
    requestAnimationFrame(() => {
      mapRef.current?.invalidateSize();
    });
    return undefined;
  }, [mapCoords]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        markerRef.current = null;
      }
    };
  }, []);

  return (
    <div className="place-card">
      {trimmedAddress && mapCoords ? (
        <div className="place-map" role="img" aria-label={`Karta: ${trimmedAddress}`}>
          <div className="place-map-inner" ref={mapContainerRef}></div>
        </div>
      ) : (
        <div className="place-map placeholder" aria-hidden="true"></div>
      )}
      <div className="place-address">
        {trimmedAddress ? <span>{trimmedAddress}</span> : <span className="muted">Adress kommer snart.</span>}
        {mapError ? <span className="muted"> {mapError}</span> : null}
      </div>
      {trimmedDescription ? <div className="place-desc">{trimmedDescription}</div> : null}
    </div>
  );
}

function HeroBannerMiniPreview({
  imageUrl,
  videoUrl,
  mediaType,
  eventName,
  ctaLabel,
  dateLabel,
  placeLabel,
  showEventName,
  showCtaButton,
  showDatePlace,
  ctaButtonWidth,
  showEventTime,
  eventTime,
  theme
}) {
  const title = String(eventName || "").trim() || "Event";
  const buttonText = String(ctaLabel || "").trim() || "Anmäl dig här";
  const buttonWidth = parseHeroCtaWidth(ctaButtonWidth);
  const meta = buildHeroOverlayMeta(dateLabel, placeLabel, { showEventTime, eventTime });
  const compactTitle = title.length > 28;
  const isVideo = mediaType === "video" && videoUrl;

  return (
    <div className="hero-admin-preview" style={theme || undefined}>
      <p className="hero-admin-preview__label">Förhandsvisning</p>
      <div className="hero-admin-preview__banner">
        <div className="hero-admin-preview__bg" aria-hidden="true">
          {isVideo ? (
            <video
              className="hero-admin-preview__image"
              src={videoUrl}
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
            />
          ) : (
            <img className="hero-admin-preview__image" src={imageUrl} alt="" />
          )}
          <div className="hero-admin-preview__shade" />
        </div>
        <div className="hero-admin-preview__content">
          <div className="hero-admin-preview__stack">
            {showEventName ? (
              <div
                className={`hero-admin-preview__title${compactTitle ? " is-compact" : ""}`}
              >
                {title}
              </div>
            ) : null}
            {showCtaButton ? (
              <span className={`hero-admin-preview__cta hero-admin-preview__cta--${buttonWidth}`}>
                {buttonText}
              </span>
            ) : null}
            {showDatePlace && meta ? <p className="hero-admin-preview__meta">{meta}</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

const FORM_FIELD_TYPES = [
  { id: "text", label: "Liten textbox" },
  { id: "textarea", label: "Större textbox" },
  { id: "checkbox", label: "Checkbox" },
  { id: "checkbox_multi", label: "Checkbox flerval" },
  { id: "radio", label: "Radioknappar" },
  { id: "select", label: "Rullgardinsmeny" },
  { id: "paragraph", label: "Informations text" },
  { id: "linebreak", label: "Radbrytning" }
];

const isOptionListField = (type) => type === "checkbox_multi" || type === "select" || type === "radio";
const canIncludeFieldInConfirmation = (type) =>
  type === "checkbox" ||
  type === "checkbox_multi" ||
  type === "select" ||
  type === "radio" ||
  type === "text" ||
  type === "textarea";
const customFieldTextLimit = (type) => (type === "textarea" ? 1000 : type === "text" ? 200 : 0);
const optionListLimit = (type) => (type === "select" ? 50 : 20);

const formFieldTypeLabel = (type) =>
  FORM_FIELD_TYPES.find((item) => item.id === type)?.label || "Liten textbox";

const isCustomFieldFullWidth = (field) =>
  field?.field_type === "paragraph" ||
  field?.field_type === "linebreak" ||
  field?.field_type === "checkbox_multi" ||
  field?.field_type === "radio";

const customOrderId = (key) => {
  const match = /^custom:(\d+)/.exec(String(key || ""));
  return match ? match[1] : "";
};

const buildCustomFieldRows = (order, fields) => {
  const byId = new Map((Array.isArray(fields) ? fields : []).map((field) => [String(field.id), field]));
  const tokens = [];
  const seen = new Set();
  (Array.isArray(order) ? order : []).forEach((raw) => {
    const match = /^custom:(\d+)(@2)?$/.exec(String(raw || "").trim());
    if (!match || seen.has(match[1]) || !byId.has(match[1])) return;
    seen.add(match[1]);
    tokens.push({ id: match[1], beside: match[2] === "@2", field: byId.get(match[1]) });
  });
  byId.forEach((field, id) => {
    if (!seen.has(id)) tokens.push({ id, beside: false, field });
  });
  const rows = [];
  tokens.forEach((token) => {
    const full = isCustomFieldFullWidth(token.field);
    const prev = rows[rows.length - 1];
    if (!full && token.beside && prev && !prev.full && prev.slots.length === 1) {
      prev.slots.push(token);
      return;
    }
    rows.push({ full, slots: [token] });
  });
  return rows;
};

const serializeFormFieldOrder = (rows) => {
  const custom = [];
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    row.slots.forEach((slot, index) => {
      custom.push(!row.full && index === 1 ? `custom:${slot.id}@2` : `custom:${slot.id}`);
    });
  });
  return ["name", "email", "city", "phone", "organization", "discountCode", ...custom];
};

const placeCustomField = (rows, dragId, targetId, position) => {
  const draggedId = String(dragId || "");
  const target = String(targetId || "");
  if (!draggedId || !target || draggedId === target) return rows;
  let dragged = null;
  const stripped = (Array.isArray(rows) ? rows : [])
    .map((row) => ({
      full: row.full,
      slots: row.slots.filter((slot) => {
        if (String(slot.id) === draggedId) {
          dragged = slot;
          return false;
        }
        return true;
      })
    }))
    .filter((row) => row.slots.length > 0);
  if (!dragged) return rows;
  const ownRow = { full: isCustomFieldFullWidth(dragged.field), slots: [dragged] };
  const targetIndex = stripped.findIndex((row) => row.slots.some((slot) => String(slot.id) === target));
  if (targetIndex < 0) {
    stripped.push(ownRow);
    return stripped;
  }
  const targetRow = stripped[targetIndex];
  const canBeside =
    !ownRow.full && !targetRow.full && (position === "left" || position === "right");
  if (!canBeside) {
    stripped.splice(position === "below" ? targetIndex + 1 : targetIndex, 0, ownRow);
    return stripped;
  }
  if (targetRow.slots.length >= 2) {
    const stay = position === "left" ? targetRow.slots[1] : targetRow.slots[0];
    const displaced = position === "left" ? targetRow.slots[0] : targetRow.slots[1];
    targetRow.slots = position === "left" ? [dragged, stay] : [stay, dragged];
    targetRow.full = false;
    stripped.splice(targetIndex + 1, 0, {
      full: isCustomFieldFullWidth(displaced.field),
      slots: [displaced]
    });
    return stripped;
  }
  targetRow.slots = position === "left" ? [dragged, ...targetRow.slots] : [...targetRow.slots, dragged];
  targetRow.full = false;
  return stripped;
};

const customFieldDropPosition = (event, row, dragField) => {
  const rect = event.currentTarget.getBoundingClientRect();
  const relX = (event.clientX - rect.left) / Math.max(rect.width, 1);
  const relY = (event.clientY - rect.top) / Math.max(rect.height, 1);
  const canBeside = !isCustomFieldFullWidth(dragField) && !row.full;
  if (!canBeside) return relY < 0.5 ? "above" : "below";
  if (row.slots.length < 2) {
    if (relX >= 0.5) return "right";
    if (relY < 0.28) return "above";
    if (relY > 0.72) return "below";
    return relY < 0.5 ? "above" : "below";
  }
  if (relY < 0.24) return "above";
  if (relY > 0.76) return "below";
  if (relX < 0.27) return "left";
  if (relX > 0.73) return "right";
  return relY < 0.5 ? "above" : "below";
};

function CheckboxChoiceGroup({ label, options, maxChoices, minChoices, value, onChange, disabled }) {
  const choices = Array.isArray(options) ? options.filter(Boolean) : [];
  const selected = Array.isArray(value) ? value.filter((item) => choices.includes(item)) : [];
  const limit = Math.min(
    Math.max(1, Number(maxChoices) || choices.length || 1),
    Math.max(choices.length, 1)
  );
  const minimum = Math.min(Math.max(0, Number(minChoices) || 0), choices.length);
  const atLimit = selected.length >= limit;
  const hint =
    minimum > 0 && limit < choices.length
      ? `Välj minst ${minimum} och högst ${limit}.`
      : minimum > 0
        ? `Välj minst ${minimum}.`
        : limit < choices.length
          ? `Välj högst ${limit}.`
          : "";
  return (
    <div className="choice-group" role="group" aria-label={label}>
      <div className="field-label choice-group-title">{label}</div>
      {hint ? <p className="muted choice-group-hint">{hint}</p> : null}
      {choices.map((option) => {
        const checked = selected.includes(option);
        const locked = Boolean(disabled) || (!checked && atLimit);
        return (
          <label
            key={option}
            className={`field checkbox-field choice-option${locked && !checked ? " is-disabled" : ""}`}
          >
            <input
              type="checkbox"
              checked={checked}
              disabled={locked}
              onChange={() => {
                if (!checked && atLimit) return;
                const next = checked
                  ? selected.filter((item) => item !== option)
                  : [...selected, option];
                onChange(next);
              }}
            />
            <span className="field-label">{option}</span>
          </label>
        );
      })}
    </div>
  );
}

function RadioChoiceGroup({ label, options, name, value, onChange, disabled, required }) {
  const choices = Array.isArray(options) ? options.filter(Boolean) : [];
  const selected = choices.includes(value) ? value : "";
  return (
    <div className="choice-group" role="radiogroup" aria-label={label} aria-required={required ? true : undefined}>
      <div className="field-label choice-group-title">{label}</div>
      {choices.map((option) => (
        <label key={option} className="field checkbox-field choice-option">
          <input
            type="radio"
            name={name}
            value={option}
            checked={selected === option}
            disabled={disabled}
            required={Boolean(required)}
            onChange={() => onChange(option)}
          />
          <span className="field-label">{option}</span>
        </label>
      ))}
    </div>
  );
}

function ChoiceColumnFilter({ field, rules, open, onToggle, onCycle, onClear, menuRef }) {
  const options = Array.isArray(field.options) ? field.options.filter(Boolean) : [];
  if (field.field_type !== "checkbox_multi" || options.length === 0) return null;
  const activeCount = Object.keys(rules || {}).length;
  return (
    <div className="choice-col-filter" ref={open ? menuRef : null}>
      <button
        type="button"
        className={`choice-col-filter-toggle${activeCount ? " is-active" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Filtrera ${field.label}`}
        onClick={onToggle}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M4 5h16l-6 7v6l-4 2v-8L4 5z" strokeLinejoin="round" />
        </svg>
        {activeCount ? <span className="choice-col-filter-count">{activeCount}</span> : null}
      </button>
      {open ? (
        <div className="choice-col-filter-menu" role="dialog" aria-label={`Filter för ${field.label}`}>
          <p className="choice-col-filter-hint">Ett klick kräver valet. Ett till klick utesluter det.</p>
          {options.map((option) => {
            const mode = rules?.[option] || "";
            const modeLabel =
              mode === "must" ? "måste vara valt" : mode === "exclude" ? "får inte vara valt" : "inget filter";
            return (
              <button
                key={option}
                type="button"
                className={`choice-col-filter-option${mode ? ` is-${mode}` : ""}`}
                aria-label={`${option}, ${modeLabel}`}
                onClick={() => onCycle(option)}
              >
                <span className="choice-col-filter-box" aria-hidden="true">
                  {mode === "must" ? "✓" : mode === "exclude" ? "–" : ""}
                </span>
                <span className="choice-col-filter-label">{option}</span>
                {mode === "exclude" ? <span className="choice-col-filter-state">Inte</span> : null}
              </button>
            );
          })}
          {activeCount ? (
            <button type="button" className="choice-col-filter-clear" onClick={onClear}>
              Rensa
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function FormFieldTypeIcon({ type }) {
  const common = {
    width: 28,
    height: 28,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    "aria-hidden": true
  };
  if (type === "textarea") {
    return (
      <svg {...common}>
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path d="M7 8h10M7 12h10M7 16h6" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "checkbox") {
    return (
      <svg {...common}>
        <rect x="4" y="4" width="16" height="16" rx="3" />
        <path d="M8 12.5l2.5 2.5L16 9" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (type === "checkbox_multi") {
    return (
      <svg {...common}>
        <rect x="3" y="4" width="6" height="6" rx="1.4" />
        <path d="M4.2 7.1l1.2 1.2L7.6 5.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M11 7h10" strokeLinecap="round" />
        <rect x="3" y="14" width="6" height="6" rx="1.4" />
        <path d="M11 17h10" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "radio") {
    return (
      <svg {...common}>
        <circle cx="7" cy="7" r="3" />
        <circle cx="7" cy="7" r="1.2" fill="currentColor" stroke="none" />
        <path d="M12 7h8" strokeLinecap="round" />
        <circle cx="7" cy="17" r="3" />
        <path d="M12 17h8" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "select") {
    return (
      <svg {...common}>
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <path d="M8 10h8" strokeLinecap="round" />
        <path d="M15 13.5l2 2 2-2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (type === "paragraph") {
    return (
      <svg {...common}>
        <path d="M6 6h12M6 10h12M6 14h12M6 18h8" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "linebreak") {
    return (
      <svg {...common}>
        <path d="M4 12h16" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M6 7h12M6 12h8" strokeLinecap="round" />
      <rect x="4" y="15" width="16" height="4" rx="1" />
    </svg>
  );
}

const FRONTPAGE_EDITOR_TABS = [
  { id: "order", label: "Sektionsordning" },
  { id: "text", label: "Eventbeskrivning" },
  { id: "formButton", label: "Call to action" },
  { id: "program", label: "Program" },
  { id: "faq", label: "FAQ" },
  { id: "speakers", label: "Personer" },
  { id: "partners", label: "Partner" },
  { id: "gallery", label: "Galleri" },
  { id: "place", label: "Plats" },
  { id: "contact", label: "Kontakt" }
];

function SectionVisibilityToggle({ name, checked, onChange, invertName, invertChecked }) {
  return (
    <div className="section-visibility-control">
      <div className="section-visibility-toggles">
        <label className="field checkbox-field section-toggle">
          <span className="field-label">Aktivera</span>
          <input name={name} type="checkbox" checked={checked} onChange={onChange} />
        </label>
        <label className="field checkbox-field section-toggle">
          <span className="field-label">Invertera bakgrund</span>
          <input name={invertName} type="checkbox" checked={invertChecked === true} onChange={onChange} />
        </label>
      </div>
      <span className={`section-visibility-status ${checked ? "is-active" : "is-inactive"}`}>
        {checked ? "Sektionen visas" : "Sektionen visas inte"}
      </span>
    </div>
  );
}

const SECTION_ORDER_ACTIVE_FIELD = {
  text: "showText",
  formButton: "showFormButton",
  program: "showProgram",
  faq: "showFaq",
  speakers: "showSpeakers",
  partners: "showPartners",
  gallery: "showGallery",
  social: "showSocial",
  place: "showPlace",
  contact: "showContact"
};

function SectionOrderStatus({ active }) {
  return (
    <span className={`section-order-status ${active ? "is-active" : "is-inactive"}`}>
      {active ? (
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          <circle cx="12" cy="12" r="2.4" fill="currentColor" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path
            d="M3 3l18 18M10.6 6.2A10.8 10.8 0 0 1 12 6c6.5 0 10 6 10 6a18.4 18.4 0 0 1-4.2 4.6M6.1 6.3C3.8 8 2 12 2 12s3.5 6 10 6c1.3 0 2.5-.3 3.6-.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
      <span>{active ? "Aktiv" : "Inaktiv"}</span>
    </span>
  );
}

function ProgramFormattedInput({ editorRef, onChange, placeholder }) {
  const applyCommand = (command) => {
    const el = editorRef.current;
    if (!el) {
      return;
    }
    el.focus();
    const selection = window.getSelection();
    // Formatera bara om något faktiskt är markerat inuti fältet.
    if (
      !selection ||
      selection.rangeCount === 0 ||
      selection.isCollapsed ||
      !el.contains(selection.getRangeAt(0).commonAncestorContainer)
    ) {
      return;
    }
    try {
      document.execCommand("styleWithCSS", false, false);
    } catch {
      /* ignoreras – stöds inte i alla webbläsare */
    }
    document.execCommand(command, false);
    onChange(el.innerHTML);
  };

  const handleInput = () => {
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  };

  const handlePaste = (event) => {
    insertPlainClipboardText(event, { singleLine: true });
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      return;
    }
    // Blockera webbläsarens egna formaterings-kortkommandon så att
    // formatering bara sker via knapparna.
    if ((event.ctrlKey || event.metaKey) && ["b", "i", "u"].includes(event.key.toLowerCase())) {
      event.preventDefault();
    }
  };

  const formatButtonProps = (command) => ({
    type: "button",
    className: "icon-button",
    // onMouseDown + preventDefault behåller markeringen i fältet.
    onMouseDown: (event) => {
      event.preventDefault();
      applyCommand(command);
    }
  });

  return (
    <>
      <div className="editor-toolbar editor-toolbar--compact">
        <button {...formatButtonProps("bold")}>Fet</button>
        <button {...formatButtonProps("italic")}>Kursiv</button>
        <button {...formatButtonProps("underline")}>Understryk</button>
      </div>
      <div
        className="program-field-editor"
        contentEditable
        ref={editorRef}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        data-placeholder={placeholder}
        suppressContentEditableWarning
      />
    </>
  );
}

function formatAdminProfileDisplayValue(value) {
  const text = (value ?? "").toString().trim();
  return text || "–";
}

function formatAdminSubscriptionPlanLabel(plan) {
  const key = normalizeSubscriptionPlan(plan);
  if (key === "premium") return "Premium";
  return "Bas";
}

function normalizeSubscriptionPlan(plan) {
  const key = String(plan || "bas").trim().toLowerCase();
  if (key === "premium") return "premium";
  return "bas";
}

const MESSAGE_BADGE_MS = 24 * 60 * 60 * 1000;

function formatMessageAudience(audience) {
  if (audience === "premium") return "Premium";
  if (audience === "bas") return "Bas";
  if (audience === "upcoming") return "Kommande event";
  if (audience === "inactive_4m") return "Inte inloggade på 4 månader";
  return "Samtliga";
}

function formatMessageDate(value) {
  if (!value) return "–";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" });
}

function formatMessageDay(value) {
  if (!value) return "–";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  return date.toLocaleDateString("sv-SE");
}

function formatDateOnlySv(value) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("sv-SE");
}

const MAX_TICKET_PRICE_STEPS = 4;

function emptyPriceForm() {
  return {
    name: "",
    amount: "",
    description: "",
    maxQuantity: "",
    useSalesEnd: false,
    salesEndDate: "",
    priceSteps: [],
    showSalesEndOnCard: false,
    useSalesStart: false,
    salesStartDate: "",
    isActive: true
  };
}

function addDaysToDateOnly(value, days) {
  const match = String(value || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return "";
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return "";
  date.setDate(date.getDate() + days);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function todayDateInputValue() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function roundTicketAmount(value) {
  const parsed = Number(String(value ?? "").trim().replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(parsed)) return null;
  return Math.round(parsed);
}

function priceStepsFromPrice(price) {
  const steps = Array.isArray(price?.price_steps) ? price.price_steps : [];
  return steps.slice(0, MAX_TICKET_PRICE_STEPS).map((step) => ({
    amount: step?.amount != null ? String(step.amount) : "",
    date: step?.date ? String(step.date).slice(0, 10) : ""
  }));
}

function payableTicketAmount(price) {
  const current = Number(price?.current_amount);
  if (Number.isFinite(current)) return current;
  const amount = Number(price?.amount);
  return Number.isFinite(amount) ? amount : 0;
}

function priceStepDateBounds(steps, index, windowStart, windowEnd) {
  const today = todayDateInputValue();
  let min = today;
  if (windowStart && windowStart > min) min = windowStart;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (steps[i]?.date) {
      const afterPrevious = addDaysToDateOnly(steps[i].date, 1);
      if (afterPrevious > min) min = afterPrevious;
      break;
    }
  }
  let max = windowEnd || "";
  for (let i = index + 1; i < steps.length; i += 1) {
    if (steps[i]?.date) {
      const beforeNext = addDaysToDateOnly(steps[i].date, -1);
      max = max && beforeNext > max ? max : beforeNext;
      break;
    }
  }
  return { min, max };
}

function ticketPriceWindowError(date, windowStart, windowEnd) {
  if (windowStart && date < windowStart) {
    return "Prishöjningen måste ligga på eller efter aktiveringsdagen.";
  }
  if (windowEnd && date > windowEnd) {
    return "Prishöjningen måste ligga på eller före sista köpdag.";
  }
  return "";
}

function validateTicketPriceSteps(baseAmount, steps, windowStart, windowEnd) {
  const list = Array.isArray(steps) ? steps : [];
  if (list.length > MAX_TICKET_PRICE_STEPS) {
    return "Prisstegen kan ha högst fyra höjningar.";
  }
  const base = roundTicketAmount(baseAmount);
  if (list.length > 0 && base == null) {
    return "Ange biljettpriset innan du lägger till en prisstege.";
  }
  let previousAmount = base ?? 0;
  let previousDate = "";
  for (let i = 0; i < list.length; i += 1) {
    const step = list[i] || {};
    const date = String(step.date || "").slice(0, 10);
    const amount = roundTicketAmount(step.amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return `Ange datum för höjning ${i + 1}.`;
    }
    if (amount == null) {
      return `Ange pris för höjning ${i + 1}.`;
    }
    if (date < todayDateInputValue()) {
      return "Datumet i prisstegen kan inte ha passerat.";
    }
    const windowError = ticketPriceWindowError(date, windowStart, windowEnd);
    if (windowError) return windowError;
    if (previousDate && date <= previousDate) {
      return "Datumen i prisstegen måste komma efter varandra. Samma dag kan inte användas två gånger.";
    }
    if (amount <= previousAmount) {
      return "Varje pris i prisstegen måste vara högre än priset före.";
    }
    previousDate = date;
    previousAmount = amount;
  }
  return "";
}

function ticketPriceStepConflict(steps, windowStart, windowEnd) {
  let previousDate = "";
  for (const step of steps || []) {
    const date = String(step?.date || "").slice(0, 10);
    if (!date) continue;
    if (date < todayDateInputValue()) {
      return "Datumet i prisstegen kan inte ha passerat.";
    }
    const windowError = ticketPriceWindowError(date, windowStart, windowEnd);
    if (windowError) return windowError;
    if (previousDate && date <= previousDate) {
      return "Datumen i prisstegen måste komma efter varandra. Samma dag kan inte användas två gånger.";
    }
    previousDate = date;
  }
  return "";
}

function organizerMessageShowsBadge(message, now = Date.now()) {
  if (!message?.openedAt) return true;
  const opened = new Date(message.openedAt).getTime();
  if (!Number.isFinite(opened)) return true;
  return now - opened < MESSAGE_BADGE_MS;
}

function MessageEnvelopeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" focusable="false">
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" d="M3.5 6.5h17v11h-17z" />
      <path fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" d="M3.8 7l8.2 6.2L20.2 7" />
    </svg>
  );
}

function ShareEventIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <circle cx="18" cy="5" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="6" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <circle cx="18" cy="19" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
      <path fill="none" stroke="currentColor" strokeWidth="2" d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4" />
    </svg>
  );
}

function AdminCommunicationTable({
  rows,
  emptyText,
  onRemove,
  onDelete,
  onEdit,
  onToggleReaders,
  removingId,
  editingId,
  readersId,
  readers,
  readersLoading,
  readersError
}) {
  if (rows.length === 0) return <p className="muted">{emptyText}</p>;
  return (
    <div className="table-wrap">
      <table className="table admin-communication-table">
        <thead>
          <tr>
            <th>Datum</th>
            <th>Mottagare</th>
            <th>Meddelande</th>
            <th>Öppnade</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Fragment key={row.id}>
            <tr className={editingId === row.id ? "is-editing" : undefined}>
              <td>{formatMessageDate(row.createdAt)}</td>
              <td>{formatMessageAudience(row.audience)}</td>
              <td className="admin-communication-body">{row.body}</td>
              <td>
                {(row.openedCount ?? 0) > 0 ? (
                  <button
                    type="button"
                    className="button button-outline button-small"
                    onClick={() => onToggleReaders?.(row.id)}
                  >
                    {readersId === row.id ? "Dölj" : row.openedCount}
                  </button>
                ) : (
                  0
                )}
              </td>
              <td>
                {row.active ? (
                  <div className="admin-communication-history-actions">
                    <button
                      type="button"
                      className="button button-outline button-small"
                      disabled={removingId === row.id}
                      onClick={() => onEdit?.(row)}
                    >
                      Redigera
                    </button>
                    <button
                      type="button"
                      className="button button-outline button-small"
                      disabled={removingId === row.id}
                      onClick={() => onRemove(row.id)}
                    >
                      {removingId === row.id ? "Tar bort..." : "Ta bort"}
                    </button>
                  </div>
                ) : (
                  <div className="admin-communication-history-actions">
                    <span className="muted">Borttaget {formatMessageDate(row.removedAt)}</span>
                    {onDelete ? (
                      <button
                        type="button"
                        className="button button-outline button-small"
                        disabled={removingId === row.id}
                        onClick={() => onDelete(row.id)}
                      >
                        {removingId === row.id ? "Raderar..." : "Radera"}
                      </button>
                    ) : null}
                  </div>
                )}
              </td>
            </tr>
            {readersId === row.id ? (
              <tr className="admin-communication-readers-row">
                <td colSpan={5}>
                  {readersLoading ? (
                    <p className="muted">Laddar...</p>
                  ) : readersError ? (
                    <p className="admin-error">{readersError}</p>
                  ) : readers.length === 0 ? (
                    <p className="muted">Ingen har öppnat meddelandet.</p>
                  ) : (
                    <ul className="admin-communication-readers">
                      {readers.map((reader) => {
                        const person = String(reader.name || "").trim();
                        const organization = String(reader.organization || "").trim();
                        const showOrganization = organization && organization !== person;
                        return (
                          <li key={reader.userId}>
                            <span className="admin-communication-reader-name">{person || reader.username}</span>
                            {showOrganization ? <span>{organization}</span> : null}
                            {reader.email ? <span>{reader.email}</span> : null}
                            <span className="muted">{formatMessageDate(reader.openedAt)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </td>
              </tr>
            ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SUBSCRIPTION_PLAN_INFO = [
  {
    id: "bas",
    title: "Bas",
    price: "0 kr/månad",
    description:
      "Ingår vid registrering. Abonnemang med begränsade funktioner."
  },
  {
    id: "premium",
    title: "Premium",
    price: "0 kr (12 mån)",
    priceNote: "Därefter 1995kr/år",
    description:
      "Samma grundfunktioner som Bas. Ytterligare premiumfunktioner kan tillkomma framöver."
  }
];

function AdminProfileInfoRow({ label, value }) {
  return (
    <div className="admin-profile-info-row">
      <div className="admin-profile-info-label">{label}</div>
      <div className="admin-profile-info-value">{formatAdminProfileDisplayValue(value)}</div>
    </div>
  );
}

const TRANSLATE_DEFAULT_LANGUAGE_OPTIONS = [
  { value: "sv", label: "Svenska" },
  { value: "en", label: "Engelska" }
];

function normalizeTranslateDefaultLanguage(value) {
  return value === "en" ? "en" : "sv";
}

function normalizePublicPath(pathname = window.location.pathname) {
  return pathname.replace(/\/+$/, "") || "/";
}

function isEnglishUrlPath(pathname = window.location.pathname) {
  const pathNorm = normalizePublicPath(pathname);
  return pathNorm === "/en" || pathNorm.endsWith("/en");
}

function withUrlLanguage(pathname, language) {
  const pathNorm = normalizePublicPath(pathname);
  const base =
    pathNorm === "/en"
      ? "/"
      : pathNorm.endsWith("/en")
        ? pathNorm.slice(0, -3)
        : pathNorm;
  if (language === "en") {
    return base === "/" ? "/en" : `${base}/en`;
  }
  return base;
}

function formatEventDateHeroRange(startRaw, endRaw) {
  const toDate = (value) => {
    if (value == null) return null;
    const d = new Date(`${String(value).slice(0, 10)}T12:00:00`);
    return Number.isNaN(d.getTime()) ? null : d;
  };
  const start = toDate(startRaw);
  const end = toDate(endRaw);
  const day = (d) => d.getDate();
  const month = (d) => d.toLocaleDateString("sv-SE", { month: "long" }).toUpperCase();
  if (!start && !end) return "";
  if (start && end) {
    const startKey = String(startRaw).slice(0, 10);
    const endKey = String(endRaw).slice(0, 10);
    if (startKey !== endKey) {
      if (start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear()) {
        return `${day(start)}-${day(end)} ${month(start)}`;
      }
      return `${day(start)} ${month(start)} – ${day(end)} ${month(end)}`;
    }
  }
  const single = start || end;
  return `${day(single)} ${month(single)}`;
}

function scrollToRegistrationForm() {
  const target = document.getElementById("form-section");
  if (target) {
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function scrollPastHeroBanner() {
  const hero = document.querySelector(".page > .hero--banner");
  if (!hero) return;
  let el = hero.nextElementSibling;
  while (el && !el.classList.contains("section")) {
    el = el.nextElementSibling;
  }
  if (el) {
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    return;
  }
  window.scrollBy({ top: Math.min(window.innerHeight * 0.55, 480), behavior: "smooth" });
}

function bindGoogleTranslateUrlSync() {
  const select = document.querySelector("select.goog-te-combo");
  if (!select || select.dataset.urlSyncBound === "1") {
    return false;
  }
  select.dataset.urlSyncBound = "1";
  select.addEventListener("change", () => {
    const nextLang = select.value === "en" ? "en" : "sv";
    const nextPath = withUrlLanguage(window.location.pathname, nextLang);
    const currentPath = normalizePublicPath(window.location.pathname);
    if (nextPath !== currentPath) {
      window.history.replaceState(null, "", `${nextPath}${window.location.search}${window.location.hash}`);
    }
  });
  return true;
}

function clearGoogleTranslateCookies() {
  const expires = "expires=Thu, 01 Jan 1970 00:00:00 GMT";
  document.cookie = `googtrans=;path=/;${expires}`;
  const host = window.location.hostname;
  if (host && host !== "localhost" && host !== "127.0.0.1") {
    document.cookie = `googtrans=;path=/;domain=${host};${expires}`;
    if (host.startsWith("www.")) {
      document.cookie = `googtrans=;path=/;domain=${host.slice(4)};${expires}`;
    }
  }
}

function readGoogleTranslateCookieValue() {
  const match = document.cookie.match(/(?:^|;\s*)googtrans=([^;]+)/);
  return match ? decodeURIComponent(match[1]).trim() : "";
}

function setGoogleTranslateCookie(language) {
  const target = normalizeTranslateDefaultLanguage(language);
  const cookieValue = target === "en" ? "/sv/en" : "/sv/sv";
  document.cookie = `googtrans=${cookieValue};path=/`;
  const host = window.location.hostname;
  if (host && host !== "localhost" && host !== "127.0.0.1") {
    document.cookie = `googtrans=${cookieValue};path=/;domain=${host}`;
    if (host.startsWith("www.")) {
      document.cookie = `googtrans=${cookieValue};path=/;domain=${host.slice(4)}`;
    }
  }
}

function isGoogleTranslateActive() {
  return (
    document.documentElement.classList.contains("translated-ltr") ||
    document.documentElement.classList.contains("translated-rtl")
  );
}

function requestGoogleTranslateReloadIfNeeded(defaultLanguage, eventId) {
  const target = normalizeTranslateDefaultLanguage(defaultLanguage);
  const current = readGoogleTranslateCookieValue();
  const reloadKey = `kyrkevent-gt-reload:${eventId}:${target}`;

  if (target === "en") {
    if (current !== "/sv/en") {
      if (sessionStorage.getItem(reloadKey) === "1") {
        sessionStorage.removeItem(reloadKey);
        return false;
      }
      setGoogleTranslateCookie("en");
      sessionStorage.setItem(reloadKey, "1");
      window.location.reload();
      return true;
    }
    sessionStorage.removeItem(reloadKey);
    return false;
  }

  if (current && current !== "/sv/sv") {
    if (sessionStorage.getItem(reloadKey) === "1") {
      sessionStorage.removeItem(reloadKey);
      return false;
    }
    clearGoogleTranslateCookies();
    sessionStorage.setItem(reloadKey, "1");
    window.location.reload();
    return true;
  }
  sessionStorage.removeItem(reloadKey);
  return false;
}

function syncGoogleTranslateDropdown(language) {
  const select = document.querySelector("select.goog-te-combo");
  if (!select) return false;
  const target = normalizeTranslateDefaultLanguage(language);
  if (target === "en") {
    const hasEnglish = Array.from(select.options).some((option) => option.value === "en");
    if (hasEnglish && select.value !== "en") {
      select.value = "en";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  } else if (select.value) {
    select.value = "";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
  return true;
}

function waitForGoogleTranslateApplied(maxAttempts = 30, intervalMs = 150) {
  return new Promise((resolve) => {
    let attempts = 0;
    const tryWait = () => {
      if (isGoogleTranslateActive()) {
        resolve(true);
        return;
      }
      attempts += 1;
      if (attempts >= maxAttempts) {
        resolve(false);
        return;
      }
      window.setTimeout(tryWait, intervalMs);
    };
    tryWait();
  });
}

function removeGoogleTranslateArtifacts() {
  const container = document.getElementById("google_translate_element");
  if (container) {
    container.innerHTML = "";
  }
  document.querySelectorAll("iframe.goog-te-banner-frame").forEach((node) => node.remove());
  document.querySelectorAll("select.goog-te-combo").forEach((select) => {
    const wrapper = select.closest(".goog-te-gadget") || select.parentElement;
    wrapper?.remove();
  });
}

function syncGoogleTranslateDropdownWhenReady(language, maxAttempts = 40, intervalMs = 100) {
  const target = normalizeTranslateDefaultLanguage(language);
  return new Promise((resolve) => {
    let attempts = 0;
    const trySync = () => {
      if (syncGoogleTranslateDropdown(target)) {
        resolve(true);
        return;
      }
      attempts += 1;
      if (attempts >= maxAttempts) {
        resolve(false);
        return;
      }
      window.setTimeout(trySync, intervalMs);
    };
    trySync();
  });
}

const ADMIN_EVENT_LINKS_SORT_OPTIONS = [
  { value: "customer:asc", label: "Kund (A–Ö)" },
  { value: "customer:desc", label: "Kund (Ö–A)" },
  { value: "eventName:asc", label: "Eventnamn (A–Ö)" },
  { value: "eventName:desc", label: "Eventnamn (Ö–A)" },
  { value: "eventDate:asc", label: "Eventdatum (tidigast först)" },
  { value: "eventDate:desc", label: "Eventdatum (senast först)" },
  { value: "updatedAt:desc", label: "Senast uppdaterad (nyast först)" },
  { value: "updatedAt:asc", label: "Senast uppdaterad (äldst först)" }
];

const EVENT_LIST_LOOKBACK_DAYS = 21;

function formatLocalDateInput(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function defaultEventListFromDate(now = new Date()) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  date.setDate(date.getDate() - EVENT_LIST_LOOKBACK_DAYS);
  return formatLocalDateInput(date);
}

function eventListFromOneYearAgo(now = new Date()) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  date.setFullYear(date.getFullYear() - 1);
  return formatLocalDateInput(date);
}

function sharedEventListFromDate(now = new Date()) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  date.setMonth(date.getMonth() - 3);
  return formatLocalDateInput(date);
}

function organizationOptionLabel(row) {
  const name = String(row?.organization || "").trim();
  const person = [row?.firstName, row?.lastName].filter(Boolean).join(" ").trim();
  if (name && person) return `${name} (${person})`;
  return name || person || String(row?.username || "").trim() || "Namnlös organisation";
}

function eventMatchesDateFilter(item, filterFrom, filterTo) {
  const start = String(item?.event_start_date || "").slice(0, 10);
  const end = String(item?.event_end_date || "").slice(0, 10);
  const eventStart = start || end;
  const eventEnd = end || start;
  if (!eventStart && !eventEnd) return true;
  if (filterFrom && eventEnd < filterFrom) return false;
  if (filterTo && eventStart > filterTo) return false;
  return true;
}

const BOOKING_COLUMN_OPTIONS = [
  { key: "name", label: "Namn" },
  { key: "email", label: "Email" },
  { key: "city", label: "Ort" },
  { key: "phone", label: "Telnr" },
  { key: "organization", label: "Organisation" },
  { key: "ticket", label: "Biljett" },
  { key: "terms", label: "Villkor" },
  { key: "payment_status", label: "Betalning" },
  { key: "pris", label: "Pris" },
  { key: "discount_code", label: "Rabattkod" },
  { key: "order_number", label: "Ordernummer" },
  { key: "checked_in", label: "Incheckad" },
  { key: "created_at", label: "Skapad" }
];

const BOOKINGS_PDF_FIELD_OPTIONS = [
  { key: "name", label: "Namn" },
  { key: "ticket", label: "Biljett" },
  { key: "email", label: "E-post" },
  { key: "phone", label: "Telefonnummer" },
  { key: "city", label: "Ort" },
  { key: "organization", label: "Organisation" },
  { key: "terms", label: "Villkor" },
  { key: "payment_status", label: "Betalning" },
  { key: "pris", label: "Pris" },
  { key: "discount_code", label: "Rabattkod" },
  { key: "order_number", label: "Ordernummer" },
  { key: "checked_in", label: "Incheckad" },
  { key: "created_at", label: "Skapad" }
];
const BOOKINGS_PDF_DEFAULT_FIELDS = ["name", "ticket", "email", "phone", "city"];
const BOOKINGS_PDF_FIELD_LIMIT = 8;

const DEFAULT_BOOKING_COLUMN_VISIBILITY = Object.fromEntries(
  BOOKING_COLUMN_OPTIONS.map((col) => [
    col.key,
    ["name", "ticket", "discount_code", "order_number", "checked_in", "created_at"].includes(col.key)
  ])
);

const EVENT_VAT_RATE_OPTIONS = [
  {
    percent: 6,
    label: "6 % – Kultur, idrott och nöje",
    helpTitle: "6 % moms – Kultur, idrott och nöje",
    helpBody:
      "Används för: Event där fokus är kultur, sport eller underhållning.\n\nExempel: Konserter, festivaler, teaterföreställningar, idrottstävlingar, träningsläger, utställningar, bio eller guidade turer. Gäller även allmänna föreläsningar (som inte är yrkesutbildningar)."
  },
  {
    percent: 12,
    label: "12 % – Mat, dryck och logi",
    helpTitle: "12 % moms – Mat, dryck och logi",
    helpBody:
      "Används för: Event som i huvudsak kretsar kring matservering eller övernattning.\n\nExempel: Matfestivaler, restaurang-event, vin-/ölprovningar där mat ingår, eller om du säljer ren hotell-/stugövernattning och campingbiljetter i anslutning till ett event."
  },
  {
    percent: 25,
    label: "25 % – Kurser, mässor och företagsevent (standard)",
    helpTitle: "25 % moms – Kurser, mässor och företagsevent (Standard)",
    helpBody:
      "Används för: Kommersiella event, yrkesutbildningar och renodlade företagsevenemang (B2B).\n\nExempel: Yrkeskurser (där deltagaren får ett intyg/diplom), näringslivsdagar, renodlade affärsnätverk, produktmässor, konferenser eller konsulttjänster."
  }
];

const EVENT_VAT_RATE_HINT =
  "Välj vilken momssats som gäller för biljetter till detta event. Standard är 25 %.";

function EventVatRateField({ value, onChange, onOpenHelp, showHeading = true }) {
  const selected = EVENT_VAT_RATE_OPTIONS.some((o) => o.percent === value) ? value : 25;
  return (
    <div className="admin-vat-rate-wrap">
      {showHeading ? (
        <p className="admin-vat-rate-heading">
          <span className="field-label">Momssats för eventet</span>{" "}
          <span className="muted admin-vat-rate-heading-hint">({EVENT_VAT_RATE_HINT})</span>
        </p>
      ) : null}
      <div className="subscription-plan-box admin-vat-rate-box">
        <div className="admin-vat-rate-choices-row">
        <fieldset className="subscription-plan-options admin-vat-rate-options" aria-label="Momssats">
            {EVENT_VAT_RATE_OPTIONS.map((opt) => (
              <label
                key={opt.percent}
                className={`subscription-plan-option admin-vat-rate-option${selected === opt.percent ? " is-selected" : ""}`}
              >
                <input
                  type="radio"
                  name="eventVatRatePercent"
                  value={opt.percent}
                  checked={selected === opt.percent}
                  onChange={() => onChange(opt.percent)}
                />
                <span>{opt.label}</span>
              </label>
            ))}
        </fieldset>
        <aside className="admin-vat-rate-aside" aria-label="Hjälp om momssatser">
          <div className="admin-vat-rate-help-card">
            <span className="admin-vat-rate-help-icon" aria-hidden="true">
              ?
            </span>
            <p className="admin-vat-rate-help-lead">Osäker vilken sats som gäller?</p>
            <p className="muted admin-vat-rate-help-text">
              Se exempel och förklaringar för 6 %, 12 % och 25 % moms.
            </p>
            <button type="button" className="button button-outline admin-vat-rate-help-btn" onClick={onOpenHelp}>
              Visa hjälp
            </button>
          </div>
        </aside>
        </div>
      </div>
    </div>
  );
}

const THEMES = {
  default: {
    "--bg": "#fbf3d6",
    "--card": "#fffdf6",
    "--text": "#3b2611",
    "--muted": "#7b5a2b",
    "--border": "#f0d89d",
    "--accent": "#c95a1a",
    "--accent-dark": "#a44613"
  },
  calm: {
    "--bg": "#e0f2fe",
    "--card": "#f8fafc",
    "--text": "#0f172a",
    "--muted": "#64748b",
    "--border": "#cbd5f5",
    "--accent": "#2563eb",
    "--accent-dark": "#1d4ed8"
  },
  forest: {
    "--bg": "#ecfdf3",
    "--card": "#f9fafb",
    "--text": "#022c22",
    "--muted": "#64748b",
    "--border": "#bbf7d0",
    "--accent": "#16a34a",
    "--accent-dark": "#15803d"
  },
  sunset: {
    "--bg": "#fff7ed",
    "--card": "#fffbeb",
    "--text": "#431407",
    "--muted": "#9a3412",
    "--border": "#fed7aa",
    "--accent": "#ea580c",
    "--accent-dark": "#c2410c"
  },
  ocean: {
    "--bg": "#f0f9ff",
    "--card": "#e0f2fe",
    "--text": "#0c4a6e",
    "--muted": "#0369a1",
    "--border": "#7dd3fc",
    "--accent": "#0284c7",
    "--accent-dark": "#0369a1"
  },
  berry: {
    "--bg": "#fdf2f8",
    "--card": "#fce7f3",
    "--text": "#4c0519",
    "--muted": "#9d174d",
    "--border": "#f9a8d4",
    "--accent": "#db2777",
    "--accent-dark": "#be185d"
  },
  lavender: {
    "--bg": "#f5f3ff",
    "--card": "#ede9fe",
    "--text": "#2e1065",
    "--muted": "#6d28d9",
    "--border": "#c4b5fd",
    "--accent": "#7c3aed",
    "--accent-dark": "#5b21b6"
  },
  slate: {
    "--bg": "#f1f5f9",
    "--card": "#e2e8f0",
    "--text": "#0f172a",
    "--muted": "#475569",
    "--border": "#94a3b8",
    "--accent": "#475569",
    "--accent-dark": "#334155"
  },
  amber: {
    "--bg": "#fffbeb",
    "--card": "#fef3c7",
    "--text": "#451a03",
    "--muted": "#b45309",
    "--border": "#fcd34d",
    "--accent": "#d97706",
    "--accent-dark": "#b45309"
  },
  teal: {
    "--bg": "#f0fdfa",
    "--card": "#ccfbf1",
    "--text": "#134e4a",
    "--muted": "#0f766e",
    "--border": "#5eead4",
    "--accent": "#0d9488",
    "--accent-dark": "#0f766e"
  },
  rose: {
    "--bg": "#fff1f2",
    "--card": "#ffe4e6",
    "--text": "#4c0519",
    "--muted": "#be123c",
    "--border": "#fda4af",
    "--accent": "#e11d48",
    "--accent-dark": "#be123c"
  },
  indigo: {
    "--bg": "#eef2ff",
    "--card": "#e0e7ff",
    "--text": "#1e1b4b",
    "--muted": "#4338ca",
    "--border": "#a5b4fc",
    "--accent": "#4f46e5",
    "--accent-dark": "#3730a3"
  },
  lime: {
    "--bg": "#f7fee7",
    "--card": "#ecfccb",
    "--text": "#365314",
    "--muted": "#65a30d",
    "--border": "#bef264",
    "--accent": "#84cc16",
    "--accent-dark": "#65a30d"
  },
  stone: {
    "--bg": "#fafaf9",
    "--card": "#f5f5f4",
    "--text": "#1c1917",
    "--muted": "#57534e",
    "--border": "#d6d3d1",
    "--accent": "#78716c",
    "--accent-dark": "#57534e"
  },
  violet: {
    "--bg": "#f5f3ff",
    "--card": "#ede9fe",
    "--text": "#2e1065",
    "--muted": "#6d28d9",
    "--border": "#c4b5fd",
    "--accent": "#8b5cf6",
    "--accent-dark": "#6d28d9"
  },
  sky: {
    "--bg": "#f0f9ff",
    "--card": "#e0f2fe",
    "--text": "#0c4a6e",
    "--muted": "#0284c7",
    "--border": "#bae6fd",
    "--accent": "#0ea5e9",
    "--accent-dark": "#0284c7"
  },
  emerald: {
    "--bg": "#ecfdf5",
    "--card": "#d1fae5",
    "--text": "#064e3b",
    "--muted": "#047857",
    "--border": "#6ee7b7",
    "--accent": "#10b981",
    "--accent-dark": "#047857"
  },
  fuchsia: {
    "--bg": "#fdf4ff",
    "--card": "#fae8ff",
    "--text": "#4a044e",
    "--muted": "#a21caf",
    "--border": "#f0abfc",
    "--accent": "#c026d3",
    "--accent-dark": "#a21caf"
  },
  zinc: {
    "--bg": "#fafafa",
    "--card": "#f4f4f5",
    "--text": "#18181b",
    "--muted": "#52525b",
    "--border": "#d4d4d8",
    "--accent": "#3f3f46",
    "--accent-dark": "#27272a"
  },
  orange: {
    "--bg": "#fff7ed",
    "--card": "#ffedd5",
    "--text": "#431407",
    "--muted": "#c2410c",
    "--border": "#fdba74",
    "--accent": "#f97316",
    "--accent-dark": "#ea580c"
  },
  cyan: {
    "--bg": "#ecfeff",
    "--card": "#cffafe",
    "--text": "#164e63",
    "--muted": "#0e7490",
    "--border": "#67e8f9",
    "--accent": "#06b6d4",
    "--accent-dark": "#0891b2"
  },
  pink: {
    "--bg": "#fdf2f8",
    "--card": "#fce7f3",
    "--text": "#500724",
    "--muted": "#be185d",
    "--border": "#f9a8d4",
    "--accent": "#ec4899",
    "--accent-dark": "#db2777"
  },
  sand: {
    "--bg": "#fefce8",
    "--card": "#fef9c3",
    "--text": "#422006",
    "--muted": "#a16207",
    "--border": "#fde047",
    "--accent": "#eab308",
    "--accent-dark": "#ca8a04"
  },
  mint: {
    "--bg": "#f0fdf4",
    "--card": "#dcfce7",
    "--text": "#14532d",
    "--muted": "#15803d",
    "--border": "#86efac",
    "--accent": "#22c55e",
    "--accent-dark": "#16a34a"
  },
  plum: {
    "--bg": "#fdf4ff",
    "--card": "#f3e8ff",
    "--text": "#3b0764",
    "--muted": "#7e22ce",
    "--border": "#e9d5ff",
    "--accent": "#9333ea",
    "--accent-dark": "#7e22ce"
  },
  navy: {
    "--bg": "#f0f4f8",
    "--card": "#e2e8f0",
    "--text": "#0f172a",
    "--muted": "#1e3a5f",
    "--border": "#94a3b8",
    "--accent": "#1e40af",
    "--accent-dark": "#1e3a8a"
  },
  coral: {
    "--bg": "#fff5f5",
    "--card": "#ffe4e6",
    "--text": "#450a0a",
    "--muted": "#b91c1c",
    "--border": "#fecaca",
    "--accent": "#ef4444",
    "--accent-dark": "#dc2626"
  },
  sage: {
    "--bg": "#f6f7f4",
    "--card": "#e8ebe3",
    "--text": "#1a1f16",
    "--muted": "#4a5d4a",
    "--border": "#b5c4b5",
    "--accent": "#4a7c59",
    "--accent-dark": "#3d6b4a"
  }
};

const THEME_OPTIONS = [
  { id: "default", label: "Standard (varmt gult)", colors: ["#fbf3d6", "#fffdf6", "#f0d89d", "#c95a1a", "#a44613"] },
  { id: "calm", label: "Lugn (blå/grå)", colors: ["#e0f2fe", "#f8fafc", "#cbd5f5", "#2563eb", "#1d4ed8"] },
  { id: "forest", label: "Grönt", colors: ["#ecfdf3", "#f9fafb", "#bbf7d0", "#16a34a", "#15803d"] },
  { id: "sunset", label: "Solnedgång", colors: ["#fff7ed", "#fffbeb", "#fed7aa", "#ea580c", "#c2410c"] },
  { id: "ocean", label: "Hav", colors: ["#f0f9ff", "#e0f2fe", "#7dd3fc", "#0284c7", "#0369a1"] },
  { id: "berry", label: "Bär (rosa)", colors: ["#fdf2f8", "#fce7f3", "#f9a8d4", "#db2777", "#be185d"] },
  { id: "lavender", label: "Lavendel", colors: ["#f5f3ff", "#ede9fe", "#c4b5fd", "#7c3aed", "#5b21b6"] },
  { id: "slate", label: "Skiffer (grå)", colors: ["#f1f5f9", "#e2e8f0", "#94a3b8", "#475569", "#334155"] },
  { id: "amber", label: "Bärnsten", colors: ["#fffbeb", "#fef3c7", "#fcd34d", "#d97706", "#b45309"] },
  { id: "teal", label: "Blågrön", colors: ["#f0fdfa", "#ccfbf1", "#5eead4", "#0d9488", "#0f766e"] },
  { id: "rose", label: "Ros", colors: ["#fff1f2", "#ffe4e6", "#fda4af", "#e11d48", "#be123c"] },
  { id: "indigo", label: "Indigo", colors: ["#eef2ff", "#e0e7ff", "#a5b4fc", "#4f46e5", "#3730a3"] },
  { id: "lime", label: "Lime", colors: ["#f7fee7", "#ecfccb", "#bef264", "#84cc16", "#65a30d"] },
  { id: "stone", label: "Sten (neutral)", colors: ["#fafaf9", "#f5f5f4", "#d6d3d1", "#78716c", "#57534e"] },
  { id: "violet", label: "Violett", colors: ["#f5f3ff", "#ede9fe", "#c4b5fd", "#8b5cf6", "#6d28d9"] },
  { id: "sky", label: "Himmel", colors: ["#f0f9ff", "#e0f2fe", "#bae6fd", "#0ea5e9", "#0284c7"] },
  { id: "emerald", label: "Smaragd", colors: ["#ecfdf5", "#d1fae5", "#6ee7b7", "#10b981", "#047857"] },
  { id: "fuchsia", label: "Fuchsia", colors: ["#fdf4ff", "#fae8ff", "#f0abfc", "#c026d3", "#a21caf"] },
  { id: "zinc", label: "Zink (mörk grå)", colors: ["#fafafa", "#f4f4f5", "#d4d4d8", "#3f3f46", "#27272a"] },
  { id: "orange", label: "Apelsin", colors: ["#fff7ed", "#ffedd5", "#fdba74", "#f97316", "#ea580c"] },
  { id: "cyan", label: "Cyan", colors: ["#ecfeff", "#cffafe", "#67e8f9", "#06b6d4", "#0891b2"] },
  { id: "pink", label: "Rosa", colors: ["#fdf2f8", "#fce7f3", "#f9a8d4", "#ec4899", "#db2777"] },
  { id: "sand", label: "Sand", colors: ["#fefce8", "#fef9c3", "#fde047", "#eab308", "#ca8a04"] },
  { id: "mint", label: "Mynta", colors: ["#f0fdf4", "#dcfce7", "#86efac", "#22c55e", "#16a34a"] },
  { id: "plum", label: "Plommon", colors: ["#fdf4ff", "#f3e8ff", "#e9d5ff", "#9333ea", "#7e22ce"] },
  { id: "navy", label: "Marinblå", colors: ["#f0f4f8", "#e2e8f0", "#94a3b8", "#1e40af", "#1e3a8a"] },
  { id: "coral", label: "Korall", colors: ["#fff5f5", "#ffe4e6", "#fecaca", "#ef4444", "#dc2626"] },
  { id: "sage", label: "Salvia (dämpat grönt)", colors: ["#f6f7f4", "#e8ebe3", "#b5c4b5", "#4a7c59", "#3d6b4a"] }
];

const demoRequestUrl = (path = "/demo-request") => {
  if (
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    API_BASE_NORMALIZED.startsWith("http://")
  ) {
    try {
      const host = new URL(API_BASE_NORMALIZED).hostname;
      if (host === "localhost" || host === "127.0.0.1") {
        return `${window.location.origin}${path}`;
      }
    } catch {
      /* Använd API-adressen nedan. */
    }
  }
  if (!API_BASE_NORMALIZED) return path;
  return `${API_BASE_NORMALIZED}${path}`;
};

const resolveAssetUrl = (url) => {
  if (!url) return "";
  if (url.startsWith("http://") || url.startsWith("https://")) {
    const isHttpsPage = window.location.protocol === "https:";
    if (isHttpsPage && url.startsWith("http://")) {
      try {
        const parsed = new URL(url);
        if (parsed.pathname.startsWith("/uploads")) {
          return `${window.location.origin}${parsed.pathname}`;
        }
      } catch (error) {
        return url;
      }
    }
    return url;
  }
  const isHttpsPage = window.location.protocol === "https:";
  if (isHttpsPage && API_BASE_NORMALIZED.startsWith("http://") && url.startsWith("/")) {
    return `${window.location.origin}${url}`;
  }
  if (!API_BASE_NORMALIZED) {
    return url;
  }
  return `${API_BASE_NORMALIZED}${url.startsWith("/") ? "" : "/"}${url}`;
};

const buildStorageKey = (key, eventId) => (eventId ? `${key}:${eventId}` : key);

const getEventSlugFromPath = () => {
  const pathNorm = normalizePublicPath(window.location.pathname);
  const match = pathNorm.match(/^\/e\/([^/]+)(?:\/en)?$/);
  return match ? decodeURIComponent(match[1]) : null;
};

const CheckInLinkQr = ({ url }) => {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let cancelled = false;
    if (!url) {
      setSrc("");
      return undefined;
    }
    QRCode.toDataURL(url, { margin: 1, width: 180, errorCorrectionLevel: "M" })
      .then((dataUrl) => {
        if (!cancelled) setSrc(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setSrc("");
      });
    return () => {
      cancelled = true;
    };
  }, [url]);
  if (!src) return null;
  return (
    <figure className="admin-checkin-access-qr-wrap">
      <img className="admin-checkin-access-qr" src={src} alt="QR-kod till incheckningslänken" />
      <figcaption className="muted">Skanna för att ange pinkod</figcaption>
    </figure>
  );
};

const CopyEventUrlButton = ({ url }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    if (!url) return;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };
  return (
    <button
      type="button"
      className="button button-outline button-small"
      onClick={handleCopy}
      disabled={!url}
      aria-label="Kopiera länk"
    >
      {copied ? "Kopierad!" : "Kopiera"}
    </button>
  );
};

const SITE_TITLE = HOME.title;

const LandingPage = ({ initialSection = "" }) => {
  const [demoForm, setDemoForm] = useState({ name: "", email: "", phone: "", about: "" });
  const [demoWebsite, setDemoWebsite] = useState("");
  const [demoToken, setDemoToken] = useState("");
  const [demoCaptcha, setDemoCaptcha] = useState("");
  const [demoSending, setDemoSending] = useState(false);
  const [demoSent, setDemoSent] = useState(false);
  const [demoError, setDemoError] = useState("");

  const loadDemoToken = async () => {
    const response = await fetch(demoRequestUrl("/demo-request-token"));
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.token) {
      throw new Error(data.error || "Ladda om sidan och försök igen.");
    }
    setDemoToken(data.token);
    setDemoCaptcha("");
    return data.token;
  };

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch(demoRequestUrl("/demo-request-token"));
        const data = await response.json().catch(() => ({}));
        if (cancelled || !response.ok || !data.token) return;
        setDemoToken(data.token);
      } catch {
        /* Försök igen när formuläret skickas. */
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDemoChange = (event) => {
    const { name, value } = event.target;
    setDemoForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleDemoSubmit = async (event) => {
    event.preventDefault();
    if (demoSending) return;
    setDemoError("");
    setDemoSending(true);
    try {
      if (!demoToken) {
        throw new Error("Ladda om sidan och försök igen.");
      }
      const response = await fetch(demoRequestUrl(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: demoForm.name.trim(),
          email: demoForm.email.trim(),
          phone: demoForm.phone.trim(),
          about: demoForm.about.trim(),
          website: demoWebsite,
          captcha: demoCaptcha.trim(),
          token: demoToken
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        if (data.refresh) {
          setDemoCaptcha("");
          loadDemoToken().catch(() => {});
        }
        throw new Error(data.error || "Kunde inte skicka förfrågan.");
      }
      setDemoSent(true);
    } catch (error) {
      const message = error?.message || "Kunde inte skicka förfrågan.";
      setDemoError(
        message === "Failed to fetch"
          ? "Kunde inte nå servern. Om du kör lokalt, starta om frontend och försök igen."
          : message
      );
    } finally {
      setDemoSending(false);
    }
  };

  useEffect(() => {
    document.title = SITE_TITLE;
    setMetaDescription(HOME.description);
    setCanonical(`${SITE_ORIGIN}/`);
    setMetaRobots("index, follow");
    const fromPath = initialSection.replace(/^\//, "");
    const fromHash = window.location.hash.replace(/^#/, "");
    const id = fromPath || fromHash;
    if (!id) return;
    if (fromPath) window.history.replaceState(null, "", `/#${id}`);
    const scrollToSection = () => document.getElementById(id)?.scrollIntoView();
    scrollToSection();
    window.requestAnimationFrame(scrollToSection);
  }, [initialSection]);
  return (
    <div className="page landing-page">
      <LandingHero />
      <h2 className="landing-events-heading">Vill du anordna konserter, fester, läger, församlingshelger, hajk, julshow, middagar, nyår ?</h2>
      <p className="landing-intro landing-description">
        En plattform som gör det enkelt och snyggt att skapa anmälningssidor och biljettförsäljning för alla typer av evenemang. Oavsett om du arrangerar ett läger, en konferens, en konsert, en middag eller något helt annat kan du snabbt bygga en professionell sida som tar emot bokningar i stilren design. Vill du dessutom ta betalt för ditt arrangemang gör du det lika smidigt direkt via plattformen. Du skapar din sida på ett par minuter, testa får du se...
      </p>
      <p className="landing-intro">Logga in eller skapa konto för att hantera dina event.</p>
      <div className="landing-actions">
        <a href="/admin?view=login" className="landing-pricing-btn landing-btn">
          Logga in
        </a>
        <a href="/admin?view=signup" className="landing-btn landing-btn-outline">
          Skapa konto
        </a>
      </div>

      <LandingPricing />
      <section className="landing-demo" aria-labelledby="landing-demo-heading">
        <h2 id="landing-demo-heading">Boka en live-demo</h2>
        <p className="landing-intro">
          Vill du se hur systemet fungerar och hur du kommer igång? Fyll i uppgifterna så hör vi av oss och bokar en genomgång.
        </p>
        {demoSent ? (
          <p className="landing-demo-success" role="status">
            Tack! Vi har tagit emot din förfrågan och hör av oss för att boka demon.
          </p>
        ) : (
          <form className="landing-demo-form" onSubmit={handleDemoSubmit}>
            <div className="landing-demo-hp" aria-hidden="true">
              <label>
                Webbplats
                <input
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={demoWebsite}
                  onChange={(event) => setDemoWebsite(event.target.value)}
                />
              </label>
            </div>
            <div className="landing-demo-row">
              <label className="field">
                <span className="field-label">Namn</span>
                <input
                  name="name"
                  type="text"
                  value={demoForm.name}
                  onChange={handleDemoChange}
                  autoComplete="name"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">E-post</span>
                <input
                  name="email"
                  type="email"
                  value={demoForm.email}
                  onChange={handleDemoChange}
                  autoComplete="email"
                  required
                />
              </label>
            </div>
            <div className="landing-demo-row">
              <label className="field">
                <span className="field-label">Tel.nr.</span>
                <input
                  name="phone"
                  type="tel"
                  value={demoForm.phone}
                  onChange={handleDemoChange}
                  autoComplete="tel"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Org. eller annan info</span>
                <input
                  name="about"
                  type="text"
                  value={demoForm.about}
                  onChange={handleDemoChange}
                  maxLength={1000}
                  placeholder="Till exempel församling eller förening"
                />
              </label>
            </div>
            <label className="field">
              <span className="field-label">Skriv koden</span>
              <div className="landing-demo-captcha">
                {demoToken ? (
                  <img
                    src={demoRequestUrl(`/demo-request-captcha/${demoToken}`)}
                    alt="Verifieringskod"
                  />
                ) : (
                  <span className="landing-demo-captcha-wait">Laddar kod...</span>
                )}
                <button
                  type="button"
                  className="landing-demo-captcha-refresh"
                  onClick={() => {
                    loadDemoToken().catch(() => setDemoError("Kunde inte hämta en ny kod."));
                  }}
                >
                  Ny kod
                </button>
              </div>
              <input
                name="captcha"
                type="text"
                value={demoCaptcha}
                onChange={(event) => setDemoCaptcha(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={8}
                required
              />
            </label>
            {demoError ? <p className="admin-error">{demoError}</p> : null}
            <button className="landing-btn landing-pricing-btn" type="submit" disabled={demoSending}>
              {demoSending ? "Skickar..." : "Skicka förfrågan"}
            </button>
          </form>
        )}
      </section>
      <section className="landing-example" aria-labelledby="landing-example-heading">
        <h2 id="landing-example-heading">Så här kan din anmälningssida se ut</h2>
        <video
          className="landing-example-video"
          src="/webmobpress.mp4"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-label="Exempel på en anmälningssida"
        />
        <h2 id="landing-stats-heading" className="landing-example-follow">
          Statistik över dina bokningar
        </h2>
        <img
          className="landing-example-shot"
          src="/stat1.png"
          alt="Biljettstatistik och incheckning"
        />
        <img
          className="landing-example-shot"
          src="/bokningar.png"
          alt="Bokningslista med intäkter och deltagare"
        />
      </section>
      <LandingDetails />
      <SiteFooter />
    </div>
  );
};

const PaymentStatusPage = () => {
  const params = new URLSearchParams(window.location.search);
  const [status, setStatus] = useState("loading");
  const [message, setMessage] = useState("");
  const [summary, setSummary] = useState(null);
  const [purchaseTime] = useState(() => new Date());
  const [returnToProfile, setReturnToProfile] = useState(false);

  const goToAdminSection = (section, notice) => {
    try {
      if (notice) {
        sessionStorage.setItem("profilePaymentNotice", notice);
      }
      sessionStorage.removeItem("paymentReturnTo");
    } catch {
      /* ignore */
    }
    window.location.replace(`/admin?section=${section}`);
  };

  useEffect(() => {
    const handlePageShow = (event) => {
      if (!event.persisted) {
        return;
      }
      try {
        if (!localStorage.getItem("pendingVerifyToken") && sessionStorage.getItem("paymentReturnTo") === "profile") {
          window.location.replace("/admin?section=profile");
        }
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => window.removeEventListener("pageshow", handlePageShow);
  }, []);

  useEffect(() => {
    try {
      if (sessionStorage.getItem("paymentReturnTo") === "profile") {
        setReturnToProfile(true);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const isDirect = params.get("direct") === "1";
    if (isDirect) {
      try {
        const stored = sessionStorage.getItem("directBookingSummary");
        sessionStorage.removeItem("directBookingSummary");
        if (stored) {
          const parsed = JSON.parse(stored);
          setStatus("paid");
          setMessage(
            parsed.cart && parsed.count > 1
              ? "Dina anmälningar är registrerade."
              : "Din anmälan är registrerad."
          );
          const parsedNames = Array.isArray(parsed.names)
            ? parsed.names
            : parsed.name
              ? [parsed.name]
              : [];
          setSummary({
            name:
              parsed.name ||
              (parsedNames.length > 0 ? parsedNames.join(", ") : null),
            names: parsedNames,
            email: parsed.email ?? null,
            ticket: parsed.ticket || (parsed.cart ? `${parsed.count} anmälningar` : "Anmälan"),
            total: typeof parsed.amount === "number" ? parsed.amount : (parsed.cart ? 0 : null),
            eventName: parsed.eventName,
            sellerName: parsed.sellerName || null,
            sellerOrgNumber: parsed.sellerOrgNumber || null,
            sellerAddress: parsed.sellerAddress || null,
            issuerName: parsed.issuerName || null,
            issuerOrgNumber: parsed.issuerOrgNumber || null,
            issuerAddress: parsed.issuerAddress || null,
            orderNumber: parsed.orderNumber || null
          });
        } else {
          setStatus("paid");
          setMessage("Din anmälan är registrerad.");
        }
      } catch {
        setStatus("paid");
        setMessage("Din anmälan är registrerad.");
      }
      return;
    }
    const verifyTokenValue = params.get("token") || localStorage.getItem("pendingVerifyToken");
    if (!verifyTokenValue) {
      try {
        if (sessionStorage.getItem("paymentReturnTo") === "profile") {
          window.location.replace("/admin?section=profile");
          return;
        }
      } catch {
        /* ignore */
      }
      setStatus("missing");
      setMessage("Saknar betalnings-ID.");
      return;
    }
    const verify = async () => {
      const response = await fetch(`${API_BASE}/payments/verify?token=${encodeURIComponent(verifyTokenValue)}`);
      if (!response.ok) {
        throw new Error("Verify failed");
      }
      const data = await response.json();
      localStorage.removeItem("pendingVerifyToken");
      const paymentStatus = String(data.status || "pending").toLowerCase();
      const orderType = data.summary?.orderType;
      if (orderType === "premium") {
        setReturnToProfile(true);
      }
      if (paymentStatus === "paid") {
        setStatus("paid");
        if (data.summary?.orderType === "premium") {
          setMessage("Premium-abonnemang aktiverat. Du har nu full funktionalitet i ett år.");
        } else {
          const attendeeCount = Array.isArray(data.summary?.names)
            ? data.summary.names.filter(Boolean).length
            : data.summary?.name
              ? 1
              : 0;
          setMessage(
            attendeeCount > 1
              ? "Betalningen är genomförd. Dina anmälningar är registrerade."
              : "Betalningen är genomförd. Din anmälan är registrerad."
          );
        }
        if (data.summary) {
          setSummary(data.summary);
        }
        return;
      }
      setStatus(paymentStatus);
      if (paymentStatus === "canceled" || paymentStatus === "cancelled") {
        setMessage("Betalningen avbröts. Inget köp har genomförts.");
      } else if (paymentStatus === "expired") {
        setMessage("Betalningen har gått ut. Inget köp har genomförts.");
      } else if (paymentStatus === "failed") {
        setMessage("Betalningen misslyckades. Inget köp har genomförts.");
      } else {
        setMessage("Betalningen är inte genomförd ännu. Inget köp har genomförts.");
      }
    };
    verify().catch(() => {
      setStatus("error");
      setMessage("Kunde inte kontrollera betalningen.");
    });
  }, []);

  const formatSek = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "-";
    }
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
  const SERVICE_FEE_VAT_RATE_PERCENT = 25;
  const ticketTotal =
    typeof summary?.amount === "number" && Number.isFinite(summary.amount)
      ? summary.amount
      : null;
  const serviceFee =
    typeof summary?.serviceFee === "number" && Number.isFinite(summary.serviceFee)
      ? summary.serviceFee
      : 0;
  const totalAmount =
    typeof summary?.total === "number" && Number.isFinite(summary.total)
      ? summary.total
      : ticketTotal != null
        ? ticketTotal + serviceFee
        : null;
  const vatExempt = summary?.vatExempt === true;
  const vatRatePercent =
    typeof summary?.vatRatePercent === "number" && summary.vatRatePercent > 0
      ? summary.vatRatePercent
      : 25;
  const vatBreakdown = (() => {
    if (
      typeof summary?.netAmount === "number" &&
      typeof summary?.vatAmount === "number"
    ) {
      const ticket = ticketTotal ?? 0;
      const fee = serviceFee > 0 ? serviceFee : 0;
      const ticketVatVal = typeof summary.ticketVat === "number" ? summary.ticketVat : 0;
      const serviceFeeVatVal = typeof summary.serviceFeeVat === "number" ? summary.serviceFeeVat : 0;
      const ticketNetVal = vatExempt ? ticket : Math.round((ticket - ticketVatVal) * 100) / 100;
      const serviceFeeNetVal = Math.round((fee - serviceFeeVatVal) * 100) / 100;
      return {
        ticketVat: ticketVatVal,
        serviceFeeVat: serviceFeeVatVal,
        ticketNet: ticketNetVal,
        serviceFeeNet: serviceFeeNetVal,
        netAmount: summary.netAmount,
        vatAmount: summary.vatAmount,
        totalAmount:
          typeof summary.total === "number"
            ? summary.total
            : Math.round((summary.netAmount + summary.vatAmount) * 100) / 100
      };
    }
    const ticket = ticketTotal ?? 0;
    const fee = serviceFee > 0 ? serviceFee : 0;
    const ticketVat = vatExempt ? 0 : calcVatFromGrossIncl(ticket, vatRatePercent);
    const serviceFeeVat = calcVatFromGrossIncl(fee, SERVICE_FEE_VAT_RATE_PERCENT);
    const ticketNet = vatExempt ? ticket : Math.round((ticket - ticketVat) * 100) / 100;
    const serviceFeeNet = Math.round((fee - serviceFeeVat) * 100) / 100;
    return {
      ticketVat,
      serviceFeeVat,
      ticketNet,
      serviceFeeNet,
      netAmount: Math.round((ticketNet + serviceFeeNet) * 100) / 100,
      vatAmount: Math.round((ticketVat + serviceFeeVat) * 100) / 100,
      totalAmount: Math.round((ticket + fee) * 100) / 100
    };
  })();
  const { ticketVat, serviceFeeVat, ticketNet, serviceFeeNet, netAmount, vatAmount, totalAmount: receiptTotal } =
    vatBreakdown;
  const priceTableRows = [];
  if (ticketTotal != null && ticketTotal > 0) {
    priceTableRows.push({
      label: "Biljett",
      net: ticketNet,
      vatAmount: ticketVat,
      total: ticketTotal
    });
  }
  if (serviceFee > 0) {
    priceTableRows.push({
      label: "Serviceavgift",
      net: serviceFeeNet,
      vatAmount: serviceFeeVat,
      total: serviceFee
    });
  }
  const showVatExemptNote = vatExempt && ticketTotal != null && ticketTotal > 0;
  const orderNumber =
    summary?.orderNumber ||
    purchaseTime
      .toLocaleString("sv-SE", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
      })
      .replace(/\D/g, "");
  const hasPriceInfo = typeof totalAmount === "number" && totalAmount > 0;
  const attendeeNames = (() => {
    if (!summary) return [];
    if (Array.isArray(summary.names) && summary.names.length > 0) {
      return summary.names.map((n) => String(n || "").trim()).filter(Boolean);
    }
    if (summary.name) return [String(summary.name).trim()];
    return [];
  })();

  const isSubscriptionOrder =
    summary?.orderType === "premium" || returnToProfile;

  return (
    <div className="page">
      <div className="section payment-status">
        <div className={`status-card status-${status}`}>
          <div className="status-icon" aria-hidden="true">
            {status === "paid" ? "✓" : status === "error" ? "!" : "…"}
          </div>
          <div>
            <h2>Betalningsstatus</h2>
            <p className="status-message">{message || "Kontrollerar betalning..."}</p>
            {summary && status === "paid" ? (
              <div className="status-summary">
                {summary.eventName ? (
                  <div className="summary-row">
                    <span>Event</span>
                    <strong>{summary.eventName}</strong>
                  </div>
                ) : null}
                {summary?.orderType === "premium" ? (
                  <>
                    <div className="summary-row">
                      <span>Organisation</span>
                      <strong>{summary.organization || "-"}</strong>
                    </div>
                    <div className="summary-row">
                      <span>För- och efternamn</span>
                      <strong>
                        {[summary.firstName, summary.lastName].filter(Boolean).join(" ") || "-"}
                      </strong>
                    </div>
                  </>
                ) : (
                  <div className="summary-row summary-row-names">
                    <span>Namn</span>
                    <div className="summary-names-list">
                      {attendeeNames.length > 0 ? (
                        attendeeNames.map((personName, index) => (
                          <strong key={`${index}-${personName}`}>{personName}</strong>
                        ))
                      ) : (
                        <strong>-</strong>
                      )}
                    </div>
                  </div>
                )}
                <div className="summary-row">
                  <span>Biljett</span>
                  <strong>{summary.ticket || "-"}</strong>
                </div>
                {hasPriceInfo ? (
                  <>
                    {ticketTotal != null ? (
                      <div className="summary-row">
                        <span>Summa (exkl. serviceavgift)</span>
                        <strong>{formatSek(ticketTotal)}</strong>
                      </div>
                    ) : null}
                    {serviceFee > 0 ? (
                      <div className="summary-row">
                        <span>Serviceavgift</span>
                        <strong>{formatSek(serviceFee)}</strong>
                      </div>
                    ) : null}
                    <div className="summary-row">
                      <span>Totalbelopp</span>
                      <strong>{formatSek(totalAmount)}</strong>
                    </div>
                    {summary.discountPercent ? (
                      <div className="summary-row">
                        <span>Rabatt</span>
                        <strong>{summary.discountPercent}%</strong>
                      </div>
                    ) : null}
                  </>
                ) : null}
                {summary.email ? (
                  <p className="muted summary-note">
                    Bekräftelsemail skickas till {summary.email}.
                  </p>
                ) : null}
                <p className="muted summary-note">
                  Om du inte hittar bekräftelsen, kontrollera även din skräppost.
                </p>
                {hasPriceInfo ? (
                  <>
                  <div className="receipt">
                    <h3>Kvitto</h3>
                    <div className="receipt-row">
                      <span>Datum & tid</span>
                      <strong>
                        {purchaseTime.toLocaleString("sv-SE", {
                          year: "numeric",
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit"
                        })}
                      </strong>
                    </div>
                    <div className="receipt-row">
                      <span>Ordernummer</span>
                      <strong>{orderNumber}</strong>
                    </div>
                    {summary.eventName ? (
                      <div className="receipt-row">
                        <span>Event</span>
                        <strong>{summary.eventName}</strong>
                      </div>
                    ) : null}
                    <div className="receipt-row">
                      <span>Betalning</span>
                      <strong>Online</strong>
                    </div>
                    <div className="receipt-row">
                      <span>Säljare</span>
                      <strong>{summary.sellerName || "–"}</strong>
                    </div>
                    {summary.sellerOrgNumber ? (
                      <div className="receipt-row">
                        <span>Organisationsnummer</span>
                        <strong>{summary.sellerOrgNumber}</strong>
                      </div>
                    ) : null}
                    {summary.sellerAddress ? (
                      <div className="receipt-row">
                        <span>Adress</span>
                        <strong>{summary.sellerAddress}</strong>
                      </div>
                    ) : null}
                    {summary.ticket ? (
                      <div className="receipt-row">
                        <span>Biljett</span>
                        <strong>{summary.ticket}</strong>
                      </div>
                    ) : null}
                    {summary.discountPercent ? (
                      <div className="receipt-row">
                        <span>Rabatt</span>
                        <strong>{summary.discountPercent}%</strong>
                      </div>
                    ) : null}
                    <div className="receipt-divider" aria-hidden="true" />
                    <table className="receipt-price-table">
                      <thead>
                        <tr>
                          <th scope="col">Beskrivning</th>
                          <th scope="col">Exkl.moms</th>
                          <th scope="col">Moms</th>
                          <th scope="col">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {priceTableRows.map((row) => (
                          <tr key={row.label}>
                            <th scope="row">{row.label}</th>
                            <td>{formatSek(row.net)}</td>
                            <td>{formatSek(row.vatAmount)}</td>
                            <td>{formatSek(row.total)}</td>
                          </tr>
                        ))}
                        <tr className="receipt-price-table-total">
                          <th scope="row">Totalt att betala</th>
                          <td>{formatSek(netAmount)}</td>
                          <td />
                          <td>{formatSek(receiptTotal ?? totalAmount)}</td>
                        </tr>
                      </tbody>
                    </table>
                    {showVatExemptNote ? (
                      <p className="receipt-price-footnote">* Momsbefriad verksamhet (biljett).</p>
                    ) : null}
                  </div>
                  <div className="receipt-issuer-note">
                    <div className="receipt-issuer-note-row">
                      <span>Biljett såld genom</span>
                      <em>{summary.issuerName || "Lonetec AB"}</em>
                    </div>
                    {summary.issuerOrgNumber ? (
                      <div className="receipt-issuer-note-row">
                        <span>Organisationsnummer</span>
                        <em>{summary.issuerOrgNumber}</em>
                      </div>
                    ) : null}
                    {summary.issuerAddress ? (
                      <div className="receipt-issuer-note-row">
                        <span>Adress</span>
                        <em>{summary.issuerAddress}</em>
                      </div>
                    ) : null}
                  </div>
                  </>
                ) : (
                  <div className="receipt receipt-confirmation-only">
                    <div className="receipt-row">
                      <span>Ordernummer</span>
                      <strong>{orderNumber}</strong>
                    </div>
                    <div className="receipt-row">
                      <span>Datum & tid</span>
                      <strong>
                        {purchaseTime.toLocaleString("sv-SE", {
                          year: "numeric",
                          month: "2-digit",
                          day: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit"
                        })}
                      </strong>
                    </div>
                    {summary.eventName ? (
                      <div className="receipt-row">
                        <span>Event</span>
                        <strong>{summary.eventName}</strong>
                      </div>
                    ) : null}
                    {summary.sellerName ? (
                      <div className="receipt-row">
                        <span>Arrangör</span>
                        <strong>{summary.sellerName}</strong>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
            {status !== "loading" && isSubscriptionOrder ? (
              <div className="payment-status-actions">
                <button
                  type="button"
                  className="button"
                  onClick={() => goToAdminSection("profile", status === "paid" ? "" : status || "pending")}
                >
                  Tillbaka till profilen
                </button>
                {status !== "paid" ? (
                  <p className="muted payment-status-actions-note">
                    {status === "pending" || status === "open"
                      ? "Betalningen är inte klar. Om du avbröt betalningen har inget köp genomförts – gå tillbaka till profilen och försök igen vid behov."
                      : "Inget köp har genomförts. Gå tillbaka till profilen och försök igen vid behov."}
                  </p>
                ) : (
                  <p className="muted payment-status-actions-note">
                    Kvitto skickas som PDF till din e-post. Du behöver inte stänga denna sida.
                  </p>
                )}
              </div>
            ) : status === "paid" ? (
              <p className="muted">Du kan nu stänga denna sida.</p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

function AdminCheckInPage({ linkToken = "", sessionToken = "", presetEventName = "", onSessionExpired } = {}) {
  const linkMode = Boolean(linkToken);
  const params = new URLSearchParams(window.location.search);
  const eventId = linkMode ? "link" : params.get("eventId");
  const [token] = useState(() => (linkMode ? sessionToken : localStorage.getItem("adminToken") || ""));
  const checkInEndpoint = (action) =>
    linkMode
      ? `${API_BASE}/check-in/${encodeURIComponent(linkToken)}/${action}`
      : `${API_BASE}/admin/events/${eventId}/check-in/${action}`;
  const sessionRejected = (res, data) => {
    if (linkMode && (res.status === 401 || res.status === 423 || res.status === 403)) {
      onSessionExpired?.({
        message: data?.error || "",
        blocked: res.status === 403 || res.status === 423
      });
      return true;
    }
    return false;
  };
  const [eventName, setEventName] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const [modalMatches, setModalMatches] = useState(null);
  const [formInfo, setFormInfo] = useState(null);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchBusy, setSearchBusy] = useState(false);
  const html5Ref = useRef(null);
  /** Pausar avläsning (samma QR flera gånger / medan modal är öppen). Sätts true innan pause, false först efter lyckad resume. */
  const decodeSuppressedRef = useRef(false);
  const readerDomId = useMemo(
    () => `admin-checkin-qr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`,
    []
  );

  const showToast = (message, ms = 2800, ok = false) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ message, ok });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, ms);
  };

  useEffect(
    () => () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (linkMode) {
      setEventName(presetEventName || "");
      return;
    }
    if (!token || !eventId) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const r = await fetch(`${API_BASE}/admin/events`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const d = await r.json();
        if (cancelled) {
          return;
        }
        const ev = (d.events || []).find((e) => String(e.id) === String(eventId));
        setEventName(ev?.name || "");
      } catch {
        if (!cancelled) {
          setEventName("");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, eventId, linkMode, presetEventName]);

  useEffect(() => {
    document.title = "QR-incheckning";
    return () => {
      document.title = SITE_TITLE;
    };
  }, []);

  const resumeScanner = () => {
    const scanner = html5Ref.current;
    try {
      if (scanner) {
        scanner.resume();
      }
    } catch {
      /* Inte pausad (t.ex. dubbel resume eller avbruten init) — ignoreras */
    } finally {
      decodeSuppressedRef.current = false;
    }
  };

  const pauseScanner = () => {
    decodeSuppressedRef.current = true;
    try {
      html5Ref.current?.pause(true);
    } catch {
      decodeSuppressedRef.current = false;
    }
  };

  useEffect(() => {
    if (!token || !eventId) {
      return;
    }
    let cancelled = false;
    const html5 = new Html5Qrcode(readerDomId);
    html5Ref.current = html5;
    setCameraError("");
    const cfg = { fps: 8, qrbox: { width: 260, height: 260 } };

    html5.start(
      { facingMode: "environment" },
      cfg,
      async (decodedText) => {
        if (decodeSuppressedRef.current) {
          return;
        }
        decodeSuppressedRef.current = true;
        const scannerInst = html5Ref.current;
        if (!scannerInst) {
          decodeSuppressedRef.current = false;
          return;
        }
        try {
          scannerInst.pause(true);
        } catch {
          decodeSuppressedRef.current = false;
          return;
        }

        try {
          const res = await fetch(checkInEndpoint("scan"), {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ raw: decodedText })
          });
          let data = null;
          try {
            data = await res.json();
          } catch {
            data = null;
          }
          if (sessionRejected(res, data)) {
            return;
          }
          if (cancelled) {
            resumeScanner();
            return;
          }
          if (!data?.ok) {
            const msg =
              data?.error === "biljett finns ej" ? "Biljett finns ej" : data?.error || "Okänt fel";
            showToast(msg);
            resumeScanner();
            return;
          }
          const matches = data.matches || [];
          setModalMatches(matches);
        } catch {
          if (!cancelled) {
            showToast("Nätverksfel");
          }
          resumeScanner();
        }
      },
      () => {}
    ).catch(() => {
      if (!cancelled) {
        setCameraError(
          "Kunde inte starta kameran. Tillåt kamera i webbläsaren och använd säker anslutning (HTTPS)."
        );
      }
    });

    return () => {
      cancelled = true;
      html5Ref.current = null;
      void (async () => {
        try {
          await html5.stop();
        } catch {
          /* Inte startad / redan stoppad – vanligt i React Strict Mode och vid snabb navigering */
        }
        try {
          html5.clear();
        } catch {
          /* ignore */
        }
      })();
    };
  }, [token, eventId, readerDomId, linkMode, linkToken]);

  useEffect(() => {
    if (modalMatches) {
      setSelectedIds(new Set());
    }
  }, [modalMatches]);

  const toggleSelectId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  useEffect(() => {
    if (!modalMatches) {
      return;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [modalMatches]);

  const closeModal = () => {
    setModalMatches(null);
    setFormInfo(null);
    setSelectedIds(new Set());
    resumeScanner();
  };

  const openMatchesModal = (matches) => {
    setModalMatches(matches);
  };

  const handleSearchSubmit = async (event) => {
    event.preventDefault();
    const query = searchQuery.trim();
    if (query.length < 2 || searchBusy) {
      return;
    }
    pauseScanner();
    setSearchBusy(true);
    try {
      const res = await fetch(checkInEndpoint("search"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ query })
      });
      let data = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }
      if (sessionRejected(res, data)) {
        return;
      }
      if (!data?.ok) {
        const msg =
          data?.error === "ingen träff"
            ? "Ingen träff"
            : data?.error === "Ange minst 2 tecken."
              ? "Ange minst 2 tecken"
              : data?.error || "Sökning misslyckades";
        showToast(msg);
        resumeScanner();
        return;
      }
      openMatchesModal(data.matches || []);
    } catch {
      showToast("Nätverksfel");
      resumeScanner();
    } finally {
      setSearchBusy(false);
    }
  };

  const handleConfirmCheckIn = async () => {
    const todo = (modalMatches || []).filter((m) => !m.checkedIn);
    const bookingIds = todo.filter((m) => selectedIds.has(m.id)).map((m) => m.id);
    if (bookingIds.length === 0) {
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(checkInEndpoint("confirm"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ bookingIds })
      });
      const data = await res.json();
      if (sessionRejected(res, data)) {
        return;
      }
      if (!data.ok) {
        showToast(data.error || "Kunde inte checka in");
      } else {
        const n = data.count ?? bookingIds.length;
        showToast(n > 1 ? `Incheckade (${n})` : "Incheckad", 1400, true);
      }
    } catch {
      showToast("Nätverksfel");
    } finally {
      setBusy(false);
      closeModal();
    }
  };

  if (!eventId) {
    return (
      <div className="page admin-checkin-page">
        <p className="admin-error">Saknar event. Öppna sidan från fliken QR-kod incheckning.</p>
        <a href="/admin" className="button">
          Till admin
        </a>
      </div>
    );
  }

  if (!token) {
    return (
      <div className="page admin-checkin-page">
        <p className="admin-error">Du måste vara inloggad.</p>
        <a href="/admin" className="button">
          Logga in
        </a>
      </div>
    );
  }

  const orderLabel = modalMatches?.[0]?.orderNumber ?? "";
  const renderFormInfoButton = (match) =>
    Array.isArray(match.formAnswers) && match.formAnswers.length > 0 ? (
      <button
        type="button"
        className="admin-checkin-info-btn"
        aria-label={`Visa formulärsvar för ${match.name}`}
        onClick={() => setFormInfo(match)}
      >
        i
      </button>
    ) : null;
  const showOrderPerMatch =
    modalMatches != null &&
    new Set(modalMatches.map((m) => m.orderNumber).filter(Boolean)).size > 1;
  const todoMatches = modalMatches ? modalMatches.filter((m) => !m.checkedIn) : [];
  const doneMatches = modalMatches ? modalMatches.filter((m) => m.checkedIn) : [];
  const selectedTodoCount = todoMatches.filter((m) => selectedIds.has(m.id)).length;
  const hasOpenToCheckIn = todoMatches.length > 0;

  return (
    <div className="page admin-checkin-page">
      <header className="admin-checkin-header">
        <h1>Incheckning</h1>
        {eventName ? <p className="admin-checkin-event-name">{eventName}</p> : null}
        <p className="muted admin-checkin-hint">
          Håll biljettens QR-kod i kameran, eller sök manuellt nedan. Gäller endast detta event.
        </p>
      </header>

      {cameraError ? <p className="admin-error">{cameraError}</p> : null}

      <div id={readerDomId} className="admin-checkin-viewport" />

      <section className="admin-checkin-search" aria-label="Manuell incheckning">
        <p className="muted admin-checkin-search-label">Saknar QR-kod? Sök på namn, e-post eller ordernummer.</p>
        <form className="admin-checkin-search-form" onSubmit={handleSearchSubmit}>
          <input
            type="search"
            className="admin-checkin-search-input"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="T.ex. namn eller ordernummer"
            autoComplete="off"
            enterKeyHint="search"
            disabled={searchBusy}
          />
          <button
            type="submit"
            className="button admin-checkin-search-button"
            disabled={searchBusy || searchQuery.trim().length < 2}
          >
            {searchBusy ? "…" : "Sök"}
          </button>
        </form>
      </section>

      {toast
        ? createPortal(
            <div
              className={`admin-checkin-toast${toast.ok ? " admin-checkin-toast-ok" : ""}`}
              role="status"
            >
              {toast.ok ? (
                <span className="admin-checkin-toast-mark" aria-hidden>
                  ✓
                </span>
              ) : null}
              {toast.message}
            </div>,
            document.body
          )
        : null}

      {modalMatches
        ? createPortal(
            <div className="admin-checkin-modal-overlay admin-checkin-modal-fullpage" role="presentation">
              <div
                className="admin-checkin-modal admin-checkin-modal-fullpage"
                role="dialog"
                aria-modal="true"
                aria-labelledby="admin-checkin-dialog-title"
              >
                <div className="admin-checkin-modal-bar">
                  <button
                    type="button"
                    className="button button-outline admin-checkin-modal-close"
                    onClick={closeModal}
                  >
                    Stäng
                  </button>
                </div>
                <div className="admin-checkin-modal-scroll">
                  <h2 id="admin-checkin-dialog-title">Bekräfta incheckning</h2>
                  {orderLabel && !showOrderPerMatch ? (
                    <p className="admin-checkin-modal-order">
                      Ordernummer: <strong>{orderLabel}</strong>
                    </p>
                  ) : null}
                  {doneMatches.length > 0 ? (
                    <>
                      <p className="muted admin-checkin-modal-sub">Redan incheckade:</p>
                      <ul className="admin-checkin-name-stack admin-checkin-name-stack-muted">
                        {doneMatches.map((m) => (
                          <li key={m.id} className="admin-checkin-person">
                            <div className="admin-checkin-name-row">
                              <span className="admin-checkin-line-name">
                                <span aria-hidden className="admin-checkin-mini-check">
                                  ✓
                                </span>{" "}
                                {m.name}
                              </span>
                              {showOrderPerMatch && m.orderNumber ? (
                                <span className="admin-checkin-line-order">{m.orderNumber}</span>
                              ) : null}
                              {m.ticket ? <span className="admin-checkin-line-ticket">{m.ticket}</span> : null}
                            </div>
                            {renderFormInfoButton(m)}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {hasOpenToCheckIn ? (
                    <>
                      <p className="muted admin-checkin-modal-sub admin-checkin-modal-sub-spaced">
                        Markera vilka som har kommit och tryck sedan Checka in.
                      </p>
                      <ul className="admin-checkin-name-stack">
                        {todoMatches.map((m) => (
                          <li key={m.id} className="admin-checkin-person">
                            <label className="admin-checkin-name-row admin-checkin-checkbox-row">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(m.id)}
                                onChange={() => toggleSelectId(m.id)}
                              />
                              <span className="admin-checkin-checkbox-label">
                                <span className="admin-checkin-line-name">{m.name}</span>
                                {showOrderPerMatch && m.orderNumber ? (
                                  <span className="admin-checkin-line-order">{m.orderNumber}</span>
                                ) : null}
                                {m.ticket ? <span className="admin-checkin-line-ticket">{m.ticket}</span> : null}
                              </span>
                            </label>
                            {renderFormInfoButton(m)}
                          </li>
                        ))}
                      </ul>
                    </>
                  ) : (
                    <p className="muted admin-checkin-modal-all-done">
                      Alla biljetter för detta ordernummer är redan incheckade.
                    </p>
                  )}
                </div>
                <div className="admin-checkin-modal-actions">
                  {hasOpenToCheckIn ? (
                    <>
                      <button type="button" className="button button-outline" onClick={closeModal} disabled={busy}>
                        Avbryt
                      </button>
                      <button
                        type="button"
                        className="button"
                        onClick={handleConfirmCheckIn}
                        disabled={busy || selectedTodoCount === 0}
                      >
                        {busy ? "…" : selectedTodoCount > 1 ? `Checka in (${selectedTodoCount})` : "Checka in"}
                      </button>
                    </>
                  ) : (
                    <button type="button" className="button" onClick={closeModal}>
                      Stäng
                    </button>
                  )}
                </div>
              </div>
              {formInfo ? (
                <div
                  className="admin-checkin-info-overlay"
                  role="presentation"
                  onClick={() => setFormInfo(null)}
                >
                  <div
                    className="admin-checkin-info-panel"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="admin-checkin-info-title"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="admin-checkin-info-head">
                      <h3 id="admin-checkin-info-title">{formInfo.name}</h3>
                      <button
                        type="button"
                        className="button button-outline admin-checkin-info-close"
                        onClick={() => setFormInfo(null)}
                      >
                        Stäng
                      </button>
                    </div>
                    <div className="admin-checkin-info-scroll">
                      <ul className="admin-checkin-info-list">
                        {(formInfo.formAnswers || []).map((answer, index) => (
                          <li key={`${answer.label}-${index}`}>
                            <div className="admin-checkin-info-label">{answer.label}</div>
                            <p className="admin-checkin-info-value">{answer.value}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}
            </div>,
            document.body
          )
        : null}

      {linkMode ? null : (
        <footer className="admin-checkin-footer">
          <a href="/admin" className="link-button admin-checkin-footer-link">
            Tillbaka till admin
          </a>
        </footer>
      )}
    </div>
  );
}

function CheckInLinkPage({ linkToken }) {
  const storageKey = `checkinAccess:${linkToken}`;
  const [sessionToken, setSessionToken] = useState(() => {
    try {
      return sessionStorage.getItem(storageKey) || "";
    } catch {
      return "";
    }
  });
  const [eventName, setEventName] = useState("");
  const [locked, setLocked] = useState(false);
  const [missing, setMissing] = useState(false);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [attemptsLeft, setAttemptsLeft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    document.title = "QR-incheckning";
    return () => {
      document.title = SITE_TITLE;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/check-in/${encodeURIComponent(linkToken)}`);
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setEventName(data.eventName || "");
          setMissing(true);
          setError(data.error || "Länken har gått ut. Fråga efter en ny giltig länk.");
          return;
        }
        setEventName(data.eventName || "");
        setLocked(Boolean(data.locked));
        if (data.locked) {
          setError("Länken är låst. Be arrangören skapa en ny länk.");
        }
        setAttemptsLeft(data.attemptsLeft ?? null);
      } catch {
        if (!cancelled) setError("Kunde inte öppna incheckningen.");
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [linkToken]);

  const clearSession = () => {
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
    setSessionToken("");
  };

  const submitPin = async (event) => {
    event.preventDefault();
    if (busy || locked || missing) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${API_BASE}/check-in/${encodeURIComponent(linkToken)}/pin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.session) {
        setLocked(Boolean(data.locked));
        setAttemptsLeft(data.attemptsLeft ?? null);
        setError(data.error || "Fel pinkod.");
        return;
      }
      try {
        sessionStorage.setItem(storageKey, data.session);
      } catch {
        /* ignore */
      }
      setSessionToken(data.session);
    } catch {
      setError("Nätverksfel");
    } finally {
      setBusy(false);
    }
  };

  if (!loaded) {
    return (
      <div className="page admin-checkin-page">
        <header className="admin-checkin-header">
          <h1>Incheckning</h1>
          <p className="muted">Laddar…</p>
        </header>
      </div>
    );
  }

  if (sessionToken && !locked && !missing) {
    return (
      <AdminCheckInPage
        linkToken={linkToken}
        sessionToken={sessionToken}
        presetEventName={eventName}
        onSessionExpired={(info) => {
          clearSession();
          setError(info?.message || "Logga in med pinkoden igen.");
          if (info?.blocked) setMissing(true);
        }}
      />
    );
  }

  return (
    <div className="page admin-checkin-page">
      <header className="admin-checkin-header">
        <h1>Incheckning</h1>
        {eventName ? <p className="admin-checkin-event-name">{eventName}</p> : null}
        {!missing && !locked ? (
          <p className="muted admin-checkin-hint">Fyll i pinkoden du fått av arrangören.</p>
        ) : null}
      </header>
      {!loaded ? <p className="muted">Laddar…</p> : null}
      {loaded && (missing || locked) ? <p className="admin-error">{error}</p> : null}
      {loaded && !missing && !locked ? (
        <form className="admin-checkin-pin-form" onSubmit={submitPin}>
          <label className="field">
            <span className="field-label">Pinkod</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={4}
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))}
            />
          </label>
          {error ? <p className="admin-error">{error}</p> : null}
          {attemptsLeft != null ? (
            <p className="muted">{attemptsLeft} försök kvar av 10.</p>
          ) : null}
          <button className="button" type="submit" disabled={busy || pin.length !== 4}>
            {busy ? "…" : "Fortsätt"}
          </button>
        </form>
      ) : null}
    </div>
  );
}

const AdminPage = () => {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(() => localStorage.getItem("adminToken") || "");
  const [usersExist, setUsersExist] = useState(false);
  const [usersExistLoaded, setUsersExistLoaded] = useState(false);
  const [userForm, setUserForm] = useState({ username: "", password: "", confirm: "", email: "" });
  const [verificationEmailSent, setVerificationEmailSent] = useState("");
  const [userLoading, setUserLoading] = useState(false);
  const [authView, setAuthView] = useState("login");
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotMessage, setForgotMessage] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [deviceChallenge, setDeviceChallenge] = useState(null);
  const [deviceCode, setDeviceCode] = useState("");
  const [deviceCodeLoading, setDeviceCodeLoading] = useState(false);
  const [events, setEvents] = useState([]);
  const [sharedEvents, setSharedEvents] = useState([]);
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [eventShares, setEventShares] = useState([]);
  const [eventSharesLoading, setEventSharesLoading] = useState(false);
  const [shareEmail, setShareEmail] = useState("");
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [shareRemovingId, setShareRemovingId] = useState(null);
  const [shareError, setShareError] = useState("");
  const [shareNotice, setShareNotice] = useState("");
  const shareRequestEventIdRef = useRef("");
  const [selectedEventId, setSelectedEventId] = useState("");
  const [assistOrgUserId, setAssistOrgUserId] = useState("");
  const [assistEvents, setAssistEvents] = useState([]);
  const [assistEventsLoading, setAssistEventsLoading] = useState(false);
  const [assistEventsError, setAssistEventsError] = useState("");
  const [assistedEvent, setAssistedEvent] = useState(null);
  const [assistOrgLabel, setAssistOrgLabel] = useState("");
  const [assistOwnerVatExempt, setAssistOwnerVatExempt] = useState(false);
  const [eventForm, setEventForm] = useState({
    name: "",
    dateType: "single",
    singleDate: "",
    startDate: "",
    endDate: "",
    vatRatePercent: 25
  });
  const [eventVatRateInput, setEventVatRateInput] = useState(25);
  const [eventVatRateSaving, setEventVatRateSaving] = useState(false);
  const [eventLoading, setEventLoading] = useState(false);
  const [eventListFrom, setEventListFrom] = useState(defaultEventListFromDate);
  const [eventListTo, setEventListTo] = useState("");
  const [sharedEventListFrom, setSharedEventListFrom] = useState(sharedEventListFromDate);
  const [sharedEventListTo, setSharedEventListTo] = useState("");
  const [bookings, setBookings] = useState([]);
  const [programItems, setProgramItems] = useState([]);
  const [programForm, setProgramForm] = useState({ time: "", description: "" });
  const [editingId, setEditingId] = useState(null);
  const [draggingId, setDraggingId] = useState(null);
  const [place, setPlace] = useState({ address: "", description: "" });
  const [heroImageError, setHeroImageError] = useState(false);
  const [placeForm, setPlaceForm] = useState({ address: "", description: "" });
  const [placeInputDirty, setPlaceInputDirty] = useState(false);
  const [placeAddressSuggestions, setPlaceAddressSuggestions] = useState([]);
  const [placeAddressSuggestionsLoading, setPlaceAddressSuggestionsLoading] = useState(false);
  const [placeAddressSuggestionsOpen, setPlaceAddressSuggestionsOpen] = useState(false);
  const placeAddressSuggestionsRef = useRef(null);
  const placeAddressDebounceRef = useRef(null);
  const placeAddressAbortRef = useRef(null);
  const [speakerForm, setSpeakerForm] = useState({ name: "", bio: "", image: null });
  const [speakers, setSpeakers] = useState([]);
  const [speakerEditingId, setSpeakerEditingId] = useState(null);
  const [partnerForm, setPartnerForm] = useState({ url: "", image: null });
  const [partners, setPartners] = useState([]);
  const [galleryImages, setGalleryImages] = useState([]);
  const [partnerEditingId, setPartnerEditingId] = useState(null);
  const [heroForm, setHeroForm] = useState({ title: "", bodyHtml: "" });
  const [heroImageUrl, setHeroImageUrl] = useState("");
  const [heroVideoUrl, setHeroVideoUrl] = useState("");
  const [heroBackgroundKind, setHeroBackgroundKind] = useState("image");
  const [heroMediaUploading, setHeroMediaUploading] = useState(false);
  const [heroOverlay, setHeroOverlay] = useState(() => heroOverlayFromData({}));
  const heroEditorRef = useRef(null);
  const faqEditorRef = useRef(null);
  const programTimeEditorRef = useRef(null);
  const programDescriptionEditorRef = useRef(null);
  const speakerImageInputRef = useRef(null);
  const partnerImageInputRef = useRef(null);
  const galleryImageInputRef = useRef(null);
  const [pricesAdmin, setPricesAdmin] = useState([]);
  const [priceForm, setPriceForm] = useState(emptyPriceForm);
  const [priceEditingId, setPriceEditingId] = useState(null);
  const [discounts, setDiscounts] = useState([]);
  const [discountForm, setDiscountForm] = useState({
    code: "",
    percent: "",
    maxUses: "",
    expiresAt: ""
  });
  const [discountEditingId, setDiscountEditingId] = useState(null);
  const [testEmail, setTestEmail] = useState("");
  const [testEmailType, setTestEmailType] = useState("booking_receipt");
  const [testEmailNotice, setTestEmailNotice] = useState("");
  const [testEmailError, setTestEmailError] = useState("");
  const [bookingsPage, setBookingsPage] = useState(1);
  const [bookingsSearchQuery, setBookingsSearchQuery] = useState("");
  const [choiceColumnFilters, setChoiceColumnFilters] = useState({});
  const [openChoiceFilterId, setOpenChoiceFilterId] = useState(null);
  const choiceFilterMenuRef = useRef(null);
  const [excelExportOpen, setExcelExportOpen] = useState(false);
  const [excelSplitChoices, setExcelSplitChoices] = useState(false);
  const [excelExporting, setExcelExporting] = useState(false);
  const [bookingsPdfExporting, setBookingsPdfExporting] = useState(false);
  const [bookingsPdfModalOpen, setBookingsPdfModalOpen] = useState(false);
  const [bookingsPdfFields, setBookingsPdfFields] = useState(BOOKINGS_PDF_DEFAULT_FIELDS);
  const [bookingsRefreshLoading, setBookingsRefreshLoading] = useState(false);
  const [refundModal, setRefundModal] = useState(null);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [voidModal, setVoidModal] = useState(null);
  const [voidSubmitting, setVoidSubmitting] = useState(false);
  const [receiptModal, setReceiptModal] = useState(null);
  const [bookingsInfoModalOpen, setBookingsInfoModalOpen] = useState(false);
  const [sort, setSort] = useState({ key: "created_at", dir: "desc" });
  const [error, setError] = useState("");
  const [toastMessage, setToastMessage] = useState("");
  const toastTimeoutRef = useRef(null);
  const showToast = (message, ms = 5000) => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToastMessage(message);
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage("");
      toastTimeoutRef.current = null;
    }, ms);
  };
  const [vatRateHelpOpen, setVatRateHelpOpen] = useState(false);
  const [subscriptionPlanInfoOpen, setSubscriptionPlanInfoOpen] = useState(false);
  const [subscriptionSamePlanNotice, setSubscriptionSamePlanNotice] = useState(false);
  const [loading, setLoading] = useState(false);
  const [backendStatus, setBackendStatus] = useState("checking");
  const [dbStatus, setDbStatus] = useState("checking");
  const [statusMessage, setStatusMessage] = useState("");
  const [adminSection, setAdminSection] = useState("bookings");
  const [checkInAccess, setCheckInAccess] = useState(null);
  const [checkInAccessError, setCheckInAccessError] = useState("");
  const [checkInAccessBusy, setCheckInAccessBusy] = useState(false);
  const [checkInRegenerateConfirm, setCheckInRegenerateConfirm] = useState(false);
  const [checkInMailTo, setCheckInMailTo] = useState("");
  const [checkInMailBusy, setCheckInMailBusy] = useState(false);
  const [checkInMailMessage, setCheckInMailMessage] = useState("");
  const [checkInMailError, setCheckInMailError] = useState("");
  const [adminPanelTab, setAdminPanelTab] = useState("start");
  const [ekonomiSubTab, setEkonomiSubTab] = useState("payments");
  const [statusSubTab, setStatusSubTab] = useState("visitors");
  const [serviceFeeTierFormRows, setServiceFeeTierFormRows] = useState(() => serviceFeeTiersToFormRows());
  const [serviceFeeTierLines, setServiceFeeTierLines] = useState(() => buildServiceFeeTierLines());
  const [serviceFeeTierLoading, setServiceFeeTierLoading] = useState(false);
  const [serviceFeeTierSaving, setServiceFeeTierSaving] = useState(false);
  const [serviceFeeTierMessage, setServiceFeeTierMessage] = useState("");
  const [eventSettingsTab, setEventSettingsTab] = useState("general");
  const [frontpageTab, setFrontpageTab] = useState("order");
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const adminMenuTimerRef = useRef(null);
  const adminUsername = useMemo(() => {
    if (!token) return null;
    try {
      const payload = JSON.parse(atob(token.split(".")[1] || ""));
      return (payload.username || "").toLowerCase() || null;
    } catch {
      return null;
    }
  }, [token]);
  const [isAdminUser, setIsAdminUser] = useState(false);
  const adminUserId = useMemo(() => {
    if (!token) return null;
    try {
      const payload = JSON.parse(atob(token.split(".")[1] || ""));
      const id = Number(payload.userId);
      return Number.isFinite(id) ? id : null;
    } catch {
      return null;
    }
  }, [token]);
  const ownSelectedEvent = events.find((item) => String(item.id) === String(selectedEventId)) || null;
  const sharedSelectedEvent = sharedEvents.find((item) => String(item.id) === String(selectedEventId)) || null;
  const selectedEvent =
    ownSelectedEvent ||
    sharedSelectedEvent ||
    (assistedEvent && String(assistedEvent.id) === String(selectedEventId) ? assistedEvent : null);
  const isSharedWithMeEvent = Boolean(sharedSelectedEvent && !ownSelectedEvent);
  const isAssistingOrganizationEvent = Boolean(selectedEvent && !ownSelectedEvent && !isSharedWithMeEvent);
  const [bookingColumnVisibility, setBookingColumnVisibility] = useState(() => ({
    ...DEFAULT_BOOKING_COLUMN_VISIBILITY
  }));
  const [bookingColumnModalOpen, setBookingColumnModalOpen] = useState(false);
  const [bookingCustomFieldVisibility, setBookingCustomFieldVisibility] = useState({});
  const [adminSectionVisibility, setAdminSectionVisibility] = useState({
    showProgram: true,
    showPlace: true,
    showText: true,
    showSpeakers: true,
    showPartners: true,
    showName: true,
    showEmail: true,
    showPhone: true,
    showCity: true,
    showOrganization: true,
    showTranslate: true,
    showDiscountCode: true,
    showFaq: false,
    showGallery: false,
    showFormButton: false,
    showSocial: false,
    invertText: false,
    invertProgram: false,
    invertFaq: false,
    invertSpeakers: false,
    invertPartners: false,
    invertGallery: false,
    invertPlace: false,
    invertFormButton: false,
    invertSocial: false,
    showContact: false,
    invertContact: false
  });
  const [adminSectionLabels, setAdminSectionLabels] = useState({
    program: "",
    speakers: "",
    partners: "",
    faq: "",
    gallery: "",
    formButton: "",
    social: "",
    contact: ""
  });
  const [adminFaqText, setAdminFaqText] = useState("");
  const [adminFaqCollapse, setAdminFaqCollapse] = useState(false);
  const [adminSpeakersLayout, setAdminSpeakersLayout] = useState("grid");
  const [adminGalleryMode, setAdminGalleryMode] = useState("grid");
  const [adminFormButtonWidth, setAdminFormButtonWidth] = useState("wide");
  const [adminTranslateDefaultLanguage, setAdminTranslateDefaultLanguage] = useState("sv");
  const [adminSocial, setAdminSocial] = useState({
    instagramUrl: "",
    facebookUrl: "",
    linkedinUrl: "",
    showInstagram: true,
    showFacebook: true,
    showLinkedin: true,
    iconStyle: "color",
    iconShape: "rounded",
    caption: ""
  });
  const [adminContact, setAdminContact] = useState(emptyContact);
  const DEFAULT_SECTION_ORDER = ["text", "formButton", "program", "faq", "form", "speakers", "partners", "gallery", "social", "place", "contact"];
  const [adminSectionOrder, setAdminSectionOrder] = useState([...DEFAULT_SECTION_ORDER]);
  const [adminFormFieldOrder, setAdminFormFieldOrder] = useState([]);
  const [pendingTheme, setPendingTheme] = useState("default");
  const [themeSaving, setThemeSaving] = useState(false);
  const [registrationDeadlineInput, setRegistrationDeadlineInput] = useState("");
  const [registrationDeadlineSaving, setRegistrationDeadlineSaving] = useState(false);
  const [eventConfirmationNoteInput, setEventConfirmationNoteInput] = useState("");
  const [eventDeleteConfirm, setEventDeleteConfirm] = useState(null);
  const [eventDeleteLoading, setEventDeleteLoading] = useState(false);
  const [eventDeleteBlockedMessage, setEventDeleteBlockedMessage] = useState("");
  const [systemStatus, setSystemStatus] = useState(null);
  const [systemStatusLoading, setSystemStatusLoading] = useState(false);
  const [homeVisitorRange, setHomeVisitorRange] = useState(() => visitorRangeForDays(7));
  const [homeVisitorPreset, setHomeVisitorPreset] = useState("7d");
  const [footerClickRange, setFooterClickRange] = useState(() => visitorRangeForDays(30));
  const [footerClickPreset, setFooterClickPreset] = useState("30d");
  const [eventVisitorRange, setEventVisitorRange] = useState(() => visitorRangeForDays(30));
  const [eventVisitorOrg, setEventVisitorOrg] = useState("");
  const [eventVisitorEvent, setEventVisitorEvent] = useState("");
  const [eventVisitorPage, setEventVisitorPage] = useState(1);
  const [visitorStats, setVisitorStats] = useState(null);
  const [visitorStatsLoading, setVisitorStatsLoading] = useState(false);
  const [visitorStatsError, setVisitorStatsError] = useState("");
  const [loginActivity, setLoginActivity] = useState([]);
  const [loginActivityLoading, setLoginActivityLoading] = useState(false);
  const [loginActivityError, setLoginActivityError] = useState("");
  useEffect(() => {
    document.title = SITE_TITLE;
  }, []);

  const loadSystemStatus = async (authToken) => {
    if (!authToken) return;
    setSystemStatusLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/system-status`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.ok) {
        setSystemStatus(data.status);
      } else {
        setSystemStatus(null);
      }
    } catch {
      setSystemStatus(null);
    } finally {
      setSystemStatusLoading(false);
    }
  };

  const loadLoginActivity = async (authToken) => {
    if (!authToken) return;
    setLoginActivityLoading(true);
    setLoginActivityError("");
    try {
      const response = await fetch(`${API_BASE}/admin/login-activity`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.ok) {
        setLoginActivity(Array.isArray(data.rows) ? data.rows : []);
      } else {
        setLoginActivity([]);
        setLoginActivityError(data.error || "Kunde inte hämta inloggningar.");
      }
    } catch {
      setLoginActivity([]);
      setLoginActivityError("Kunde inte hämta inloggningar.");
    } finally {
      setLoginActivityLoading(false);
    }
  };

  const loadVisitorStats = async (authToken, ranges) => {
    if (!authToken) return;
    const home = ranges?.home || homeVisitorRange;
    const events = ranges?.events || eventVisitorRange;
    const footer = ranges?.footer || footerClickRange;
    setVisitorStatsLoading(true);
    setVisitorStatsError("");
    try {
      const params = new URLSearchParams();
      if (home?.from) params.set("homeFrom", home.from);
      if (home?.to) params.set("homeTo", home.to);
      if (events?.from) params.set("eventFrom", events.from);
      if (events?.to) params.set("eventTo", events.to);
      if (footer?.from) params.set("footerFrom", footer.from);
      if (footer?.to) params.set("footerTo", footer.to);
      const response = await fetch(`${API_BASE}/admin/visitor-stats?${params.toString()}`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data?.ok) {
        setVisitorStats(data);
      } else {
        setVisitorStats(null);
        setVisitorStatsError(data.error || "Kunde inte hämta besöksstatistik.");
      }
    } catch {
      setVisitorStats(null);
      setVisitorStatsError("Kunde inte hämta besöksstatistik.");
    } finally {
      setVisitorStatsLoading(false);
    }
  };

  const visitorEventRows = useMemo(() => {
    const rows = visitorStats?.events?.rows || [];
    return rows.filter((row) => {
      if (eventVisitorOrg && row.organization !== eventVisitorOrg) return false;
      if (eventVisitorEvent && String(row.id) !== eventVisitorEvent) return false;
      return true;
    });
  }, [visitorStats, eventVisitorOrg, eventVisitorEvent]);
  const visitorEventOrgs = useMemo(() => {
    const names = new Set((visitorStats?.events?.rows || []).map((row) => row.organization || "–"));
    return [...names].sort((a, b) => a.localeCompare(b, "sv"));
  }, [visitorStats]);
  const visitorEventOptions = useMemo(() => {
    const rows = visitorStats?.events?.rows || [];
    return rows
      .filter((row) => !eventVisitorOrg || row.organization === eventVisitorOrg)
      .slice()
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "sv"));
  }, [visitorStats, eventVisitorOrg]);
  const visitorEventPageCount = Math.max(1, Math.ceil(visitorEventRows.length / VISITOR_EVENT_PAGE_SIZE));
  const visitorEventPageSafe = Math.min(eventVisitorPage, visitorEventPageCount);
  const visitorEventPageRows = visitorEventRows.slice(
    (visitorEventPageSafe - 1) * VISITOR_EVENT_PAGE_SIZE,
    visitorEventPageSafe * VISITOR_EVENT_PAGE_SIZE
  );
  const homeVisitorGranularity = visitorStats?.home?.granularity === "hour" ? "hour" : "day";
  const homeVisitorChart = (visitorStats?.home?.series || []).map((point) => ({
    name:
      homeVisitorGranularity === "hour" && visitorRangeDayCountClient(visitorStats?.home) > 1
        ? formatVisitorTwoDayHour(point.label)
        : formatVisitorChartName(point.label, homeVisitorGranularity),
    label: point.label,
    uniqueCount: point.uniqueCount || 0,
    count: point.count || 0
  }));
  const footerClickChart = (visitorStats?.emailFooter?.series || []).map((point) => ({
    name: formatVisitorChartName(point.label, "day"),
    label: point.label,
    count: point.count || 0
  }));
  const homeLocationRows = (() => {
    const locations = visitorStats?.home?.locations || [];
    const total = locations.reduce((sum, row) => sum + (Number(row.count) || 0), 0);
    return locations.map((row) => ({
      ...row,
      label: homeCountryLabel(row.countryCode),
      percent: total > 0 ? Math.round((Number(row.count) / total) * 100) : 0
    }));
  })();
  useEffect(() => {
    if (eventVisitorPage > visitorEventPageCount) {
      setEventVisitorPage(visitorEventPageCount);
    }
  }, [eventVisitorPage, visitorEventPageCount]);

  useEffect(() => {
    if (!token || !isAdminUser || adminSection !== "admin" || adminPanelTab !== "status") {
      return undefined;
    }
    loadSystemStatus(token);
    loadVisitorStats(token);
    loadLoginActivity(token);
    return undefined;
  }, [token, isAdminUser, adminSection, adminPanelTab]);
  useEffect(() => {
    setPendingTheme(selectedEvent?.theme || "default");
  }, [selectedEvent?.theme, selectedEventId]);
  useEffect(() => {
    const raw = selectedEvent?.registration_deadline;
    setRegistrationDeadlineInput(raw ? String(raw).slice(0, 10) : "");
  }, [selectedEvent?.registration_deadline, selectedEventId]);
  useEffect(() => {
    const rawNote = selectedEvent?.confirmation_note;
    setEventConfirmationNoteInput(rawNote != null ? String(rawNote) : "");
  }, [selectedEvent?.confirmation_note, selectedEventId]);
  useEffect(() => {
    if (!selectedEvent) {
      setEventVatRateInput(25);
      return;
    }
    const n = Number(selectedEvent.vat_rate_percent);
    setEventVatRateInput([6, 12, 25].includes(n) ? n : 25);
  }, [selectedEventId, selectedEvent?.vat_rate_percent]);
  useEffect(() => {
    setEventSettingsTab("general");
    setFrontpageTab("order");
  }, [selectedEventId]);
  useEffect(() => {
    // Synka bara texteditorn när man går in på Text-fliken,
    // inte vid varje tecken, annars hoppar markören.
    if (adminSection === "frontpage" && frontpageTab === "text" && heroEditorRef.current) {
      heroEditorRef.current.innerHTML = heroForm.bodyHtml || "";
    }
  }, [adminSection, frontpageTab]);
  useEffect(() => {
    // Synka FAQ-editorn när man går in på FAQ-fliken eller byter event.
    // Uppdatera inte löpande vid varje tangenttryckning för att undvika att markören hoppar.
    if (adminSection === "frontpage" && frontpageTab === "faq" && faqEditorRef.current) {
      faqEditorRef.current.innerHTML = adminFaqText || "";
    }
  }, [adminSection, frontpageTab, selectedEventId]);
  useEffect(() => {
    const el = programTimeEditorRef.current;
    if (adminSection !== "frontpage" || frontpageTab !== "program" || !el) {
      return;
    }
    const nextHtml = programForm.time || "";
    // Skriv bara över när fältet inte är fokuserat, annars hoppar markören
    // medan man skriver. Detta synkar vid redigering, byte av event och
    // rensar fältet efter att en programpunkt sparats.
    if (document.activeElement !== el && el.innerHTML !== nextHtml) {
      el.innerHTML = nextHtml;
    }
  }, [adminSection, frontpageTab, selectedEventId, editingId, programForm.time]);
  useEffect(() => {
    const el = programDescriptionEditorRef.current;
    if (adminSection !== "frontpage" || frontpageTab !== "program" || !el) {
      return;
    }
    const nextHtml = programForm.description || "";
    if (document.activeElement !== el && el.innerHTML !== nextHtml) {
      el.innerHTML = nextHtml;
    }
  }, [adminSection, frontpageTab, selectedEventId, editingId, programForm.description]);
  useEffect(() => () => {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
  }, []);
  const [customFieldForm, setCustomFieldForm] = useState({
    label: "",
    fieldType: "",
    required: false,
    includeInConfirmation: false,
    options: ["", ""],
    maxChoices: 1,
    minChoices: 0
  });
  const [editingCustomFieldId, setEditingCustomFieldId] = useState(null);
  const [editingCustomFieldLabel, setEditingCustomFieldLabel] = useState("");
  const [editingCustomFieldVisible, setEditingCustomFieldVisible] = useState(true);
  const [editingCustomFieldRequired, setEditingCustomFieldRequired] = useState(false);
  const [editingCustomFieldIncludeInConfirmation, setEditingCustomFieldIncludeInConfirmation] = useState(false);
  const [editingCustomFieldOptions, setEditingCustomFieldOptions] = useState(["", ""]);
  const [editingCustomFieldMaxChoices, setEditingCustomFieldMaxChoices] = useState(1);
  const [editingCustomFieldMinChoices, setEditingCustomFieldMinChoices] = useState(0);
  const [customFieldPendingDelete, setCustomFieldPendingDelete] = useState(null);
  const [customFieldsAdmin, setCustomFieldsAdmin] = useState([]);
  useEffect(() => {
    setBookingCustomFieldVisibility((prev) => {
      const next = { ...prev };
      const ids = new Set(customFieldsAdmin.map((field) => String(field.id)));
      // Lägg till nya fält med default false (visas via Visa/dölj kolumner)
      customFieldsAdmin.forEach((field) => {
        const key = String(field.id);
        if (!(key in next)) {
          next[key] = field.field_type === "checkbox_multi" || field.field_type === "radio";
        }
      });
      // Ta bort fält som inte längre finns
      Object.keys(next).forEach((key) => {
        if (!ids.has(key)) {
          delete next[key];
        }
      });
      return next;
    });
  }, [customFieldsAdmin]);
  const [profileForm, setProfileForm] = useState({
    profileId: "",
    subscriptionPlan: "bas",
    firstName: "",
    lastName: "",
    organization: "",
    orgNumber: "",
    address: "",
    postalCode: "",
    city: "",
    email: "",
    phone: "",
    bgNumber: "",
    vatExempt: false
  });
  const profileShowsVatRate = isAssistingOrganizationEvent
    ? assistOwnerVatExempt !== true
    : isSharedWithMeEvent
      ? sharedSelectedEvent?.ownerVatExempt !== true
      : profileForm.vatExempt !== true;
  const [activeSubscriptionPlan, setActiveSubscriptionPlan] = useState("bas");
  const [organizerMessages, setOrganizerMessages] = useState([]);
  const [organizerMessagesOpen, setOrganizerMessagesOpen] = useState(false);
  const [organizerMessageDismissingId, setOrganizerMessageDismissingId] = useState(null);
  const [organizerMessageDismissError, setOrganizerMessageDismissError] = useState("");
  const [showPremiumConfirm, setShowPremiumConfirm] = useState(false);
  const [showPremiumAvslutaInfo, setShowPremiumAvslutaInfo] = useState(false);
  const [premiumReactivateLoading, setPremiumReactivateLoading] = useState(false);
  const [premiumPaymentLoading, setPremiumPaymentLoading] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: ""
  });
  const [profileLoading, setProfileLoading] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [companyLookupLoading, setCompanyLookupLoading] = useState(false);
  const [companyLookupError, setCompanyLookupError] = useState("");
  const [priceSectionError, setPriceSectionError] = useState("");
  const [payoutSummary, setPayoutSummary] = useState({ events: [], grandTotal: 0 });
  const [payoutSelectedEventIds, setPayoutSelectedEventIds] = useState([]);
  const [payoutTermsAccepted, setPayoutTermsAccepted] = useState(false);
  const [payoutLoading, setPayoutLoading] = useState(false);
  const [myPayoutRequests, setMyPayoutRequests] = useState([]);
  const [myPayoutDisbursements, setMyPayoutDisbursements] = useState([]);
  const [payoutMessage, setPayoutMessage] = useState("");
  const [showPayoutTermsToaster, setShowPayoutTermsToaster] = useState(false);
  const [anonymizeEligibleEvents, setAnonymizeEligibleEvents] = useState([]);
  const [anonymizeEligibleLoading, setAnonymizeEligibleLoading] = useState(false);
  const [anonymizeInProgress, setAnonymizeInProgress] = useState(null);
  const [adminPaymentsRows, setAdminPaymentsRows] = useState([]);
  const [adminPaymentsColumnFilters, setAdminPaymentsColumnFilters] = useState({
    profileId: "",
    organization: "",
    eventName: "",
    amount: ""
  });
  const [adminPaymentsChartFilters, setAdminPaymentsChartFilters] = useState({
    organization: "",
    eventName: ""
  });
  const [adminPaymentsIncludeServiceFee, setAdminPaymentsIncludeServiceFee] = useState(false);
  const [adminPaymentsMollieFee, setAdminPaymentsMollieFee] = useState("");
  const [adminPaymentsSort, setAdminPaymentsSort] = useState({ key: "created_at", dir: "desc" });
  const [adminPaymentsPageSize, setAdminPaymentsPageSize] = useState(10);
  const [adminPaymentsPage, setAdminPaymentsPage] = useState(1);
  const [adminPaymentsFrom, setAdminPaymentsFrom] = useState(() => {
    const y = new Date().getFullYear();
    return `${y}-01-01`;
  });
  const [adminPaymentsTo, setAdminPaymentsTo] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [adminPaymentsLoading, setAdminPaymentsLoading] = useState(false);
  const [adminPayoutRequests, setAdminPayoutRequests] = useState([]);
  const [adminPayoutRequestsLoading, setAdminPayoutRequestsLoading] = useState(false);
  const [adminPayoutRequestsPageSize, setAdminPayoutRequestsPageSize] = useState(10);
  const [adminPayoutRequestsPage, setAdminPayoutRequestsPage] = useState(1);
  const [adminSieMessage, setAdminSieMessage] = useState("");
  const [adminCommMessages, setAdminCommMessages] = useState([]);
  const [adminCommLoading, setAdminCommLoading] = useState(false);
  const [adminCommBody, setAdminCommBody] = useState("");
  const [adminCommAudience, setAdminCommAudience] = useState("all");
  const [adminCommNotifyEmail, setAdminCommNotifyEmail] = useState(false);
  const [adminCommSaving, setAdminCommSaving] = useState(false);
  const [adminCommNotice, setAdminCommNotice] = useState("");
  const [adminCommRemovingId, setAdminCommRemovingId] = useState(null);
  const [adminCommEditingId, setAdminCommEditingId] = useState(null);
  const [adminCommReadersId, setAdminCommReadersId] = useState(null);
  const [adminCommReaders, setAdminCommReaders] = useState([]);
  const [adminCommReadersLoading, setAdminCommReadersLoading] = useState(false);
  const [adminCommReadersError, setAdminCommReadersError] = useState("");
  const [adminSieExport, setAdminSieExport] = useState(null);
  const [adminSieExporting, setAdminSieExporting] = useState(false);
  const [adminSubscriptionPayments, setAdminSubscriptionPayments] = useState([]);
  const [adminSubscriptionPaymentsLoading, setAdminSubscriptionPaymentsLoading] = useState(false);
  const [adminSubscriptionPaymentsPageSize, setAdminSubscriptionPaymentsPageSize] = useState(10);
  const [adminSubscriptionPaymentsPage, setAdminSubscriptionPaymentsPage] = useState(1);
  const [premiumPriceYear, setPremiumPriceYear] = useState(null);
  const [premiumPriceInput, setPremiumPriceInput] = useState("");
  const [premiumPriceSaving, setPremiumPriceSaving] = useState(false);
  const [premiumPriceMessage, setPremiumPriceMessage] = useState("");
  const [premiumDiscountCodes, setPremiumDiscountCodes] = useState([]);
  const [premiumDiscountCodeInput, setPremiumDiscountCodeInput] = useState("");
  const [premiumDiscountPercentInput, setPremiumDiscountPercentInput] = useState("");
  const [premiumDiscountSaving, setPremiumDiscountSaving] = useState(false);
  const [premiumDiscountMessage, setPremiumDiscountMessage] = useState("");
  const [premiumPurchaseCode, setPremiumPurchaseCode] = useState("");
  const [premiumPurchaseCodeError, setPremiumPurchaseCodeError] = useState("");
  const [premiumPurchaseApplied, setPremiumPurchaseApplied] = useState(null);
  const [premiumPurchaseCodeNotice, setPremiumPurchaseCodeNotice] = useState(false);
  const [premiumPurchaseCodeChecking, setPremiumPurchaseCodeChecking] = useState(false);
  const [premiumDiscountAvailable, setPremiumDiscountAvailable] = useState(false);
  const [ticketPriceCap, setTicketPriceCap] = useState(null);
  const [ticketPriceCapInput, setTicketPriceCapInput] = useState("");
  const [ticketPriceCapSaving, setTicketPriceCapSaving] = useState(false);
  const [ticketPriceCapMessage, setTicketPriceCapMessage] = useState("");
  const [eventInactiveDaysInput, setEventInactiveDaysInput] = useState("");
  const [eventInactiveDaysSaving, setEventInactiveDaysSaving] = useState(false);
  const [eventInactiveDaysMessage, setEventInactiveDaysMessage] = useState("");
  const [payoutFeeInput, setPayoutFeeInput] = useState("");
  const [payoutFeeSaving, setPayoutFeeSaving] = useState(false);
  const [payoutFeeMessage, setPayoutFeeMessage] = useState("");
  const [adminPayoutAnonymizeInProgressId, setAdminPayoutAnonymizeInProgressId] = useState(null);
  const [adminPartialCandidates, setAdminPartialCandidates] = useState([]);
  const [adminPartialCandidatesLoading, setAdminPartialCandidatesLoading] = useState(false);
  const [adminPartialForm, setAdminPartialForm] = useState({ eventId: "", amount: "" });
  const [adminPartialSubmitting, setAdminPartialSubmitting] = useState(false);
  const [adminPartialMessage, setAdminPartialMessage] = useState("");
  const [adminAnonymizeConfirmRequestId, setAdminAnonymizeConfirmRequestId] = useState(null);
  const [adminOrganizations, setAdminOrganizations] = useState([]);
  const [adminOrganizationsLoading, setAdminOrganizationsLoading] = useState(false);
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [createUserForm, setCreateUserForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    password: ""
  });
  const [createUserError, setCreateUserError] = useState("");
  const [createUserSaving, setCreateUserSaving] = useState(false);
  const [createUserNotice, setCreateUserNotice] = useState("");
  const [adminOrgSavingProfileId, setAdminOrgSavingProfileId] = useState(null);
  const [adminDeleteProfileConfirm, setAdminDeleteProfileConfirm] = useState(null);
  const [adminDeleteProfileLoading, setAdminDeleteProfileLoading] = useState(false);
  const [adminOrgProfileModal, setAdminOrgProfileModal] = useState(null);
  const [adminOrgPasswordForm, setAdminOrgPasswordForm] = useState({ newPassword: "", confirmPassword: "" });
  const [adminOrgPasswordLoading, setAdminOrgPasswordLoading] = useState(false);
  const [adminOrgPasswordMessage, setAdminOrgPasswordMessage] = useState("");
  const [adminEventLinks, setAdminEventLinks] = useState([]);
  const [adminEventLinksLoading, setAdminEventLinksLoading] = useState(false);
  const [adminEventLinksColumnFilters, setAdminEventLinksColumnFilters] = useState({
    customer: "",
    eventName: ""
  });
  const [adminEventLinksSort, setAdminEventLinksSort] = useState({ key: "customer", dir: "asc" });
  const [adminEventLinksPageSize, setAdminEventLinksPageSize] = useState(10);
  const [adminEventLinksPage, setAdminEventLinksPage] = useState(1);

  const payoutEventIdsWithOngoingRequest = useMemo(
    () =>
      new Set(
        (myPayoutRequests || [])
          .filter((r) => r.status === "pågår")
          .flatMap((r) => r.eventIds || [])
      ),
    [myPayoutRequests]
  );
  const payoutEventIdsWithPaidRequest = useMemo(
    () =>
      new Set(
        (myPayoutRequests || [])
          .filter((r) => r.status === "betald")
          .flatMap((r) => r.eventIds || [])
      ),
    [myPayoutRequests]
  );
  const selectedEventRefundLockedByPayout = useMemo(() => {
    const eventId = Number(selectedEventId);
    if (!Number.isFinite(eventId)) return false;
    return payoutEventIdsWithOngoingRequest.has(eventId) || payoutEventIdsWithPaidRequest.has(eventId);
  }, [selectedEventId, payoutEventIdsWithOngoingRequest, payoutEventIdsWithPaidRequest]);

  const adminPaymentsDistinctValues = useMemo(() => {
    const rows = adminPaymentsRows || [];
    const profileIds = [...new Set(rows.map((r) => String(r.profileId || "–").trim()))].filter(Boolean).sort();
    const organizations = [...new Set(rows.map((r) => String(r.organization || "–").trim()))].filter(Boolean).sort();
    const eventNames = [...new Set(rows.map((r) => String(r.eventName || "–").trim()))].filter(Boolean).sort();
    const amounts = [...new Set(rows.map((r) => (Number(r.amount) || 0).toFixed(2)))].filter(Boolean).sort((a, b) => Number(a) - Number(b));
    return { profileIds, organizations, eventNames, amounts };
  }, [adminPaymentsRows]);

  const adminPaymentsChartData = useMemo(() => {
    const filters = adminPaymentsChartFilters;
    const filtered = (adminPaymentsRows || []).filter((r) => {
      if (filters.organization && String(r.organization || "–").trim() !== filters.organization) return false;
      if (filters.eventName && String(r.eventName || "–").trim() !== filters.eventName) return false;
      return true;
    });
    const byDate = {};
    let grandTotal = 0;
    for (const row of filtered) {
      const fee = adminPaymentsIncludeServiceFee ? Number(row.serviceFee) || 0 : 0;
      const amount = (Number(row.amount) || 0) + fee;
      const d = row.created_at ? String(row.created_at).slice(0, 10) : "";
      if (!d) continue;
      if (!byDate[d]) byDate[d] = { date: d, total: 0, count: 0 };
      byDate[d].total += amount;
      byDate[d].count += 1;
      grandTotal += amount;
    }
    const series = Object.keys(byDate)
      .sort()
      .map((d) => ({
        date: d,
        total: Math.round(byDate[d].total * 100) / 100,
        count: byDate[d].count
      }));
    return {
      series,
      grandTotal: Math.round(grandTotal * 100) / 100,
      rowCount: filtered.length
    };
  }, [adminPaymentsRows, adminPaymentsChartFilters, adminPaymentsIncludeServiceFee]);

  const adminPaymentsChartFilterOptions = useMemo(() => {
    const rows = adminPaymentsRows || [];
    const selectedOrg = adminPaymentsChartFilters.organization;
    const selectedEvent = adminPaymentsChartFilters.eventName;

    const rowsForOrganizations = selectedEvent
      ? rows.filter((r) => String(r.eventName || "–").trim() === selectedEvent)
      : rows;
    const organizations = [
      ...new Set(rowsForOrganizations.map((r) => String(r.organization || "–").trim()))
    ]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "sv"));

    const rowsForEvents = selectedOrg
      ? rows.filter((r) => String(r.organization || "–").trim() === selectedOrg)
      : rows;
    const eventNames = [...new Set(rowsForEvents.map((r) => String(r.eventName || "–").trim()))]
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b, "sv"));

    return { organizations, eventNames };
  }, [adminPaymentsRows, adminPaymentsChartFilters.organization, adminPaymentsChartFilters.eventName]);

  const adminEventLinksDistinctValues = useMemo(() => {
    const rows = adminEventLinks || [];
    const customers = [...new Set(rows.map((r) => String(r.customer || "–").trim()))].filter(Boolean).sort((a, b) =>
      a.localeCompare(b, "sv")
    );
    const eventNames = [...new Set(rows.map((r) => String(r.eventName || "–").trim()))].filter(Boolean).sort((a, b) =>
      a.localeCompare(b, "sv")
    );
    return { customers, eventNames };
  }, [adminEventLinks]);
  const payoutEventsToShow = useMemo(
    () =>
      (payoutSummary.events || []).filter((ev) => {
        if (payoutEventIdsWithPaidRequest.has(ev.id)) return false;
        const remaining = Number(ev.remainingRevenue ?? ev.totalRevenue) || 0;
        return remaining > 0.009;
      }),
    [payoutSummary.events, payoutEventIdsWithPaidRequest]
  );
  const payoutTotals = useMemo(() => {
    const selected = payoutEventsToShow.filter((e) => payoutSelectedEventIds.includes(e.id));
    const selectedSum = selected.reduce(
      (s, e) => s + (Number(e.remainingRevenue ?? e.totalRevenue) || 0),
      0
    );
    const feeExclVat = payoutSummary.payoutFeeAmount ?? 45;
    const vatRate = payoutSummary.payoutFeeVatRatePercent ?? 25;
    const feeInclVat =
      payoutSummary.payoutFeeAmountInclVat ??
      Math.round(feeExclVat * (1 + vatRate / 100) * 100) / 100;
    const fee = selectedSum > 0.009 ? Math.min(feeInclVat, selectedSum) : 0;
    const feeVat = fee > 0 ? Math.round((fee - fee / (1 + vatRate / 100)) * 100) / 100 : 0;
    const feeExclFromFee = fee > 0 ? Math.round((fee - feeVat) * 100) / 100 : 0;
    const net = Math.round((selectedSum - fee) * 100) / 100;
    return { selectedSum, fee, feeExclVat: feeExclFromFee, feeVat, feeInclVat: fee, net };
  }, [
    payoutEventsToShow,
    payoutSelectedEventIds,
    payoutSummary.payoutFeeAmount,
    payoutSummary.payoutFeeVatRatePercent,
    payoutSummary.payoutFeeAmountInclVat
  ]);
  const adminPartialSelectedCandidate = useMemo(
    () => adminPartialCandidates.find((row) => String(row.eventId) === adminPartialForm.eventId) || null,
    [adminPartialCandidates, adminPartialForm.eventId]
  );
  const adminPartialMaxGross = adminPartialSelectedCandidate?.maxPartialGross ?? null;

  const fetchCompanyByOrgNumber = async () => {
    const nr = (profileForm.orgNumber || "").toString().trim().replace(/\D/g, "");
    if (nr.length !== 10 || !token) return;
    setCompanyLookupError("");
    setCompanyLookupLoading(true);
    try {
      const response = await fetch(
        `${API_BASE}/admin/company-lookup?orgNumber=${encodeURIComponent(nr)}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      const data = await response.json();
      if (data.ok && data.name) {
        setProfileForm((prev) => ({ ...prev, organization: data.name }));
      } else if (!response.ok && response.status !== 404) {
        setCompanyLookupError(data.error || "Kunde inte hämta företag.");
      } else {
        setCompanyLookupError(data.error || "Företaget hittades inte.");
      }
    } catch {
      setCompanyLookupError("Nätverksfel.");
    } finally {
      setCompanyLookupLoading(false);
    }
  };

  const loadAdminBookings = async (authToken, eventId) => {
    const response = await fetch(`${API_BASE}/admin/bookings?eventId=${eventId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Admin bookings fetch failed");
    }
    const data = await response.json();
    setBookings(data.bookings || []);
  };

  const handleRefreshBookingsList = () => {
    if (!token || !selectedEventId) {
      return;
    }
    setBookingsRefreshLoading(true);
    loadAdminBookings(token, selectedEventId)
      .catch(() => setBookings([]))
      .finally(() => setBookingsRefreshLoading(false));
  };

  const [adminEventViews, setAdminEventViews] = useState(0);
  const loadAdminEventViews = async (authToken, eventId) => {
    const response = await fetch(`${API_BASE}/admin/event-views?eventId=${eventId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Admin views fetch failed");
    }
    const data = await response.json().catch(() => ({}));
    setAdminEventViews(Number(data.viewCount) || 0);
  };

  const loadProgramItems = async (eventId) => {
    const response = await fetch(`${API_BASE}/program?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Program fetch failed");
    }
    const data = await response.json();
    setProgramItems(data.items || []);
  };

  const loadPlace = async (eventId) => {
    const response = await fetch(`${API_BASE}/place?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Place fetch failed");
    }
    const data = await response.json();
    const address = data.address || "";
    const description = data.description || "";
    setPlace({ address, description });
    setPlaceForm({ address, description });
    setPlaceInputDirty(false);
    setPlaceAddressSuggestions([]);
    setPlaceAddressSuggestionsOpen(false);
  };

  const loadHero = async (eventId) => {
    const response = await fetch(`${API_BASE}/hero?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Hero fetch failed");
    }
    const data = await response.json();
    setHeroForm({
      title: data.title || "",
      bodyHtml: data.bodyHtml || ""
    });
    setHeroImageUrl(data.imageUrl || "");
    setHeroVideoUrl(data.videoUrl || "");
    setHeroBackgroundKind(parseHeroBackgroundKind(data.backgroundKind));
    setHeroOverlay(heroOverlayFromData(data));
    if (heroEditorRef.current) {
      heroEditorRef.current.innerHTML = data.bodyHtml || "";
    }
  };

  const loadSpeakers = async (eventId) => {
    const response = await fetch(`${API_BASE}/speakers?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Speakers fetch failed");
    }
    const data = await response.json();
    setSpeakers(data.speakers || []);
  };

  const loadPartners = async (eventId) => {
    const response = await fetch(`${API_BASE}/partners?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Partners fetch failed");
    }
    const data = await response.json();
    setPartners(data.partners || []);
  };

  const loadGallery = async (eventId) => {
    const response = await fetch(`${API_BASE}/gallery?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Gallery fetch failed");
    }
    const data = await response.json();
    setGalleryImages(data.images || []);
  };

  const loadAdminPrices = async (authToken, eventId) => {
    const response = await fetch(`${API_BASE}/admin/prices?eventId=${eventId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Prices fetch failed");
    }
    const data = await response.json();
    setPricesAdmin(data.prices || []);
  };

  const loadAdminDiscounts = async (authToken, eventId) => {
    const response = await fetch(`${API_BASE}/admin/discounts?eventId=${eventId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Discounts fetch failed");
    }
    const data = await response.json();
    setDiscounts(data.discounts || []);
  };

  const clearAuth = () => {
    setToken("");
    localStorage.removeItem("adminToken");
  };

  const loadAdminEvents = async (authToken) => {
    const response = await fetch(`${API_BASE}/admin/events`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (response.status === 401) {
      clearAuth();
      setError("Sessionen har gått ut. Logga in igen.");
      throw new Error("Unauthorized");
    }
    if (!response.ok) {
      throw new Error("Events fetch failed");
    }
    const data = await response.json();
    setEvents(data.events || []);
  };

  const loadSharedEvents = async (authToken) => {
    const response = await fetch(`${API_BASE}/admin/shared-events`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (response.status === 401) {
      clearAuth();
      throw new Error("Unauthorized");
    }
    if (!response.ok) {
      throw new Error("Shared events fetch failed");
    }
    const data = await response.json();
    setSharedEvents(data.events || []);
  };

  shareRequestEventIdRef.current = String(selectedEventId || "");

  const loadEventShares = async (eventId, { quiet = false } = {}) => {
    const requestedId = String(eventId || "");
    setEventSharesLoading(true);
    if (!quiet) setShareError("");
    try {
      const response = await fetch(`${API_BASE}/admin/events/${eventId}/shares`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (shareRequestEventIdRef.current !== requestedId) return;
      if (response.status === 401) {
        clearAuth();
        throw new Error("Sessionen har gått ut. Logga in igen.");
      }
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte hämta delningar.");
      }
      setEventShares(data.shares || []);
    } catch (error) {
      if (shareRequestEventIdRef.current !== requestedId) return;
      if (!quiet) {
        setEventShares([]);
        setShareError(error.message || "Kunde inte hämta delningar.");
      }
    } finally {
      if (shareRequestEventIdRef.current === requestedId) setEventSharesLoading(false);
    }
  };

  const submitEventShare = async (event) => {
    event.preventDefault();
    const email = shareEmail.trim();
    if (!token || !selectedEventId) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setShareNotice("");
      setShareError("Ange en giltig e-postadress.");
      return;
    }
    setShareSubmitting(true);
    setShareError("");
    setShareNotice("");
    try {
      const response = await fetch(`${API_BASE}/admin/events/${selectedEventId}/shares`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ email })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte dela eventet.");
      }
      setShareEmail("");
      setShareNotice(`Eventet delas nu med ${data.share?.email || email}.`);
      setEventShares((prev) => {
        const next = data.share ? [...prev.filter((item) => item.id !== data.share.id), data.share] : prev;
        return next.sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));
      });
    } catch (error) {
      setShareError(error.message || "Kunde inte dela eventet.");
    } finally {
      setShareSubmitting(false);
    }
  };

  const removeEventShare = async (shareId) => {
    if (!token || !selectedEventId) return;
    setShareRemovingId(shareId);
    setShareError("");
    setShareNotice("");
    try {
      const response = await fetch(`${API_BASE}/admin/events/${selectedEventId}/shares/${shareId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte ta bort delningen.");
      }
      setEventShares((prev) => prev.filter((item) => item.id !== shareId));
      setShareNotice("Delningen är borttagen.");
    } catch (error) {
      setShareError(error.message || "Kunde inte ta bort delningen.");
    } finally {
      setShareRemovingId(null);
    }
  };

  const dismissEventNewBookings = (eventId) => {
    const clearCount = (prev) =>
      prev.map((ev) => (String(ev.id) === String(eventId) ? { ...ev, newBookingCount: 0 } : ev));
    setEvents(clearCount);
    setSharedEvents(clearCount);
    if (!token) return;
    fetch(`${API_BASE}/admin/events/${eventId}/seen-bookings`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` }
    }).catch(() => {});
  };

  const openOwnEvent = (item) => {
    if (Number(item?.newBookingCount) > 0) {
      dismissEventNewBookings(item.id);
    }
    setSelectedEventId(String(item.id));
  };

  const applySavedEvent = (eventRow) => {
    if (!eventRow?.id) return;
    setEvents((prev) =>
      prev.map((ev) =>
        String(ev.id) === String(eventRow.id)
          ? { ...eventRow, newBookingCount: eventRow.newBookingCount ?? ev.newBookingCount ?? 0 }
          : ev
      )
    );
    setAssistedEvent((prev) =>
      prev && String(prev.id) === String(eventRow.id) ? { ...prev, ...eventRow } : prev
    );
    setAssistEvents((prev) =>
      prev.map((ev) => (String(ev.id) === String(eventRow.id) ? { ...ev, ...eventRow } : ev))
    );
    setSharedEvents((prev) =>
      prev.map((ev) =>
        String(ev.id) === String(eventRow.id)
          ? {
              ...ev,
              ...eventRow,
              sharedByName: ev.sharedByName,
              sharedByOrganization: ev.sharedByOrganization,
              ownerVatExempt: ev.ownerVatExempt,
              newBookingCount: eventRow.newBookingCount ?? ev.newBookingCount ?? 0
            }
          : ev
      )
    );
  };

  const loadUsersExist = async () => {
    const response = await fetch(`${API_BASE}/admin/users/exists`);
    if (!response.ok) {
      throw new Error("Users check failed");
    }
    const data = await response.json();
    setUsersExist(data.exists !== false);
  };

  const loadAdminSectionVisibility = async (authToken, eventId) => {
    const response = await fetch(`${API_BASE}/admin/sections?eventId=${eventId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Sections fetch failed");
    }
    const data = await response.json();
    setAdminSectionVisibility({
      showProgram: data.sections?.showProgram !== false,
      showPlace: data.sections?.showPlace !== false,
      showText: data.sections?.showText !== false,
      showSpeakers: data.sections?.showSpeakers !== false,
      showPartners: data.sections?.showPartners !== false,
      // För- och Efternamn & Email ska alltid vara på
      showName: true,
      showEmail: true,
      showPhone: data.sections?.showPhone !== false,
      showCity: data.sections?.showCity !== false,
      showOrganization: data.sections?.showOrganization !== false,
      showTranslate: data.sections?.showTranslate !== false,
      showDiscountCode: data.sections?.showDiscountCode !== false,
      showFaq: data.sections?.showFaq || false,
      showGallery: data.sections?.showGallery === true,
      showFormButton: data.sections?.showFormButton === true,
      showSocial: data.sections?.showSocial === true,
      invertText: data.sections?.invertText === true,
      invertProgram: data.sections?.invertProgram === true,
      invertFaq: data.sections?.invertFaq === true,
      invertSpeakers: data.sections?.invertSpeakers === true,
      invertPartners: data.sections?.invertPartners === true,
      invertGallery: data.sections?.invertGallery === true,
      invertPlace: data.sections?.invertPlace === true,
      invertFormButton: data.sections?.invertFormButton === true,
      invertSocial: data.sections?.invertSocial === true,
      showContact: data.sections?.showContact === true,
      invertContact: data.sections?.invertContact === true
    });
    setAdminSectionOrder(mergeSectionOrder(data.sections?.sectionOrder, DEFAULT_SECTION_ORDER));
    setAdminSectionLabels({
      program: data.sections?.sectionLabelProgram ?? "",
      speakers: data.sections?.sectionLabelSpeakers ?? "",
      partners: data.sections?.sectionLabelPartners ?? "",
      faq: data.sections?.sectionLabelFaq ?? "",
      gallery: data.sections?.sectionLabelGallery ?? "",
      formButton: data.sections?.sectionLabelFormButton ?? "",
      social: data.sections?.sectionLabelSocial ?? "",
      contact: data.sections?.sectionLabelContact ?? ""
    });
    setAdminContact(contactFromSections(data.sections));
    setAdminSocial({
      instagramUrl: data.sections?.socialInstagramUrl ?? "",
      facebookUrl: data.sections?.socialFacebookUrl ?? "",
      linkedinUrl: data.sections?.socialLinkedinUrl ?? "",
      showInstagram: data.sections?.socialShowInstagram !== false,
      showFacebook: data.sections?.socialShowFacebook !== false,
      showLinkedin: data.sections?.socialShowLinkedin !== false,
      iconStyle: ["color", "mono", "grayscale"].includes(data.sections?.socialIconStyle)
        ? data.sections.socialIconStyle
        : "color",
      iconShape: ["circle", "rounded", "square", "plain"].includes(data.sections?.socialIconShape)
        ? data.sections.socialIconShape
        : "rounded",
      caption: data.sections?.socialCaption ?? ""
    });
    setAdminFaqText(data.sections?.faqText || "");
    setAdminFaqCollapse(data.sections?.faqCollapse === true);
    setAdminSpeakersLayout(data.sections?.speakersLayout === "list" ? "list" : "grid");
    const mode = data.sections?.galleryMode;
    setAdminGalleryMode(mode === "slideshow" || mode === "marquee" ? mode : "grid");
    setAdminFormButtonWidth(parseFormButtonWidth(data.sections?.formButtonWidth));
    setAdminTranslateDefaultLanguage(normalizeTranslateDefaultLanguage(data.sections?.translateDefaultLanguage));
    setAdminFormFieldOrder(Array.isArray(data.sections?.formFieldOrder) ? data.sections.formFieldOrder : []);
  };

  const loadAdminCustomFields = async (authToken, eventId) => {
    const response = await fetch(`${API_BASE}/admin/custom-fields?eventId=${eventId}`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Custom fields fetch failed");
    }
    const data = await response.json();
    setCustomFieldsAdmin(data.fields || []);
  };

  const loadProfile = async (authToken) => {
    const response = await fetch(`${API_BASE}/admin/profile`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Profile fetch failed");
    }
    const data = await response.json();
    const profile = data.profile || {};
    const plan = normalizeSubscriptionPlan(profile.subscription_plan);
    setActiveSubscriptionPlan(plan);
    setIsAdminUser(data.isSuperAdmin === true);
    setProfileForm({
      profileId: profile.profile_id || "",
      subscriptionPlan: plan,
      firstName: profile.first_name || "",
      lastName: profile.last_name || "",
      organization: profile.organization || "",
      orgNumber: profile.org_number || "",
      address: profile.address || "",
      postalCode: profile.postal_code || "",
      city: profile.city || "",
      email: profile.email || "",
      phone: profile.phone || "",
      bgNumber: profile.bg_number || "",
      vatExempt: profile.vat_exempt === true,
      premium_activated_at: profile.premium_activated_at || null,
      premium_ends_at: profile.premium_ends_at || null,
      premium_avslut_requested_at: profile.premium_avslut_requested_at || null
    });
  };

  const loadPayoutSummary = async (authToken) => {
    const response = await fetch(`${API_BASE}/admin/payout-summary`, {
      headers: { Authorization: `Bearer ${authToken}` }
    });
    if (!response.ok) {
      throw new Error("Payout summary failed");
    }
    const data = await response.json();
    const amount = Number(data.payoutFeeAmount);
    const vatRate = Number(data.payoutFeeVatRatePercent);
    const amountInclVat = Number(data.payoutFeeAmountInclVat);
    setPayoutSummary({
      events: data.events || [],
      grandTotal: data.grandTotal ?? 0,
      payoutDaysAfterEvent: data.payoutDaysAfterEvent ?? 1,
      payoutFeeAmount: Number.isFinite(amount) ? amount : 45,
      payoutFeeVatRatePercent: Number.isFinite(vatRate) ? vatRate : 25,
      payoutFeeAmountInclVat: Number.isFinite(amountInclVat)
        ? amountInclVat
        : Math.round((Number.isFinite(amount) ? amount : 45) * 1.25 * 100) / 100
    });
  };

  useEffect(() => {
    if (!token) {
      setIsAdminUser(false);
      setBookings([]);
      setPricesAdmin([]);
      setDiscounts([]);
      setEvents([]);
      setSharedEvents([]);
      setShareModalOpen(false);
      setSelectedEventId("");
      setAssistOrgUserId("");
      setAssistEvents([]);
      setAssistEventsError("");
      setAssistedEvent(null);
      setAssistOrgLabel("");
      setAssistOwnerVatExempt(false);
      setAdminSection("home");
      setAdminMenuOpen(false);
      return;
    }
    loadAdminEvents(token)
      .catch(() => {
        setEvents([]);
        clearAuth();
      });
    loadSharedEvents(token).catch((error) => {
      if (error?.message === "Unauthorized") return;
      setSharedEvents([]);
    });
    loadProfile(token).catch(() => {});
    // Ladda avgiftskonfiguration direkt vid inloggning så Hjälp visar rätt belopp (t.ex. 1000 kr / 100 kr)
    loadPayoutSummary(token).catch(() => {});
  }, [token]);

  useEffect(() => {
    setShareModalOpen(false);
    setShareEmail("");
    setShareError("");
    setShareNotice("");
    setEventShares([]);
  }, [selectedEventId]);

  useEffect(() => {
    if (!token || !selectedEventId || !ownSelectedEvent || adminSection !== "bookings") return;
    loadEventShares(selectedEventId, { quiet: true });
  }, [token, selectedEventId, ownSelectedEvent?.id, adminSection]);

  const adminSectionFromUrlApplied = useRef(false);
  useEffect(() => {
    if (!token || adminSectionFromUrlApplied.current) {
      return;
    }
    const sectionParam = new URLSearchParams(window.location.search).get("section");
    const allowedSections = ["home", "profile", "bookings", "frontpage", "settings", "statistics", "checkin", "payout", "admin", "help"];
    if (!sectionParam || !allowedSections.includes(sectionParam)) {
      return;
    }
    adminSectionFromUrlApplied.current = true;
    if (sectionParam === "home") {
      setSelectedEventId("");
    }
    setAdminSection(sectionParam);
    if (sectionParam === "profile") {
      try {
        sessionStorage.removeItem("paymentReturnTo");
        const notice = sessionStorage.getItem("profilePaymentNotice");
        if (notice) {
          sessionStorage.removeItem("profilePaymentNotice");
          const noticeMessages = {
            canceled: "Betalningen avbröts. Inget köp har genomförts.",
            cancelled: "Betalningen avbröts. Inget köp har genomförts.",
            expired: "Betalningen har gått ut. Inget köp har genomförts.",
            failed: "Betalningen misslyckades. Inget köp har genomförts.",
            pending: "Betalningen slutfördes inte. Inget köp har genomförts.",
            open: "Betalningen slutfördes inte. Inget köp har genomförts.",
            missing: "Betalningssidan kunde inte visas. Du är tillbaka på profilen."
          };
          showToast(noticeMessages[notice] || "Betalningen slutfördes inte. Inget köp har genomförts.");
        }
      } catch {
        /* ignore */
      }
      loadProfile(token).catch(() => setError("Kunde inte ladda profilen."));
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("section");
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  }, [token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    if (!selectedEventId) {
      if (["bookings", "frontpage", "settings", "statistics", "checkin"].includes(adminSection)) {
        setAdminSection("home");
      }
      if (adminSection !== "payout" && adminSection !== "profile" && adminSection !== "admin" && adminSection !== "help") return;
    }
    if (adminSection === "home") {
      setAdminSection("bookings");
    }
  }, [adminSection, selectedEventId, token]);

  useEffect(() => {
    if (!token || !selectedEventId || adminSection !== "checkin") return;
    let cancelled = false;
    setCheckInAccessError("");
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/events/${selectedEventId}/check-in-access`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok || !data.ok) {
          setCheckInAccess(null);
          setCheckInAccessError(data.error || "Kunde inte läsa incheckningslänken.");
          return;
        }
        setCheckInAccess(data);
      } catch {
        if (!cancelled) setCheckInAccessError("Kunde inte läsa incheckningslänken.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, selectedEventId, adminSection]);

  const loadMyPayoutRequests = async (authToken) => {
    if (!authToken) return;
    try {
      const response = await fetch(`${API_BASE}/admin/my-payout-requests`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (!response.ok) throw new Error("Failed");
      const data = await response.json();
      setMyPayoutRequests(data.rows || []);
      setMyPayoutDisbursements(data.disbursements || []);
    } catch {
      setMyPayoutRequests([]);
      setMyPayoutDisbursements([]);
    }
  };

  const loadAdminPartialCandidates = async () => {
    if (!token) return;
    setAdminPartialCandidatesLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/partial-payout-candidates`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Kunde inte ladda event.");
      setAdminPartialCandidates(data.rows || []);
    } catch {
      setAdminPartialCandidates([]);
    } finally {
      setAdminPartialCandidatesLoading(false);
    }
  };

  const openAdminSieExport = (payoutRequestId, step) => {
    setAdminSieMessage("");
    setAdminSieExport({
      payoutRequestId,
      step,
      date: stockholmDateInputValue(),
      error: ""
    });
  };

  const downloadPayoutSie = async (payoutRequestId, step, voucherDate) => {
    if (!token || payoutRequestId == null) return;
    const params = new URLSearchParams({ step: String(step) });
    if (voucherDate) params.set("date", voucherDate);
    const response = await fetch(
      `${API_BASE}/admin/payout-requests/${payoutRequestId}/fortnox.sie?${params}`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!response.ok) {
      let message = "Kunde inte skapa SIE-fil.";
      try {
        const data = await response.json();
        if (data?.error) message = data.error;
      } catch {
        /* svaret var ingen JSON */
      }
      throw new Error(message);
    }
    const blob = await response.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `fortnox-utbetalning-${step}-${payoutRequestId}.se`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(blobUrl);
  };

  const downloadPayoutReceipt = async (kind, id, filenamePrefix) => {
    if (!token) return;
    const url =
      kind === "partial"
        ? `${API_BASE}/admin/payout-disbursements/${id}/receipt.pdf`
        : `${API_BASE}/admin/payout-requests/${id}/receipt.pdf`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error("Kunde inte hämta kvitto");
    const blob = await response.blob();
    const blobUrl = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `${filenamePrefix}-${id}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(blobUrl);
  };

  const [adminPaymentsReportLoading, setAdminPaymentsReportLoading] = useState(false);
  const downloadAdminPaymentsReport = async () => {
    if (!token || !isAdminUser) return;
    setAdminPaymentsReportLoading(true);
    try {
      const params = new URLSearchParams();
      if (adminPaymentsFrom) params.set("fromDate", adminPaymentsFrom);
      if (adminPaymentsTo) params.set("toDate", adminPaymentsTo);
      if (adminPaymentsChartFilters.organization)
        params.set("organization", adminPaymentsChartFilters.organization);
      if (adminPaymentsChartFilters.eventName)
        params.set("eventName", adminPaymentsChartFilters.eventName);
      if (adminPaymentsIncludeServiceFee) params.set("includeServiceFee", "true");
      const mollieFeeNum = Number(String(adminPaymentsMollieFee).replace(",", "."));
      if (Number.isFinite(mollieFeeNum) && mollieFeeNum > 0) {
        params.set("mollieFee", String(mollieFeeNum));
      }
      const response = await fetch(`${API_BASE}/admin/admin-payments/report.pdf?${params}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("Kunde inte skapa intäktsrapport");
      const blob = await response.blob();
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `intaktsrapport-${adminPaymentsFrom || "start"}-${adminPaymentsTo || "slut"}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(blobUrl);
    } catch (error) {
      window.alert("Kunde inte skapa intäktsrapport. Försök igen.");
    } finally {
      setAdminPaymentsReportLoading(false);
    }
  };

  const handleAdminPartialPayout = async (event) => {
    event.preventDefault();
    if (!token || !adminPartialForm.eventId) return;
    const amount = Number(String(adminPartialForm.amount).replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      setAdminPartialMessage("Ange ett giltigt belopp.");
      return;
    }
    const selectedCandidate = adminPartialCandidates.find(
      (row) => String(row.eventId) === adminPartialForm.eventId
    );
    if (selectedCandidate?.maxPartialGross != null && amount > selectedCandidate.maxPartialGross + 0.009) {
      setAdminPartialMessage(
        `Delutbetalning får högst vara ${selectedCandidate.partialPayoutMaxPercent ?? 70}% av intäkterna (max ${selectedCandidate.maxPartialGross.toLocaleString("sv-SE", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        })} SEK).`
      );
      return;
    }
    const eventLabel = selectedCandidate?.eventName || "det valda eventet";
    const amountLabel = amount.toLocaleString("sv-SE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    const confirmed = window.confirm(
      `Är du säker på att du vill registrera en delutbetalning på ${amountLabel} SEK för ${eventLabel}?\n\nDelutbetalningen spärrar inte återbetalning, och beloppet tas inte tillbaka om biljetterna återbetalas.`
    );
    if (!confirmed) return;
    setAdminPartialSubmitting(true);
    setAdminPartialMessage("");
    try {
      const response = await fetch(
        `${API_BASE}/admin/events/${adminPartialForm.eventId}/partial-payout`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ amount })
        }
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte registrera delutbetalning.");
      }
      setAdminPartialMessage(
        `Delutbetalning registrerad: ${Number(data.disbursement?.netAmount || 0).toLocaleString("sv-SE", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2
        })} SEK utbetalt.`
      );
      setAdminPartialForm({ eventId: "", amount: "" });
      loadAdminPartialCandidates();
      setAdminPayoutRequestsPage(1);
      loadAdminPayoutRequests();
      try {
        await downloadPayoutReceipt("partial", data.disbursement.id, "delutbetalningskvitto");
      } catch {
        // kvitto valfritt
      }
    } catch (err) {
      setAdminPartialMessage(err.message || "Kunde inte registrera delutbetalning.");
    } finally {
      setAdminPartialSubmitting(false);
    }
  };

  const loadAnonymizeEligible = async (authToken) => {
    if (!authToken) return;
    setAnonymizeEligibleLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/payout-anonymize-eligible`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (!response.ok) throw new Error("Kunde inte ladda");
      const data = await response.json();
      setAnonymizeEligibleEvents(data.events || []);
    } catch {
      setAnonymizeEligibleEvents([]);
    } finally {
      setAnonymizeEligibleLoading(false);
    }
  };

  useEffect(() => {
    if (token && adminSection === "payout") {
      setPayoutMessage("");
      loadPayoutSummary(token).catch(() => setPayoutSummary({ events: [], grandTotal: 0 }));
      loadMyPayoutRequests(token);
      loadAnonymizeEligible(token);
    }
    if (token && (adminSection === "help" || adminSection === "profile")) {
      loadPayoutSummary(token).catch(() => {});
    }
  }, [token, adminSection]);

  const loadAdminPayments = async () => {
    if (!token || !isAdminUser) return;
    setAdminPaymentsLoading(true);
    try {
      const params = new URLSearchParams();
      if (adminPaymentsFrom) params.set("fromDate", adminPaymentsFrom);
      if (adminPaymentsTo) params.set("toDate", adminPaymentsTo);
      const response = await fetch(`${API_BASE}/admin/admin-payments?${params}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("Failed to load");
      const data = await response.json();
      setAdminPaymentsRows(data.rows || []);
      setAdminPaymentsChartFilters({ organization: "", eventName: "" });
    } catch {
      setAdminPaymentsRows([]);
      setAdminPaymentsChartFilters({ organization: "", eventName: "" });
    } finally {
      setAdminPaymentsLoading(false);
    }
  };

  const loadAdminPayoutRequests = async () => {
    if (!token || !isAdminUser) return;
    setAdminPayoutRequestsLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/payout-requests`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("Failed to load");
      const data = await response.json();
      setAdminPayoutRequests(data.rows || []);
    } catch {
      setAdminPayoutRequests([]);
    } finally {
      setAdminPayoutRequestsLoading(false);
    }
  };

  const loadAdminSubscriptionPayments = async () => {
    if (!token || !isAdminUser) return;
    setAdminSubscriptionPaymentsLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/subscription-payments`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("Failed to load");
      const data = await response.json();
      setAdminSubscriptionPayments(data.rows || []);
    } catch {
      setAdminSubscriptionPayments([]);
    } finally {
      setAdminSubscriptionPaymentsLoading(false);
    }
  };

  const loadPremiumPrice = async () => {
    try {
      const response = await fetch(`${API_BASE}/premium-price`);
      const data = await response.json();
      if (!response.ok || !data.ok) return;
      setPremiumDiscountAvailable(data.hasDiscountCode === true);
      if (!Number.isFinite(Number(data.priceYear))) return;
      const price = Number(data.priceYear);
      setPremiumPriceYear(price);
      setPremiumPriceInput(String(price));
    } catch {
      // Priset kan fyllas i manuellt om det inte går att hämta.
    }
  };

  const loadEventInactiveDays = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/event-inactive-after-days`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) return;
      const days = data.days == null ? null : Number(data.days);
      setEventInactiveDaysInput(Number.isInteger(days) && days >= 0 ? String(days) : "");
    } catch {
      // Antalet kan fyllas i manuellt om det inte går att hämta.
    }
  };

  const handleSaveEventInactiveDays = async (event) => {
    event.preventDefault();
    if (!token || eventInactiveDaysSaving) return;
    const raw = String(eventInactiveDaysInput).trim();
    const clearing = raw === "";
    const days = clearing ? null : Number(raw);
    if (!clearing && (!Number.isInteger(days) || days < 0)) {
      setEventInactiveDaysMessage("Ange antal dagar som ett heltal, 0 eller högre.");
      return;
    }
    setEventInactiveDaysSaving(true);
    setEventInactiveDaysMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/event-inactive-after-days`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ days: clearing ? null : days })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte spara inställningen.");
      }
      const saved = data.days == null ? null : Number(data.days);
      const nextDays = Number.isInteger(saved) && saved >= 0 ? saved : null;
      setEventInactiveDaysInput(nextDays == null ? "" : String(nextDays));
      setEventInactiveDaysMessage(
        nextDays == null ? "Automatisk avslutning togs bort." : "Inställningen sparades."
      );
    } catch (err) {
      setEventInactiveDaysMessage(err.message || "Kunde inte spara inställningen.");
    } finally {
      setEventInactiveDaysSaving(false);
    }
  };

  const loadTicketPriceCap = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${API_BASE}/admin/ticket-price-cap`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) return;
      const max = data.maxAmount == null ? null : Number(data.maxAmount);
      const cap = Number.isFinite(max) && max >= 0 ? Math.round(max) : null;
      setTicketPriceCap(cap);
      setTicketPriceCapInput(cap == null ? "" : String(cap));
    } catch {
      // Taket kan fyllas i manuellt om det inte går att hämta.
    }
  };

  const loadPayoutFee = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/payout-fee`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) return;
      const amount = Number(data.amountExclVat);
      if (!Number.isFinite(amount) || amount < 0) return;
      setPayoutFeeInput(String(amount));
    } catch {
      // Avgiften kan fyllas i manuellt om den inte går att hämta.
    }
  };

  const handleSavePayoutFee = async (event) => {
    event.preventDefault();
    if (!token || payoutFeeSaving) return;
    const normalized = String(payoutFeeInput).trim().replace(/\s/g, "").replace(",", ".");
    const amount = Number(normalized);
    if (!Number.isFinite(amount) || amount < 0) {
      setPayoutFeeMessage("Ange en utbetalningsavgift i kronor, 0 eller högre.");
      return;
    }
    setPayoutFeeSaving(true);
    setPayoutFeeMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/payout-fee`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ amountExclVat: Math.round(amount * 100) / 100 })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte spara utbetalningsavgiften.");
      }
      const saved = Number(data.amountExclVat);
      setPayoutFeeInput(String(saved));
      setPayoutFeeMessage("Utbetalningsavgiften sparades.");
      loadPayoutSummary(token).catch(() => {});
    } catch (err) {
      setPayoutFeeMessage(err.message || "Kunde inte spara utbetalningsavgiften.");
    } finally {
      setPayoutFeeSaving(false);
    }
  };

  const handleSaveTicketPriceCap = async (event) => {
    event.preventDefault();
    if (!token || ticketPriceCapSaving) return;
    const raw = String(ticketPriceCapInput).trim().replace(/\s/g, "").replace(",", ".");
    const clearing = raw === "";
    const cap = clearing ? null : Number(raw);
    if (!clearing && (!Number.isFinite(cap) || cap < 0)) {
      setTicketPriceCapMessage("Ange ett pristak i kronor, 0 eller högre.");
      return;
    }
    setTicketPriceCapSaving(true);
    setTicketPriceCapMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/ticket-price-cap`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ maxAmount: clearing ? null : Math.round(cap) })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte spara biljettpristaket.");
      }
      const saved = data.maxAmount == null ? null : Number(data.maxAmount);
      const nextCap = Number.isFinite(saved) && saved >= 0 ? Math.round(saved) : null;
      setTicketPriceCap(nextCap);
      setTicketPriceCapInput(nextCap == null ? "" : String(nextCap));
      setTicketPriceCapMessage(
        nextCap == null ? "Biljettpristaket togs bort." : "Biljettpristaket sparades."
      );
    } catch (err) {
      setTicketPriceCapMessage(err.message || "Kunde inte spara biljettpristaket.");
    } finally {
      setTicketPriceCapSaving(false);
    }
  };

  const handleSavePremiumPrice = async (event) => {
    event.preventDefault();
    if (!token || premiumPriceSaving) return;
    const normalized = String(premiumPriceInput).trim().replace(/\s/g, "").replace(",", ".");
    const price = Number(normalized);
    if (!Number.isFinite(price) || price < 0) {
      setPremiumPriceMessage("Ange ett pris i kronor, 0 eller högre.");
      return;
    }
    setPremiumPriceSaving(true);
    setPremiumPriceMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/premium-price`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ priceYear: price })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte spara Premium-priset.");
      }
      const saved = Number(data.priceYear);
      setPremiumPriceYear(saved);
      setPremiumPriceInput(String(saved));
      setPremiumPriceMessage("Priset sparades.");
    } catch (err) {
      setPremiumPriceMessage(err.message || "Kunde inte spara Premium-priset.");
    } finally {
      setPremiumPriceSaving(false);
    }
  };

  const loadPremiumDiscountCodes = async () => {
    if (!token) return;
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/premium-discount-codes`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) return;
      setPremiumDiscountCodes(Array.isArray(data.codes) ? data.codes : []);
    } catch {
      /* koderna kan fyllas i igen om de inte går att hämta */
    }
  };

  const savePremiumDiscountCodes = async (codes) => {
    const response = await fetch(`${API_BASE}/admin/platform-settings/premium-discount-codes`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ codes })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Kunde inte spara rabattkoderna.");
    }
    const saved = Array.isArray(data.codes) ? data.codes : [];
    setPremiumDiscountCodes(saved);
    return saved;
  };

  const handleAddPremiumDiscountCode = async (event) => {
    event.preventDefault();
    if (!token || premiumDiscountSaving) return;
    const code = premiumDiscountCodeInput.trim().toUpperCase().replace(/\s+/g, "");
    const percent = Math.round(Number(String(premiumDiscountPercentInput).replace(",", ".")));
    if (!/^[A-Z0-9-]{1,32}$/.test(code)) {
      setPremiumDiscountMessage("Koden får bara innehålla bokstäver, siffror och bindestreck.");
      return;
    }
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
      setPremiumDiscountMessage("Ange rabatten i procent, från 1 till 100.");
      return;
    }
    const next = [{ code, percent }, ...premiumDiscountCodes.filter((row) => row.code !== code)];
    setPremiumDiscountSaving(true);
    setPremiumDiscountMessage("");
    try {
      await savePremiumDiscountCodes(next);
      setPremiumDiscountCodeInput("");
      setPremiumDiscountPercentInput("");
      setPremiumDiscountMessage("Rabattkoden sparades.");
    } catch (err) {
      setPremiumDiscountMessage(err.message || "Kunde inte spara rabattkoden.");
    } finally {
      setPremiumDiscountSaving(false);
    }
  };

  const handleRemovePremiumDiscountCode = async (code) => {
    if (!token || premiumDiscountSaving) return;
    setPremiumDiscountSaving(true);
    setPremiumDiscountMessage("");
    try {
      await savePremiumDiscountCodes(premiumDiscountCodes.filter((row) => row.code !== code));
      setPremiumDiscountMessage("Rabattkoden togs bort.");
    } catch (err) {
      setPremiumDiscountMessage(err.message || "Kunde inte ta bort rabattkoden.");
    } finally {
      setPremiumDiscountSaving(false);
    }
  };

  const closeCreateUserModal = () => {
    if (createUserSaving) return;
    setCreateUserOpen(false);
    setCreateUserError("");
  };

  const submitCreateUser = async (event) => {
    event.preventDefault();
    if (!token || createUserSaving) return;
    const firstName = createUserForm.firstName.trim();
    const lastName = createUserForm.lastName.trim();
    const email = createUserForm.email.trim();
    const password = createUserForm.password;
    if (!firstName || !lastName || !email || !password) {
      setCreateUserError("Fyll i förnamn, efternamn, e-post och lösenord.");
      return;
    }
    const passwordError = getPasswordStrengthError(password);
    if (passwordError) {
      setCreateUserError(passwordError);
      return;
    }
    setCreateUserError("");
    setCreateUserSaving(true);
    try {
      const response = await fetch(`${API_BASE}/admin/users/create`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ firstName, lastName, email, password })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte skapa användaren.");
      }
      setCreateUserForm({ firstName: "", lastName: "", email: "", password: "" });
      setCreateUserOpen(false);
      setCreateUserNotice(`Kontot för ${firstName} ${lastName} är skapat. Personen loggar in med ${email}.`);
      await loadAdminOrganizations();
    } catch (err) {
      setCreateUserError(err?.message || "Kunde inte skapa användaren.");
    } finally {
      setCreateUserSaving(false);
    }
  };

  const loadAdminOrganizations = async () => {
    if (!token || !isAdminUser) return;
    setAdminOrganizationsLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/organizations`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("Failed to load");
      const data = await response.json();
      setAdminOrganizations(data.rows || []);
    } catch {
      setAdminOrganizations([]);
    } finally {
      setAdminOrganizationsLoading(false);
    }
  };

  const loadOrganizationEvents = async (userId) => {
    if (!token || !userId) {
      setAssistEvents([]);
      setAssistOrgLabel("");
      setAssistOwnerVatExempt(false);
      setAssistEventsError("");
      return;
    }
    setAssistEventsLoading(true);
    setAssistEventsError("");
    try {
      const response = await fetch(`${API_BASE}/admin/organizations/${encodeURIComponent(userId)}/events`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) {
        clearAuth();
        setError("Sessionen har gått ut. Logga in igen.");
        return;
      }
      if (!response.ok || data.ok === false) {
        throw new Error(data.error || "Kunde inte ladda organisationens event.");
      }
      setAssistEvents(data.events || []);
      setAssistOrgLabel((current) => String(data.organization || "").trim() || current);
      setAssistOwnerVatExempt(data.vatExempt === true);
    } catch (err) {
      setAssistEvents([]);
      setAssistEventsError(err.message || "Kunde inte ladda organisationens event.");
    } finally {
      setAssistEventsLoading(false);
    }
  };

  const loadAdminEventLinks = async () => {
    if (!token || !isAdminUser) return;
    setAdminEventLinksLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/event-links`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) throw new Error("Failed to load");
      const data = await response.json();
      setAdminEventLinks(data.rows || []);
      setAdminEventLinksPage(1);
    } catch {
      setAdminEventLinks([]);
    } finally {
      setAdminEventLinksLoading(false);
    }
  };

  const handleDeleteOrgAccount = (row) => {
    if (!row?.profileId) return;
    setAdminDeleteProfileConfirm({ profileId: row.profileId, organization: row.organization || "denna organisation" });
  };

  const closeAdminOrgProfileModal = () => {
    setAdminOrgProfileModal(null);
    setAdminOrgPasswordForm({ newPassword: "", confirmPassword: "" });
    setAdminOrgPasswordMessage("");
  };

  const handleOpenAdminOrgProfileModal = async (row) => {
    if (!token || !row?.profileId) return;
    setAdminOrgPasswordForm({ newPassword: "", confirmPassword: "" });
    setAdminOrgPasswordMessage("");
    setAdminOrgProfileModal({
      profileId: row.profileId,
      organization: row.organization || "",
      username: row.username || "",
      loading: true,
      profile: null,
      error: ""
    });
    try {
      const response = await fetch(`${API_BASE}/admin/profiles/${encodeURIComponent(row.profileId)}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte ladda profil");
      }
      setAdminOrgProfileModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              profile: data.profile || null,
              error: data.profile ? "" : "Profil hittades inte"
            }
          : null
      );
    } catch (err) {
      setAdminOrgProfileModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              error: err?.message || "Kunde inte ladda profil"
            }
          : null
      );
    }
  };

  const handleAdminOrgPasswordChange = (event) => {
    const { name, value } = event.target;
    setAdminOrgPasswordForm((prev) => ({ ...prev, [name]: value }));
    setAdminOrgPasswordMessage("");
  };

  const handleAdminOrgPasswordSubmit = async (event) => {
    event.preventDefault();
    const profileId = adminOrgProfileModal?.profileId;
    if (!token || !profileId || adminOrgPasswordLoading) return;
    const { newPassword, confirmPassword } = adminOrgPasswordForm;
    if (!newPassword || !confirmPassword) {
      setAdminOrgPasswordMessage("Fyll i nytt lösenord och bekräftelse.");
      return;
    }
    const passwordError = getPasswordStrengthError(newPassword);
    if (passwordError) {
      setAdminOrgPasswordMessage(passwordError);
      return;
    }
    if (newPassword !== confirmPassword) {
      setAdminOrgPasswordMessage("Lösenorden matchar inte.");
      return;
    }
    setAdminOrgPasswordLoading(true);
    setAdminOrgPasswordMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/profiles/${encodeURIComponent(profileId)}/password`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ newPassword })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte uppdatera lösenordet.");
      }
      setAdminOrgPasswordForm({ newPassword: "", confirmPassword: "" });
      setAdminOrgPasswordMessage(data.message || "Lösenordet är uppdaterat.");
    } catch (err) {
      setAdminOrgPasswordMessage(err?.message || "Kunde inte uppdatera lösenordet.");
    } finally {
      setAdminOrgPasswordLoading(false);
    }
  };

  const handleSaveOrgSubscriptionPlan = async (profileId, plan) => {
    if (!token || profileId == null || profileId === "" || !plan) return;
    setAdminOrgSavingProfileId(profileId);
    try {
      const response = await fetch(`${API_BASE}/admin/profiles/${encodeURIComponent(profileId)}/subscription-plan`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ subscription_plan: plan })
      });
      const data = await response.json();
      if (data.ok) {
        setAdminOrganizations((prev) =>
          prev.map((row) =>
            row.profileId === profileId ? { ...row, subscriptionPlan: data.subscriptionPlan ?? plan } : row
          )
        );
      } else {
        setError(data.error || "Kunde inte spara abonnemangsform");
      }
    } catch {
      setError("Kunde inte spara abonnemangsform");
    } finally {
      setAdminOrgSavingProfileId(null);
    }
  };

  const handleMarkPayoutPaid = async (payoutRequestId) => {
    if (!token || !payoutRequestId) return;
    try {
      const response = await fetch(`${API_BASE}/admin/payout-requests/${payoutRequestId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ status: "betald" })
      });
      const data = await response.json();
      if (data.ok) {
        loadAdminPayoutRequests();
        try {
          const pdfRes = await fetch(
            `${API_BASE}/admin/payout-requests/${payoutRequestId}/receipt.pdf`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (pdfRes.ok) {
            const blob = await pdfRes.blob();
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = `utbetalningskvitto-${payoutRequestId}.pdf`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
          }
        } catch {
          // kvitto-nedladdning ignorerad
        }
      }
    } catch {
      // ignore
    }
  };

  const handleCancelPayoutRequest = async (payoutRequestId) => {
    if (!token || !payoutRequestId) return;
    try {
      const response = await fetch(`${API_BASE}/admin/payout-requests/${payoutRequestId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (data.ok) {
        loadAdminPayoutRequests();
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchServiceFeeTiers(API_BASE)
      .then((tiers) => {
        setServiceFeeTierFormRows(serviceFeeTiersToFormRows(tiers));
        setServiceFeeTierLines(buildServiceFeeTierLines(tiers));
      })
      .catch(() => {});
  }, []);

  const loadServiceFeeTierSettings = async (authToken) => {
    setServiceFeeTierLoading(true);
    setServiceFeeTierMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/service-fee-tiers`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte ladda serviceavgiftsnivåer.");
      }
      const tiers = setServiceFeeTiers(data.tiers || []);
      setServiceFeeTierFormRows(serviceFeeTiersToFormRows(tiers));
      setServiceFeeTierLines(buildServiceFeeTierLines(tiers));
    } catch (err) {
      setServiceFeeTierMessage(err.message || "Kunde inte ladda serviceavgiftsnivåer.");
    } finally {
      setServiceFeeTierLoading(false);
    }
  };

  const handleServiceFeeTierFieldChange = (index, field, value) => {
    setServiceFeeTierFormRows((prev) => {
      const next = prev.map((row, rowIndex) => {
        if (rowIndex !== index) return row;
        return { ...row, [field]: value };
      });
      if (field === "maxAmount") {
        const parsedMax = Number(value);
        if (Number.isFinite(parsedMax) && next[index + 1]) {
          next[index + 1] = {
            ...next[index + 1],
            minAmount: String(Math.round(parsedMax + 1))
          };
        }
      }
      return next;
    });
  };

  const handleAddServiceFeeTierRow = () => {
    setServiceFeeTierFormRows((prev) => {
      if (prev.length === 0) {
        return [{ minAmount: "0", maxAmount: "", fee: "0" }];
      }
      const last = prev[prev.length - 1];
      const lastMax = Number(last.maxAmount);
      const nextMin = Number.isFinite(lastMax) ? String(Math.round(lastMax + 1)) : "";
      return [
        ...prev.slice(0, -1),
        { ...last, maxAmount: last.maxAmount || String(Math.max(0, Number(last.minAmount) || 0)) },
        { minAmount: nextMin, maxAmount: "", fee: last.fee || "0" }
      ];
    });
  };

  const handleRemoveServiceFeeTierRow = (index) => {
    setServiceFeeTierFormRows((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((_, rowIndex) => rowIndex !== index);
      if (index === 0) {
        next[0] = { ...next[0], minAmount: "0" };
      } else if (next[index]) {
        const prevMax = Number(next[index - 1]?.maxAmount);
        next[index] = {
          ...next[index],
          minAmount: Number.isFinite(prevMax) ? String(Math.round(prevMax + 1)) : next[index].minAmount
        };
      }
      return next;
    });
  };

  const handleSaveServiceFeeTierSettings = async (event) => {
    event.preventDefault();
    if (!token) return;
    const validation = serviceFeeTiersFromFormRows(serviceFeeTierFormRows);
    if (!validation.ok) {
      setServiceFeeTierMessage(validation.error || "Ogiltiga nivåer.");
      return;
    }
    setServiceFeeTierSaving(true);
    setServiceFeeTierMessage("");
    try {
      const response = await fetch(`${API_BASE}/admin/platform-settings/service-fee-tiers`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ tiers: validation.tiers })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte spara serviceavgiftsnivåer.");
      }
      const tiers = setServiceFeeTiers(data.tiers || validation.tiers);
      setServiceFeeTierFormRows(serviceFeeTiersToFormRows(tiers));
      setServiceFeeTierLines(buildServiceFeeTierLines(tiers));
      setServiceFeeTierMessage("Serviceavgiftsnivåerna sparades.");
    } catch (err) {
      setServiceFeeTierMessage(err.message || "Kunde inte spara serviceavgiftsnivåer.");
    } finally {
      setServiceFeeTierSaving(false);
    }
  };

  useEffect(() => {
    if (token && isAdminUser) {
      loadAdminOrganizations();
    }
  }, [token, isAdminUser]);

  useEffect(() => {
    if (token && isAdminUser && adminSection === "admin") {
      loadAdminPayments();
      loadAdminPayoutRequests();
      loadAdminSubscriptionPayments();
      loadPremiumPrice();
      loadTicketPriceCap();
      loadPayoutFee();
      loadEventInactiveDays();
      loadAdminPartialCandidates();
      loadAdminOrganizations();
      loadAdminEventLinks();
    }
  }, [token, isAdminUser, adminSection]);

  useEffect(() => {
    loadPremiumPrice();
  }, []);

  useEffect(() => {
    if (showPremiumConfirm) return;
    setPremiumPurchaseCode("");
    setPremiumPurchaseCodeError("");
    setPremiumPurchaseApplied(null);
    setPremiumPurchaseCodeNotice(false);
  }, [showPremiumConfirm]);

  useEffect(() => {
    if (token) loadTicketPriceCap();
  }, [token]);

  useEffect(() => {
    if (token && isAdminUser && adminSection === "admin" && adminPanelTab === "start") {
      loadAdminOrganizations();
    }
  }, [token, isAdminUser, adminSection, adminPanelTab]);

  const loadOrganizerMessages = async (authToken) => {
    if (!authToken) return;
    try {
      const response = await fetch(`${API_BASE}/admin/messages`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      if (!response.ok) return;
      const data = await response.json();
      const messages = Array.isArray(data.messages) ? data.messages : [];
      setOrganizerMessages(messages);
      if (messages.length === 0) setOrganizerMessagesOpen(false);
    } catch {
      /* behåll senast laddade meddelanden */
    }
  };

  const openOrganizerMessages = async () => {
    if (organizerMessages.length === 0) return;
    setOrganizerMessagesOpen(true);
    const ids = organizerMessages.filter((message) => !message.openedAt).map((message) => message.id);
    if (!token || ids.length === 0) return;
    try {
      const response = await fetch(`${API_BASE}/admin/messages/open`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ ids })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return;
      const openedById = new Map((data.messages || []).map((message) => [message.id, message.openedAt]));
      setOrganizerMessages((prev) =>
        prev.map((message) =>
          openedById.has(message.id)
            ? { ...message, openedAt: openedById.get(message.id), showBadge: true }
            : message
        )
      );
    } catch {
      /* olästa visas igen vid nästa laddning */
    }
  };

  const dismissOrganizerMessage = async (id) => {
    if (!token || organizerMessageDismissingId) return;
    setOrganizerMessageDismissingId(id);
    setOrganizerMessageDismissError("");
    try {
      const response = await fetch(`${API_BASE}/admin/messages/${id}/dismiss`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Kunde inte ta bort meddelandet.");
      let remaining = 0;
      setOrganizerMessages((prev) => {
        const next = prev.filter((message) => message.id !== id);
        remaining = next.length;
        return next;
      });
      if (remaining === 0) setOrganizerMessagesOpen(false);
    } catch (error) {
      setOrganizerMessageDismissError(error.message || "Kunde inte ta bort meddelandet.");
    } finally {
      setOrganizerMessageDismissingId(null);
    }
  };

  const handleToggleAdminCommunicationReaders = async (id) => {
    if (adminCommReadersId === id) {
      setAdminCommReadersId(null);
      setAdminCommReaders([]);
      setAdminCommReadersError("");
      return;
    }
    if (!token) return;
    setAdminCommReadersId(id);
    setAdminCommReaders([]);
    setAdminCommReadersError("");
    setAdminCommReadersLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/communication/messages/${id}/reads`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Kunde inte hämta vilka som öppnat meddelandet.");
      setAdminCommReaders(Array.isArray(data.readers) ? data.readers : []);
    } catch (error) {
      setAdminCommReadersError(error.message || "Kunde inte hämta vilka som öppnat meddelandet.");
    } finally {
      setAdminCommReadersLoading(false);
    }
  };

  const loadAdminCommunication = async (authToken = token) => {
    if (!authToken) return;
    setAdminCommLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/communication/messages`, {
        headers: { Authorization: `Bearer ${authToken}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Kunde inte hämta meddelanden.");
      setAdminCommMessages(Array.isArray(data.messages) ? data.messages : []);
    } catch (error) {
      setAdminCommNotice(error.message || "Kunde inte hämta meddelanden.");
    } finally {
      setAdminCommLoading(false);
    }
  };

  const handleSendAdminCommunication = async (event) => {
    event.preventDefault();
    if (!token || adminCommSaving) return;
    const body = adminCommBody.trim();
    if (!body) {
      setAdminCommNotice("Skriv ett meddelande.");
      return;
    }
    setAdminCommSaving(true);
    setAdminCommNotice("");
    const editingId = adminCommEditingId;
    try {
      const response = await fetch(
        editingId
          ? `${API_BASE}/admin/communication/messages/${editingId}`
          : `${API_BASE}/admin/communication/messages`,
        {
          method: editingId ? "PUT" : "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            body,
            audience: adminCommAudience,
            notifyEmail: !editingId && adminCommNotifyEmail
          })
        }
      );
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || (editingId ? "Kunde inte spara meddelandet." : "Kunde inte skicka meddelandet."));
      }
      setAdminCommBody("");
      setAdminCommAudience("all");
      setAdminCommNotifyEmail(false);
      setAdminCommEditingId(null);
      if (editingId) {
        setAdminCommNotice("Meddelandet uppdaterades.");
      } else if (adminCommNotifyEmail && data.emailError) {
        setAdminCommNotice(`Meddelandet är skickat, men e-posten kunde inte skickas. ${data.emailError}`);
      } else if (adminCommNotifyEmail && Number(data.emailSent) > 0 && Number(data.emailFailed) > 0) {
        setAdminCommNotice(`Meddelandet är skickat. E-post gick till ${data.emailSent} av ${Number(data.emailSent) + Number(data.emailFailed)} adresser.`);
      } else if (adminCommNotifyEmail && Number(data.emailSent) > 0) {
        const count = Number(data.emailSent);
        setAdminCommNotice(`Meddelandet är skickat. E-post gick till ${count} ${count === 1 ? "adress" : "adresser"}.`);
      } else if (adminCommNotifyEmail) {
        setAdminCommNotice("Meddelandet är skickat. Ingen mottagare hade en e-postadress.");
      } else {
        setAdminCommNotice("Meddelandet är skickat.");
      }
      await loadAdminCommunication(token);
      await loadOrganizerMessages(token);
    } catch (error) {
      setAdminCommNotice(error.message || (editingId ? "Kunde inte spara meddelandet." : "Kunde inte skicka meddelandet."));
    } finally {
      setAdminCommSaving(false);
    }
  };

  const handleEditAdminCommunication = (row) => {
    setAdminCommEditingId(row.id);
    setAdminCommBody(row.body || "");
    setAdminCommAudience(row.audience || "all");
    setAdminCommNotifyEmail(false);
    setAdminCommNotice("");
    document.getElementById("admin-communication-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleCancelAdminCommunicationEdit = () => {
    setAdminCommEditingId(null);
    setAdminCommBody("");
    setAdminCommAudience("all");
    setAdminCommNotifyEmail(false);
    setAdminCommNotice("");
  };

  const handleRemoveAdminCommunication = async (id) => {
    if (!token || adminCommRemovingId != null) return;
    if (!window.confirm("Ta bort meddelandet för arrangörerna? Det ligger kvar i historiken.")) return;
    setAdminCommRemovingId(id);
    setAdminCommNotice("");
    try {
      const response = await fetch(`${API_BASE}/admin/communication/messages/${id}/remove`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Kunde inte ta bort meddelandet.");
      if (adminCommEditingId === id) {
        setAdminCommEditingId(null);
        setAdminCommBody("");
        setAdminCommAudience("all");
        setAdminCommNotifyEmail(false);
      }
      await loadAdminCommunication(token);
      await loadOrganizerMessages(token);
    } catch (error) {
      setAdminCommNotice(error.message || "Kunde inte ta bort meddelandet.");
    } finally {
      setAdminCommRemovingId(null);
    }
  };

  const handleDeleteAdminCommunication = async (id) => {
    if (!token || adminCommRemovingId != null) return;
    if (!window.confirm("Radera meddelandet ur historiken? Det går inte att ångra.")) return;
    setAdminCommRemovingId(id);
    setAdminCommNotice("");
    try {
      const response = await fetch(`${API_BASE}/admin/communication/messages/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Kunde inte radera meddelandet.");
      setAdminCommNotice("Meddelandet raderades.");
      await loadAdminCommunication(token);
    } catch (error) {
      setAdminCommNotice(error.message || "Kunde inte radera meddelandet.");
    } finally {
      setAdminCommRemovingId(null);
    }
  };

  useEffect(() => {
    if (!token) {
      setOrganizerMessages([]);
      setOrganizerMessagesOpen(false);
      return;
    }
    loadOrganizerMessages(token);
  }, [token, activeSubscriptionPlan]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setOrganizerMessages((prev) => (prev.length ? [...prev] : prev));
    }, 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    return () => {
      if (adminMenuTimerRef.current) {
        clearTimeout(adminMenuTimerRef.current);
      }
    };
  }, []);
  const scheduleCloseMenu = () => {
    if (adminMenuTimerRef.current) {
      clearTimeout(adminMenuTimerRef.current);
    }
    adminMenuTimerRef.current = setTimeout(() => {
      setAdminMenuOpen(false);
    }, 600);
  };

  const cancelCloseMenu = () => {
    if (adminMenuTimerRef.current) {
      clearTimeout(adminMenuTimerRef.current);
    }
  };

  useEffect(() => {
    loadUsersExist()
      .catch(() => setUsersExist(true))
      .finally(() => setUsersExistLoaded(true));
  }, []);

  useEffect(() => {
    if (token || !usersExistLoaded) return;
    const viewParam = new URLSearchParams(window.location.search).get("view");
    setAuthView((current) => {
      if (current === "device-code") return current;
      if (current === "forgot" && viewParam !== "login" && viewParam !== "signup") return current;
      if (viewParam === "forgot") return "forgot";
      if (viewParam === "signup") return "signup";
      if (!viewParam && !usersExist) return "signup";
      return "login";
    });
  }, [token, usersExist, usersExistLoaded]);

  useEffect(() => {
    if (!token || !selectedEventId) {
      return;
    }
    loadAdminBookings(token, selectedEventId).catch(() => setBookings([]));
    loadMyPayoutRequests(token);
    loadAdminEventViews(token, selectedEventId).catch(() => setAdminEventViews(0));
    loadAdminPrices(token, selectedEventId).catch(() => setPricesAdmin([]));
    loadAdminDiscounts(token, selectedEventId).catch(() => setDiscounts([]));
    loadProgramItems(selectedEventId).catch(() => setProgramItems([]));
    loadPlace(selectedEventId).catch(() => setPlace({ address: "", description: "" }));
    loadSpeakers(selectedEventId).catch(() => setSpeakers([]));
    loadPartners(selectedEventId).catch(() => setPartners([]));
    loadGallery(selectedEventId).catch(() => setGalleryImages([]));
    loadHero(selectedEventId).catch(() => {});
    loadAdminCustomFields(token, selectedEventId).catch(() => setCustomFieldsAdmin([]));
    loadAdminSectionVisibility(token, selectedEventId).catch(() =>
      setAdminSectionVisibility({
        showProgram: true,
        showPlace: true,
        showText: true,
        showSpeakers: true,
        showPartners: true,
        showName: true,
        showEmail: true,
        showPhone: true,
        showCity: true,
        showOrganization: true,
        showTranslate: true,
        showDiscountCode: true
      })
    );
    setAdminSectionLabels({ program: "", speakers: "", partners: "" });
  }, [selectedEventId, token]);

  useEffect(() => {
    let alive = true;
    const checkBackend = async () => {
      setBackendStatus("checking");
      setDbStatus("checking");
      setStatusMessage("");
      try {
        const healthResponse = await fetch(`${API_BASE}/health`);
        if (!healthResponse.ok) {
          throw new Error("health_failed");
        }
        if (!alive) return;
        setBackendStatus("ok");
      } catch (error) {
        if (!alive) return;
        setBackendStatus("error");
        setDbStatus("unknown");
        setStatusMessage("Backend svarar inte.");
        return;
      }

      try {
        const dbResponse = await fetch(`${API_BASE}/db`);
        if (!dbResponse.ok) {
          throw new Error("db_failed");
        }
        if (!alive) return;
        setDbStatus("ok");
      } catch (error) {
        if (!alive) return;
        setDbStatus("error");
        setStatusMessage("Databaskoppling misslyckades.");
      }
    };

    checkBackend();
    return () => {
      alive = false;
    };
  }, []);

  const finishAdminLogin = (data) => {
    if (data?.deviceToken) {
      persistAdminDeviceToken(data.deviceToken);
    }
    if (!data?.token) {
      throw new Error("Missing token");
    }
    setToken(data.token);
    localStorage.setItem("adminToken", data.token);
    setUsername("");
    setPassword("");
    setDeviceChallenge(null);
    setDeviceCode("");
    setAuthView("login");
  };

  const performLogin = async (usernameValue, passwordValue) => {
    const deviceToken = getOrCreateAdminDeviceToken();
    const response = await fetch(`${API_BASE}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: usernameValue,
        password: passwordValue,
        deviceToken
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "Fel användarnamn eller lösenord.");
    }
    if (data.needsDeviceVerification) {
      if (data.deviceToken) {
        persistAdminDeviceToken(data.deviceToken);
      }
      setDeviceChallenge({
        id: data.challengeId,
        emailHint: data.emailHint || ""
      });
      setDeviceCode("");
      setAuthView("device-code");
      return;
    }
    finishAdminLogin(data);
  };

  const handleLogin = (event) => {
    event.preventDefault();
    setError("");
    setForgotMessage("");
    setLoading(true);
    performLogin(username.trim(), password)
      .catch((err) => setError(err?.message || "Fel användarnamn eller lösenord."))
      .finally(() => setLoading(false));
  };

  const handleDeviceCodeSubmit = (event) => {
    event.preventDefault();
    if (!deviceChallenge?.id) {
      setError("Logga in igen för en ny kod.");
      return;
    }
    setError("");
    setDeviceCodeLoading(true);
    const verifyCode = async () => {
      const response = await fetch(`${API_BASE}/admin/login/verify-device`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: deviceChallenge.id,
          code: deviceCode.trim(),
          deviceToken: getOrCreateAdminDeviceToken()
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Fel kod.");
      }
      finishAdminLogin(data);
    };
    verifyCode()
      .catch((err) => setError(err?.message || "Fel kod."))
      .finally(() => setDeviceCodeLoading(false));
  };

  const handleResendDeviceCode = () => {
    if (!deviceChallenge?.id) {
      setError("Logga in igen för en ny kod.");
      return;
    }
    setError("");
    setDeviceCodeLoading(true);
    const resendCode = async () => {
      const response = await fetch(`${API_BASE}/admin/login/resend-device-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeId: deviceChallenge.id,
          deviceToken: getOrCreateAdminDeviceToken()
        })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte skicka en ny kod.");
      }
      setDeviceChallenge({
        id: data.challengeId,
        emailHint: data.emailHint || deviceChallenge.emailHint || ""
      });
      setDeviceCode("");
      setForgotMessage("En ny kod är skickad.");
    };
    resendCode()
      .catch((err) => setError(err?.message || "Kunde inte skicka en ny kod."))
      .finally(() => setDeviceCodeLoading(false));
  };

  const handleForgotPasswordRequest = (event) => {
    event.preventDefault();
    setError("");
    setForgotMessage("");
    const email = forgotEmail.trim();
    if (!email) {
      setError("Ange e-postadressen för kontot.");
      return;
    }
    setForgotLoading(true);
    const sendRequest = async () => {
      const response = await fetch(`${API_BASE}/admin/password-reset-request`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte skicka återställningslänk.");
      }
      return data;
    };
    sendRequest()
      .then((data) => {
        setForgotMessage(
          data.message ||
            "Om adressen finns registrerad har vi skickat ett mail med en länk för att återställa lösenordet."
        );
      })
      .catch((err) => {
        setError(err?.message || "Kunde inte skicka återställningslänk.");
      })
      .finally(() => {
        setForgotLoading(false);
      });
  };

  const handleLogout = () => {
    setToken("");
    setBookings([]);
    setEvents([]);
    setSharedEvents([]);
    setShareModalOpen(false);
    setSelectedEventId("");
    setAssistOrgUserId("");
    setAssistEvents([]);
    setAssistEventsError("");
    setAssistedEvent(null);
    setAssistOrgLabel("");
    setAssistOwnerVatExempt(false);
    setAdminSection("home");
    setAdminMenuOpen(false);
    localStorage.removeItem("adminToken");
  };

  const handleUserFormChange = (event) => {
    const { name, value } = event.target;
    setUserForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleUserCreate = (event) => {
    event.preventDefault();
    setError("");
    if (!userForm.username.trim() || !userForm.password) {
      setError("Ange användarnamn och lösenord.");
      return;
    }
    if (userForm.password !== userForm.confirm) {
      setError("Lösenorden matchar inte.");
      return;
    }
    const passwordError = getPasswordStrengthError(userForm.password);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    setError("");
    setUserLoading(true);
    const createUser = async () => {
      const nextUsername = userForm.username.trim();
      const nextPassword = userForm.password;
      const response = await fetch(`${API_BASE}/admin/users`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          username: nextUsername,
          password: nextPassword,
          email: userForm.email?.trim() || ""
        })
      });
      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        setError(errBody.error || "Kunde inte skapa användaren.");
        return;
      }
      const data = await response.json();
      setUserForm({ username: "", password: "", confirm: "", email: "" });
      setUsersExist(true);
      if (data.requiresVerification) {
        setVerificationEmailSent(userForm.email?.trim() || "din e-post");
        setAuthView("login");
      } else {
        setVerificationEmailSent("");
        await performLogin(nextUsername, nextPassword);
      }
    };
    createUser().catch((err) => {
      if (err?.message !== "User create failed") {
        setError("Kunde inte skapa användaren.");
      }
    }).finally(() => setUserLoading(false));
  };

  const handleTestEmail = (event) => {
    event.preventDefault();
    if (!token) {
      setTestEmailError("Logga in för att skicka testmail.");
      return;
    }
    if (!testEmail) {
      setTestEmailNotice("");
      setTestEmailError("Ange en e-postadress.");
      return;
    }
    setTestEmailError("");
    setTestEmailNotice("");
    setLoading(true);
    const sendTest = async () => {
      const response = await fetch(`${API_BASE}/admin/email-test`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ email: testEmail, type: testEmailType })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Email test failed");
      }
      const label =
        TEST_EMAIL_OPTIONS.find((option) => option.id === testEmailType)?.label || "Testmail";
      setTestEmailNotice(`${label} skickades till ${testEmail}.`);
    };
    sendTest()
      .catch((err) =>
        setTestEmailError(
          err?.message && err.message !== "Email test failed" ? err.message : "Kunde inte skicka testmail."
        )
      )
      .finally(() => setLoading(false));
  };

  const handleEventChange = (event) => {
    const { name, value } = event.target;
    setEventForm((prev) => ({ ...prev, [name]: value }));
  };
  const setEventFormDateType = (dateType) => {
    setEventForm((prev) => ({ ...prev, dateType, singleDate: "", startDate: "", endDate: "" }));
  };

  const handleEventSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att skapa event.");
      return;
    }
    if (!eventForm.name.trim()) {
      setError("Ange ett namn för eventet.");
      return;
    }
    const isSingle = eventForm.dateType === "single";
    const startDate = isSingle ? eventForm.singleDate : eventForm.startDate;
    const endDate = isSingle ? eventForm.singleDate : eventForm.endDate;
    if (!startDate || !startDate.trim()) {
      setError("Ange datum för eventet.");
      return;
    }
    if (!isSingle && (!endDate || !endDate.trim())) {
      setError("Ange både start- och slutdatum.");
      return;
    }
    if (!isSingle && endDate < startDate) {
      setError("Slutdatum får inte vara före startdatum.");
      return;
    }
    setError("");
    setEventLoading(true);
    const createEvent = async () => {
      const response = await fetch(`${API_BASE}/admin/events`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          name: eventForm.name.trim(),
          sourceEventId: selectedEventId ? Number(selectedEventId) : null,
          startDate: startDate.trim(),
          endDate: isSingle ? startDate.trim() : endDate.trim(),
          ...(profileShowsVatRate ? { vatRatePercent: eventForm.vatRatePercent } : {})
        })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Kunde inte skapa eventet.");
      }
      const data = await response.json();
      setEventForm({
        name: "",
        dateType: "single",
        singleDate: "",
        startDate: "",
        endDate: "",
        vatRatePercent: 25
      });
      await loadAdminEvents(token);
      if (data?.event?.id) {
        setSelectedEventId(String(data.event.id));
      }
    };
    createEvent()
      .then(() => {
        localStorage.setItem("eventsUpdatedAt", String(Date.now()));
      })
      .catch((err) => setError(err?.message || "Kunde inte skapa eventet."))
      .finally(() => setEventLoading(false));
  };

  const handleEventDelete = (eventItem) => {
    if (!token) {
      setError("Logga in för att ta bort event.");
      return;
    }
    setEventDeleteConfirm({ id: eventItem.id, name: eventItem.name });
  };

  const confirmEventDelete = async () => {
    if (!eventDeleteConfirm || !token) return;
    setEventDeleteLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/events/${eventDeleteConfirm.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        const message = data.error || "Kunde inte ta bort eventet.";
        if (message.includes("betalda anmälningar")) {
          setEventDeleteConfirm(null);
          setEventDeleteBlockedMessage(message);
          return;
        }
        throw new Error(message);
      }
      if (String(selectedEventId) === String(eventDeleteConfirm.id)) {
        setSelectedEventId("");
      }
      await loadAdminEvents(token);
      setEventDeleteConfirm(null);
    } catch (err) {
      setError(err?.message || "Kunde inte ta bort eventet.");
    } finally {
      setEventDeleteLoading(false);
    }
  };

  const handleProfileChange = (event) => {
    const { name, value } = event.target;
    if (name === "orgNumber") setCompanyLookupError("");
    setProfileForm((prev) => ({ ...prev, [name]: value }));
  };

  const performProfileSave = async (planOverride) => {
    const response = await fetch(`${API_BASE}/admin/profile`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        subscriptionPlan: planOverride ?? profileForm.subscriptionPlan,
        firstName: profileForm.firstName,
        lastName: profileForm.lastName,
        organization: profileForm.organization,
        orgNumber: profileForm.orgNumber,
        address: profileForm.address,
        postalCode: profileForm.postalCode,
        city: profileForm.city,
        email: profileForm.email,
        phone: profileForm.phone,
        bgNumber: profileForm.bgNumber,
        vatExempt: profileForm.vatExempt === true
      })
    });
    if (!response.ok) {
      throw new Error("Profile save failed");
    }
    await loadProfile(token);
  };

  const handleProfileSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att spara profilen.");
      return;
    }
    const submitterValue = event.nativeEvent?.submitter?.value;
    if (submitterValue === "save_profile") {
      setError("");
      setProfileLoading(true);
      performProfileSave()
        .catch(() => setError("Kunde inte spara profilen."))
        .finally(() => setProfileLoading(false));
      return;
    }
    const plan = normalizeSubscriptionPlan(profileForm.subscriptionPlan);
    const activePlan = normalizeSubscriptionPlan(activeSubscriptionPlan);
    if (plan === "bas" && activePlan === "bas") {
      setError("");
      setSubscriptionSamePlanNotice(true);
      return;
    }
    if (plan === "premium") {
      const firstName = (profileForm.firstName ?? "").toString().trim();
      const lastName = (profileForm.lastName ?? "").toString().trim();
      const organization = (profileForm.organization ?? "").toString().trim();
      if (!firstName || !lastName || !organization) {
        setError("");
        showToast("Fyll i förnamn, efternamn och organisation och spara profilen först. Välj sedan Premium och klicka Gå vidare med annat Abonnemang.");
        return;
      }
      setPremiumPurchaseCodeError("");
      loadPremiumPrice().catch(() => {});
      setShowPremiumConfirm(true);
      return;
    }
    setError("");
    setProfileLoading(true);
    performProfileSave()
      .catch(() => setError("Kunde inte spara profilen."))
      .finally(() => setProfileLoading(false));
  };

  const handlePremiumKop = async () => {
    if (!token || premiumPaymentLoading) return;
    setPremiumPaymentLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE}/admin/payments/start-premium`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          discountCode: premiumPurchaseApplied?.code || ""
        })
      });
      const data = await response.json();
      if (data.ok && data.activated) {
        setShowPremiumConfirm(false);
        setPremiumPurchaseCode("");
        setPremiumPurchaseCodeError("");
        showToast("Premium är aktiverat.");
        await loadProfile(token);
        return;
      }
      if (!data.ok || !data.checkoutUrl || !data.verifyToken) {
        const errMsg = data.error || "Kunde inte starta betalning.";
        setPremiumPurchaseCodeError(errMsg);
        setError(errMsg);
        if (errMsg.includes("förnamn") || errMsg.includes("organisation")) {
          showToast(errMsg);
        }
        return;
      }
      localStorage.setItem("pendingVerifyToken", data.verifyToken);
      sessionStorage.setItem("paymentReturnTo", "profile");
      window.location.href = data.checkoutUrl;
    } catch (err) {
      const errMsg = err?.message || "Kunde inte starta betalning.";
      setPremiumPurchaseCodeError(errMsg);
      setError(errMsg);
    } finally {
      setPremiumPaymentLoading(false);
    }
  };

  const applyPremiumPurchaseCode = async () => {
    if (!token || premiumPurchaseCodeChecking) return false;
    const code = premiumPurchaseCode.trim();
    if (!code) {
      setPremiumPurchaseCodeError("Ange en rabattkod.");
      return false;
    }
    setPremiumPurchaseCodeChecking(true);
    setPremiumPurchaseCodeError("");
    setPremiumPurchaseCodeNotice(false);
    try {
      const response = await fetch(`${API_BASE}/admin/payments/preview-premium`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ discountCode: code })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        setPremiumPurchaseApplied(null);
        setPremiumPurchaseCodeError(data.error || "Ogiltig rabattkod.");
        return false;
      }
      setPremiumPurchaseCode(data.code || code);
      setPremiumPurchaseApplied({
        code: data.code,
        percent: data.percent,
        amountSek: data.amountSek,
        listPriceSek: data.listPriceSek
      });
      setPremiumPurchaseCodeNotice(true);
      return true;
    } catch {
      setPremiumPurchaseApplied(null);
      setPremiumPurchaseCodeError("Kunde inte kontrollera rabattkoden.");
      return false;
    } finally {
      setPremiumPurchaseCodeChecking(false);
    }
  };

  const handlePremiumConfirmYes = () => {
    const firstName = (profileForm.firstName ?? "").toString().trim();
    const lastName = (profileForm.lastName ?? "").toString().trim();
    const organization = (profileForm.organization ?? "").toString().trim();
    if (!firstName || !lastName || !organization) {
      setError("");
      showToast("Fyll i förnamn, efternamn och organisation och spara profilen först. Välj sedan Premium och klicka Gå vidare med annat Abonnemang.");
      return;
    }
    setPremiumPurchaseCodeError("");
    setError("");
    setProfileLoading(true);
    const keepPlan = normalizeSubscriptionPlan(activeSubscriptionPlan);
    performProfileSave(keepPlan)
      .then(() => handlePremiumKop())
      .catch(() => setError("Kunde inte spara profilen."))
      .finally(() => setProfileLoading(false));
  };

  const handlePremiumAvslut = async () => {
    if (!token) return;
    setError("");
    try {
      const response = await fetch(`${API_BASE}/admin/profile/premium-avslut`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
      });
      const data = await response.json();
      if (data.ok) {
        loadProfile(token).catch(() => {});
        setShowPremiumAvslutaInfo(true);
      } else {
        setError(data.error || "Kunde inte registrera avslut.");
      }
    } catch (err) {
      setError(err?.message || "Kunde inte registrera avslut.");
    }
  };

  const handlePremiumReactivate = async () => {
    if (!token || premiumReactivateLoading) return;
    setPremiumReactivateLoading(true);
    setError("");
    try {
      const response = await fetch(`${API_BASE}/admin/profile/premium-ateraktivera`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte aktivera Premium igen.");
      }
      await loadProfile(token);
      setShowPremiumAvslutaInfo(false);
      setShowPremiumConfirm(false);
      showToast("Premium är aktiverat igen.");
    } catch (err) {
      setError(err?.message || "Kunde inte aktivera Premium igen.");
    } finally {
      setPremiumReactivateLoading(false);
    }
  };

  const handlePayoutRequest = (event) => {
    event.preventDefault();
    if (!token) return;
    setPayoutMessage("");
    if (!payoutTermsAccepted) {
      setPayoutMessage("Du måste godkänna villkoren för utbetalning genom att kryssa i rutan ovan.");
      return;
    }
    if (payoutSelectedEventIds.length === 0) {
      setPayoutMessage("Välj minst ett event för utbetalning.");
      return;
    }
    const selectedTotal = (payoutSummary.events || [])
      .filter((ev) => payoutSelectedEventIds.includes(ev.id))
      .reduce(
        (sum, ev) => sum + (Number(ev.remainingRevenue ?? ev.totalRevenue) || 0),
        0
      );
    if (selectedTotal <= 0) {
      setPayoutMessage("Beloppet är 0 SEK. Utbetalning kan inte begäras när det inte finns några intäkter att utbetala.");
      return;
    }
    setPayoutLoading(true);
    fetch(`${API_BASE}/admin/payout-request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ acceptedTerms: true, eventIds: payoutSelectedEventIds })
    })
      .then((r) => r.json())
      .then((data) => {
        if (data.ok) {
          setPayoutMessage(data.message || "Begäran skickad.");
          setPayoutTermsAccepted(false);
          setPayoutSelectedEventIds([]);
          loadMyPayoutRequests(token);
        } else {
          setPayoutMessage(data.error || "Kunde inte skicka begäran.");
        }
      })
      .catch(() => setPayoutMessage("Nätverksfel."))
      .finally(() => setPayoutLoading(false));
  };

  const togglePayoutEvent = (eventId) => {
    setPayoutSelectedEventIds((prev) =>
      prev.includes(eventId) ? prev.filter((id) => id !== eventId) : [...prev, eventId]
    );
  };

  const handlePasswordChange = (event) => {
    const { name, value } = event.target;
    setPasswordForm((prev) => ({ ...prev, [name]: value }));
  };

  const handlePasswordSubmit = (event) => {
    event.preventDefault();
    const authToken = token || localStorage.getItem("adminToken") || "";
    if (!authToken) {
      setError("Logga in för att ändra lösenord.");
      return;
    }
    if (!passwordForm.currentPassword || !passwordForm.newPassword) {
      setError("Fyll i nuvarande och nytt lösenord.");
      return;
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setError("Nya lösenorden matchar inte.");
      return;
    }
    const passwordError = getPasswordStrengthError(passwordForm.newPassword);
    if (passwordError) {
      setError(passwordError);
      return;
    }
    setError("");
    setPasswordLoading(true);
    const updatePassword = async () => {
      const response = await fetch(`${API_BASE}/admin/profile/password`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${authToken}`
        },
        body: JSON.stringify({
          currentPassword: passwordForm.currentPassword,
          newPassword: passwordForm.newPassword
        })
      });
      if (response.status === 401) {
        setToken("");
        localStorage.removeItem("adminToken");
        setError("Sessionen har gått ut. Logga in igen och försök byta lösenord.");
        return;
      }
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Kunde inte uppdatera lösenordet.");
      }
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
    };
    updatePassword()
      .catch((err) => setError(err?.message || "Kunde inte uppdatera lösenordet."))
      .finally(() => setPasswordLoading(false));
  };

  const handleProgramChange = (event) => {
    const { name, value } = event.target;
    setProgramForm((prev) => ({ ...prev, [name]: value }));
  };

  const handlePriceChange = (event) => {
    const { name, value } = event.target;
    setPriceForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleDiscountChange = (event) => {
    const { name, value } = event.target;
    setDiscountForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleProgramSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att lägga till program.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setError("");
    const saveProgram = async () => {
      const endpoint = editingId ? `${API_BASE}/admin/program/${editingId}` : `${API_BASE}/admin/program`;
      const method = editingId ? "PUT" : "POST";
      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          time: normalizeProgramHtml(programForm.time),
          description: normalizeProgramHtml(programForm.description)
        })
      });
      if (!response.ok) {
        throw new Error("Program save failed");
      }
      setProgramForm({ time: "", description: "" });
      setEditingId(null);
      await loadProgramItems(selectedEventId);
      localStorage.setItem(buildStorageKey("programUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveProgram().catch(() => setError("Kunde inte spara programpost."));
  };

  const handlePriceSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att uppdatera priser.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setPriceSectionError("");
    setError("");
    const parsedAmount = Number(String(priceForm.amount).trim().replace(/\s/g, "").replace(",", "."));
    const roundedAmount = Math.round(parsedAmount);
    const editingPrice = priceEditingId
      ? pricesAdmin.find((price) => String(price.id) === String(priceEditingId))
      : null;
    const unchangedAmount =
      editingPrice != null && Math.round(Number(editingPrice.amount)) === roundedAmount;
    if (
      ticketPriceCap != null &&
      Number.isFinite(parsedAmount) &&
      roundedAmount > ticketPriceCap &&
      !unchangedAmount
    ) {
      showToast(ticketPriceCapToastMessage(ticketPriceCap), 7000);
      return;
    }
    if (priceForm.useSalesEnd && !String(priceForm.salesEndDate || "").trim()) {
      setPriceSectionError("Ange sista köpdag.");
      return;
    }
    if (priceForm.useSalesStart && !String(priceForm.salesStartDate || "").trim()) {
      setPriceSectionError("Ange aktiveringsdag.");
      return;
    }
    const storedSalesStart = editingPrice?.sales_start_date
      ? String(editingPrice.sales_start_date).slice(0, 10)
      : "";
    if (
      priceForm.useSalesStart &&
      priceForm.salesStartDate &&
      priceForm.salesStartDate < todayDateInputValue() &&
      priceForm.salesStartDate !== storedSalesStart
    ) {
      setPriceSectionError("Aktiveringsdag kan inte ha passerat.");
      return;
    }
    const ladderWindowEnd = priceForm.useSalesEnd ? priceForm.salesEndDate : "";
    if (
      priceForm.useSalesStart &&
      priceForm.salesStartDate &&
      ladderWindowEnd &&
      priceForm.salesStartDate > ladderWindowEnd
    ) {
      setPriceSectionError("Aktiveringsdag kan inte ligga efter sista köpdag.");
      return;
    }
    const ladderWindowStart = priceForm.useSalesStart ? priceForm.salesStartDate : "";
    const ladderError = validateTicketPriceSteps(
      priceForm.amount,
      priceForm.priceSteps,
      ladderWindowStart,
      ladderWindowEnd
    );
    if (ladderError) {
      setPriceSectionError(ladderError);
      return;
    }
    const savePrice = async () => {
      const profileRes = await fetch(`${API_BASE}/admin/profile`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!profileRes.ok) {
        setPriceSectionError("Kunde inte ladda profilen.");
        return;
      }
      const profileData = await profileRes.json();
      const profile = profileData.profile || {};
      const org = (profile.organization || "").trim();
      const orgNr = (profile.org_number || "").trim();
      const bg = (profile.bg_number || "").trim();
      if (!org || !orgNr || !bg) {
        setPriceSectionError(
          "För att skapa priser måste du fylla i Organisation, Organisationsnummer och BG-nummer under Profil. Gå till Profil och lägg till uppgifterna."
        );
        return;
      }
      const endpoint = priceEditingId
        ? `${API_BASE}/admin/prices/${priceEditingId}`
        : `${API_BASE}/admin/prices`;
      const method = priceEditingId ? "PUT" : "POST";
      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          name: priceForm.name.trim(),
          amount: priceForm.amount,
          description: priceForm.description.trim(),
          maxQuantity: priceForm.maxQuantity.trim(),
          salesEndDate: priceForm.useSalesEnd ? priceForm.salesEndDate.trim() : "",
          showSalesEndOnCard: priceForm.useSalesEnd && priceForm.showSalesEndOnCard === true,
          salesStartDate: priceForm.useSalesStart ? priceForm.salesStartDate.trim() : "",
          priceSteps: (priceForm.priceSteps || []).map((step) => ({
            amount: step.amount,
            date: step.date
          })),
          isActive: priceForm.isActive !== false
        })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        if (errData.code === "ticket_price_cap") {
          showToast(ticketPriceCapToastMessage(errData.maxAmount), 7000);
          return;
        }
        throw new Error(errData.error || "Kunde inte spara priset.");
      }
      setPriceForm(emptyPriceForm());
      setPriceEditingId(null);
      await loadAdminPrices(token, selectedEventId);
      localStorage.setItem(buildStorageKey("pricesUpdatedAt", selectedEventId), String(Date.now()));
    };
    savePrice().catch((err) =>
      setPriceSectionError(
        err?.message ||
          "Kunde inte spara priset. Priser är endast tillgängligt för abonnemang Bas eller Premium."
      )
    );
  };

  const handleDiscountSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att spara rabattkod.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setError("");
    const saveDiscount = async () => {
      const endpoint = discountEditingId
        ? `${API_BASE}/admin/discounts/${discountEditingId}`
        : `${API_BASE}/admin/discounts`;
      const method = discountEditingId ? "PUT" : "POST";
      const response = await fetch(endpoint, {
        method,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          code: discountForm.code.trim(),
          percent: discountForm.percent,
          maxUses: discountForm.maxUses,
          expiresAt: discountForm.expiresAt
        })
      });
      if (!response.ok) {
        throw new Error("Discount save failed");
      }
      setDiscountForm({ code: "", percent: "", maxUses: "", expiresAt: "" });
      setDiscountEditingId(null);
      await loadAdminDiscounts(token, selectedEventId);
    };
    saveDiscount().catch(() => setError("Kunde inte spara rabattkoden."));
  };

  const handleDiscountEdit = (discount) => {
    const dateValue = discount.expires_at
      ? new Date(discount.expires_at).toISOString().slice(0, 10)
      : "";
    setDiscountForm({
      code: discount.code || "",
      percent: String(discount.percent ?? ""),
      maxUses: discount.max_uses ? String(discount.max_uses) : "",
      expiresAt: dateValue
    });
    setDiscountEditingId(discount.id);
  };

  const handleDiscountCancel = () => {
    setDiscountForm({ code: "", percent: "", maxUses: "", expiresAt: "" });
    setDiscountEditingId(null);
  };

  const handleDiscountDelete = (discount) => {
    if (!token) {
      setError("Logga in för att ta bort rabattkod.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!window.confirm(`Ta bort rabattkoden "${discount.code}"?`)) {
      return;
    }
    const removeDiscount = async () => {
      const response = await fetch(
        `${API_BASE}/admin/discounts/${discount.id}?eventId=${selectedEventId}`,
        {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (!response.ok) {
        throw new Error("Discount delete failed");
      }
      await loadAdminDiscounts(token, selectedEventId);
    };
    removeDiscount().catch(() => setError("Kunde inte ta bort rabattkoden."));
  };

  const listableCustomFieldsAdmin = customFieldsAdmin.filter(
    (field) => field.field_type !== "paragraph" && field.field_type !== "linebreak"
  );

  const handleShowAllBookingColumns = () => {
    setBookingColumnVisibility(
      Object.fromEntries(BOOKING_COLUMN_OPTIONS.map((col) => [col.key, true]))
    );
    setBookingCustomFieldVisibility((prev) => {
      const next = { ...prev };
      listableCustomFieldsAdmin.forEach((field) => {
        next[String(field.id)] = true;
      });
      return next;
    });
  };

  const handleHideAllBookingColumns = () => {
    setBookingColumnVisibility(
      Object.fromEntries(BOOKING_COLUMN_OPTIONS.map((col) => [col.key, false]))
    );
    setBookingCustomFieldVisibility((prev) => {
      const next = { ...prev };
      listableCustomFieldsAdmin.forEach((field) => {
        next[String(field.id)] = false;
      });
      return next;
    });
  };

  const handleExportBookings = () => {
    if (!token) {
      setError("Logga in för att exportera bokningar.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (excelExporting) return;
    const exportData = async () => {
      setExcelExporting(true);
      const split = excelSplitChoices ? "1" : "0";
      const response = await fetch(
        `${API_BASE}/admin/bookings/export.xlsx?eventId=${selectedEventId}&splitChoices=${split}`,
        {
          headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (!response.ok) {
        throw new Error("Export failed");
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `bokningar-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setExcelExportOpen(false);
    };
    exportData()
      .catch(() => setError("Kunde inte exportera bokningar."))
      .finally(() => setExcelExporting(false));
  };

  const handleExportBookingsPdf = () => {
    if (!token) {
      setError("Logga in för att exportera bokningar.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (bookingsPdfExporting) return;
    const selectedKeys = [
      ...BOOKINGS_PDF_FIELD_OPTIONS.map((field) => field.key),
      ...listableCustomFieldsAdmin.map((field) => `custom:${field.id}`)
    ].filter((key) => bookingsPdfFields.includes(key));
    if (selectedKeys.length === 0 || selectedKeys.length > BOOKINGS_PDF_FIELD_LIMIT) {
      setError("Välj mellan 1 och 8 fält.");
      return;
    }
    const exportData = async () => {
      setBookingsPdfExporting(true);
      const params = new URLSearchParams({
        eventId: String(selectedEventId),
        fields: selectedKeys.join(",")
      });
      const response = await fetch(`${API_BASE}/admin/bookings/export.pdf?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!response.ok) {
        throw new Error("Export failed");
      }
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const disposition = response.headers.get("Content-Disposition") || "";
      const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
      const filename = encodedName
        ? decodeURIComponent(encodedName)
        : disposition.match(/filename="([^"]+)"/)?.[1] || "Bokningar.pdf";
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      setBookingsPdfModalOpen(false);
    };
    exportData()
      .catch(() => setError("Kunde inte exportera bokningar."))
      .finally(() => setBookingsPdfExporting(false));
  };

  const handlePriceEdit = (price) => {
    setPriceForm({
      name: price.name || "",
      amount: String(price.amount ?? ""),
      description: price.description || "",
      maxQuantity: price.max_quantity != null ? String(price.max_quantity) : "",
      useSalesEnd: Boolean(price.sales_end_date),
      salesEndDate: price.sales_end_date ? String(price.sales_end_date).slice(0, 10) : "",
      showSalesEndOnCard: price.show_sales_end_on_card === true,
      useSalesStart: Boolean(price.sales_start_date),
      salesStartDate: price.sales_start_date ? String(price.sales_start_date).slice(0, 10) : "",
      priceSteps: priceStepsFromPrice(price),
      isActive: price.is_active !== false
    });
    setPriceEditingId(price.id);
  };

  const handlePriceCancel = () => {
    setPriceForm(emptyPriceForm());
    setPriceEditingId(null);
  };

  const addPriceStep = () => {
    setPriceForm((prev) => {
      const steps = prev.priceSteps || [];
      if (steps.length >= MAX_TICKET_PRICE_STEPS) return prev;
      const lastDate = [...steps].reverse().find((step) => step.date)?.date || "";
      let date = lastDate ? addDaysToDateOnly(lastDate, 1) : "";
      const today = todayDateInputValue();
      const start = prev.useSalesStart ? prev.salesStartDate : "";
      if (date && date < today) date = today;
      if (start && start > today && (!date || date < start)) date = start;
      const end = prev.useSalesEnd ? prev.salesEndDate : "";
      if (end && date && date > end) date = "";
      return { ...prev, priceSteps: [...steps, { amount: "", date }] };
    });
  };

  const updatePriceStep = (index, patch) => {
    setPriceForm((prev) => ({
      ...prev,
      priceSteps: (prev.priceSteps || []).map((step, stepIndex) =>
        stepIndex === index ? { ...step, ...patch } : step
      )
    }));
  };

  const removePriceStep = (index) => {
    setPriceForm((prev) => ({
      ...prev,
      priceSteps: (prev.priceSteps || []).filter((_, stepIndex) => stepIndex !== index)
    }));
  };

  const handlePriceToggleActive = (price) => {
    if (!token) {
      setError("Logga in för att uppdatera priser.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setPriceSectionError("");
    setError("");
    const togglePrice = async () => {
      const response = await fetch(`${API_BASE}/admin/prices/${price.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          name: price.name,
          amount: price.amount,
          description: price.description || "",
          maxQuantity: price.max_quantity == null ? "" : String(price.max_quantity),
          salesEndDate: price.sales_end_date ? String(price.sales_end_date).slice(0, 10) : "",
          showSalesEndOnCard: price.show_sales_end_on_card === true,
          salesStartDate: price.sales_start_date ? String(price.sales_start_date).slice(0, 10) : "",
          priceSteps: priceStepsFromPrice(price),
          isActive: price.is_active === false
        })
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || "Kunde inte uppdatera biljetten.");
      }
      if (priceEditingId === price.id) {
        setPriceForm((prev) => ({ ...prev, isActive: price.is_active === false }));
      }
      await loadAdminPrices(token, selectedEventId);
      localStorage.setItem(buildStorageKey("pricesUpdatedAt", selectedEventId), String(Date.now()));
    };
    togglePrice().catch((err) =>
      setPriceSectionError(err?.message || "Kunde inte uppdatera biljettens status.")
    );
  };

  const handlePriceDelete = (price) => {
    if (!token) {
      setError("Logga in för att ta bort pris.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setError("");
    const removePrice = async () => {
      const response = await fetch(
        `${API_BASE}/admin/prices/${price.id}?eventId=${selectedEventId}`,
        {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (!response.ok) {
        throw new Error("Delete failed");
      }
      await loadAdminPrices(token, selectedEventId);
      localStorage.setItem(buildStorageKey("pricesUpdatedAt", selectedEventId), String(Date.now()));
    };
    removePrice().catch(() => setError("Kunde inte ta bort priset."));
  };

  const handleProgramEdit = (item) => {
    setProgramForm({ time: item.time_text, description: item.description });
    setEditingId(item.id);
  };

  const handleProgramCancel = () => {
    setProgramForm({ time: "", description: "" });
    setEditingId(null);
  };

  const handleAddProgramDivider = () => {
    if (!token) {
      setError("Logga in för att lägga till avgränsare.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setError("");
    const saveDivider = async () => {
      const response = await fetch(`${API_BASE}/admin/program`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          time: PROGRAM_DIVIDER_MARKER,
          description: ""
        })
      });
      if (!response.ok) {
        throw new Error("Program divider save failed");
      }
      await loadProgramItems(selectedEventId);
      localStorage.setItem(buildStorageKey("programUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveDivider().catch(() => setError("Kunde inte lägga till avgränsare."));
  };

  const handleProgramDelete = (item) => {
    if (!token) {
      setError("Logga in för att ta bort program.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    const confirmMessage = isProgramDivider(item)
      ? "Ta bort avgränsaren?"
      : `Ta bort "${stripHtmlText(item.time_text)} - ${stripHtmlText(item.description)}"?`;
    if (!window.confirm(confirmMessage)) {
      return;
    }
    const removeProgram = async () => {
      const response = await fetch(
        `${API_BASE}/admin/program/${item.id}?eventId=${selectedEventId}`,
        {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`
        }
        }
      );
      if (!response.ok) {
        throw new Error("Program delete failed");
      }
      await loadProgramItems(selectedEventId);
      localStorage.setItem(buildStorageKey("programUpdatedAt", selectedEventId), String(Date.now()));
    };
    removeProgram().catch(() => setError("Kunde inte ta bort programpost."));
  };

  const handlePlaceChange = (event) => {
    const { name, value } = event.target;
    setPlaceInputDirty(true);
    setPlaceForm((prev) => ({ ...prev, [name]: value }));
  };

  const handlePlaceSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att spara plats.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setError("");
    const savePlace = async () => {
      const response = await fetch(`${API_BASE}/admin/place`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          address: placeForm.address.trim(),
          description: placeForm.description.trim()
        })
      });
      if (!response.ok) {
        throw new Error("Place save failed");
      }
      await loadPlace(selectedEventId);
      localStorage.setItem(buildStorageKey("placeUpdatedAt", selectedEventId), String(Date.now()));
    };
    savePlace().catch(() => setError("Kunde inte spara plats."));
  };

  useEffect(() => {
    const query = (placeForm.address || "").trim();
    if (!placeInputDirty || query.length < 2) {
      setPlaceAddressSuggestions([]);
      setPlaceAddressSuggestionsOpen(false);
      return;
    }
    if (placeAddressDebounceRef.current) clearTimeout(placeAddressDebounceRef.current);
    placeAddressDebounceRef.current = setTimeout(() => {
      placeAddressDebounceRef.current = null;
      if (placeAddressAbortRef.current) placeAddressAbortRef.current.abort();
      placeAddressAbortRef.current = new AbortController();
      const signal = placeAddressAbortRef.current.signal;
      setPlaceAddressSuggestionsLoading(true);
      const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(query)}&addressdetails=1&limit=5`;
      fetch(url, {
        signal,
        headers: { Accept: "application/json", "User-Agent": "EventoBokning/1.0 (https://kyrkevent.se)" }
      })
        .then((res) => res.json())
        .then((data) => {
          if (signal.aborted) return;
          const formatShortAddress = (item) => {
            const a = item.address || {};
            const road = a.road || a.street || "";
            const number = a.house_number || a.housenumber || "";
            let streetPart = [road, number].filter(Boolean).join(" ").trim();
            let city = a.city || a.town || a.village || a.municipality || "";
            if (!streetPart || !city) {
              const parts = (item.display_name || "").split(",").map((s) => s.trim()).filter(Boolean);
              if (parts.length >= 2) {
                if (!streetPart) {
                  const first = parts[0];
                  const second = parts[1];
                  if (/^\d+[a-z]?$/i.test(first)) {
                    streetPart = second + " " + first;
                  } else if (/^\d+[a-z]?$/i.test(second)) {
                    streetPart = first + " " + second;
                  } else {
                    streetPart = first + (second ? " " + second : "");
                  }
                }
                if (!city && parts.length >= 3) {
                  const cityCandidates = parts.slice(2, 5);
                  city = cityCandidates.find((p) => !/^\d{3}\s?\d{2}$/.test(p.replace(/\s/g, "")) && p.length < 30) || parts[2];
                }
              }
            }
            const short = [streetPart, city].filter(Boolean).join(", ");
            return short || item.display_name;
          };
          setPlaceAddressSuggestions(
            Array.isArray(data)
              ? data.map((item) => ({ display_name: formatShortAddress(item) }))
              : []
          );
          setPlaceAddressSuggestionsOpen(true);
        })
        .catch(() => {
          if (signal.aborted) return;
          setPlaceAddressSuggestions([]);
        })
        .finally(() => {
          if (!signal.aborted) setPlaceAddressSuggestionsLoading(false);
        });
    }, 400);
    return () => {
      if (placeAddressDebounceRef.current) clearTimeout(placeAddressDebounceRef.current);
      if (placeAddressAbortRef.current) placeAddressAbortRef.current.abort();
    };
  }, [placeForm.address, placeInputDirty]);

  useEffect(() => {
    if (!placeAddressSuggestionsOpen) return;
    const onMouseDown = (e) => {
      if (placeAddressSuggestionsRef.current && !placeAddressSuggestionsRef.current.contains(e.target)) {
        setPlaceAddressSuggestionsOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    return () => document.removeEventListener("mousedown", onMouseDown);
  }, [placeAddressSuggestionsOpen]);

  const handleHeroChange = (event) => {
    const { name, value } = event.target;
    setHeroForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleHeroInput = () => {
    if (!heroEditorRef.current) {
      return;
    }
    setHeroForm((prev) => ({
      ...prev,
      bodyHtml: heroEditorRef.current.innerHTML
    }));
  };

  const handleFaqInput = () => {
    if (!faqEditorRef.current) {
      return;
    }
    setAdminFaqText(faqEditorRef.current.innerHTML);
  };

  const handleHeroPaste = (event) => {
    insertPlainClipboardText(event);
    handleHeroInput();
  };

  const handleFaqPaste = (event) => {
    insertPlainClipboardText(event);
    handleFaqInput();
  };

  const applyHeroCommand = (command, value) => {
    document.execCommand(command, false, value);
    handleHeroInput();
  };

  const applyFaqCommand = (command, value) => {
    document.execCommand(command, false, value);
    handleFaqInput();
  };

  const handleHeroSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att spara texten.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!heroForm.title || !heroForm.bodyHtml) {
      setError("Fyll i rubrik och text.");
      return;
    }
    setError("");
    const saveHero = async () => {
      const response = await fetch(`${API_BASE}/admin/hero`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          title: heroForm.title.trim(),
          bodyHtml: heroForm.bodyHtml
        })
      });
      if (!response.ok) {
        throw new Error("Hero save failed");
      }
      await loadHero(selectedEventId);
      localStorage.setItem(buildStorageKey("heroUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveHero().catch(() => setError("Kunde inte spara texten."));
  };

  const handleHeroImageChange = (event) => {
    const file = event.target.files?.[0] || null;
    const resetInput = () => {
      if (event.target) {
        event.target.value = "";
      }
    };
    if (!file || !token || !selectedEventId) {
      return;
    }
    setError("");
    const uploadImage = async () => {
      let dimensions;
      try {
        dimensions = await readImageFileDimensions(file);
      } catch {
        showToast("Kunde inte läsa bilden. Prova ett annat filformat.");
        resetInput();
        return;
      }
      const dimensionError = getHeroImageDimensionError(dimensions);
      if (dimensionError) {
        showToast(dimensionError);
        resetInput();
        return;
      }
      const formData = new FormData();
      formData.append("eventId", selectedEventId);
      formData.append("image", file);
      setHeroMediaUploading(true);
      const response = await fetch(`${API_BASE}/admin/hero/image`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`
        },
        body: formData
      });
      if (!response.ok) {
        let errMsg = "Kunde inte ladda upp bilden.";
        try {
          const data = await response.json();
          if (data?.error) {
            errMsg = data.error;
          }
        } catch {
          // ignore JSON parse errors
        }
        showToast(errMsg);
        resetInput();
        return;
      }
      await loadHero(selectedEventId);
      localStorage.setItem(buildStorageKey("heroUpdatedAt", selectedEventId), String(Date.now()));
    };
    uploadImage()
      .catch(() => {
        showToast("Kunde inte ladda upp bilden.");
        resetInput();
      })
      .finally(() => setHeroMediaUploading(false));
  };

  const handleHeroVideoChange = (event) => {
    const file = event.target.files?.[0] || null;
    const resetInput = () => {
      if (event.target) {
        event.target.value = "";
      }
    };
    if (!file || !token || !selectedEventId) {
      return;
    }
    if (file.size > HERO_VIDEO_MAX_BYTES) {
      showToast("Videon är för stor (max 40 MB).");
      resetInput();
      return;
    }
    setError("");
    const uploadVideo = async () => {
      let dimensions;
      try {
        dimensions = await readVideoFileDimensions(file);
      } catch {
        showToast("Kunde inte läsa videon. Använd MP4 eller WebM.");
        resetInput();
        return;
      }
      const dimensionError = getHeroImageDimensionError(dimensions);
      if (dimensionError) {
        showToast(dimensionError);
        resetInput();
        return;
      }
      const formData = new FormData();
      formData.append("eventId", selectedEventId);
      formData.append("video", file);
      setHeroMediaUploading(true);
      const response = await fetch(`${API_BASE}/admin/hero/video`, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`
        },
        body: formData
      });
      if (!response.ok) {
        let errMsg = "Kunde inte ladda upp videon.";
        try {
          const data = await response.json();
          if (data?.error) {
            errMsg = data.error;
          }
        } catch {
          // ignore JSON parse errors
        }
        showToast(errMsg);
        resetInput();
        return;
      }
      await loadHero(selectedEventId);
      localStorage.setItem(buildStorageKey("heroUpdatedAt", selectedEventId), String(Date.now()));
    };
    uploadVideo()
      .catch(() => {
        showToast("Kunde inte ladda upp videon.");
        resetInput();
      })
      .finally(() => setHeroMediaUploading(false));
  };

  const handleHeroBackgroundKindChange = (nextKind) => {
    const kind = parseHeroBackgroundKind(nextKind);
    setHeroBackgroundKind(kind);
    if (!token || !selectedEventId) {
      return;
    }
    const saveKind = async () => {
      const response = await fetch(`${API_BASE}/admin/hero/background-kind`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: selectedEventId,
          backgroundKind: kind
        })
      });
      if (!response.ok) {
        throw new Error("Hero background kind save failed");
      }
      localStorage.setItem(buildStorageKey("heroUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveKind().catch(() => showToast("Kunde inte spara valet av bakgrund."));
  };

  const saveHeroOverlay = (next) => {
    if (!token || !selectedEventId) {
      return;
    }
    setError("");
    const saveOverlay = async () => {
      const response = await fetch(`${API_BASE}/admin/hero/overlay`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: selectedEventId,
          showEventName: next.showEventName,
          showCtaButton: next.showCtaButton,
          showDatePlace: next.showDatePlace,
          ctaButtonWidth: parseHeroCtaWidth(next.ctaButtonWidth),
          showEventTime: next.showEventTime === true,
          eventTime: sanitizeHeroEventTime(next.eventTime)
        })
      });
      if (!response.ok) {
        throw new Error("Hero overlay save failed");
      }
      localStorage.setItem(buildStorageKey("heroUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveOverlay().catch(() => showToast("Kunde inte spara inställningarna för eventbilden."));
  };

  const handleHeroOverlayChange = (event) => {
    const { name, checked } = event.target;
    const next = { ...heroOverlay, [name]: checked };
    setHeroOverlay(next);
    saveHeroOverlay(next);
  };

  const handleHeroCtaWidthChange = (width) => {
    const next = { ...heroOverlay, ctaButtonWidth: parseHeroCtaWidth(width) };
    setHeroOverlay(next);
    saveHeroOverlay(next);
  };

  const handleHeroEventTimeChange = (event) => {
    const eventTime = sanitizeHeroEventTime(event.target.value);
    setHeroOverlay((prev) => {
      const next = { ...prev, eventTime };
      saveHeroOverlay(next);
      return next;
    });
  };

  const handleHeroImageRemove = () => {
    if (!token || !selectedEventId) {
      return;
    }
    setError("");
    const isVideo = heroBackgroundKind === "video";
    const removeMedia = async () => {
      const response = await fetch(
        `${API_BASE}/admin/hero/${isVideo ? "video" : "image"}?eventId=${selectedEventId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (!response.ok) {
        throw new Error("Hero media delete failed");
      }
      await loadHero(selectedEventId);
      localStorage.setItem(buildStorageKey("heroUpdatedAt", selectedEventId), String(Date.now()));
    };
    removeMedia().catch(() => setError(isVideo ? "Kunde inte ta bort videon." : "Kunde inte ta bort bilden."));
  };

  const buildSectionsPayload = (overrides = {}) => ({
    eventId: Number(selectedEventId),
    ...adminSectionVisibility,
    sectionOrder: adminSectionOrder,
    formFieldOrder: adminMergedFormFieldOrder,
    sectionLabelProgram: adminSectionLabels.program,
    sectionLabelSpeakers: adminSectionLabels.speakers,
    sectionLabelPartners: adminSectionLabels.partners,
    sectionLabelFaq: adminSectionLabels.faq,
    sectionLabelGallery: adminSectionLabels.gallery,
    sectionLabelFormButton: adminSectionLabels.formButton,
    sectionLabelSocial: adminSectionLabels.social,
    sectionLabelContact: adminSectionLabels.contact,
    contactOrganization: adminContact.organization,
    contactStreet: adminContact.street,
    contactPostalCode: adminContact.postalCode,
    contactCity: adminContact.city,
    contactPhone: adminContact.phone,
    contactEmail: adminContact.email,
    contactWebsite: adminContact.website,
    contactNote: adminContact.note,
    faqText: adminFaqText,
    faqCollapse: adminFaqCollapse,
    speakersLayout: adminSpeakersLayout,
    galleryMode: adminGalleryMode,
    formButtonWidth: adminFormButtonWidth,
    translateDefaultLanguage: adminTranslateDefaultLanguage,
    socialInstagramUrl: adminSocial.instagramUrl,
    socialFacebookUrl: adminSocial.facebookUrl,
    socialLinkedinUrl: adminSocial.linkedinUrl,
    socialShowInstagram: adminSocial.showInstagram,
    socialShowFacebook: adminSocial.showFacebook,
    socialShowLinkedin: adminSocial.showLinkedin,
    socialIconStyle: adminSocial.iconStyle,
    socialIconShape: adminSocial.iconShape,
    socialCaption: adminSocial.caption,
    ...overrides
  });

  const putSectionsPayload = (payload, errorMessage) => {
    if (!token || !selectedEventId) {
      return;
    }
    const saveSections = async () => {
      const response = await fetch(`${API_BASE}/admin/sections`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify(payload)
      });
      if (!response.ok) {
        throw new Error("Sections save failed");
      }
    };
    saveSections().catch(() => setError(errorMessage));
  };

  const handleSectionVisibilityChange = (event) => {
    const { name, checked } = event.target;
    const next = { ...adminSectionVisibility, [name]: checked };
    setAdminSectionVisibility(next);
    putSectionsPayload(buildSectionsPayload(next), "Kunde inte spara sektionerna.");
  };

  const handleTranslateDefaultLanguageChange = (event) => {
    const next = normalizeTranslateDefaultLanguage(event.target.value);
    setAdminTranslateDefaultLanguage(next);
    putSectionsPayload(
      buildSectionsPayload({ translateDefaultLanguage: next }),
      "Kunde inte spara standardspråk."
    );
  };

  const handleSpeakersLayoutChange = (layout) => {
    const next = layout === "list" ? "list" : "grid";
    setAdminSpeakersLayout(next);
    putSectionsPayload(
      buildSectionsPayload({ speakersLayout: next }),
      "Kunde inte spara talarlayout."
    );
  };

  const handleGalleryModeChange = (mode) => {
    const next = mode === "slideshow" || mode === "marquee" ? mode : "grid";
    setAdminGalleryMode(next);
    putSectionsPayload(
      buildSectionsPayload({ galleryMode: next }),
      "Kunde inte spara galleriläge."
    );
  };

  const handleFaqCollapseChange = (event) => {
    const next = event.target.checked;
    setAdminFaqCollapse(next);
    putSectionsPayload(
      buildSectionsPayload({ faqCollapse: next }),
      "Kunde inte spara FAQ-inställningen."
    );
  };

  const handleFormButtonWidthChange = (width) => {
    const next = parseFormButtonWidth(width);
    setAdminFormButtonWidth(next);
    putSectionsPayload(
      buildSectionsPayload({ formButtonWidth: next }),
      "Kunde inte spara knappbredd."
    );
  };

  const saveAdminSectionLabels = () => {
    putSectionsPayload(buildSectionsPayload(), "Kunde inte spara rubrikerna.");
  };

  const handleSectionLabelChange = (field, value) => {
    setAdminSectionLabels((prev) => ({ ...prev, [field]: value }));
  };

  const persistSocial = (nextSocial) => {
    putSectionsPayload(
      buildSectionsPayload({
        socialInstagramUrl: nextSocial.instagramUrl,
        socialFacebookUrl: nextSocial.facebookUrl,
        socialLinkedinUrl: nextSocial.linkedinUrl,
        socialShowInstagram: nextSocial.showInstagram,
        socialShowFacebook: nextSocial.showFacebook,
        socialShowLinkedin: nextSocial.showLinkedin,
        socialIconStyle: nextSocial.iconStyle,
        socialIconShape: nextSocial.iconShape,
        socialCaption: nextSocial.caption
      }),
      "Kunde inte spara sociala medier."
    );
  };

  const handleSocialToggle = (field) => {
    setAdminSocial((prev) => {
      const next = { ...prev, [field]: !prev[field] };
      persistSocial(next);
      return next;
    });
  };

  const handleSocialStyleChange = (field, value) => {
    setAdminSocial((prev) => {
      const next = { ...prev, [field]: value };
      persistSocial(next);
      return next;
    });
  };

  const handleSocialUrlChange = (field, value) => {
    setAdminSocial((prev) => ({ ...prev, [field]: value }));
  };

  const saveAdminSocialUrls = () => {
    persistSocial(adminSocial);
  };

  const saveAdminContact = (nextContact = adminContact) => {
    putSectionsPayload(
      buildSectionsPayload({
        contactOrganization: nextContact.organization,
        contactStreet: nextContact.street,
        contactPostalCode: nextContact.postalCode,
        contactCity: nextContact.city,
        contactPhone: nextContact.phone,
        contactEmail: nextContact.email,
        contactWebsite: nextContact.website,
        contactNote: nextContact.note
      }),
      "Kunde inte spara kontaktuppgifterna."
    );
  };

  const sectionOrderLabels = {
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

  const handleSectionOrderMove = (fromIndex, direction) => {
    const toIndex = direction === "up" ? fromIndex - 1 : fromIndex + 1;
    if (toIndex < 0 || toIndex >= adminSectionOrder.length) return;
    const next = [...adminSectionOrder];
    const tmp = next[fromIndex];
    next[fromIndex] = next[toIndex];
    next[toIndex] = tmp;
    setAdminSectionOrder(next);
    putSectionsPayload(
      buildSectionsPayload({ sectionOrder: next }),
      "Kunde inte spara sektionsordningen."
    );
  };

  const handleCustomFieldFormChange = (event) => {
    const { name, value, type, checked } = event.target;
    setCustomFieldForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value
    }));
  };

  const selectCustomFieldType = (fieldType) => {
    setCustomFieldForm((prev) => {
      const next = { ...prev, fieldType };
      if (fieldType === "linebreak") {
        next.label = "Radbrytning";
        next.required = false;
      } else if (prev.fieldType === "linebreak") {
        next.label = "";
      }
      if (fieldType === "paragraph") {
        next.required = false;
      }
      if (!canIncludeFieldInConfirmation(fieldType)) {
        next.includeInConfirmation = false;
      }
      if (isOptionListField(fieldType) && (!Array.isArray(prev.options) || prev.options.length < 2)) {
        next.options = ["", ""];
        next.maxChoices = 1;
        next.minChoices = 0;
      }
      return next;
    });
  };

  const updateChoiceOption = (index, value) => {
    setCustomFieldForm((prev) => {
      const options = Array.isArray(prev.options) ? [...prev.options] : [];
      options[index] = value;
      return { ...prev, options };
    });
  };

  const addChoiceOption = () => {
    setCustomFieldForm((prev) => {
      const options = Array.isArray(prev.options) ? [...prev.options] : [];
      if (options.length >= optionListLimit(prev.fieldType)) return prev;
      options.push("");
      return { ...prev, options };
    });
  };

  const removeChoiceOption = (index) => {
    setCustomFieldForm((prev) => {
      const options = (Array.isArray(prev.options) ? prev.options : []).filter((_, itemIndex) => itemIndex !== index);
      const nextOptions = options.length >= 2 ? options : prev.options;
      const minChoices = Math.min(Math.max(0, Number(prev.minChoices) || 0), nextOptions.length);
      return {
        ...prev,
        options: nextOptions,
        minChoices,
        maxChoices: Math.min(nextOptions.length, Math.max(minChoices || 1, Number(prev.maxChoices) || 1))
      };
    });
  };

  const handleCustomFieldSubmit = (event) => {
    event.preventDefault();
    if (!token || !selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!customFieldForm.fieldType) {
      setError("Välj vilken typ av fält du vill lägga till.");
      return;
    }
    const label =
      customFieldForm.fieldType === "linebreak" && !customFieldForm.label.trim()
        ? "Radbrytning"
        : customFieldForm.label.trim();
    if (!label) {
      setError("Ange ett namn för fältet.");
      return;
    }
    if (isOptionListField(customFieldForm.fieldType)) {
      const options = (customFieldForm.options || []).map((item) => String(item || "").trim());
      const limit = optionListLimit(customFieldForm.fieldType);
      if (options.length < 2 || options.length > limit || options.some((item) => !item)) {
        setError("Ange minst två alternativ och fyll i en beskrivning för varje.");
        return;
      }
      const unique = new Set(options.map((item) => item.toLocaleLowerCase("sv")));
      if (unique.size !== options.length) {
        setError("Alternativen måste vara olika.");
        return;
      }
      if (customFieldForm.fieldType === "checkbox_multi") {
        const maxChoices = Number(customFieldForm.maxChoices);
        const minChoices = Number(customFieldForm.minChoices);
        if (!Number.isInteger(minChoices) || minChoices < 0 || minChoices > options.length) {
          setError("Ange lägst antal som måste kryssas i.");
          return;
        }
        if (!Number.isInteger(maxChoices) || maxChoices < 1 || maxChoices > options.length) {
          setError("Ange högst antal som får kryssas i.");
          return;
        }
        if (minChoices > maxChoices) {
          setError("Högst antal måste vara minst lika stort som lägst antal.");
          return;
        }
      }
    }
    setError("");
    const saveField = async () => {
      const response = await fetch(`${API_BASE}/admin/custom-fields`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          label,
          fieldType: customFieldForm.fieldType,
          required:
            customFieldForm.fieldType === "paragraph" ||
            customFieldForm.fieldType === "linebreak"
              ? false
              : customFieldForm.fieldType === "checkbox_multi"
                ? Number(customFieldForm.minChoices) >= 1
                : customFieldForm.required,
          options:
            isOptionListField(customFieldForm.fieldType)
              ? customFieldForm.options.map((item) => String(item || "").trim())
              : undefined,
          maxChoices:
            customFieldForm.fieldType === "checkbox_multi" ? Number(customFieldForm.maxChoices) : undefined,
          minChoices:
            customFieldForm.fieldType === "checkbox_multi" ? Number(customFieldForm.minChoices) : undefined,
          includeInConfirmation:
            canIncludeFieldInConfirmation(customFieldForm.fieldType) &&
            customFieldForm.includeInConfirmation === true
        })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Custom field save failed");
      }
      setCustomFieldForm({
        label: "",
        fieldType: "",
        required: false,
        includeInConfirmation: false,
        options: ["", ""],
        maxChoices: 1,
        minChoices: 0
      });
      await loadAdminCustomFields(token, selectedEventId);
    };
    saveField().catch((error) => setError(error.message || "Kunde inte spara fältet."));
  };

  const BASE_FORM_ITEMS = useMemo(
    () => [
      { key: "name", label: "För- och Efternamn", visibilityKey: "showName", canHide: false },
      { key: "email", label: "Email", visibilityKey: "showEmail", canHide: false },
      { key: "city", label: "Ort", visibilityKey: "showCity" },
      { key: "phone", label: "Telnr", visibilityKey: "showPhone" },
      { key: "organization", label: "Organisation", visibilityKey: "showOrganization" },
      { key: "discountCode", label: "Rabattkod", visibilityKey: "showDiscountCode" }
    ],
    []
  );

  const [draggingFormItemKey, setDraggingFormItemKey] = useState(null);
  const [formDropPlace, setFormDropPlace] = useState(null);
  const formDragGhostRef = useRef(null);

  const clearFormDragGhost = () => {
    formDragGhostRef.current?.remove();
    formDragGhostRef.current = null;
  };

  const beginFormFieldDrag = (event, itemKey) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(itemKey));
    setDraggingFormItemKey(itemKey);
    setFormDropPlace(null);
    clearFormDragGhost();
    const card = event.currentTarget;
    const ghost = card.cloneNode(true);
    ghost.classList.add("form-preview-ghost");
    ghost.style.width = `${card.offsetWidth}px`;
    document.body.appendChild(ghost);
    formDragGhostRef.current = ghost;
    const rect = card.getBoundingClientRect();
    event.dataTransfer.setDragImage(
      ghost,
      Math.max(0, event.clientX - rect.left),
      Math.max(0, event.clientY - rect.top)
    );
  };

  const endFormFieldDrag = () => {
    setDraggingFormItemKey(null);
    setFormDropPlace(null);
    clearFormDragGhost();
  };

  const getMergedFormFieldOrder = (rawOrder) => {
    const baseKeys = BASE_FORM_ITEMS.map((b) => b.key);
    const rows = buildCustomFieldRows(rawOrder, customFieldsAdmin);
    const customKeys = [];
    rows.forEach((row) => {
      row.slots.forEach((slot, index) => {
        customKeys.push(!row.full && index === 1 ? `custom:${slot.id}@2` : `custom:${slot.id}`);
      });
    });
    return [...baseKeys, ...customKeys];
  };

  const adminMergedFormFieldOrder = useMemo(
    () => getMergedFormFieldOrder(adminFormFieldOrder),
    [adminFormFieldOrder, customFieldsAdmin, BASE_FORM_ITEMS]
  );

  const persistFormFieldOrder = async (nextOrder) => {
    if (!token || !selectedEventId) return;
    const response = await fetch(`${API_BASE}/admin/form-fields/order`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({
        eventId: Number(selectedEventId),
        order: nextOrder
      })
    });
    if (!response.ok) {
      throw new Error("Reorder failed");
    }
    const data = await response.json().catch(() => ({}));
    if (Array.isArray(data.formFieldOrder)) {
      setAdminFormFieldOrder(data.formFieldOrder);
    } else {
      setAdminFormFieldOrder(nextOrder);
    }
    await loadAdminCustomFields(token, selectedEventId);
  };

  const saveCustomFieldRows = (rows) => {
    const next = serializeFormFieldOrder(rows);
    setAdminFormFieldOrder(next);
    persistFormFieldOrder(next).catch(() => {
      setError("Kunde inte spara ordningen för formulärfälten.");
    });
  };

  const moveCustomFormField = (itemKey, direction) => {
    const id = customOrderId(itemKey);
    const rows = buildCustomFieldRows(adminFormFieldOrder, customFieldsAdmin);
    const flat = rows.flatMap((row) => row.slots);
    const index = flat.findIndex((slot) => String(slot.id) === id);
    const neighbor = flat[direction === "up" ? index - 1 : index + 1];
    if (index < 0 || !neighbor) return;
    saveCustomFieldRows(placeCustomField(rows, id, neighbor.id, direction === "up" ? "above" : "below"));
  };

  const applyCustomFieldDrop = (targetId, position) => {
    const dragId = customOrderId(draggingFormItemKey);
    if (!dragId || !targetId) return;
    const rows = buildCustomFieldRows(adminFormFieldOrder, customFieldsAdmin);
    saveCustomFieldRows(placeCustomField(rows, dragId, targetId, position));
  };

  const handleCustomFieldDelete = (field) => {
    if (!token || !selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    setCustomFieldPendingDelete(field);
  };

  const confirmCustomFieldDelete = () => {
    const field = customFieldPendingDelete;
    if (!field || !token || !selectedEventId) return;
    const removeField = async () => {
      const response = await fetch(
        `${API_BASE}/admin/custom-fields/${field.id}?eventId=${selectedEventId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (!response.ok) {
        throw new Error("Custom field delete failed");
      }
      if (String(editingCustomFieldId) === String(field.id)) {
        cancelCustomFieldEdit();
      }
      setCustomFieldPendingDelete(null);
      await loadAdminCustomFields(token, selectedEventId);
    };
    removeField().catch(() => {
      setCustomFieldPendingDelete(null);
      setError("Kunde inte ta bort fältet.");
    });
  };

  const startCustomFieldEdit = (field) => {
    setEditingCustomFieldId(field.id);
    setEditingCustomFieldLabel(field.label || "");
    setEditingCustomFieldVisible(field.is_visible !== false);
    setEditingCustomFieldRequired(
      field.field_type === "paragraph" || field.field_type === "linebreak" ? false : field.is_required === true
    );
    setEditingCustomFieldIncludeInConfirmation(
      canIncludeFieldInConfirmation(field.field_type) && field.include_in_confirmation === true
    );
    const options = Array.isArray(field.options) && field.options.length >= 2 ? [...field.options] : ["", ""];
    const storedMin = Math.min(Math.max(0, Number(field.min_choices) || 0), options.length);
    const minChoices =
      field.field_type === "checkbox_multi" && field.is_required ? Math.max(storedMin, 1) : storedMin;
    setEditingCustomFieldOptions(options);
    setEditingCustomFieldMaxChoices(
      Math.min(options.length, Math.max(minChoices || 1, Number(field.max_choices) || 1))
    );
    setEditingCustomFieldMinChoices(minChoices);
    setError("");
  };

  const cancelCustomFieldEdit = () => {
    setEditingCustomFieldId(null);
    setEditingCustomFieldLabel("");
    setEditingCustomFieldVisible(true);
    setEditingCustomFieldRequired(false);
    setEditingCustomFieldIncludeInConfirmation(false);
    setEditingCustomFieldOptions(["", ""]);
    setEditingCustomFieldMaxChoices(1);
    setEditingCustomFieldMinChoices(0);
  };

  const saveCustomFieldLabel = (field) => {
    if (!token || !selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    const label =
      field.field_type === "linebreak"
        ? String(field.label || "Radbrytning").trim() || "Radbrytning"
        : editingCustomFieldLabel.trim();
    if (!label) {
      setError("Ange ett namn för fältet.");
      return;
    }
    let options;
    let maxChoices;
    let minChoices;
    if (isOptionListField(field.field_type)) {
      options = editingCustomFieldOptions.map((item) => String(item || "").trim());
      const limit = optionListLimit(field.field_type);
      if (options.length < 2 || options.length > limit || options.some((item) => !item)) {
        setError("Ange minst två alternativ och fyll i en beskrivning för varje.");
        return;
      }
      const unique = new Set(options.map((item) => item.toLocaleLowerCase("sv")));
      if (unique.size !== options.length) {
        setError("Alternativen måste vara olika.");
        return;
      }
      if (field.field_type === "checkbox_multi") {
        minChoices = Number(editingCustomFieldMinChoices);
        maxChoices = Number(editingCustomFieldMaxChoices);
        if (!Number.isInteger(minChoices) || minChoices < 0 || minChoices > options.length) {
          setError("Ange lägst antal som måste kryssas i.");
          return;
        }
        if (!Number.isInteger(maxChoices) || maxChoices < 1 || maxChoices > options.length) {
          setError("Ange högst antal som får kryssas i.");
          return;
        }
        if (minChoices > maxChoices) {
          setError("Högst antal måste vara minst lika stort som lägst antal.");
          return;
        }
      }
    }
    setError("");
    const save = async () => {
      const response = await fetch(`${API_BASE}/admin/custom-fields/${field.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          eventId: Number(selectedEventId),
          label,
          visible: editingCustomFieldVisible,
          required:
            field.field_type === "paragraph" || field.field_type === "linebreak"
              ? false
              : field.field_type === "checkbox_multi"
                ? Number(minChoices) >= 1
                : editingCustomFieldRequired,
          includeInConfirmation:
            canIncludeFieldInConfirmation(field.field_type) &&
            editingCustomFieldIncludeInConfirmation === true,
          options,
          maxChoices,
          minChoices
        })
      });
      if (!response.ok) {
        throw new Error("Custom field rename failed");
      }
      const data = await response.json().catch(() => ({}));
      if (data.field) {
        setCustomFieldsAdmin((prev) =>
          prev.map((item) => (String(item.id) === String(data.field.id) ? data.field : item))
        );
      } else {
        await loadAdminCustomFields(token, selectedEventId);
      }
      cancelCustomFieldEdit();
    };
    save().catch(() => setError("Kunde inte spara fältet."));
  };

  const handleSpeakerChange = (event) => {
    const { name, value, files } = event.target;
    if (name === "image") {
      setSpeakerForm((prev) => ({ ...prev, image: files?.[0] || null }));
      return;
    }
    setSpeakerForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleSpeakerSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att spara talare.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!speakerEditingId && !speakerForm.image) {
      setError("Välj en bild för talaren.");
      return;
    }
    setError("");
    const saveSpeaker = async () => {
      const formData = new FormData();
      formData.append("eventId", selectedEventId);
      formData.append("name", speakerForm.name.trim());
      formData.append("bio", speakerForm.bio.trim());
      if (speakerForm.image) {
        formData.append("image", speakerForm.image);
      }
      const endpoint = speakerEditingId
        ? `${API_BASE}/admin/speakers/${speakerEditingId}`
        : `${API_BASE}/admin/speakers`;
      const response = await fetch(endpoint, {
        method: speakerEditingId ? "PUT" : "POST",
        headers: {
          Authorization: `Bearer ${token}`
        },
        body: formData
      });
      if (!response.ok) {
        throw new Error("Speaker save failed");
      }
      setSpeakerForm({ name: "", bio: "", image: null });
      setSpeakerEditingId(null);
      if (speakerImageInputRef.current) {
        speakerImageInputRef.current.value = "";
      }
      await loadSpeakers(selectedEventId);
    };
    saveSpeaker()
      .then(() => {
        localStorage.setItem(buildStorageKey("speakersUpdatedAt", selectedEventId), String(Date.now()));
      })
      .catch(() => setError("Kunde inte spara talare."));
  };

  const handleSpeakerEdit = (speaker) => {
    setSpeakerForm({ name: speaker.name || "", bio: speaker.bio || "", image: null });
    setSpeakerEditingId(speaker.id);
  };

  const handleSpeakerCancel = () => {
    setSpeakerForm({ name: "", bio: "", image: null });
    setSpeakerEditingId(null);
    if (speakerImageInputRef.current) {
      speakerImageInputRef.current.value = "";
    }
  };

  const handleSpeakerMove = (index, direction) => {
    const nextIndex = direction === "up" ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= speakers.length) {
      return;
    }
    if (!token) {
      setError("Logga in för att ändra ordning.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    const next = [...speakers];
    const [moved] = next.splice(index, 1);
    next.splice(nextIndex, 0, moved);
    setSpeakers(next);
    const saveOrder = async () => {
      const response = await fetch(`${API_BASE}/admin/speakers/reorder`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ ids: next.map((s) => s.id), eventId: Number(selectedEventId) })
      });
      if (!response.ok) {
        throw new Error("Speaker reorder failed");
      }
      localStorage.setItem(buildStorageKey("speakersUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveOrder().catch(() => {
      setError("Kunde inte spara talarnas ordning.");
      loadSpeakers(selectedEventId).catch(() => {});
    });
  };

  const handleSpeakerDelete = (speaker) => {
    if (!token) {
      setError("Logga in för att ta bort talare.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!window.confirm(`Ta bort "${speaker.name}"?`)) {
      return;
    }
    const removeSpeaker = async () => {
      const response = await fetch(
        `${API_BASE}/admin/speakers/${speaker.id}?eventId=${selectedEventId}`,
        {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`
        }
        }
      );
      if (!response.ok) {
        throw new Error("Speaker delete failed");
      }
      await loadSpeakers(selectedEventId);
      localStorage.setItem(buildStorageKey("speakersUpdatedAt", selectedEventId), String(Date.now()));
    };
    removeSpeaker().catch(() => setError("Kunde inte ta bort talare."));
  };

  const handlePartnerChange = (event) => {
    const { name, value, files } = event.target;
    if (name === "image") {
      setPartnerForm((prev) => ({ ...prev, image: files?.[0] || null }));
      return;
    }
    setPartnerForm((prev) => ({ ...prev, [name]: value }));
  };

  const handlePartnerSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setError("Logga in för att spara partner.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!partnerEditingId && !partnerForm.image) {
      setError("Välj en logga.");
      return;
    }
    setError("");
    const savePartner = async () => {
      const formData = new FormData();
      formData.append("eventId", selectedEventId);
      if (partnerForm.image) {
        formData.append("image", partnerForm.image);
      }
      formData.append("url", partnerForm.url.trim());
      const endpoint = partnerEditingId
        ? `${API_BASE}/admin/partners/${partnerEditingId}`
        : `${API_BASE}/admin/partners`;
      const response = await fetch(endpoint, {
        method: partnerEditingId ? "PUT" : "POST",
        headers: {
          Authorization: `Bearer ${token}`
        },
        body: formData
      });
      if (!response.ok) {
        throw new Error("Partner save failed");
      }
      setPartnerForm({ url: "", image: null });
      setPartnerEditingId(null);
      if (partnerImageInputRef.current) {
        partnerImageInputRef.current.value = "";
      }
      await loadPartners(selectedEventId);
      localStorage.setItem(buildStorageKey("partnersUpdatedAt", selectedEventId), String(Date.now()));
    };
    savePartner().catch(() => setError("Kunde inte spara partner."));
  };

  const handlePartnerEdit = (partner) => {
    setPartnerForm({ url: partner.url || "", image: null });
    setPartnerEditingId(partner.id);
  };

  const handlePartnerCancel = () => {
    setPartnerForm({ url: "", image: null });
    setPartnerEditingId(null);
    if (partnerImageInputRef.current) {
      partnerImageInputRef.current.value = "";
    }
  };

  const handlePartnerMove = (index, direction) => {
    const nextIndex = direction === "up" ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= partners.length) {
      return;
    }
    if (!token) {
      setError("Logga in för att ändra ordning.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    const next = [...partners];
    const [moved] = next.splice(index, 1);
    next.splice(nextIndex, 0, moved);
    setPartners(next);
    const saveOrder = async () => {
      const response = await fetch(`${API_BASE}/admin/partners/reorder`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ ids: next.map((p) => p.id), eventId: Number(selectedEventId) })
      });
      if (!response.ok) {
        throw new Error("Partner reorder failed");
      }
      localStorage.setItem(buildStorageKey("partnersUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveOrder().catch(() => {
      setError("Kunde inte spara partnerordning.");
      loadPartners(selectedEventId).catch(() => {});
    });
  };

  const handlePartnerDelete = (partner) => {
    if (!token) {
      setError("Logga in för att ta bort partner.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (!window.confirm("Ta bort partnerloggan?")) {
      return;
    }
    const removePartner = async () => {
      const response = await fetch(
        `${API_BASE}/admin/partners/${partner.id}?eventId=${selectedEventId}`,
        {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${token}`
        }
        }
      );
      if (!response.ok) {
        throw new Error("Partner delete failed");
      }
      await loadPartners(selectedEventId);
      localStorage.setItem(buildStorageKey("partnersUpdatedAt", selectedEventId), String(Date.now()));
    };
    removePartner().catch(() => setError("Kunde inte ta bort partner."));
  };

  const handleGalleryUpload = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!token) {
      setError("Logga in för att ladda upp bilder.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först.");
      return;
    }
    if (galleryImages.length >= MAX_GALLERY_IMAGES_PER_EVENT) {
      setError(`Max ${MAX_GALLERY_IMAGES_PER_EVENT} bilder per event i galleriet.`);
      return;
    }
    setError("");
    const upload = async () => {
      const formData = new FormData();
      formData.append("eventId", selectedEventId);
      formData.append("image", file);
      const response = await fetch(`${API_BASE}/admin/gallery`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Gallery upload failed");
      }
      if (galleryImageInputRef.current) {
        galleryImageInputRef.current.value = "";
      }
      await loadGallery(selectedEventId);
      localStorage.setItem(buildStorageKey("galleryUpdatedAt", selectedEventId), String(Date.now()));
    };
    upload().catch(() => setError("Kunde inte ladda upp bilden."));
  };

  const handleGalleryMove = (index, direction) => {
    const nextIndex = direction === "up" ? index - 1 : index + 1;
    if (nextIndex < 0 || nextIndex >= galleryImages.length) {
      return;
    }
    if (!token || !selectedEventId) {
      setError("Logga in för att ändra ordning.");
      return;
    }
    const next = [...galleryImages];
    const [moved] = next.splice(index, 1);
    next.splice(nextIndex, 0, moved);
    setGalleryImages(next);
    const saveOrder = async () => {
      const response = await fetch(`${API_BASE}/admin/gallery/reorder`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ ids: next.map((img) => img.id), eventId: Number(selectedEventId) })
      });
      if (!response.ok) {
        throw new Error("Gallery reorder failed");
      }
      localStorage.setItem(buildStorageKey("galleryUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveOrder().catch(() => {
      setError("Kunde inte spara bildordning.");
      loadGallery(selectedEventId).catch(() => {});
    });
  };

  const handleGalleryDelete = (image) => {
    if (!token || !selectedEventId) {
      setError("Logga in för att ta bort bild.");
      return;
    }
    if (!window.confirm("Ta bort bilden från galleriet?")) {
      return;
    }
    const remove = async () => {
      const response = await fetch(
        `${API_BASE}/admin/gallery/${image.id}?eventId=${selectedEventId}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` }
        }
      );
      if (!response.ok) {
        throw new Error("Gallery delete failed");
      }
      await loadGallery(selectedEventId);
      localStorage.setItem(buildStorageKey("galleryUpdatedAt", selectedEventId), String(Date.now()));
    };
    remove().catch(() => setError("Kunde inte ta bort bilden."));
  };

  const handleDragStart = (id) => {
    setDraggingId(id);
  };

  const handleDragOver = (event) => {
    event.preventDefault();
  };

  const handleDrop = (targetId) => {
    if (!draggingId || draggingId === targetId) {
      return;
    }
    const ids = programItems.map((item) => item.id);
    const fromIndex = ids.indexOf(draggingId);
    const toIndex = ids.indexOf(targetId);
    if (fromIndex === -1 || toIndex === -1) {
      return;
    }
    const next = [...programItems];
    const [moved] = next.splice(fromIndex, 1);
    next.splice(toIndex, 0, moved);
    setProgramItems(next);
    setDraggingId(null);

    if (!token) {
      setError("Logga in för att ändra ordning.");
      return;
    }
    if (!selectedEventId) {
      setError("Välj ett event först");
      return;
    }
    const saveOrder = async () => {
      const response = await fetch(`${API_BASE}/admin/program/reorder`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ ids: next.map((item) => item.id), eventId: Number(selectedEventId) })
      });
      if (!response.ok) {
        throw new Error("Reorder failed");
      }
      localStorage.setItem(buildStorageKey("programUpdatedAt", selectedEventId), String(Date.now()));
    };
    saveOrder().catch(() => setError("Kunde inte spara ordningen."));
  };

  const handleSort = (key) => {
    setSort((prev) => {
      if (prev.key === key) {
        return { key, dir: prev.dir === "asc" ? "desc" : "asc" };
      }
      return { key, dir: "asc" };
    });
  };

  const getSortValue = (key, value) => {
    if (key === "created_at") {
      return value ? new Date(value).getTime() : 0;
    }
    if (key === "phone") {
      const digits = String(value ?? "").replace(/\D/g, "");
      return digits ? Number(digits) : 0;
    }
    if (key === "pris") {
      const match = String(value ?? "").match(/(\d+(?:[.,]\d+)?)/g);
      if (match && match.length > 0) {
        const num = Number(match[match.length - 1].replace(",", "."));
        return Number.isFinite(num) ? num : String(value ?? "");
      }
    }
    if (typeof value === "boolean") {
      return value === true ? 1 : 0;
    }
    return String(value ?? "");
  };

  const normalizedBookingsSearch = bookingsSearchQuery.trim().toLowerCase();
  const bookingSearchHaystack = (booking) => {
    const customValues = (Array.isArray(booking.custom_fields) ? booking.custom_fields : [])
      .map((entry) => String(entry.value ?? ""))
      .join(" ");
    return [
      booking.name,
      booking.email,
      booking.city,
      booking.phone,
      booking.organization,
      booking.ticket,
      booking.order_number,
      booking.discount_code,
      booking.pris,
      booking.payment_status,
      booking.created_at ? new Date(booking.created_at).toLocaleString("sv-SE") : "",
      customValues
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
  };
  const bookingSelectedChoices = (booking, fieldId) => {
    const entries = Array.isArray(booking.custom_fields) ? booking.custom_fields : [];
    const match = entries.find((entry) => String(entry.id) === String(fieldId));
    if (!match || !Array.isArray(match.value)) return [];
    return match.value.map((item) => String(item));
  };
  const choiceFilterActive = Object.keys(choiceColumnFilters).length > 0;
  const bookingMatchesChoiceFilters = (booking) => {
    for (const [fieldId, rules] of Object.entries(choiceColumnFilters)) {
      const field = listableCustomFieldsAdmin.find((item) => String(item.id) === String(fieldId));
      if (!field || field.field_type !== "checkbox_multi" || !rules) continue;
      const selected = new Set(bookingSelectedChoices(booking, field.id));
      for (const [option, mode] of Object.entries(rules)) {
        const hasOption = selected.has(option);
        if (mode === "must" && !hasOption) return false;
        if (mode === "exclude" && hasOption) return false;
      }
    }
    return true;
  };
  const filteredBookings = bookings.filter((booking) => {
    if (normalizedBookingsSearch && !bookingSearchHaystack(booking).includes(normalizedBookingsSearch)) {
      return false;
    }
    return bookingMatchesChoiceFilters(booking);
  });

  const sortedBookings = [...filteredBookings].sort((a, b) => {
    const { key, dir } = sort;
    const direction = dir === "asc" ? 1 : -1;
    const aVal = getSortValue(key, a?.[key]);
    const bVal = getSortValue(key, b?.[key]);

    if (typeof aVal === "number" && typeof bVal === "number") {
      return (aVal - bVal) * direction;
    }

    return String(aVal)
      .localeCompare(String(bVal), "sv-SE", { sensitivity: "base" }) * direction;
  });

  const bookingsPerPage = 10;
  const totalBookingPages = Math.max(1, Math.ceil(sortedBookings.length / bookingsPerPage));
  const safeBookingsPage = Math.min(bookingsPage, totalBookingPages);
  const pagedBookings = sortedBookings.slice(
    (safeBookingsPage - 1) * bookingsPerPage,
    safeBookingsPage * bookingsPerPage
  );

  useEffect(() => {
    setBookingsSearchQuery("");
    setChoiceColumnFilters({});
    setOpenChoiceFilterId(null);
  }, [selectedEventId]);

  useEffect(() => {
    if (openChoiceFilterId == null) return undefined;
    const onPointer = (event) => {
      if (choiceFilterMenuRef.current && !choiceFilterMenuRef.current.contains(event.target)) {
        setOpenChoiceFilterId(null);
      }
    };
    const onKey = (event) => {
      if (event.key === "Escape") setOpenChoiceFilterId(null);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [openChoiceFilterId]);

  useEffect(() => {
    setBookingsPage(1);
  }, [bookingsSearchQuery, choiceColumnFilters, selectedEventId]);

  useEffect(() => {
    if (bookingsPage !== safeBookingsPage) {
      setBookingsPage(safeBookingsPage);
    }
  }, [bookingsPage, safeBookingsPage]);

  const parsePriceFromText = (value) => {
    if (value === null || value === undefined) {
      return null;
    }
    const matches = String(value).match(/(\d+(?:[.,]\d+)?)/g);
    if (!matches || matches.length === 0) {
      return null;
    }
    const last = matches[matches.length - 1].replace(",", ".");
    const parsed = Number(last);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const formatPriceValue = (value) => {
    const amount = parsePriceFromText(value);
    if (amount === null) {
      return String(value ?? "-");
    }
    return `${amount.toLocaleString("sv-SE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} SEK`;
  };

  const getBookingCustomFieldValue = (booking, field) => {
    const entries = Array.isArray(booking.custom_fields) ? booking.custom_fields : [];
    const match = entries.find((entry) => String(entry.id) === String(field.id));
    if (!match) {
      return "";
    }
    if (field.field_type === "checkbox") {
      return match.value ? "Ja" : "Nej";
    }
    if (field.field_type === "checkbox_multi") {
      return Array.isArray(match.value) ? match.value.join(", ") : "";
    }
    return String(match.value ?? "");
  };

  const getBookingRefundAmount = (booking) => {
    const refunded = Number(booking?.refund_amount);
    return Number.isFinite(refunded) && refunded > 0 ? refunded : 0;
  };

  const getBookingRefundState = (booking) => {
    const refundAmt = getBookingRefundAmount(booking);
    if (refundAmt <= 0) return "none";
    const ticket = parsePriceFromText(booking?.pris);
    if (ticket == null || ticket < 0.01) return "none";
    return refundAmt >= ticket - 0.001 ? "full" : "partial";
  };

  const getPaymentStatusVariant = (status, booking) => {
    const refundState = getBookingRefundState(booking);
    if (refundState === "partial") return "partial";
    if (refundState === "full") return "pending";
    const s = String(status || "").toLowerCase();
    if (s === "paid") return "ok";
    if (s === "refunded") return "pending";
    if (s === "pending" || s === "open") return "pending";
    if (s === "canceled" || s === "cancelled" || s === "expired" || s === "failed") return "error";
    return "unknown";
  };
  const getBookingTicketPrice = (booking) => {
    const ticket = parsePriceFromText(booking?.pris);
    return ticket == null ? 0 : ticket;
  };
  const getBookingNetTicketRevenue = (booking) => {
    const status = String(booking?.payment_status || "").toLowerCase();
    if (status !== "paid" && status !== "refunded") return 0;
    const ticket = getBookingTicketPrice(booking);
    if (ticket < 0.01) return 0;
    const refunded = getBookingRefundAmount(booking);
    return Math.max(0, Math.round((ticket - refunded) * 100) / 100);
  };
  const isBookingVoidedForSummary = (booking) => !!booking?.voided_at;
  const isBookingConfirmedForSummary = (booking) => {
    const status = String(booking?.payment_status || "").toLowerCase();
    return status === "manual" || status === "paid" || status === "refunded";
  };
  const isBookingFullyRefundedForSummary = (booking) => {
    if (getBookingRefundState(booking) === "full") return true;
    return String(booking?.payment_status || "").toLowerCase() === "refunded";
  };
  const isBookingPayingForSummary = (booking) => {
    if (isBookingVoidedForSummary(booking)) return false;
    return getBookingNetTicketRevenue(booking) > 0.001;
  };
  const isBookingFreeForSummary = (booking) => {
    if (isBookingVoidedForSummary(booking)) return false;
    if (isBookingPayingForSummary(booking)) return false;
    if (!isBookingConfirmedForSummary(booking)) return false;
    return getBookingTicketPrice(booking) < 0.01 || isBookingFullyRefundedForSummary(booking);
  };
  const canRefundBooking = (booking) => {
    if (booking?.voided_at) return false;
    const status = String(booking?.payment_status || "").toLowerCase();
    if (status !== "paid") return false;
    if (getBookingRefundAmount(booking) > 0.001) return false;
    const ticket = parsePriceFromText(booking?.pris);
    return ticket != null && ticket > 0.001;
  };

  const getPaymentStatusLabel = (status, booking) => {
    const refundState = getBookingRefundState(booking);
    if (refundState === "partial") return "Delåterbetald";
    if (refundState === "full") return "Återbetald";
    const s = String(status || "").toLowerCase();
    const labels = {
      paid: "Betald",
      refunded: "Återbetald",
      pending: "Väntar",
      open: "Öppen",
      canceled: "Avbruten",
      cancelled: "Avbruten",
      expired: "Utgången",
      failed: "Misslyckad",
      manual: "Gratis/manuell"
    };
    return labels[s] || (status || "–");
  };

  const getBookingStatusBadges = (booking) => {
    const voided = !!booking?.voided_at;
    const refundAmt = getBookingRefundAmount(booking);
    const badges = [];
    badges.push({
      label: getPaymentStatusLabel(booking?.payment_status, booking),
      variant: getPaymentStatusVariant(booking?.payment_status, booking),
      title:
        refundAmt > 0
          ? `${refundAmt.toLocaleString("sv-SE", {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
            })} SEK återbetalt`
          : undefined
    });
    if (voided) {
      badges.push({
        label: "Makulerad",
        variant: "void",
        title: "Makulerad"
      });
    }
    return badges;
  };

  const openRefundModal = async (booking) => {
    if (!token || !booking?.id) return;
    setRefundModal({ booking, loading: true, amount: "", eligibility: null, error: "" });
    try {
      const response = await fetch(`${API_BASE}/admin/bookings/${booking.id}/refund-eligibility`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte förbereda återbetalning.");
      }
      setRefundModal({
        booking,
        loading: false,
        amount: String(data.maxRefundAmount ?? ""),
        eligibility: data,
        error: ""
      });
    } catch (err) {
      setRefundModal({
        booking,
        loading: false,
        amount: "",
        eligibility: null,
        error: err?.message || "Kunde inte förbereda återbetalning."
      });
    }
  };

  const submitRefund = async () => {
    if (!token || !refundModal?.booking?.id || !refundModal.eligibility) return;
    const max = Number(refundModal.eligibility.maxRefundAmount);
    const amount = Number(String(refundModal.amount || "").replace(",", "."));
    if (!Number.isFinite(amount) || amount < 0.01) {
      setRefundModal((prev) => ({ ...prev, error: "Ange ett giltigt belopp." }));
      return;
    }
    if (amount > max + 0.001) {
      setRefundModal((prev) => ({
        ...prev,
        error: `Beloppet får högst vara ${max.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SEK (biljettpris).`
      }));
      return;
    }
    setRefundSubmitting(true);
    setRefundModal((prev) => ({ ...prev, error: "" }));
    try {
      const response = await fetch(`${API_BASE}/admin/bookings/${refundModal.booking.id}/refund`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ amount })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Återbetalning misslyckades.");
      }
      setRefundModal(null);
      showToast(data.message || "Återbetalning skickad till Mollie.");
      if (selectedEventId) {
        await loadAdminBookings(token, selectedEventId);
      }
    } catch (err) {
      setRefundModal((prev) => ({ ...prev, error: err?.message || "Återbetalning misslyckades." }));
    } finally {
      setRefundSubmitting(false);
    }
  };

  const handleVoidBooking = (booking, shouldVoid = true) => {
    if (!token || !booking?.id) return;
    setVoidModal({ booking, shouldVoid });
  };

  const formatReceiptSek = (value) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "–";
    }
    return `${value.toLocaleString("sv-SE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} SEK`;
  };

  const openReceiptModal = async (booking) => {
    if (!token || !booking?.id) return;
    setReceiptModal({
      booking,
      loading: true,
      error: "",
      receipt: null,
      confirmOpen: false,
      sending: false,
      sendError: ""
    });
    try {
      const response = await fetch(`${API_BASE}/admin/bookings/${booking.id}/receipt`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte hämta kvitto.");
      }
      setReceiptModal({
        booking,
        loading: false,
        error: "",
        receipt: data.receipt,
        confirmOpen: false,
        sending: false,
        sendError: ""
      });
    } catch (err) {
      setReceiptModal({
        booking,
        loading: false,
        error: err?.message || "Kunde inte hämta kvitto.",
        receipt: null,
        confirmOpen: false,
        sending: false,
        sendError: ""
      });
    }
  };

  const submitResendReceipt = async () => {
    if (!token || !receiptModal?.booking?.id || receiptModal.sending) return;
    setReceiptModal((prev) => (prev ? { ...prev, sending: true, sendError: "" } : prev));
    try {
      const response = await fetch(`${API_BASE}/admin/bookings/${receiptModal.booking.id}/resend-receipt`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        }
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte skicka kvittot.");
      }
      const sentTo = receiptModal.receipt?.email || receiptModal.booking.email || "den registrerade adressen";
      setReceiptModal(null);
      showToast(data.message || `Kvittot har skickats till ${sentTo}.`);
    } catch (err) {
      setReceiptModal((prev) =>
        prev ? { ...prev, sending: false, sendError: err?.message || "Kunde inte skicka kvittot." } : prev
      );
    }
  };

  const confirmVoidBooking = async () => {
    if (!token || !voidModal?.booking?.id) return;
    const { booking, shouldVoid } = voidModal;
    setVoidSubmitting(true);
    try {
      const response = await fetch(`${API_BASE}/admin/bookings/${booking.id}/void`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ voided: shouldVoid })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Kunde inte uppdatera makulering.");
      }
      setVoidModal(null);
      showToast(data.message || (shouldVoid ? "Anmälan makulerad." : "Makulering ångrad."));
      if (selectedEventId) {
        await loadAdminBookings(token, selectedEventId);
      }
    } catch (err) {
      showToast(err?.message || "Kunde inte uppdatera makulering.");
    } finally {
      setVoidSubmitting(false);
    }
  };

  const bookingsWithRevenue = bookings.filter((booking) => getBookingNetTicketRevenue(booking) > 0.001);
  const paidCount = bookings.filter(isBookingPayingForSummary).length;
  const freeCount = bookings.filter(isBookingFreeForSummary).length;
  const totalBookingCount = bookings.filter(
    (booking) => isBookingPayingForSummary(booking) || isBookingFreeForSummary(booking)
  ).length;
  const paidTotal = bookingsWithRevenue.reduce(
    (sum, booking) => sum + getBookingNetTicketRevenue(booking),
    0
  );
  const paidTotalText = paidTotal.toLocaleString("sv-SE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const bookingsVatRateLabel = profileShowsVatRate
    ? (() => {
        const n = Number(selectedEvent?.vat_rate_percent);
        return [6, 12, 25].includes(n) ? `${n} %` : "25 %";
      })()
    : "Momsbefriad";

  if (!token) {
    const showSignup = authView === "signup";
    const showForgot = authView === "forgot";
    const showDeviceCode = authView === "device-code";
    return (
      <div className="admin-auth">
        <div className="admin-auth-card">
          <a href="/" className="admin-auth-back">
            ← Tillbaka till startsidan
          </a>
          <h2>
            {showSignup
              ? "Skapa användare"
              : showForgot
                ? "Glömt lösenord"
                : showDeviceCode
                  ? "Bekräfta enheten"
                  : "Logga in"}
          </h2>
          {verificationEmailSent ? (
            <p className="admin-verification-sent">
              Vi har skickat ett e-postmeddelande till <strong>{verificationEmailSent}</strong>. Klicka på länken i mailet för att aktivera kontot. Sedan kan du logga in här.
            </p>
          ) : null}
          {showSignup ? (
            <form className="admin-form" onSubmit={handleUserCreate}>
              <label className="field">
                <span className="field-label">Användarnamn</span>
                <input
                  name="username"
                  type="text"
                  value={userForm.username}
                  onChange={handleUserFormChange}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">E-post (för verifieringslänk)</span>
                <input
                  name="email"
                  type="email"
                  value={userForm.email}
                  onChange={handleUserFormChange}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Lösenord</span>
                <input
                  name="password"
                  type="password"
                  value={userForm.password}
                  onChange={handleUserFormChange}
                  autoComplete="new-password"
                  required
                />
                <span className="field-hint">{PASSWORD_STRENGTH_HINT}</span>
              </label>
              <label className="field">
                <span className="field-label">Bekräfta lösenord</span>
                <input
                  name="confirm"
                  type="password"
                  value={userForm.confirm}
                  onChange={handleUserFormChange}
                  required
                />
              </label>
              <div className="admin-actions">
                <button className="button" type="submit" disabled={userLoading}>
                  Skapa användare
                </button>
              </div>
            </form>
          ) : showDeviceCode ? (
            <form className="admin-form" onSubmit={handleDeviceCodeSubmit}>
              <p className="muted">
                Den här enheten är ny. Vi har skickat en kod till{" "}
                <strong>{deviceChallenge?.emailHint || "din e-post"}</strong>.
              </p>
              <label className="field">
                <span className="field-label">Kod från e-post</span>
                <input
                  name="deviceCode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  className="admin-device-code-input"
                  value={deviceCode}
                  onChange={(event) => setDeviceCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                  required
                />
              </label>
              <div className="admin-actions">
                <button className="button" type="submit" disabled={deviceCodeLoading || deviceCode.length !== 6}>
                  Fortsätt
                </button>
                <button
                  type="button"
                  className="button button-outline"
                  disabled={deviceCodeLoading}
                  onClick={handleResendDeviceCode}
                >
                  Skicka ny kod
                </button>
              </div>
            </form>
          ) : showForgot ? (
            <form className="admin-form" onSubmit={handleForgotPasswordRequest}>
              <p className="muted">
                Ange e-postadressen som är kopplad till ditt konto så skickar vi en länk för att
                välja ett nytt lösenord.
              </p>
              <label className="field">
                <span className="field-label">E-post</span>
                <input
                  name="email"
                  type="email"
                  value={forgotEmail}
                  onChange={(event) => setForgotEmail(event.target.value)}
                  required
                />
              </label>
              <div className="admin-actions">
                <button className="button" type="submit" disabled={forgotLoading}>
                  Skicka återställningslänk
                </button>
              </div>
            </form>
          ) : (
            <form className="admin-form" onSubmit={handleLogin}>
              <label className="field">
                <span className="field-label">Användarnamn</span>
                <input
                  name="username"
                  type="text"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Lösenord</span>
                <input
                  name="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
              </label>
              <div className="admin-actions">
                <button className="button" type="submit" disabled={loading}>
                  Logga in
                </button>
              </div>
            </form>
          )}
          {error ? <p className="admin-error">{error}</p> : null}
          {forgotMessage ? (
            <p className="admin-verification-sent">{forgotMessage}</p>
          ) : null}
          {showForgot || showDeviceCode ? (
            <button
              type="button"
              className="admin-auth-link"
              onClick={() => {
                setAuthView("login");
                setDeviceChallenge(null);
                setDeviceCode("");
                setForgotMessage("");
                setError("");
              }}
            >
              Tillbaka till inloggning
            </button>
          ) : (
            <>
              <button
                type="button"
                className="admin-auth-link"
                onClick={() => setAuthView(showSignup ? "login" : "signup")}
              >
                {showSignup ? "Tillbaka till inloggning" : "Skapa användare"}
              </button>
              {!showSignup ? (
                <button
                  type="button"
                  className="admin-auth-link"
                  onClick={() => {
                    setAuthView("forgot");
                    setError("");
                    setForgotMessage("");
                  }}
                >
                  Glömt lösenord? 
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="page admin-page">
      {toastMessage ? (
        <div className="admin-toast" role="status" aria-live="polite">
          <p className="admin-toast-message">{toastMessage}</p>
          <button
            type="button"
            className="admin-toast-dismiss"
            onClick={() => { setToastMessage(""); if (toastTimeoutRef.current) { clearTimeout(toastTimeoutRef.current); toastTimeoutRef.current = null; } }}
            aria-label="Stäng"
          >
            ✕
          </button>
        </div>
      ) : null}
      <div className="admin-topbar">
        <button
          type="button"
          className="icon-button admin-menu-toggle"
          onClick={() => setAdminMenuOpen((prev) => !prev)}
          onMouseEnter={cancelCloseMenu}
          onMouseLeave={() => {
            if (adminMenuOpen) {
              scheduleCloseMenu();
            }
          }}
          aria-expanded={adminMenuOpen}
          aria-label="Öppna meny"
        >
          ☰
        </button>
        <a href="/" className="admin-topbar-logo" aria-label="Kyrkevent.se">
          <img src="/kyrkevent2.png" alt="" className="admin-topbar-logo-img" />
        </a>
        {adminMenuOpen ? (
          <div
            className="admin-menu-dropdown"
            onMouseEnter={cancelCloseMenu}
            onMouseLeave={scheduleCloseMenu}
          >
            <button
              type="button"
              className={`admin-nav-item ${adminSection === "home" ? "is-active" : ""}`}
              onClick={() => {
                setSelectedEventId("");
                setAdminSection("home");
                setAdminMenuOpen(false);
              }}
            >
              Hem
            </button>
            <button
              type="button"
              className={`admin-nav-item ${adminSection === "profile" ? "is-active" : ""}`}
              onClick={() => {
                setAdminSection("profile");
                setAdminMenuOpen(false);
                loadProfile(token).catch(() => setError("Kunde inte ladda profilen."));
              }}
            >
              Profil
            </button>
            <button
              type="button"
              className={`admin-nav-item ${
                !selectedEventId ? "is-disabled" : adminSection === "bookings" ? "is-active" : ""
              }`}
              disabled={!selectedEventId}
              onClick={() => {
                setAdminSection("bookings");
                setAdminMenuOpen(false);
              }}
            >
              Bokningar{!selectedEventId ? " (Välj event)" : ""}
            </button>
            <button
              type="button"
              className={`admin-nav-item ${
                !selectedEventId ? "is-disabled" : adminSection === "frontpage" ? "is-active" : ""
              }`}
              disabled={!selectedEventId}
              onClick={() => {
                setAdminSection("frontpage");
                setAdminMenuOpen(false);
              }}
            >
              Framsida{!selectedEventId ? " (Välj event)" : ""}
            </button>
            <button
              type="button"
              className={`admin-nav-item ${
                !selectedEventId ? "is-disabled" : adminSection === "settings" ? "is-active" : ""
              }`}
              disabled={!selectedEventId}
              onClick={() => {
                setAdminSection("settings");
                setAdminMenuOpen(false);
              }}
            >
              Eventinställningar{!selectedEventId ? " (Välj event)" : ""}
            </button>
            <button
              type="button"
              className={`admin-nav-item ${
                !selectedEventId ? "is-disabled" : adminSection === "statistics" ? "is-active" : ""
              }`}
              disabled={!selectedEventId}
              onClick={() => {
                setAdminSection("statistics");
                setAdminMenuOpen(false);
              }}
            >
              Statistik{!selectedEventId ? " (Välj event)" : ""}
            </button>
            <button
              type="button"
              className={`admin-nav-item ${
                !selectedEventId ? "is-disabled" : adminSection === "checkin" ? "is-active" : ""
              }`}
              disabled={!selectedEventId}
              onClick={() => {
                setAdminSection("checkin");
                setAdminMenuOpen(false);
              }}
            >
              QR-kod incheckning{!selectedEventId ? " (Välj event)" : ""}
            </button>
            <button
              type="button"
              className={`admin-nav-item ${adminSection === "payout" ? "is-active" : ""}`}
              onClick={() => {
                setAdminSection("payout");
                setAdminMenuOpen(false);
                loadPayoutSummary(token).catch(() => setError("Kunde inte ladda utbetalningsöversikt."));
              }}
            >
              Utbetalning
            </button>
            {isAdminUser ? (
              <button
                type="button"
                className={`admin-nav-item ${adminSection === "admin" ? "is-active" : ""}`}
                onClick={() => {
                  setAdminPanelTab("start");
                  setAdminSection("admin");
                  setAdminMenuOpen(false);
                }}
              >
                Admin
              </button>
            ) : null}
            <button
              type="button"
              className={`admin-nav-item ${adminSection === "help" ? "is-active" : ""}`}
              onClick={() => {
                setAdminSection("help");
                setAdminMenuOpen(false);
              }}
            >
              Hjälp
            </button>
            <button
              type="button"
              className="admin-nav-item admin-nav-logout"
              onClick={() => {
                handleLogout();
                setAdminMenuOpen(false);
              }}
            >
              Logga ut
            </button>
          </div>
        ) : null}
      </div>

      {eventDeleteConfirm ? (
        <div className="toaster-overlay" onClick={() => !eventDeleteLoading && setEventDeleteConfirm(null)} aria-hidden="false">
          <div className="toaster toaster-confirm" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="toaster-event-delete-title" aria-modal="true">
            <h3 id="toaster-event-delete-title" className="toaster-title">Ta bort event</h3>
            <p className="toaster-message">
              Ta bort &quot;{eventDeleteConfirm.name}&quot;? All data raderas.
            </p>
            <div className="toaster-actions">
              <button type="button" className="button button-outline" onClick={() => setEventDeleteConfirm(null)} disabled={eventDeleteLoading}>
                Avbryt
              </button>
              <button type="button" className="button button-danger" onClick={confirmEventDelete} disabled={eventDeleteLoading}>
                {eventDeleteLoading ? "Tar bort…" : "Ta bort"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {eventDeleteBlockedMessage ? (
        <div className="toaster-overlay" onClick={() => setEventDeleteBlockedMessage("")} aria-hidden="false">
          <div
            className="toaster toaster-confirm"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-labelledby="toaster-event-delete-blocked-title"
            aria-modal="true"
          >
            <h3 id="toaster-event-delete-blocked-title" className="toaster-title">Eventet kan inte tas bort</h3>
            <p className="toaster-message">{eventDeleteBlockedMessage}</p>
            <div className="toaster-actions">
              <button type="button" className="button" onClick={() => setEventDeleteBlockedMessage("")}>
                OK
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {customFieldPendingDelete ? (
        <div
          className="toaster-overlay"
          onClick={() => setCustomFieldPendingDelete(null)}
          aria-hidden="false"
        >
          <div
            className="toaster toaster-confirm"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-labelledby="toaster-field-delete-title"
            aria-modal="true"
          >
            <h3 id="toaster-field-delete-title" className="toaster-title">Ta bort fält</h3>
            <p className="toaster-message">
              Vill du ta bort fältet &quot;{customFieldPendingDelete.label || "fält"}&quot;?
            </p>
            <div className="toaster-actions">
              <button type="button" className="button button-outline" onClick={() => setCustomFieldPendingDelete(null)}>
                Nej
              </button>
              <button type="button" className="button button-danger" onClick={confirmCustomFieldDelete}>
                Ja
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {subscriptionSamePlanNotice ? (
        <div className="toaster-overlay" onClick={() => setSubscriptionSamePlanNotice(false)} aria-hidden="false">
          <div
            className="toaster toaster-confirm"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
            aria-labelledby="subscription-same-plan-title"
            aria-modal="true"
          >
            <h3 id="subscription-same-plan-title" className="toaster-title">Abonnemang</h3>
            <p className="toaster-message">Ange ett annat abonnemang för att spara.</p>
            <div className="toaster-actions">
              <button type="button" className="button" onClick={() => setSubscriptionSamePlanNotice(false)}>
                OK
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {subscriptionPlanInfoOpen ? (
        <div className="toaster-overlay" onClick={() => setSubscriptionPlanInfoOpen(false)} aria-hidden="false">
          <div
            className="toaster subscription-plan-info-toaster"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="subscription-plan-info-title"
            aria-modal="true"
          >
            <h3 id="subscription-plan-info-title" className="toaster-title">
              Abonnemang och priser
            </h3>
            <p className="subscription-plan-info-lead muted">
              Välj det abonnemang som passar dina event. Priserna gäller för plattformen Kyrkevent.se.
            </p>
            {SUBSCRIPTION_PLAN_INFO.map((plan) => (
              <div key={plan.id} className={`subscription-plan-info-block subscription-plan-info-block-${plan.id}`}>
                <div className="subscription-plan-info-block-head">
                  <h4 className="subscription-plan-info-block-title">{plan.title}</h4>
                  <span className="subscription-plan-price-wrap">
                    <span className={`subscription-plan-info-price subscription-plan-badge subscription-plan-badge-${plan.id}`}>
                      {plan.price}
                    </span>
                    {plan.priceNote ? <span className="subscription-plan-price-note">{plan.priceNote}</span> : null}
                  </span>
                </div>
                <p className="subscription-plan-info-block-body">{plan.description}</p>
              </div>
            ))}
            <div className="toaster-actions">
              <button type="button" className="button" onClick={() => setSubscriptionPlanInfoOpen(false)}>
                Stäng
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {vatRateHelpOpen ? (
        <div className="toaster-overlay" onClick={() => setVatRateHelpOpen(false)} aria-hidden="false">
          <div
            className="toaster admin-vat-help-toaster"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-labelledby="vat-rate-help-title"
            aria-modal="true"
          >
            <h3 id="vat-rate-help-title" className="toaster-title">
              Momssatser
            </h3>
            {EVENT_VAT_RATE_OPTIONS.map((opt) => (
              <div key={opt.percent} className="admin-vat-help-block">
                <h4 className="admin-vat-help-block-title">{opt.helpTitle}</h4>
                <p className="admin-vat-help-block-body">{opt.helpBody}</p>
              </div>
            ))}
            <div className="toaster-actions">
              <button type="button" className="button" onClick={() => setVatRateHelpOpen(false)}>
                Stäng
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <div className="admin-content">
        {token && isAdminUser && adminSection === "admin" ? (
          <div className="section admin-tabbed-frame">
            {adminAnonymizeConfirmRequestId != null ? (
              <div
                className="admin-toaster-overlay"
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 10000,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.4)"
                }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="admin-anonymize-toaster-title"
              >
                <div
                  className="admin-toaster"
                  style={{
                    background: "var(--bg, #fff)",
                    padding: "1.25rem 1.5rem",
                    borderRadius: "8px",
                    boxShadow: "0 4px 20px rgba(0,0,0,0.2)",
                    maxWidth: "360px"
                  }}
                >
                  <p id="admin-anonymize-toaster-title" style={{ margin: "0 0 1rem 0", fontWeight: 600 }}>
                    Vill du enligt GDPR verkligen anonymisera detta event?
                  </p>
                  <div style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="button button-outline"
                      onClick={() => setAdminAnonymizeConfirmRequestId(null)}
                    >
                      Nej
                    </button>
                    <button
                      type="button"
                      className="button"
                      onClick={async () => {
                        const requestId = adminAnonymizeConfirmRequestId;
                        if (!token || requestId == null) return;
                        setAdminAnonymizeConfirmRequestId(null);
                        setAdminPayoutAnonymizeInProgressId(requestId);
                        try {
                          const response = await fetch(
                            `${API_BASE}/admin/payout-requests/${requestId}/anonymize-bookings`,
                            { method: "POST", headers: { Authorization: `Bearer ${token}` } }
                          );
                          const data = await response.json();
                          if (!response.ok) throw new Error(data.error || "Kunde inte anonymisera.");
                          await loadAdminPayoutRequests();
                        } catch (err) {
                          console.error(err);
                        } finally {
                          setAdminPayoutAnonymizeInProgressId(null);
                        }
                      }}
                    >
                      Ja
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {adminDeleteProfileConfirm != null ? (
              <div
                className="admin-toaster-overlay"
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 10000,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.4)"
                }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="admin-delete-account-toaster-title"
              >
                <div
                  className="admin-toaster"
                  style={{
                    background: "var(--bg, #fff)",
                    padding: "1.25rem 1.5rem",
                    borderRadius: "8px",
                    boxShadow: "0 4px 20px rgba(0,0,0,0.2)",
                    maxWidth: "360px"
                  }}
                >
                  <p id="admin-delete-account-toaster-title" style={{ margin: "0 0 1rem 0", fontWeight: 600 }}>
                    Ta bort konto för {adminDeleteProfileConfirm.organization}?
                  </p>
                  <p className="muted" style={{ margin: "0 0 1rem 0", fontSize: "0.9rem" }}>
                    Användaren och profilen tas bort. Event kopplas bort från kontot.
                  </p>
                  <div style={{ display: "flex", gap: "0.75rem", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="button button-outline"
                      disabled={adminDeleteProfileLoading}
                      onClick={() => setAdminDeleteProfileConfirm(null)}
                    >
                      Nej
                    </button>
                    <button
                      type="button"
                      className="button danger"
                      disabled={adminDeleteProfileLoading}
                      onClick={async () => {
                        const { profileId } = adminDeleteProfileConfirm;
                        if (!token || !profileId) return;
                        setAdminDeleteProfileLoading(true);
                        try {
                          const response = await fetch(`${API_BASE}/admin/profiles/${encodeURIComponent(profileId)}`, {
                            method: "DELETE",
                            headers: { Authorization: `Bearer ${token}` }
                          });
                          const data = await response.json();
                          if (!response.ok) throw new Error(data.error || "Kunde inte ta bort kontot.");
                          setAdminDeleteProfileConfirm(null);
                          await loadAdminOrganizations();
                        } catch (err) {
                          setError(err.message || "Kunde inte ta bort kontot.");
                        } finally {
                          setAdminDeleteProfileLoading(false);
                        }
                      }}
                    >
                      {adminDeleteProfileLoading ? "Tar bort…" : "Ja, ta bort"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {adminSieExport
              ? createPortal(
                  <div
                    className="modal-overlay"
                    style={{ zIndex: 10000 }}
                    onClick={() => {
                      if (!adminSieExporting) setAdminSieExport(null);
                    }}
                    role="presentation"
                  >
                    <form
                      className="modal"
                      style={{ width: "min(420px, 100% - 2rem)" }}
                      onClick={(event) => event.stopPropagation()}
                      onSubmit={async (event) => {
                        event.preventDefault();
                        const { payoutRequestId, step, date } = adminSieExport;
                        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ""))) {
                          setAdminSieExport((prev) =>
                            prev ? { ...prev, error: "Ange ett giltigt datum." } : prev
                          );
                          return;
                        }
                        setAdminSieExporting(true);
                        setAdminSieExport((prev) => (prev ? { ...prev, error: "" } : prev));
                        try {
                          await downloadPayoutSie(payoutRequestId, step, date);
                          setAdminSieExport(null);
                        } catch (err) {
                          setAdminSieExport((prev) =>
                            prev
                              ? { ...prev, error: err.message || `Kunde inte ladda ner SIE ${step}.` }
                              : prev
                          );
                        } finally {
                          setAdminSieExporting(false);
                        }
                      }}
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="admin-sie-date-title"
                    >
                      <div className="modal-header">
                        <h3 id="admin-sie-date-title">SIE {adminSieExport.step}</h3>
                      </div>
                      <div className="modal-body">
                        <label className="field">
                          <span className="field-label">Verifikationsdatum</span>
                          <input
                            type="date"
                            value={adminSieExport.date}
                            required
                            autoFocus
                            disabled={adminSieExporting}
                            onChange={(event) => {
                              const date = event.target.value;
                              setAdminSieExport((prev) => (prev ? { ...prev, date, error: "" } : prev));
                            }}
                          />
                        </label>
                        <p className="muted" style={{ marginBottom: 0 }}>
                          Datumet skrivs på verifikationen. Räkenskapsperioden i filen blir{" "}
                          {sieFiscalPeriodLabel(adminSieExport.date) || "–"}.
                        </p>
                        {adminSieExport.error ? (
                          <p className="admin-error" style={{ marginBottom: 0 }}>
                            {adminSieExport.error}
                          </p>
                        ) : null}
                      </div>
                      <div className="modal-footer">
                        <button
                          type="button"
                          className="button button-outline"
                          disabled={adminSieExporting}
                          onClick={() => setAdminSieExport(null)}
                        >
                          Avbryt
                        </button>
                        <button type="submit" className="button" disabled={adminSieExporting}>
                          {adminSieExporting ? "Skapar fil..." : "Ladda ner"}
                        </button>
                      </div>
                    </form>
                  </div>,
                  document.body
                )
              : null}
            {adminOrgProfileModal != null ? (
              <div
                className="modal-overlay"
                onClick={closeAdminOrgProfileModal}
                role="presentation"
              >
                <div
                  className="modal admin-org-profile-modal"
                  onClick={(event) => event.stopPropagation()}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="admin-org-profile-modal-title"
                >
                  <div className="modal-header">
                    <h3 id="admin-org-profile-modal-title">
                      Profil – {adminOrgProfileModal.organization || adminOrgProfileModal.username || "Organisation"}
                    </h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={closeAdminOrgProfileModal}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="modal-body">
                    {adminOrgProfileModal.loading ? (
                      <p className="muted">Laddar profil…</p>
                    ) : adminOrgProfileModal.error ? (
                      <p className="field-hint-error">{adminOrgProfileModal.error}</p>
                    ) : adminOrgProfileModal.profile ? (
                      <div className="admin-profile-info-grid">
                        <div className="field-row">
                          <AdminProfileInfoRow label="Profil-ID" value={adminOrgProfileModal.profile.profileId} />
                          <AdminProfileInfoRow label="Användarnamn" value={adminOrgProfileModal.profile.username} />
                        </div>
                        <div className="field-row">
                          <AdminProfileInfoRow label="Förnamn" value={adminOrgProfileModal.profile.firstName} />
                          <AdminProfileInfoRow label="Efternamn" value={adminOrgProfileModal.profile.lastName} />
                        </div>
                        <div className="field-row">
                          <AdminProfileInfoRow label="Organisation" value={adminOrgProfileModal.profile.organization} />
                          <AdminProfileInfoRow label="Organisationsnummer" value={adminOrgProfileModal.profile.orgNumber} />
                        </div>
                        <AdminProfileInfoRow label="Adress" value={adminOrgProfileModal.profile.address} />
                        <div className="field-row">
                          <AdminProfileInfoRow label="Post.nr" value={adminOrgProfileModal.profile.postalCode} />
                          <AdminProfileInfoRow label="Ort" value={adminOrgProfileModal.profile.city} />
                        </div>
                        <div className="field-row">
                          <AdminProfileInfoRow label="E-post" value={adminOrgProfileModal.profile.email} />
                          <AdminProfileInfoRow label="Mob.nr" value={adminOrgProfileModal.profile.phone} />
                        </div>
                        <AdminProfileInfoRow label="BG-nummer" value={adminOrgProfileModal.profile.bgNumber} />
                        <div className="admin-profile-info-section">
                          <h4 className="admin-profile-info-section-title">Abonnemang</h4>
                          <div className="field-row">
                            <AdminProfileInfoRow
                              label="Abonnemangsform"
                              value={formatAdminSubscriptionPlanLabel(adminOrgProfileModal.profile.subscriptionPlan)}
                            />
                          </div>
                          <div className="field-row">
                            <AdminProfileInfoRow
                              label="Premium start"
                              value={
                                adminOrgProfileModal.profile.premiumActivatedAt
                                  ? new Date(adminOrgProfileModal.profile.premiumActivatedAt).toLocaleDateString("sv-SE", {
                                      year: "numeric",
                                      month: "short",
                                      day: "numeric"
                                    })
                                  : "–"
                              }
                            />
                            <AdminProfileInfoRow
                              label="Premium slut"
                              value={
                                adminOrgProfileModal.profile.premiumEndsAt
                                  ? new Date(adminOrgProfileModal.profile.premiumEndsAt).toLocaleDateString("sv-SE", {
                                      year: "numeric",
                                      month: "short",
                                      day: "numeric"
                                    })
                                  : "–"
                              }
                            />
                          </div>
                          <AdminProfileInfoRow
                            label="Avslut anmält"
                            value={
                              adminOrgProfileModal.profile.premiumAvslutRequestedAt
                                ? new Date(adminOrgProfileModal.profile.premiumAvslutRequestedAt).toLocaleDateString("sv-SE", {
                                    year: "numeric",
                                    month: "short",
                                    day: "numeric"
                                  })
                                : "–"
                            }
                          />
                          <AdminProfileInfoRow
                            label="Moms"
                            value={adminOrgProfileModal.profile.vatExempt ? "Momsbefriad" : "Momspliktig"}
                          />
                        </div>
                        {adminOrgProfileModal.profile.userId &&
                        profileForm.profileId &&
                        adminOrgProfileModal.profile.profileId === profileForm.profileId ? (
                          <p className="muted admin-profile-info-section">
                            Byt ditt eget lösenord under fliken Profil.
                          </p>
                        ) : (
                          <div className="admin-profile-info-section">
                            <h4 className="admin-profile-info-section-title">Byt lösenord</h4>
                            <form className="admin-form admin-org-password-form" onSubmit={handleAdminOrgPasswordSubmit}>
                              <label className="field">
                                <span className="field-label">Nytt lösenord</span>
                                <input
                                  type="password"
                                  name="newPassword"
                                  value={adminOrgPasswordForm.newPassword}
                                  onChange={handleAdminOrgPasswordChange}
                                  autoComplete="new-password"
                                  minLength={8}
                                  required
                                />
                                <span className="field-hint">{PASSWORD_STRENGTH_HINT}</span>
                              </label>
                              <label className="field">
                                <span className="field-label">Bekräfta nytt lösenord</span>
                                <input
                                  type="password"
                                  name="confirmPassword"
                                  value={adminOrgPasswordForm.confirmPassword}
                                  onChange={handleAdminOrgPasswordChange}
                                  autoComplete="new-password"
                                  minLength={8}
                                  required
                                />
                              </label>
                              {adminOrgPasswordMessage ? (
                                <p
                                  className={
                                    adminOrgPasswordMessage.includes("uppdaterat")
                                      ? "admin-info-text"
                                      : "field-hint-error"
                                  }
                                >
                                  {adminOrgPasswordMessage}
                                </p>
                              ) : null}
                              <div className="admin-actions">
                                <button type="submit" className="button" disabled={adminOrgPasswordLoading}>
                                  {adminOrgPasswordLoading ? "Sparar…" : "Uppdatera lösenord"}
                                </button>
                              </div>
                            </form>
                          </div>
                        )}
                      </div>
                    ) : (
                      <p className="muted">Ingen profilinformation hittades.</p>
                    )}
                  </div>
                  <div className="modal-footer">
                    <button type="button" className="button" onClick={closeAdminOrgProfileModal}>
                      Stäng
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            <div className="admin-tabbed-frame__bar">
              <nav className="admin-main-tabs" role="tablist" aria-label="Adminpanel">
                <button
                  type="button"
                  role="tab"
                  className={`admin-main-tab ${adminPanelTab === "start" ? "is-active" : ""}`}
                  aria-selected={adminPanelTab === "start"}
                  onClick={() => setAdminPanelTab("start")}
                >
                  Start
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`admin-main-tab ${adminPanelTab === "ekonomi" ? "is-active" : ""}`}
                  aria-selected={adminPanelTab === "ekonomi"}
                  onClick={() => setAdminPanelTab("ekonomi")}
                >
                  Ekonomi
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`admin-main-tab ${adminPanelTab === "status" ? "is-active" : ""}`}
                  aria-selected={adminPanelTab === "status"}
                  onClick={() => {
                    setAdminPanelTab("status");
                    if (token) {
                      loadSystemStatus(token).catch(() => {});
                      loadLoginActivity(token).catch(() => {});
                    }
                  }}
                >
                  Övervakning
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`admin-main-tab ${adminPanelTab === "logging" ? "is-active" : ""}`}
                  aria-selected={adminPanelTab === "logging"}
                  onClick={() => setAdminPanelTab("logging")}
                >
                  Loggning
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`admin-main-tab ${adminPanelTab === "settings" ? "is-active" : ""}`}
                  aria-selected={adminPanelTab === "settings"}
                  onClick={() => {
                    setAdminPanelTab("settings");
                    if (token) {
                      loadServiceFeeTierSettings(token).catch(() => {});
                      loadTicketPriceCap();
                      loadPayoutFee();
                      loadEventInactiveDays();
                      loadPremiumDiscountCodes();
                    }
                  }}
                >
                  Inställningar
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`admin-main-tab ${adminPanelTab === "communication" ? "is-active" : ""}`}
                  aria-selected={adminPanelTab === "communication"}
                  onClick={() => {
                    setAdminPanelTab("communication");
                    if (token) loadAdminCommunication(token);
                  }}
                >
                  Kommunikation
                </button>
              </nav>
            </div>
            <div className="admin-tabbed-frame__body">
            {adminPanelTab === "ekonomi" ? (
              <div className="admin-panel admin-panel-ekonomi">
                <h2>Ekonomi</h2>
                <nav className="admin-main-tabs admin-ekonomi-subtabs" role="tablist" aria-label="Ekonomi">
                  {[
                    { id: "payments", label: "Eventbetalningar" },
                    { id: "payouts", label: "Utbetalningar" },
                    { id: "subscriptions", label: "Abonnemang" }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      className={`admin-main-tab ${ekonomiSubTab === tab.id ? "is-active" : ""}`}
                      aria-selected={ekonomiSubTab === tab.id}
                      onClick={() => setEkonomiSubTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
                {ekonomiSubTab === "payments" ? (
                <>
                <h3 className="admin-subsection-title">Betalningsstatistik för kunders event</h3>
                <p className="muted">
                  Samtliga betalda anmälningar i systemet. Filtrera på datum och filtrera diagrammet på organisation och eventnamn.
                </p>
            <form
              className="admin-form"
              onSubmit={(e) => {
                e.preventDefault();
                loadAdminPayments();
              }}
              style={{ display: "flex", flexWrap: "wrap", gap: "1rem", alignItems: "flex-end", marginBottom: "1.5rem" }}
            >
              <label className="field">
                <span className="field-label">Från datum</span>
                <input
                  type="date"
                  value={adminPaymentsFrom}
                  onChange={(e) => setAdminPaymentsFrom(e.target.value)}
                />
              </label>
              <label className="field">
                <span className="field-label">Till datum</span>
                <input
                  type="date"
                  value={adminPaymentsTo}
                  onChange={(e) => setAdminPaymentsTo(e.target.value)}
                />
              </label>
              <button type="submit" className="button" disabled={adminPaymentsLoading}>
                {adminPaymentsLoading ? "Laddar..." : "Visa"}
              </button>
              <label className="field" style={{ flexDirection: "row", alignItems: "center", gap: "0.5rem", marginBottom: 0 }}>
                <input
                  type="checkbox"
                  checked={adminPaymentsIncludeServiceFee}
                  onChange={(e) => setAdminPaymentsIncludeServiceFee(e.target.checked)}
                  style={{ width: "auto", margin: 0 }}
                />
                <span className="field-label" style={{ marginBottom: 0 }}>Inkludera serviceavgift</span>
              </label>
              <label className="field" style={{ marginBottom: 0 }}>
                <span className="field-label">Mollie-avgifter (SEK)</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={adminPaymentsMollieFee}
                  onChange={(e) => setAdminPaymentsMollieFee(e.target.value)}
                  title="Mollies avgifter för vald period som dras av i rapporten"
                  style={{ maxWidth: "10rem" }}
                />
              </label>
              <button
                type="button"
                className="button button-outline"
                onClick={downloadAdminPaymentsReport}
                disabled={adminPaymentsReportLoading || adminPaymentsRows.length === 0}
                title="Exportera intäktsrapport som PDF för vald period och filtrering"
              >
                {adminPaymentsReportLoading ? "Skapar PDF..." : "Exportera PDF"}
              </button>
            </form>
            {adminPaymentsRows.length > 0 ? (
              <div
                className="admin-payments-filter-row"
                style={{ marginBottom: "1rem", flexWrap: "wrap", gap: "0.75rem", alignItems: "flex-end" }}
              >
                <label className="field" style={{ marginBottom: 0 }}>
                  <span className="field-label">Organisation (diagram)</span>
                  <select
                    className="admin-payments-filter-select"
                    value={adminPaymentsChartFilters.organization}
                    onChange={(e) => {
                      const nextOrg = e.target.value;
                      setAdminPaymentsChartFilters((prev) => {
                        const next = { ...prev, organization: nextOrg };
                        if (!nextOrg || !prev.eventName) return next;
                        const validEvents = [
                          ...new Set(
                            (adminPaymentsRows || [])
                              .filter((r) => String(r.organization || "–").trim() === nextOrg)
                              .map((r) => String(r.eventName || "–").trim())
                          )
                        ];
                        if (!validEvents.includes(prev.eventName)) {
                          next.eventName = "";
                        }
                        return next;
                      });
                    }}
                    aria-label="Filtrera diagram på organisation"
                  >
                    <option value="">Alla</option>
                    {adminPaymentsChartFilterOptions.organizations.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field" style={{ marginBottom: 0 }}>
                  <span className="field-label">Eventnamn (diagram)</span>
                  <select
                    className="admin-payments-filter-select"
                    value={adminPaymentsChartFilters.eventName}
                    onChange={(e) => {
                      const nextEvent = e.target.value;
                      setAdminPaymentsChartFilters((prev) => {
                        const next = { ...prev, eventName: nextEvent };
                        if (!nextEvent || !prev.organization) return next;
                        const validOrgs = [
                          ...new Set(
                            (adminPaymentsRows || [])
                              .filter((r) => String(r.eventName || "–").trim() === nextEvent)
                              .map((r) => String(r.organization || "–").trim())
                          )
                        ];
                        if (!validOrgs.includes(prev.organization)) {
                          next.organization = "";
                        }
                        return next;
                      });
                    }}
                    aria-label="Filtrera diagram på eventnamn"
                  >
                    <option value="">Alla</option>
                    {adminPaymentsChartFilterOptions.eventNames.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </label>
                {adminPaymentsChartFilters.organization || adminPaymentsChartFilters.eventName ? (
                  <button
                    type="button"
                    className="admin-payments-clear-filters"
                    onClick={() => setAdminPaymentsChartFilters({ organization: "", eventName: "" })}
                    title="Rensa diagramfilter"
                    aria-label="Rensa diagramfilter"
                  >
                    ✕
                  </button>
                ) : null}
              </div>
            ) : null}
            {adminPaymentsChartData.series.length > 0 ? (
              <>
                <div className="admin-payments-chart">
                  <ResponsiveContainer
                    width="100%"
                    height={320}
                    minWidth={0}
                    initialDimension={{ width: 640, height: 320 }}
                  >
                    <BarChart
                      data={adminPaymentsChartData.series.map((s) => ({
                        ...s,
                        name: s.date,
                        intäkter: s.total
                      }))}
                      margin={{ top: 8, right: 8, left: 8, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis
                        dataKey="name"
                        tick={{ fontSize: 12 }}
                        tickFormatter={(v) => (v ? new Date(v).toLocaleDateString("sv-SE", { month: "short", day: "numeric", year: "2-digit" }) : "")}
                      />
                      <YAxis
                        tick={{ fontSize: 12 }}
                        tickFormatter={(v) => `${v} SEK`}
                      />
                      <Tooltip
                        formatter={(value) => [`${Number(value).toLocaleString("sv-SE", { minimumFractionDigits: 2 })} SEK`, "Intäkter"]}
                        labelFormatter={(label) => label ? new Date(label).toLocaleDateString("sv-SE") : ""}
                      />
                      <Bar dataKey="intäkter" fill="var(--accent)" radius={[4, 4, 0, 0]} name="Intäkter" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <p style={{ margin: 0, fontSize: "1.1rem" }}>
                  <strong>Totalt i valt intervall{adminPaymentsIncludeServiceFee ? " (inkl. serviceavgift)" : ""}:</strong>{" "}
                  {adminPaymentsChartData.grandTotal.toLocaleString("sv-SE", {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2
                  })}{" "}
                  SEK
                  {adminPaymentsChartFilters.organization || adminPaymentsChartFilters.eventName ? (
                    <span className="muted" style={{ marginLeft: "0.5rem", fontSize: "0.95rem" }}>
                      ({adminPaymentsChartData.rowCount}{" "}
                      {adminPaymentsChartData.rowCount === 1 ? "betalning" : "betalningar"} efter filter)
                    </span>
                  ) : null}
                </p>
              </>
            ) : adminPaymentsRows.length > 0 && !adminPaymentsLoading ? (
              <p className="muted">Inga betalda anmälningar matchar valt diagramfilter.</p>
            ) : !adminPaymentsLoading ? (
              <p className="muted">Inga betalda anmälningar i valt datumintervall.</p>
            ) : null}
            {adminPaymentsRows.length > 0 ? (
              <>
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Lista betalningar</h3>
                {(() => {
                  const filters = adminPaymentsColumnFilters;
                  const filtered = adminPaymentsRows.filter((r) => {
                    if (filters.profileId && String(r.profileId || "–").trim() !== filters.profileId) return false;
                    if (filters.organization && String(r.organization || "–").trim() !== filters.organization) return false;
                    if (filters.eventName && String(r.eventName || "–").trim() !== filters.eventName) return false;
                    if (filters.amount && (Number(r.amount) || 0).toFixed(2) !== filters.amount) return false;
                    return true;
                  });
                  const filteredTotal = filtered.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
                  const sorted = [...filtered].sort((a, b) => {
                    const k = adminPaymentsSort.key;
                    const va = k === "amount" ? a.amount : k === "profileId" ? (a.profileId || "") : k === "created_at" ? (a.created_at || "") : a[k] || "";
                    const vb = k === "amount" ? b.amount : k === "profileId" ? (b.profileId || "") : k === "created_at" ? (b.created_at || "") : b[k] || "";
                    const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
                    return adminPaymentsSort.dir === "asc" ? cmp : -cmp;
                  });
                  const totalFiltered = sorted.length;
                  const totalPages = Math.max(1, Math.ceil(totalFiltered / adminPaymentsPageSize));
                  const page = Math.min(Math.max(1, adminPaymentsPage), totalPages);
                  const start = (page - 1) * adminPaymentsPageSize;
                  const paged = sorted.slice(start, start + adminPaymentsPageSize);
                  const setColumnFilter = (key, value) => {
                    setAdminPaymentsColumnFilters((prev) => ({ ...prev, [key]: value }));
                    setAdminPaymentsPage(1);
                  };
                  const hasActiveFilter =
                    !!filters.profileId || !!filters.organization || !!filters.eventName || !!filters.amount;
                  const clearFilters = () => {
                    setAdminPaymentsColumnFilters({
                      profileId: "",
                      organization: "",
                      eventName: "",
                      amount: ""
                    });
                    setAdminPaymentsPage(1);
                  };
                  const { profileIds, organizations, eventNames, amounts } = adminPaymentsDistinctValues;
                  return (
                    <>
                      <div className="admin-payments-filter-row">
                        <p style={{ margin: 0 }}>
                          <strong>Totalbelopp (filtrerat):</strong>{" "}
                          {filteredTotal.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SEK
                          {totalFiltered > 0 && (
                            <span className="muted" style={{ marginLeft: "0.5rem" }}>
                              ({totalFiltered} {totalFiltered === 1 ? "rad" : "rader"})
                            </span>
                          )}
                        </p>
                        {hasActiveFilter && (
                          <button
                            type="button"
                            className="admin-payments-clear-filters"
                            onClick={clearFilters}
                            title="Rensa alla filter"
                            aria-label="Rensa alla filter"
                          >
                            ✕
                          </button>
                        )}
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
                        <label className="field" style={{ marginBottom: 0 }}>
                          <span className="field-label" style={{ marginRight: "0.5rem" }}>Visa:</span>
                          <select
                            value={adminPaymentsPageSize}
                            onChange={(e) => {
                              setAdminPaymentsPageSize(Number(e.target.value));
                              setAdminPaymentsPage(1);
                            }}
                            className="admin-payments-filter-select"
                            style={{ width: "auto", maxWidth: "none" }}
                          >
                            <option value={10}>10</option>
                            <option value={25}>25</option>
                            <option value={50}>50</option>
                          </select>
                        </label>
                      </div>
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>
                                <div style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
                                  <button
                                    type="button"
                                    className={`sort-button ${adminPaymentsSort.key === "profileId" ? "is-active" : ""}`}
                                    onClick={() =>
                                      setAdminPaymentsSort((s) => ({
                                        key: "profileId",
                                        dir: s.key === "profileId" && s.dir === "asc" ? "desc" : "asc"
                                      }))
                                    }
                                  >
                                    Profil ID {adminPaymentsSort.key === "profileId" ? (adminPaymentsSort.dir === "asc" ? "↑" : "↓") : ""}
                                  </button>
                                </div>
                                <select
                                  className="admin-payments-filter-select"
                                  value={filters.profileId}
                                  onChange={(e) => setColumnFilter("profileId", e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label="Filtrera Profil ID"
                                >
                                  <option value="">Alla</option>
                                  {profileIds.map((v) => (
                                    <option key={v} value={v}>{v}</option>
                                  ))}
                                </select>
                              </th>
                              <th>
                                <div>
                                  <button
                                    type="button"
                                    className={`sort-button ${adminPaymentsSort.key === "organization" ? "is-active" : ""}`}
                                    onClick={() =>
                                      setAdminPaymentsSort((s) => ({
                                        key: "organization",
                                        dir: s.key === "organization" && s.dir === "asc" ? "desc" : "asc"
                                      }))
                                    }
                                  >
                                    Organisation {adminPaymentsSort.key === "organization" ? (adminPaymentsSort.dir === "asc" ? "↑" : "↓") : ""}
                                  </button>
                                </div>
                                <select
                                  className="admin-payments-filter-select"
                                  value={filters.organization}
                                  onChange={(e) => setColumnFilter("organization", e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label="Filtrera Organisation"
                                >
                                  <option value="">Alla</option>
                                  {organizations.map((v) => (
                                    <option key={v} value={v}>{v}</option>
                                  ))}
                                </select>
                              </th>
                              <th>
                                <div>
                                  <button
                                    type="button"
                                    className={`sort-button ${adminPaymentsSort.key === "eventName" ? "is-active" : ""}`}
                                    onClick={() =>
                                      setAdminPaymentsSort((s) => ({
                                        key: "eventName",
                                        dir: s.key === "eventName" && s.dir === "asc" ? "desc" : "asc"
                                      }))
                                    }
                                  >
                                    Eventnamn {adminPaymentsSort.key === "eventName" ? (adminPaymentsSort.dir === "asc" ? "↑" : "↓") : ""}
                                  </button>
                                </div>
                                <select
                                  className="admin-payments-filter-select"
                                  value={filters.eventName}
                                  onChange={(e) => setColumnFilter("eventName", e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label="Filtrera Eventnamn"
                                >
                                  <option value="">Alla</option>
                                  {eventNames.map((v) => (
                                    <option key={v} value={v}>{v}</option>
                                  ))}
                                </select>
                              </th>
                              <th>
                                <div>
                                  <button
                                    type="button"
                                    className={`sort-button ${adminPaymentsSort.key === "amount" ? "is-active" : ""}`}
                                    onClick={() =>
                                      setAdminPaymentsSort((s) => ({
                                        key: "amount",
                                        dir: s.key === "amount" && s.dir === "asc" ? "desc" : "asc"
                                      }))
                                    }
                                  >
                                    Belopp {adminPaymentsSort.key === "amount" ? (adminPaymentsSort.dir === "asc" ? "↑" : "↓") : ""}
                                  </button>
                                </div>
                                <select
                                  className="admin-payments-filter-select"
                                  value={filters.amount}
                                  onChange={(e) => setColumnFilter("amount", e.target.value)}
                                  onClick={(e) => e.stopPropagation()}
                                  aria-label="Filtrera Belopp"
                                >
                                  <option value="">Alla</option>
                                  {amounts.map((v) => (
                                    <option key={v} value={v}>
                                      {Number(v).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SEK
                                    </option>
                                  ))}
                                </select>
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {paged.map((r) => (
                              <tr key={r.id}>
                                <td>{r.profileId || "–"}</td>
                                <td>{r.organization || "–"}</td>
                                <td>{r.eventName || "–"}</td>
                                <td>
                                  {r.amount.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SEK
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {totalFiltered > 0 && (
                        <nav className="admin-payments-pagination" aria-label="Sidnavigering">
                          <span className="admin-payments-pagination-info">
                            Visar {start + 1}–{Math.min(start + adminPaymentsPageSize, totalFiltered)} av {totalFiltered}
                          </span>
                          <div className="admin-payments-pagination-controls">
                            <button
                              type="button"
                              className="admin-payments-pagination-btn"
                              disabled={page <= 1}
                              onClick={() => setAdminPaymentsPage(1)}
                              aria-label="Första sidan"
                            >
                              «
                            </button>
                            <button
                              type="button"
                              className="admin-payments-pagination-btn"
                              disabled={page <= 1}
                              onClick={() => setAdminPaymentsPage((p) => Math.max(1, p - 1))}
                              aria-label="Föregående sida"
                            >
                              ‹
                            </button>
                            {(() => {
                              const show = (p) => p >= 1 && p <= totalPages;
                              const pages = [];
                              if (totalPages <= 7) {
                                for (let p = 1; p <= totalPages; p++) pages.push(p);
                              } else {
                                pages.push(1);
                                const from = Math.max(2, page - 1);
                                const to = Math.min(totalPages - 1, page + 1);
                                if (from > 2) pages.push("…");
                                for (let p = from; p <= to; p++) pages.push(p);
                                if (to < totalPages - 1) pages.push("…");
                                if (totalPages > 1) pages.push(totalPages);
                              }
                              return pages.map((p, i) =>
                                p === "…" ? (
                                  <span key={`ellipsis-${i}`} className="admin-payments-pagination-ellipsis">…</span>
                                ) : (
                                  <button
                                    key={p}
                                    type="button"
                                    className={`admin-payments-pagination-btn admin-payments-pagination-num ${page === p ? "is-current" : ""}`}
                                    onClick={() => setAdminPaymentsPage(p)}
                                    aria-label={`Sida ${p}`}
                                    aria-current={page === p ? "page" : undefined}
                                  >
                                    {p}
                                  </button>
                                )
                              );
                            })()}
                            <button
                              type="button"
                              className="admin-payments-pagination-btn"
                              disabled={page >= totalPages}
                              onClick={() => setAdminPaymentsPage((p) => Math.min(totalPages, p + 1))}
                              aria-label="Nästa sida"
                            >
                              ›
                            </button>
                            <button
                              type="button"
                              className="admin-payments-pagination-btn"
                              disabled={page >= totalPages}
                              onClick={() => setAdminPaymentsPage(totalPages)}
                              aria-label="Sista sidan"
                            >
                              »
                            </button>
                          </div>
                          <span className="admin-payments-pagination-info admin-payments-pagination-suffix">
                            Sida {page} av {totalPages}
                          </span>
                        </nav>
                      )}
                    </>
                  );
                })()}
              </>
            ) : null}
                </>
                ) : null}
                {ekonomiSubTab === "payouts" ? (
                <>
            <section className="admin-partial-payout-warning">
            <h3 className="admin-subsection-title">Delutbetalning event</h3>
            <p className="admin-partial-payout-warning-text">
              En delutbetalning spärrar inte återbetalning. Biljetterna kan fortfarande återbetalas efteråt, och det utbetalda beloppet tas inte tillbaka. Arrangören kan alltså ha fått upp till 70 % samtidigt som kunderna får pengarna tillbaka.
            </p>
            <p className="muted" style={{ marginBottom: "1rem" }}>
              Registrera delutbetalning endast för pågående event med kvarvarande intäkter. Avslutade event utbetalas i sin helhet
              via vanlig utbetalningsbegäran. Delutbetalningar är avgiftsfria. Varje event kan endast delutbetalas en gång och högst med 70% av eventets totala intäkter.
            </p>
            {adminPartialCandidatesLoading ? (
              <p className="muted">Laddar event...</p>
            ) : (
              <form className="admin-form admin-partial-payout-form" onSubmit={handleAdminPartialPayout}>
                <label className="field">
                  <span className="field-label">Event</span>
                  <select
                    value={adminPartialForm.eventId}
                    onChange={(e) => setAdminPartialForm((prev) => ({ ...prev, eventId: e.target.value }))}
                    required
                  >
                    <option value="">Välj event</option>
                    {adminPartialCandidates.map((row) => (
                      <option key={row.eventId} value={String(row.eventId)}>
                        {row.eventName} ({row.organization || row.profileId || "–"}) – max{" "}
                        {(row.maxPartialGross ?? 0).toLocaleString("sv-SE", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2
                        })}{" "}
                        SEK ({row.partialPayoutMaxPercent ?? 70}%)
                        {row.partialPayoutCount > 0 ? `, ${row.partialPayoutCount} delutb.` : ""}
                        {" – pågående"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Belopp (brutto, SEK)</span>
                  <input
                    type="number"
                    min="0.01"
                    max={adminPartialMaxGross != null ? adminPartialMaxGross : undefined}
                    step="0.01"
                    value={adminPartialForm.amount}
                    onChange={(e) => setAdminPartialForm((prev) => ({ ...prev, amount: e.target.value }))}
                    placeholder={
                      adminPartialMaxGross != null
                        ? `Max ${adminPartialMaxGross.toLocaleString("sv-SE", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2
                          })}`
                        : "T.ex. 2500"
                    }
                    required
                  />
                  {adminPartialMaxGross != null ? (
                    <span className="muted" style={{ fontSize: "0.85rem" }}>
                      Högst{" "}
                      {adminPartialMaxGross.toLocaleString("sv-SE", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                      })}{" "}
                      SEK ({adminPartialSelectedCandidate?.partialPayoutMaxPercent ?? 70}% av{" "}
                      {(adminPartialSelectedCandidate?.totalRevenue ?? 0).toLocaleString("sv-SE", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2
                      })}{" "}
                      SEK i intäkter)
                    </span>
                  ) : null}
                </label>
                <div className="admin-actions">
                  <button type="submit" className="button" disabled={adminPartialSubmitting || adminPartialCandidates.length === 0}>
                    {adminPartialSubmitting ? "Registrerar..." : "Registrera delutbetalning"}
                  </button>
                </div>
                {adminPartialMessage ? (
                  <p
                    className={
                      adminPartialMessage.startsWith("Delutbetalning registrerad")
                        ? "admin-verification-sent"
                        : "admin-error"
                    }
                    style={{ marginTop: "0.75rem" }}
                  >
                    {adminPartialMessage}
                  </p>
                ) : null}
              </form>
            )}
            </section>
            <h3 className="admin-subsection-title admin-subsection-title-spaced">Förfrågan eventutbetalning</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              SIE 1 bokför inbetalningen. Skulden på 2890 är beloppet efter utbetalningsavgift, och avgiften inklusive moms ligger på 3041. SIE 2 kvittar bara det belopp som betalas ut till arrangören.
            </p>
            {adminSieMessage ? <p className="admin-error">{adminSieMessage}</p> : null}
            {adminPayoutRequestsLoading ? (
              <p className="muted">Laddar...</p>
            ) : adminPayoutRequests.length > 0 ? (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
                  <label className="field" style={{ marginBottom: 0 }}>
                    <span className="field-label" style={{ marginRight: "0.5rem" }}>Visa:</span>
                    <select
                      value={adminPayoutRequestsPageSize}
                      onChange={(e) => {
                        setAdminPayoutRequestsPageSize(Number(e.target.value));
                        setAdminPayoutRequestsPage(1);
                      }}
                      className="admin-payments-filter-select"
                      style={{ width: "auto", maxWidth: "none" }}
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                    </select>
                  </label>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Profil ID</th>
                        <th>Organisation</th>
                        <th>BG-nummer</th>
                        <th>Status</th>
                        <th>Event</th>
                        <th>Eventdatum</th>
                        <th>Belopp</th>
                        <th>Utbetalning</th>
                        <th>Datum</th>
                        <th>Anonymisera</th>
                        <th>Åtgärd</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const total = adminPayoutRequests.length;
                        const totalPages = Math.max(1, Math.ceil(total / adminPayoutRequestsPageSize));
                        const page = Math.min(Math.max(1, adminPayoutRequestsPage), totalPages);
                        const start = (page - 1) * adminPayoutRequestsPageSize;
                        const pagedRows = adminPayoutRequests.slice(start, start + adminPayoutRequestsPageSize);
                        return pagedRows.map((r, idx) => (
                          <tr key={r.id != null ? r.id : `${r.profileId}-${r.requestedAt}-${idx}`}>
                            <td>{r.profileId || "–"}</td>
                            <td>{r.organization || "–"}</td>
                            <td>{r.bgNumber || "–"}</td>
                            <td>
                              {r.status === "betald" ? (
                                <>
                                  <span className="payout-status-badge-utbetald">Utbetald</span>
                                  {r.isFinalPayout ? (
                                    <span className="muted" style={{ display: "block", fontSize: "0.8rem" }}>
                                      Slututbetalning
                                    </span>
                                  ) : null}
                                </>
                              ) : r.status === "pågår" ? (
                                <>
                                  <span className="payout-status-badge">Begäran pågår</span>
                                  {r.hasPartialPayout ? (
                                    <span
                                      className="payout-status-badge payout-status-badge-partial"
                                      style={{ display: "block", marginTop: "0.25rem" }}
                                    >
                                      Delutbetald
                                    </span>
                                  ) : null}
                                </>
                              ) : r.status === "delutbetald" || r.kind === "partial_only" ? (
                                <span className="payout-status-badge payout-status-badge-partial">Delutbetald</span>
                              ) : (
                                r.status || "–"
                              )}
                            </td>
                            <td>{r.eventNames || "–"}</td>
                            <td>{r.eventDates || "–"}</td>
                            <td>
                              {(r.amount ?? 0).toLocaleString("sv-SE", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}{" "}
                              SEK
                              {r.kind === "request" && r.hasPartialPayout ? (
                                <span className="muted" style={{ display: "block", fontSize: "0.8rem" }}>
                                  Delutbetalt:{" "}
                                  {(r.partialGrossTotal ?? 0).toLocaleString("sv-SE", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })}{" "}
                                  SEK
                                </span>
                              ) : null}
                            </td>
                            <td>
                              {(r.netAmount != null ? r.netAmount : r.amount ?? 0).toLocaleString("sv-SE", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}{" "}
                              SEK
                              {r.kind === "request" && r.hasPartialPayout ? (
                                <span className="muted" style={{ display: "block", fontSize: "0.8rem" }}>
                                  Delutbetalt:{" "}
                                  {(r.partialNetTotal ?? 0).toLocaleString("sv-SE", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })}{" "}
                                  SEK
                                </span>
                              ) : null}
                            </td>
                            <td>
                              {r.requestedAt
                                ? new Date(r.requestedAt).toLocaleString("sv-SE", {
                                    dateStyle: "short",
                                    timeStyle: "short"
                                  })
                                : "–"}
                            </td>
                            <td>
                              {r.status === "betald" ? (
                                <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: "0.25rem" }}>
                                  {r.isAnonymized ? (
                                    <span className="muted" style={{ fontSize: "0.85rem" }}>Anonymiserad</span>
                                  ) : (
                                    <>
                                      <button
                                        type="button"
                                        className="button button-small button-outline"
                                        disabled={!r.canAnonymize || adminPayoutAnonymizeInProgressId === r.id}
                                        onClick={() => setAdminAnonymizeConfirmRequestId(r.id)}
                                      >
                                        {adminPayoutAnonymizeInProgressId === r.id ? "Anonymiserar..." : "Anonymisera"}
                                      </button>
                                      {!r.canAnonymize && r.anonymizeAvailableFrom ? (
                                        <span className="muted" style={{ fontSize: "0.75rem" }}>
                                          Tillgänglig från{" "}
                                          {new Date(r.anonymizeAvailableFrom + "T12:00:00").toLocaleDateString("sv-SE", {
                                            day: "numeric",
                                            month: "short",
                                            year: "numeric"
                                          })}
                                        </span>
                                      ) : null}
                                    </>
                                  )}
                                </div>
                              ) : (
                                <span className="muted" style={{ fontSize: "0.8rem" }}>
                                  –
                                </span>
                              )}
                            </td>
                            <td>
                              {r.kind === "partial_only" && r.disbursementId != null ? (
                                <button
                                  type="button"
                                  className="button button-outline"
                                  onClick={async () => {
                                    if (!token) return;
                                    try {
                                      await downloadPayoutReceipt("partial", r.disbursementId, "delutbetalningskvitto");
                                    } catch (err) {
                                      setPayoutMessage(err.message || "Kunde inte ladda ner kvitto.");
                                    }
                                  }}
                                >
                                  Kvitto (PDF)
                                </button>
                              ) : r.status === "pågår" && r.id != null ? (
                                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                                  <button
                                    type="button"
                                    className="button"
                                    onClick={() => handleMarkPayoutPaid(r.id)}
                                  >
                                    Utbetala
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-outline"
                                    onClick={() => handleCancelPayoutRequest(r.id)}
                                  >
                                    Avbryt
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-outline"
                                    onClick={() => openAdminSieExport(r.id, 1)}
                                  >
                                    SIE 1
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-outline"
                                    onClick={() => openAdminSieExport(r.id, 2)}
                                  >
                                    SIE 2
                                  </button>
                                </div>
                              ) : r.status === "betald" && r.id != null ? (
                                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                                  <button
                                    type="button"
                                    className="button button-outline"
                                    onClick={async () => {
                                      if (!token) return;
                                      try {
                                        const response = await fetch(
                                          `${API_BASE}/admin/payout-requests/${r.id}/receipt.pdf`,
                                          { headers: { Authorization: `Bearer ${token}` } }
                                        );
                                        if (!response.ok) throw new Error("Kunde inte hämta kvitto");
                                        const blob = await response.blob();
                                        const url = window.URL.createObjectURL(blob);
                                        const link = document.createElement("a");
                                        link.href = url;
                                        link.download = `utbetalningskvitto-${r.id}.pdf`;
                                        document.body.appendChild(link);
                                        link.click();
                                        link.remove();
                                        window.URL.revokeObjectURL(url);
                                      } catch (err) {
                                        setPayoutMessage(err.message || "Kunde inte ladda ner kvitto.");
                                      }
                                    }}
                                  >
                                    Kvitto (PDF)
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-outline"
                                    onClick={() => openAdminSieExport(r.id, 1)}
                                  >
                                    SIE 1
                                  </button>
                                  <button
                                    type="button"
                                    className="button button-outline"
                                    onClick={() => openAdminSieExport(r.id, 2)}
                                  >
                                    SIE 2
                                  </button>
                                </div>
                              ) : (
                                "–"
                              )}
                            </td>
                          </tr>
                        ));
                      })()}
                    </tbody>
                  </table>
                </div>
                {(() => {
                  const total = adminPayoutRequests.length;
                  const totalPages = Math.max(1, Math.ceil(total / adminPayoutRequestsPageSize));
                  const page = Math.min(Math.max(1, adminPayoutRequestsPage), totalPages);
                  const start = (page - 1) * adminPayoutRequestsPageSize;
                  const getPayoutPageNumbers = () => {
                    if (totalPages <= 7) {
                      return Array.from({ length: totalPages }, (_, i) => i + 1);
                    }
                    const pages = [1];
                    const from = Math.max(2, page - 1);
                    const to = Math.min(totalPages - 1, page + 1);
                    if (from > 2) pages.push("…");
                    for (let p = from; p <= to; p++) pages.push(p);
                    if (to < totalPages - 1) pages.push("…");
                    if (totalPages > 1) pages.push(totalPages);
                    return pages;
                  };
                  return (
                    <nav className="admin-payments-pagination" aria-label="Sidnavigering utbetalningsbegäran">
                      <span className="admin-payments-pagination-info">
                        Visar {start + 1}–{Math.min(start + adminPayoutRequestsPageSize, total)} av {total}
                      </span>
                      <div className="admin-payments-pagination-controls">
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page <= 1}
                          onClick={() => setAdminPayoutRequestsPage(1)}
                          aria-label="Första sidan"
                        >
                          «
                        </button>
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page <= 1}
                          onClick={() => setAdminPayoutRequestsPage((p) => Math.max(1, p - 1))}
                          aria-label="Föregående sida"
                        >
                          ‹
                        </button>
                        {getPayoutPageNumbers().map((p, i) =>
                          p === "…" ? (
                            <span key={`ellipsis-${i}`} className="admin-payments-pagination-ellipsis">…</span>
                          ) : (
                            <button
                              key={p}
                              type="button"
                              className={`admin-payments-pagination-btn admin-payments-pagination-num ${page === p ? "is-current" : ""}`}
                              onClick={() => setAdminPayoutRequestsPage(p)}
                              aria-label={`Sida ${p}`}
                              aria-current={page === p ? "page" : undefined}
                            >
                              {p}
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page >= totalPages}
                          onClick={() => setAdminPayoutRequestsPage((p) => Math.min(totalPages, p + 1))}
                          aria-label="Nästa sida"
                        >
                          ›
                        </button>
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page >= totalPages}
                          onClick={() => setAdminPayoutRequestsPage(totalPages)}
                          aria-label="Sista sidan"
                        >
                          »
                        </button>
                      </div>
                      <span className="admin-payments-pagination-info admin-payments-pagination-suffix">
                        Sida {page} av {totalPages}
                      </span>
                    </nav>
                  );
                })()}
              </>
            ) : (
              <p className="muted">Inga utbetalningsbegäran.</p>
            )}
                </>
                ) : null}
                {ekonomiSubTab === "subscriptions" ? (
                <>
            <h3 className="admin-subsection-title">Abonnemangsinbetalningar</h3>
            <form className="admin-premium-price-form" onSubmit={handleSavePremiumPrice}>
              <label className="field">
                <span className="field-label">Pris för Premium (kr/år)</span>
                <input
                  type="number"
                  min="0"
                  step="1"
                  inputMode="decimal"
                  value={premiumPriceInput}
                  onChange={(e) => {
                    setPremiumPriceInput(e.target.value);
                    setPremiumPriceMessage("");
                  }}
                  required
                />
              </label>
              <button type="submit" className="button" disabled={premiumPriceSaving}>
                {premiumPriceSaving ? "Sparar…" : "Spara"}
              </button>
              {premiumPriceMessage ? (
                <p className={premiumPriceMessage.includes("sparades") ? "admin-info-text" : "admin-error admin-error-inline"}>
                  {premiumPriceMessage}
                </p>
              ) : (
                <p className="muted">Gäller nya aktiveringar. 0 kr aktiverar Premium utan betalning.</p>
              )}
            </form>
            {adminSubscriptionPaymentsLoading ? (
              <p className="muted">Laddar...</p>
            ) : adminSubscriptionPayments.length > 0 ? (
              <>
                <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
                  <label className="field" style={{ marginBottom: 0 }}>
                    <span className="field-label" style={{ marginRight: "0.5rem" }}>Visa:</span>
                    <select
                      value={adminSubscriptionPaymentsPageSize}
                      onChange={(e) => {
                        setAdminSubscriptionPaymentsPageSize(Number(e.target.value));
                        setAdminSubscriptionPaymentsPage(1);
                      }}
                      className="admin-payments-filter-select"
                      style={{ width: "auto", maxWidth: "none" }}
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                    </select>
                  </label>
                </div>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Profil ID</th>
                        <th>Organisation</th>
                        <th>Köpare</th>
                        <th>Produkt</th>
                        <th>Belopp</th>
                        <th>Datum</th>
                        <th>Åtgärd</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(() => {
                        const total = adminSubscriptionPayments.length;
                        const totalPages = Math.max(1, Math.ceil(total / adminSubscriptionPaymentsPageSize));
                        const page = Math.min(Math.max(1, adminSubscriptionPaymentsPage), totalPages);
                        const start = (page - 1) * adminSubscriptionPaymentsPageSize;
                        const pagedRows = adminSubscriptionPayments.slice(start, start + adminSubscriptionPaymentsPageSize);
                        return pagedRows.map((r, idx) => (
                          <tr key={r.paymentId || `${r.profileId}-${r.paidAt}-${idx}`}>
                            <td>{r.profileId || "–"}</td>
                            <td>{r.organization || "–"}</td>
                            <td>{r.buyerName || "–"}</td>
                            <td>{r.productDescription || "–"}</td>
                            <td>
                              {(r.amount ?? 0).toLocaleString("sv-SE", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}{" "}
                              SEK
                            </td>
                            <td>
                              {r.paidAt
                                ? new Date(r.paidAt).toLocaleString("sv-SE", {
                                    dateStyle: "short",
                                    timeStyle: "short"
                                  })
                                : "–"}
                            </td>
                            <td>
                              {r.paymentId ? (
                                <button
                                  type="button"
                                  className="button button-outline"
                                  onClick={async () => {
                                    if (!token) return;
                                    try {
                                      const response = await fetch(
                                        `${API_BASE}/admin/subscription-payments/${encodeURIComponent(r.paymentId)}/receipt.pdf`,
                                        { headers: { Authorization: `Bearer ${token}` } }
                                      );
                                      if (!response.ok) throw new Error("Kunde inte hämta kvitto");
                                      const blob = await response.blob();
                                      const url = window.URL.createObjectURL(blob);
                                      const link = document.createElement("a");
                                      link.href = url;
                                      const prefix = r.purchaseType === "bas" ? "kvitto-bas" : "kvitto-premium";
                                      link.download = `${prefix}-${r.paymentId}.pdf`;
                                      document.body.appendChild(link);
                                      link.click();
                                      link.remove();
                                      window.URL.revokeObjectURL(url);
                                    } catch (err) {
                                      setPayoutMessage(err.message || "Kunde inte ladda ner kvitto.");
                                    }
                                  }}
                                >
                                  Kvitto (PDF)
                                </button>
                              ) : (
                                "–"
                              )}
                            </td>
                          </tr>
                        ));
                      })()}
                    </tbody>
                  </table>
                </div>
                {(() => {
                  const total = adminSubscriptionPayments.length;
                  const totalPages = Math.max(1, Math.ceil(total / adminSubscriptionPaymentsPageSize));
                  const page = Math.min(Math.max(1, adminSubscriptionPaymentsPage), totalPages);
                  const start = (page - 1) * adminSubscriptionPaymentsPageSize;
                  const getSubscriptionPageNumbers = () => {
                    if (totalPages <= 7) {
                      return Array.from({ length: totalPages }, (_, i) => i + 1);
                    }
                    const pages = [1];
                    const from = Math.max(2, page - 1);
                    const to = Math.min(totalPages - 1, page + 1);
                    if (from > 2) pages.push("…");
                    for (let p = from; p <= to; p++) pages.push(p);
                    if (to < totalPages - 1) pages.push("…");
                    if (totalPages > 1) pages.push(totalPages);
                    return pages;
                  };
                  return (
                    <nav className="admin-payments-pagination" aria-label="Sidnavigering abonnemangsinbetalningar">
                      <span className="admin-payments-pagination-info">
                        Visar {start + 1}–{Math.min(start + adminSubscriptionPaymentsPageSize, total)} av {total}
                      </span>
                      <div className="admin-payments-pagination-controls">
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page <= 1}
                          onClick={() => setAdminSubscriptionPaymentsPage(1)}
                          aria-label="Första sidan"
                        >
                          «
                        </button>
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page <= 1}
                          onClick={() => setAdminSubscriptionPaymentsPage((p) => Math.max(1, p - 1))}
                          aria-label="Föregående sida"
                        >
                          ‹
                        </button>
                        {getSubscriptionPageNumbers().map((p, i) =>
                          p === "…" ? (
                            <span key={`sub-ellipsis-${i}`} className="admin-payments-pagination-ellipsis">…</span>
                          ) : (
                            <button
                              key={p}
                              type="button"
                              className={`admin-payments-pagination-btn admin-payments-pagination-num ${page === p ? "is-current" : ""}`}
                              onClick={() => setAdminSubscriptionPaymentsPage(p)}
                              aria-label={`Sida ${p}`}
                              aria-current={page === p ? "page" : undefined}
                            >
                              {p}
                            </button>
                          )
                        )}
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page >= totalPages}
                          onClick={() => setAdminSubscriptionPaymentsPage((p) => Math.min(totalPages, p + 1))}
                          aria-label="Nästa sida"
                        >
                          ›
                        </button>
                        <button
                          type="button"
                          className="admin-payments-pagination-btn"
                          disabled={page >= totalPages}
                          onClick={() => setAdminSubscriptionPaymentsPage(totalPages)}
                          aria-label="Sista sidan"
                        >
                          »
                        </button>
                      </div>
                      <span className="admin-payments-pagination-info admin-payments-pagination-suffix">
                        Sida {page} av {totalPages}
                      </span>
                    </nav>
                  );
                })()}
              </>
            ) : (
              <p className="muted">Inga abonnemangsinbetalningar.</p>
            )}
                </>
                ) : null}
              </div>
            ) : null}

            {adminPanelTab === "status" ? (
              <div className="admin-panel admin-panel-status">
                <div className="admin-status-header">
                  <div>
                    <h2>Övervakning</h2>
                    <p className="muted" style={{ marginTop: "0.35rem", marginBottom: 0 }}>
                      Besökare, lagring, bilder, bokningar och drift för hela plattformen.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="button button-outline button-small"
                    disabled={systemStatusLoading || !token}
                    onClick={() => {
                      loadSystemStatus(token);
                      loadLoginActivity(token);
                    }}
                  >
                    {systemStatusLoading ? "Uppdaterar…" : "Uppdatera"}
                  </button>
                </div>
                <nav className="admin-main-tabs admin-ekonomi-subtabs" role="tablist" aria-label="Övervakning">
                  {[
                    { id: "visitors", label: "Besökare" },
                    { id: "customers", label: "Kunder" },
                    { id: "system", label: "System" }
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      className={`admin-main-tab ${statusSubTab === tab.id ? "is-active" : ""}`}
                      aria-selected={statusSubTab === tab.id}
                      onClick={() => setStatusSubTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
                {statusSubTab === "visitors" ? (
                <>
                {visitorStatsError ? <p className="admin-error">{visitorStatsError}</p> : null}
                <section className="admin-visitor-block">
                  <h3 className="admin-subsection-title">Huvudsidan kyrkevent.se</h3>
                  <p className="muted">
                    Unika besökare och sidvisningar på startsidan. Välj Idag eller 2 dagar för att se vilka timmar besökarna varit inne. Mätningen gäller från och med att den är igång.
                  </p>
                  <div className="event-analytics-chips" role="group" aria-label="Datum för huvudsidan">
                    {HOME_VISITOR_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`event-analytics-chip${homeVisitorPreset === preset.id ? " is-active" : ""}`}
                        onClick={() => {
                          const next = visitorRangeForDays(preset.days);
                          setHomeVisitorPreset(preset.id);
                          setHomeVisitorRange(next);
                          if (token) loadVisitorStats(token, { home: next });
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <form
                    className="admin-form admin-visitor-filters"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setHomeVisitorPreset("custom");
                      if (token) loadVisitorStats(token, { home: homeVisitorRange });
                    }}
                  >
                    <label className="field">
                      <span className="field-label">Från datum</span>
                      <input
                        type="date"
                        value={homeVisitorRange.from}
                        onChange={(event) => {
                          setHomeVisitorPreset("custom");
                          setHomeVisitorRange((prev) => ({ ...prev, from: event.target.value }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Till datum</span>
                      <input
                        type="date"
                        value={homeVisitorRange.to}
                        onChange={(event) => {
                          setHomeVisitorPreset("custom");
                          setHomeVisitorRange((prev) => ({ ...prev, to: event.target.value }));
                        }}
                      />
                    </label>
                    <button type="submit" className="button" disabled={visitorStatsLoading || !token}>
                      {visitorStatsLoading ? "Laddar..." : "Visa"}
                    </button>
                  </form>
                  {visitorStats?.home ? (
                    <>
                      <div className="admin-system-status-grid">
                        <div className="admin-system-stat-card">
                          <span className="admin-system-stat-label">Unika besökare</span>
                          <strong>{Number(visitorStats.home.uniqueVisitors || 0).toLocaleString("sv-SE")}</strong>
                        </div>
                        <div className="admin-system-stat-card">
                          <span className="admin-system-stat-label">Sidvisningar</span>
                          <strong>{Number(visitorStats.home.views || 0).toLocaleString("sv-SE")}</strong>
                        </div>
                      </div>
                      {homeVisitorChart.length ? (
                        <div className="event-analytics-chart-wrap admin-visitor-chart">
                          <ResponsiveContainer width="100%" height={260}>
                            <BarChart data={homeVisitorChart} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                              <XAxis
                                dataKey="name"
                                tick={{ fontSize: 11 }}
                                interval={homeVisitorGranularity === "hour" ? 2 : "preserveStartEnd"}
                              />
                              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={36} />
                              <Tooltip
                                formatter={(value, name) => [Number(value || 0).toLocaleString("sv-SE"), name]}
                                labelFormatter={(_label, payload) => {
                                  const raw = payload?.[0]?.payload?.label;
                                  return raw ? formatVisitorChartTooltip(raw, homeVisitorGranularity) : _label;
                                }}
                              />
                              <Bar dataKey="uniqueCount" fill="var(--accent)" radius={[4, 4, 0, 0]} name="Unika besökare" />
                              <Bar dataKey="count" fill="#94a3b8" radius={[4, 4, 0, 0]} name="Sidvisningar" />
                            </BarChart>
                          </ResponsiveContainer>
                          {homeVisitorGranularity === "hour" ? (
                            <p className="muted event-analytics-hint">Visar unika besökare och sidvisningar per timme.</p>
                          ) : null}
                        </div>
                      ) : (
                        <p className="muted">Inga besök på huvudsidan i valt intervall.</p>
                      )}
                      <div className="event-analytics-breakdown">
                        <div className="event-analytics-breakdown-col event-analytics-breakdown-col--wide">
                          <h3 className="admin-subsection-title">Var besökarna kommer ifrån</h3>
                          {homeLocationRows.length ? (
                            <>
                              <EventAnalyticsMap locations={homeLocationRows} />
                              <ul className="event-analytics-breakdown-list event-analytics-location-list">
                                {homeLocationRows.map((row) => (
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
                            <p className="muted">Ingen plats ännu för valt intervall. Plats sparas från nya besök.</p>
                          )}
                        </div>
                        <div className="event-analytics-breakdown-col">
                          <h3 className="admin-subsection-title">Enhet</h3>
                          {visitorStats.home.devices?.length ? (
                            <ul className="event-analytics-breakdown-list">
                              {visitorStats.home.devices.map((row) => (
                                <li key={row.type}>
                                  <span>{HOME_DEVICE_LABELS[row.type] || row.type}</span>
                                  <span>
                                    {row.count} ({row.percent}%)
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="muted">Ingen enhetsdata ännu.</p>
                          )}
                        </div>
                        <div className="event-analytics-breakdown-col">
                          <h3 className="admin-subsection-title">Trafikkälla</h3>
                          {visitorStats.home.referrers?.length ? (
                            <ul className="event-analytics-breakdown-list">
                              {visitorStats.home.referrers.map((row) => (
                                <li key={row.type}>
                                  <span>{HOME_REFERRER_LABELS[row.type] || row.type}</span>
                                  <span>
                                    {row.count} ({row.percent}%)
                                  </span>
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="muted">Ingen källdata ännu.</p>
                          )}
                        </div>
                      </div>
                    </>
                  ) : visitorStatsLoading ? (
                    <p className="muted">Laddar besöksstatistik…</p>
                  ) : null}
                </section>
                <section className="admin-visitor-block">
                  <h3 className="admin-subsection-title">Klick i bekräftelsemail</h3>
                  <p className="muted">
                    Antal klick på länken till kyrkevent.se längst ner i bekräftelsemailet. Klicket räknas och besökaren skickas vidare till sidan.
                  </p>
                  <div className="event-analytics-chips" role="group" aria-label="Datum för mailklick">
                    {HOME_VISITOR_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        className={`event-analytics-chip${footerClickPreset === preset.id ? " is-active" : ""}`}
                        onClick={() => {
                          const next = visitorRangeForDays(preset.days);
                          setFooterClickPreset(preset.id);
                          setFooterClickRange(next);
                          if (token) loadVisitorStats(token, { footer: next });
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <form
                    className="admin-form admin-visitor-filters"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setFooterClickPreset("custom");
                      if (token) loadVisitorStats(token, { footer: footerClickRange });
                    }}
                  >
                    <label className="field">
                      <span className="field-label">Från datum</span>
                      <input
                        type="date"
                        value={footerClickRange.from}
                        onChange={(event) => {
                          setFooterClickPreset("custom");
                          setFooterClickRange((prev) => ({ ...prev, from: event.target.value }));
                        }}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Till datum</span>
                      <input
                        type="date"
                        value={footerClickRange.to}
                        onChange={(event) => {
                          setFooterClickPreset("custom");
                          setFooterClickRange((prev) => ({ ...prev, to: event.target.value }));
                        }}
                      />
                    </label>
                    <button type="submit" className="button" disabled={visitorStatsLoading || !token}>
                      {visitorStatsLoading ? "Laddar..." : "Visa"}
                    </button>
                  </form>
                  {visitorStats?.emailFooter ? (
                    <>
                      <div className="admin-system-status-grid">
                        <div className="admin-system-stat-card">
                          <span className="admin-system-stat-label">Klick i perioden</span>
                          <strong>{Number(visitorStats.emailFooter.clicks || 0).toLocaleString("sv-SE")}</strong>
                        </div>
                        <div className="admin-system-stat-card">
                          <span className="admin-system-stat-label">Klick totalt</span>
                          <strong>{Number(visitorStats.emailFooter.totalClicks || 0).toLocaleString("sv-SE")}</strong>
                        </div>
                      </div>
                      {footerClickChart.some((point) => point.count > 0) ? (
                        <div className="event-analytics-chart-wrap admin-visitor-chart">
                          <ResponsiveContainer width="100%" height={220}>
                            <BarChart data={footerClickChart} margin={{ top: 8, right: 8, left: 0, bottom: 8 }}>
                              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                              <XAxis dataKey="name" tick={{ fontSize: 11 }} interval="preserveStartEnd" />
                              <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={36} />
                              <Tooltip
                                formatter={(value) => [Number(value || 0).toLocaleString("sv-SE"), "Klick"]}
                              />
                              <Bar dataKey="count" fill="var(--accent)" radius={[4, 4, 0, 0]} name="Klick" />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      ) : (
                        <p className="muted">Inga klick i valt intervall.</p>
                      )}
                    </>
                  ) : visitorStatsLoading ? (
                    <p className="muted">Laddar klick…</p>
                  ) : null}
                </section>
                </>
                ) : null}
                {statusSubTab === "customers" ? (
                <>
                <section className="admin-visitor-block">
                  <h3 className="admin-subsection-title">Aktiva event</h3>
                  <p className="muted">
                    Unika besökare per event som inte är avslutat. Filtrera på organisation, event och datum.
                  </p>
                  <form
                    className="admin-form admin-visitor-filters"
                    onSubmit={(event) => {
                      event.preventDefault();
                      setEventVisitorPage(1);
                      if (token) loadVisitorStats(token, { events: eventVisitorRange });
                    }}
                  >
                    <label className="field">
                      <span className="field-label">Organisation</span>
                      <select
                        value={eventVisitorOrg}
                        onChange={(event) => {
                          setEventVisitorOrg(event.target.value);
                          setEventVisitorEvent("");
                          setEventVisitorPage(1);
                        }}
                      >
                        <option value="">Alla</option>
                        {visitorEventOrgs.map((name) => (
                          <option key={name} value={name}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Event</span>
                      <select
                        value={eventVisitorEvent}
                        onChange={(event) => {
                          setEventVisitorEvent(event.target.value);
                          setEventVisitorPage(1);
                        }}
                      >
                        <option value="">Alla</option>
                        {visitorEventOptions.map((row) => (
                          <option key={row.id} value={String(row.id)}>
                            {row.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field">
                      <span className="field-label">Från datum</span>
                      <input
                        type="date"
                        value={eventVisitorRange.from}
                        onChange={(event) =>
                          setEventVisitorRange((prev) => ({ ...prev, from: event.target.value }))
                        }
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Till datum</span>
                      <input
                        type="date"
                        value={eventVisitorRange.to}
                        onChange={(event) =>
                          setEventVisitorRange((prev) => ({ ...prev, to: event.target.value }))
                        }
                      />
                    </label>
                    <button type="submit" className="button" disabled={visitorStatsLoading || !token}>
                      {visitorStatsLoading ? "Laddar..." : "Visa"}
                    </button>
                  </form>
                  {visitorEventRows.length ? (
                    <>
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>Event</th>
                              <th>Organisation</th>
                              <th>Unika besökare</th>
                              <th>Sidvisningar</th>
                            </tr>
                          </thead>
                          <tbody>
                            {visitorEventPageRows.map((row) => (
                              <tr key={row.id}>
                                <td>{row.name}</td>
                                <td>{row.organization || "–"}</td>
                                <td>{Number(row.uniqueVisitors || 0).toLocaleString("sv-SE")}</td>
                                <td>{Number(row.views || 0).toLocaleString("sv-SE")}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {visitorEventRows.length > VISITOR_EVENT_PAGE_SIZE ? (
                        <div className="admin-visitor-pager">
                          <button
                            type="button"
                            className="button button-outline button-small"
                            disabled={visitorEventPageSafe <= 1}
                            onClick={() => setEventVisitorPage((page) => Math.max(1, page - 1))}
                          >
                            Föregående
                          </button>
                          <span>
                            Sida {visitorEventPageSafe} av {visitorEventPageCount}
                          </span>
                          <button
                            type="button"
                            className="button button-outline button-small"
                            disabled={visitorEventPageSafe >= visitorEventPageCount}
                            onClick={() =>
                              setEventVisitorPage((page) => Math.min(visitorEventPageCount, page + 1))
                            }
                          >
                            Nästa
                          </button>
                        </div>
                      ) : null}
                    </>
                  ) : visitorStats ? (
                    <p className="muted">Inga aktiva event för filtret.</p>
                  ) : null}
                </section>
                </>
                ) : null}
                {statusSubTab === "system" ? (
                <>
                {systemStatusLoading && !systemStatus ? (
                  <p className="muted">Laddar systemstatus…</p>
                ) : systemStatus ? (
                  <>
                    <p className="muted admin-status-meta">
                      Senast uppdaterad: {formatStatusTimestamp(systemStatus.generatedAt)}
                    </p>
                    {(() => {
                      const sent = Number(systemStatus.emails?.sentThisMonth) || 0;
                      const limit = Number(systemStatus.emails?.monthlyLimit) || 3000;
                      const remaining = Math.max(0, limit - sent);
                      const over = Math.max(0, sent - limit);
                      const slices = [
                        { key: "sent", name: "Skickade", count: Math.min(sent, limit), color: "#0f766e" },
                        { key: "left", name: "Kvar", count: remaining, color: "#cbd5e1" },
                        { key: "over", name: "Över kvoten", count: over, color: "#b45309" }
                      ].filter((row) => row.count > 0);
                      const monthLabel = systemStatus.emails?.monthLabel || "den här månaden";
                      return (
                        <section className="admin-email-quota">
                          <h3 className="admin-subsection-title">E-post den här månaden</h3>
                          <p className="muted">
                            {systemStatus.emails?.source === "resend"
                              ? `Hämtat från Resend för ${monthLabel}. Kvoten är ${limit.toLocaleString("sv-SE")} mail per månad.`
                              : `Resend-kvoten är ${limit.toLocaleString("sv-SE")} mail per månad. Diagrammet visar mail som systemet skickat under ${monthLabel}.`}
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
                                  startAngle={90}
                                  endAngle={-270}
                                  stroke="#ffffff"
                                  strokeWidth={3}
                                  paddingAngle={slices.length > 1 ? 2 : 0}
                                >
                                  {slices.map((row) => (
                                    <Cell key={row.key} fill={row.color} />
                                  ))}
                                </Pie>
                              </PieChart>
                              <div className="ticket-donut-center">
                                <strong>{sent.toLocaleString("sv-SE")}</strong>
                                <span>av {limit.toLocaleString("sv-SE")}</span>
                              </div>
                            </div>
                            <ul className="ticket-donut-legend">
                              <li className="ticket-donut-legend-item">
                                <span className="ticket-donut-legend-swatch" style={{ background: "#0f766e" }} />
                                <span className="ticket-donut-legend-label">Skickade</span>
                                <span className="ticket-donut-legend-count">{sent.toLocaleString("sv-SE")}</span>
                              </li>
                              <li className="ticket-donut-legend-item">
                                <span className="ticket-donut-legend-swatch" style={{ background: "#cbd5e1" }} />
                                <span className="ticket-donut-legend-label">Kvar</span>
                                <span className="ticket-donut-legend-count">{remaining.toLocaleString("sv-SE")}</span>
                              </li>
                              {over > 0 ? (
                                <li className="ticket-donut-legend-item">
                                  <span className="ticket-donut-legend-swatch" style={{ background: "#b45309" }} />
                                  <span className="ticket-donut-legend-label">Över kvoten</span>
                                  <span className="ticket-donut-legend-count">{over.toLocaleString("sv-SE")}</span>
                                </li>
                              ) : null}
                            </ul>
                          </div>
                        </section>
                      );
                    })()}
                    <section className="admin-status-backups">
                      <h3 className="admin-subsection-title">Backup</h3>
                      <p className="muted">
                        Filer i Cloudflare R2, bucket {systemStatus.backups?.bucket || "kyrkevent"}.
                      </p>
                      {!systemStatus.backups?.configured ? (
                        <p className="muted">
                          Backupstatus är inte kopplad. Sätt CLOUDFLARE_API_TOKEN i backendens miljö. Token
                          behöver läsrättighet till R2.
                        </p>
                      ) : (
                        <>
                          <AdminBackupPanel title="Databas" status={systemStatus.backups?.database} />
                          <AdminBackupPanel title="Uppladdningar" status={systemStatus.backups?.uploads} />
                        </>
                      )}
                    </section>
                    <div className="admin-system-disk admin-status-disk-block">
                      <div className="admin-system-disk-header">
                        <span className="admin-system-stat-label">Lagring (total volym)</span>
                        <span
                          className={`admin-system-pill admin-system-pill--${
                            systemStatus.disk?.level === "critical"
                              ? "bad"
                              : systemStatus.disk?.level === "warning"
                                ? "warn"
                                : "ok"
                          }`}
                        >
                          {systemStatus.disk?.usedPercent ?? 0}% använt
                        </span>
                      </div>
                      <div
                        className={`admin-system-disk-bar admin-system-disk-bar--${
                          systemStatus.disk?.level || "ok"
                        }`}
                        role="progressbar"
                        aria-valuenow={systemStatus.disk?.usedPercent ?? 0}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <span style={{ width: `${systemStatus.disk?.usedPercent ?? 0}%` }} />
                      </div>
                      <p className="muted admin-system-disk-detail">
                        {formatStorageBytes(systemStatus.disk?.usedBytes)} av{" "}
                        {formatStorageBytes(systemStatus.disk?.totalBytes)} (
                        {formatStorageBytes(systemStatus.disk?.freeBytes)} kvar)
                        {systemStatus.volume?.available
                          ? " · Railway-volym"
                          : " · uppskattning"}
                      </p>
                      {systemStatus.disk?.level === "warning" ? (
                        <p className="admin-system-alert admin-system-alert--warn">
                          Lagringen börjar bli full. Ta bort gamla bilder eller utöka volymen i Railway.
                        </p>
                      ) : null}
                      {systemStatus.disk?.level === "critical" ? (
                        <p className="admin-system-alert admin-system-alert--bad">
                          Lagringen är nästan full. Nya uppladdningar kan misslyckas snart.
                        </p>
                      ) : null}
                    </div>

                    <h3 className="admin-subsection-title">Bilder & filer</h3>
                    <div className="admin-system-status-grid">
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Filer på disk</span>
                        <strong>{systemStatus.uploads?.directoryFiles ?? "—"}</strong>
                        <span className="muted">
                          {formatStorageBytes(systemStatus.uploads?.directoryBytes)} totalt
                        </span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Snittstorlek / fil</span>
                        <strong>{formatStorageBytes(systemStatus.uploads?.avgFileBytes)}</strong>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Galleribilder</span>
                        <strong>{systemStatus.images?.gallery ?? "—"}</strong>
                        <span className="muted">
                          Max {systemStatus.images?.maxGalleryPerEvent ?? MAX_GALLERY_IMAGES_PER_EVENT} / event
                        </span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Personer + partner + hero</span>
                        <strong>
                          {(systemStatus.images?.speakers ?? 0) +
                            (systemStatus.images?.partners ?? 0) +
                            (systemStatus.images?.hero ?? 0)}
                        </strong>
                        <span className="muted">
                          {systemStatus.images?.speakers ?? 0} personer · {systemStatus.images?.partners ?? 0}{" "}
                          partner · {systemStatus.images?.hero ?? 0} eventbilder
                        </span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Bildrader i databas</span>
                        <strong>{systemStatus.images?.rowsInDatabase ?? "—"}</strong>
                        <span className="muted">Referenser till uppladdade bilder</span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Komprimering</span>
                        <span className="admin-system-pill admin-system-pill--ok">Aktiv vid upload</span>
                      </div>
                    </div>

                    <h3 className="admin-subsection-title">Plattform</h3>
                    <div className="admin-system-status-grid">
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Event totalt</span>
                        <strong>{systemStatus.counts?.events ?? "—"}</strong>
                        <span className="muted">
                          {systemStatus.counts?.events_active ?? "—"} pågående / framtida
                        </span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Organisationer</span>
                        <strong>{systemStatus.counts?.organizations ?? "—"}</strong>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Admin-användare</span>
                        <strong>{systemStatus.counts?.admin_users ?? "—"}</strong>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Anmälningar</span>
                        <strong>{systemStatus.counts?.bookings ?? "—"}</strong>
                        <span className="muted">
                          {systemStatus.counts?.bookings_paid ?? 0} betalda ·{" "}
                          {systemStatus.counts?.bookings_pending ?? 0} väntande
                        </span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Sidvisningar</span>
                        <strong>
                          {systemStatus.counts?.total_page_views != null
                            ? systemStatus.counts.total_page_views.toLocaleString("sv-SE")
                            : "—"}
                        </strong>
                        <span className="muted">
                          {systemStatus.counts?.events_with_page_views ?? 0} event med visningar
                        </span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Programpunkter</span>
                        <strong>{systemStatus.counts?.program_items ?? "—"}</strong>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Rabattkoder</span>
                        <strong>{systemStatus.counts?.discount_codes ?? "—"}</strong>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Utbetalningsbegäran</span>
                        <strong>{systemStatus.counts?.payout_requests ?? "—"}</strong>
                      </div>
                    </div>

                    <h3 className="admin-subsection-title">Drift</h3>
                    <div className="admin-system-status-grid">
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Databas</span>
                        <span
                          className={`admin-system-pill ${
                            systemStatus.database?.ok ? "admin-system-pill--ok" : "admin-system-pill--bad"
                          }`}
                        >
                          {systemStatus.database?.ok ? "OK" : "Fel"}
                        </span>
                        {systemStatus.database?.latencyMs != null ? (
                          <span className="muted">{systemStatus.database.latencyMs} ms svarstid</span>
                        ) : null}
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Server upptid</span>
                        <strong>{formatUptime(systemStatus.runtime?.uptimeSeconds)}</strong>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Miljö</span>
                        <strong>{systemStatus.runtime?.environment ?? "—"}</strong>
                        <span className="muted">{systemStatus.runtime?.nodeVersion ?? ""}</span>
                      </div>
                      <div className="admin-system-stat-card">
                        <span className="admin-system-stat-label">Uppladdningsmapp</span>
                        <span className="muted admin-status-path">{systemStatus.uploads?.uploadDir ?? "—"}</span>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="muted">Kunde inte hämta systemstatus.</p>
                )}
                </>
                ) : null}
                {statusSubTab === "customers" ? (
                <>
                <section className="admin-status-logins">
                  <h3 className="admin-subsection-title">Senaste inloggningar</h3>
                  <p className="muted">Användare sorterade efter när de senast loggade in.</p>
                  {loginActivityError ? <p className="admin-error">{loginActivityError}</p> : null}
                  {loginActivityLoading && loginActivity.length === 0 ? (
                    <p className="muted">Laddar inloggningar…</p>
                  ) : loginActivity.length === 0 ? (
                    <p className="muted">Inga användare.</p>
                  ) : (
                    <div className="table-wrap">
                      <table className="table admin-login-activity-table">
                        <thead>
                          <tr>
                            <th>Användarnamn</th>
                            <th>Organisation</th>
                            <th>Senast inloggad</th>
                          </tr>
                        </thead>
                        <tbody>
                          {loginActivity.map((row) => (
                            <tr key={row.username}>
                              <td>{row.username || "–"}</td>
                              <td>{row.organization || "–"}</td>
                              <td>
                                {row.lastLoginAt
                                  ? new Date(row.lastLoginAt).toLocaleString("sv-SE", {
                                      year: "numeric",
                                      month: "short",
                                      day: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit"
                                    })
                                  : "–"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
                </>
                ) : null}
                {statusSubTab === "system" ? (
                <>
                <section className="admin-status-testmail">
                  <h3 className="admin-subsection-title">Testmail</h3>
                  <p className="muted">
                    Välj en mailtyp och skicka ett prov med exempeldata. Inget köp, ingen bokning och ingen utbetalning görs.
                  </p>
                  <form className="admin-form" onSubmit={handleTestEmail}>
                    <fieldset className="admin-testmail-types">
                      <legend className="field-label">Typ av mail</legend>
                      {TEST_EMAIL_OPTIONS.map((option) => (
                        <label key={option.id} className="admin-testmail-type">
                          <input
                            type="radio"
                            name="testEmailType"
                            value={option.id}
                            checked={testEmailType === option.id}
                            onChange={() => setTestEmailType(option.id)}
                          />
                          <span>{option.label}</span>
                        </label>
                      ))}
                    </fieldset>
                    <label className="field">
                      <span className="field-label">E-post</span>
                      <input
                        name="testEmail"
                        type="email"
                        value={testEmail}
                        onChange={(event) => setTestEmail(event.target.value)}
                        placeholder="namn@example.com"
                        required
                      />
                    </label>
                    {testEmailNotice ? <p className="admin-info-text">{testEmailNotice}</p> : null}
                    {testEmailError ? <p className="admin-error">{testEmailError}</p> : null}
                    <div className="admin-actions">
                      <button className="button button-outline" type="submit" disabled={loading}>
                        {loading ? "Skickar…" : "Skicka testmail"}
                      </button>
                    </div>
                  </form>
                </section>
                </>
                ) : null}
              </div>
            ) : null}

            {adminPanelTab === "logging" ? (
              <div className="admin-panel admin-panel-logging">
                <EventActivityLog
                  apiBase={API_BASE}
                  token={token}
                  scope="platform"
                  organizations={adminOrganizations}
                  events={adminEventLinks}
                />
              </div>
            ) : null}

            {adminPanelTab === "settings" ? (
              <div className="admin-panel admin-panel-settings">
                <h2>Inställningar</h2>
                <h3 className="admin-subsection-title">Rabattkod för Premium</h3>
                <p className="muted">
                  Ange koden och hur många procent som dras av årspriset. 100 % ger 0 kr och aktiverar Premium utan betalning. En lägre procent används som det belopp som ska betalas.
                </p>
                <form className="admin-premium-price-form" onSubmit={handleAddPremiumDiscountCode}>
                  <label className="field">
                    <span className="field-label">Kod</span>
                    <input
                      type="text"
                      value={premiumDiscountCodeInput}
                      onChange={(event) => {
                        setPremiumDiscountCodeInput(event.target.value);
                        setPremiumDiscountMessage("");
                      }}
                      placeholder="T.ex. HOST100"
                      maxLength={32}
                      autoComplete="off"
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Rabatt (%)</span>
                    <input
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      value={premiumDiscountPercentInput}
                      onChange={(event) => {
                        setPremiumDiscountPercentInput(event.target.value);
                        setPremiumDiscountMessage("");
                      }}
                      required
                    />
                  </label>
                  <button type="submit" className="button" disabled={premiumDiscountSaving}>
                    {premiumDiscountSaving ? "Sparar…" : "Spara kod"}
                  </button>
                  {premiumDiscountMessage ? (
                    <p className={premiumDiscountMessage.includes("sparades") || premiumDiscountMessage.includes("togs bort") ? "admin-info-text" : "admin-error admin-error-inline"}>
                      {premiumDiscountMessage}
                    </p>
                  ) : null}
                </form>
                {premiumDiscountCodes.length > 0 ? (
                  <ul className="admin-premium-discount-list">
                    {premiumDiscountCodes.map((row) => {
                      const payable =
                        premiumPriceYear == null
                          ? null
                          : Math.max(0, Math.round((Number(premiumPriceYear) * (100 - row.percent)) ) / 100);
                      return (
                        <li key={row.code}>
                          <span>
                            <strong>{row.code}</strong>
                            {" · "}
                            {row.percent} %
                            {payable != null
                              ? ` · ${payable.toLocaleString("sv-SE", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} kr`
                              : ""}
                          </span>
                          <button
                            type="button"
                            className="button button-outline"
                            disabled={premiumDiscountSaving}
                            onClick={() => handleRemovePremiumDiscountCode(row.code)}
                          >
                            Ta bort
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="muted">Ingen rabattkod är sparad.</p>
                )}
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Biljettpristak</h3>
                <p className="muted">
                  Arrangörer kan inte spara biljettpriser högre än detta belopp. Lämna rutan tom om inget tak ska gälla.
                </p>
                <form className="admin-premium-price-form" onSubmit={handleSaveTicketPriceCap}>
                  <label className="field">
                    <span className="field-label">Högsta biljettpris (kr)</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={ticketPriceCapInput}
                      onChange={(e) => {
                        setTicketPriceCapInput(e.target.value);
                        setTicketPriceCapMessage("");
                      }}
                      placeholder="Inget tak"
                    />
                  </label>
                  <button type="submit" className="button" disabled={ticketPriceCapSaving}>
                    {ticketPriceCapSaving ? "Sparar…" : "Spara"}
                  </button>
                  {ticketPriceCapMessage ? (
                    <p className={ticketPriceCapMessage.includes("sparades") || ticketPriceCapMessage.includes("togs bort") ? "admin-info-text" : "admin-error admin-error-inline"}>
                      {ticketPriceCapMessage}
                    </p>
                  ) : null}
                </form>
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Utbetalningsavgift</h3>
                <p className="muted">
                  Avgiften dras vid slututbetalning efter avslutat event. Beloppet är exklusive moms. 25 % moms läggs på vid utbetalningen.
                </p>
                <form className="admin-premium-price-form" onSubmit={handleSavePayoutFee}>
                  <label className="field">
                    <span className="field-label">Utbetalningsavgift exkl. moms (kr)</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      inputMode="decimal"
                      value={payoutFeeInput}
                      onChange={(e) => {
                        setPayoutFeeInput(e.target.value);
                        setPayoutFeeMessage("");
                      }}
                      required
                    />
                  </label>
                  <button type="submit" className="button" disabled={payoutFeeSaving}>
                    {payoutFeeSaving ? "Sparar…" : "Spara"}
                  </button>
                  {payoutFeeMessage ? (
                    <p className={payoutFeeMessage.includes("sparades") ? "admin-info-text" : "admin-error admin-error-inline"}>
                      {payoutFeeMessage}
                    </p>
                  ) : null}
                </form>
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Inaktivera event efter antal dagar</h3>
                <p className="muted">
                  Ange hur många dagar efter eventets slutdatum som den publika sidan ska visa att eventet är avslutat. Anmälan stängs samtidigt. Saknas slutdatum används startdatumet. Lämna rutan tom om eventen ska vara kvar.
                </p>
                <form className="admin-premium-price-form" onSubmit={handleSaveEventInactiveDays}>
                  <label className="field">
                    <span className="field-label">Antal dagar</span>
                    <input
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={eventInactiveDaysInput}
                      onChange={(e) => {
                        setEventInactiveDaysInput(e.target.value);
                        setEventInactiveDaysMessage("");
                      }}
                      placeholder="Inte aktiverat"
                    />
                  </label>
                  <button type="submit" className="button" disabled={eventInactiveDaysSaving}>
                    {eventInactiveDaysSaving ? "Sparar…" : "Spara"}
                  </button>
                  {eventInactiveDaysMessage ? (
                    <p className={eventInactiveDaysMessage.includes("sparades") || eventInactiveDaysMessage.includes("togs bort") ? "admin-info-text" : "admin-error admin-error-inline"}>
                      {eventInactiveDaysMessage}
                    </p>
                  ) : null}
                </form>
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Serviceavgift – pristrappa</h3>
                <p className="muted">
                  Styr serviceavgiften per beställning baserat på biljettbelopp efter rabatt. Ändringar gäller
                  nya köp direkt i checkout, kvitto och utbetalningsrapporter.
                </p>
                {serviceFeeTierMessage ? (
                  <p className={serviceFeeTierMessage.includes("sparades") ? "admin-info-text" : "admin-error admin-error-inline"}>
                    {serviceFeeTierMessage}
                  </p>
                ) : null}
                {serviceFeeTierLoading ? (
                  <p className="muted">Laddar nivåer…</p>
                ) : (
                  <form className="admin-form admin-service-fee-settings-form" onSubmit={handleSaveServiceFeeTierSettings}>
                    <div className="table-wrap">
                      <table className="table admin-service-fee-settings-table">
                        <thead>
                          <tr>
                            <th>Från biljettbelopp (kr)</th>
                            <th>Till biljettbelopp (kr)</th>
                            <th>Serviceavgift (kr)</th>
                            <th aria-label="Åtgärder"></th>
                          </tr>
                        </thead>
                        <tbody>
                          {serviceFeeTierFormRows.map((row, index) => {
                            const isLast = index === serviceFeeTierFormRows.length - 1;
                            return (
                              <tr key={`service-fee-tier-${index}`}>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={row.minAmount}
                                    onChange={(e) => handleServiceFeeTierFieldChange(index, "minAmount", e.target.value)}
                                    disabled={index === 0}
                                    required
                                  />
                                </td>
                                <td>
                                  {isLast ? (
                                    <span className="muted">Obegränsat</span>
                                  ) : (
                                    <input
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={row.maxAmount}
                                      onChange={(e) => handleServiceFeeTierFieldChange(index, "maxAmount", e.target.value)}
                                      required
                                    />
                                  )}
                                </td>
                                <td>
                                  <input
                                    type="number"
                                    min="0"
                                    step="1"
                                    value={row.fee}
                                    onChange={(e) => handleServiceFeeTierFieldChange(index, "fee", e.target.value)}
                                    required
                                  />
                                </td>
                                <td>
                                  {serviceFeeTierFormRows.length > 1 ? (
                                    <button
                                      type="button"
                                      className="icon-button danger"
                                      onClick={() => handleRemoveServiceFeeTierRow(index)}
                                      aria-label="Ta bort nivå"
                                    >
                                      Ta bort
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <p className="muted admin-service-fee-settings-hint">
                      Nivåerna måste följa direkt efter varandra utan glapp. Sista raden gäller från angivet belopp
                      och uppåt utan övre gräns.
                    </p>
                    <div className="admin-actions">
                      <button type="button" className="button button-outline" onClick={handleAddServiceFeeTierRow}>
                        Lägg till nivå
                      </button>
                      <button type="submit" className="button" disabled={serviceFeeTierSaving}>
                        {serviceFeeTierSaving ? "Sparar…" : "Spara nivåer"}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : null}

            {adminPanelTab === "communication" ? (
              <div className="admin-panel admin-panel-communication">
                <h2>Kommunikation</h2>
                <p className="muted">
                  Skicka ett meddelande till arrangörer med Bas, Premium eller till samtliga. Meddelandet ligger kvar tills du tar bort det.
                </p>
                <form
                  id="admin-communication-form"
                  className="admin-form admin-communication-form"
                  onSubmit={handleSendAdminCommunication}
                >
                  {adminCommEditingId ? <p className="admin-info-text">Redigerar aktivt meddelande.</p> : null}
                  <label className="field">
                    <span className="field-label">Meddelande</span>
                    <textarea
                      rows={4}
                      maxLength={2000}
                      value={adminCommBody}
                      onChange={(event) => {
                        setAdminCommBody(event.target.value);
                        setAdminCommNotice("");
                      }}
                      placeholder="Skriv meddelandet som arrangörerna ska se"
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Skicka till</span>
                    <select
                      value={adminCommAudience}
                      onChange={(event) => setAdminCommAudience(event.target.value)}
                    >
                      <option value="all">Samtliga</option>
                      <option value="bas">Bas</option>
                      <option value="premium">Premium</option>
                      <option value="upcoming">Kommande event</option>
                      <option value="inactive_4m">Inte inloggade på 4 månader</option>
                    </select>
                  </label>
                  {adminCommEditingId ? null : (
                    <label className="field checkbox-field">
                      <input
                        type="checkbox"
                        checked={adminCommNotifyEmail}
                        onChange={(event) => setAdminCommNotifyEmail(event.target.checked)}
                      />
                      <span>Skicka e-post om nytt meddelande till de valda användarnas adresser</span>
                    </label>
                  )}
                  <div className="admin-actions">
                    {adminCommEditingId ? (
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={adminCommSaving}
                        onClick={handleCancelAdminCommunicationEdit}
                      >
                        Avbryt
                      </button>
                    ) : null}
                    <button type="submit" className="button" disabled={adminCommSaving}>
                      {adminCommSaving ? "Sparar..." : adminCommEditingId ? "Spara" : "Skicka"}
                    </button>
                  </div>
                  {adminCommNotice ? (
                    <p className={adminCommNotice.includes("skickat") || adminCommNotice.includes("uppdaterades") || adminCommNotice.includes("raderades") ? "admin-info-text" : "admin-error"}>
                      {adminCommNotice}
                    </p>
                  ) : null}
                </form>
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Aktiva</h3>
                {adminCommLoading ? (
                  <p className="muted">Laddar...</p>
                ) : (
                  <AdminCommunicationTable
                    rows={adminCommMessages.filter((row) => row.active)}
                    emptyText="Inget aktivt meddelande."
                    onRemove={handleRemoveAdminCommunication}
                    onEdit={handleEditAdminCommunication}
                    removingId={adminCommRemovingId}
                    editingId={adminCommEditingId}
                    onToggleReaders={handleToggleAdminCommunicationReaders}
                    readersId={adminCommReadersId}
                    readers={adminCommReaders}
                    readersLoading={adminCommReadersLoading}
                    readersError={adminCommReadersError}
                  />
                )}
                <h3 className="admin-subsection-title admin-subsection-title-spaced">Historik</h3>
                {adminCommLoading ? null : (
                  <AdminCommunicationTable
                    rows={adminCommMessages.filter((row) => !row.active)}
                    emptyText="Ingen historik ännu."
                    onRemove={handleRemoveAdminCommunication}
                    onDelete={handleDeleteAdminCommunication}
                    removingId={adminCommRemovingId}
                    onToggleReaders={handleToggleAdminCommunicationReaders}
                    readersId={adminCommReadersId}
                    readers={adminCommReaders}
                    readersLoading={adminCommReadersLoading}
                    readersError={adminCommReadersError}
                  />
                )}
              </div>
            ) : null}

            {createUserOpen ? (
              <div className="modal-overlay" onClick={closeCreateUserModal} role="presentation">
                <div
                  className="modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="create-user-title"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="modal-header">
                    <h3 id="create-user-title">Skapa användare</h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={closeCreateUserModal}
                      aria-label="Stäng"
                      disabled={createUserSaving}
                    >
                      ✕
                    </button>
                  </div>
                  <form onSubmit={submitCreateUser}>
                    <div className="modal-body">
                      <p className="muted" style={{ marginTop: 0 }}>
                        Kontot aktiveras direkt. Personen loggar in med e-postadressen och lösenordet.
                      </p>
                      <label className="field">
                        <span className="field-label">Förnamn</span>
                        <input
                          type="text"
                          autoComplete="given-name"
                          value={createUserForm.firstName}
                          onChange={(event) => {
                            setCreateUserForm((prev) => ({ ...prev, firstName: event.target.value }));
                            setCreateUserError("");
                          }}
                          required
                          maxLength={80}
                          autoFocus
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Efternamn</span>
                        <input
                          type="text"
                          autoComplete="family-name"
                          value={createUserForm.lastName}
                          onChange={(event) => {
                            setCreateUserForm((prev) => ({ ...prev, lastName: event.target.value }));
                            setCreateUserError("");
                          }}
                          required
                          maxLength={80}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">E-post (användare)</span>
                        <input
                          type="email"
                          inputMode="email"
                          autoComplete="off"
                          value={createUserForm.email}
                          onChange={(event) => {
                            setCreateUserForm((prev) => ({ ...prev, email: event.target.value }));
                            setCreateUserError("");
                          }}
                          required
                          maxLength={200}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Lösenord</span>
                        <input
                          type="password"
                          autoComplete="new-password"
                          value={createUserForm.password}
                          onChange={(event) => {
                            setCreateUserForm((prev) => ({ ...prev, password: event.target.value }));
                            setCreateUserError("");
                          }}
                          required
                        />
                        <span className="field-hint">{PASSWORD_STRENGTH_HINT}</span>
                      </label>
                      {createUserError ? <p className="admin-error">{createUserError}</p> : null}
                    </div>
                    <div className="modal-footer">
                      <button
                        type="button"
                        className="button button-outline"
                        onClick={closeCreateUserModal}
                        disabled={createUserSaving}
                      >
                        Avbryt
                      </button>
                      <button type="submit" className="button" disabled={createUserSaving}>
                        {createUserSaving ? "Skapar…" : "Skapa användare"}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            ) : null}
            {adminPanelTab === "start" ? (
              <div className="admin-panel admin-panel-start">
                <h2>Start</h2>
                <div className="admin-start-table-head">
                  <div>
                    <h3 className="admin-subsection-title">Organisationer – abonnemang</h3>
                    <p className="muted">
                      Alla nya konton får Bas. Premium kan köpas av kunden eller tilldelas här av admin.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      setCreateUserForm({ firstName: "", lastName: "", email: "", password: "" });
                      setCreateUserError("");
                      setCreateUserNotice("");
                      setCreateUserOpen(true);
                    }}
                  >
                    Skapa användare
                  </button>
                </div>
            {createUserNotice ? <p className="muted">{createUserNotice}</p> : null}
            {adminOrganizationsLoading ? (
              <p className="muted">Laddar...</p>
            ) : adminOrganizations.length === 0 ? (
              <p className="muted">Inga organisationer.</p>
            ) : (
              <div className="table-wrap">
                <table className="table admin-organizations-table">
                  <thead>
                    <tr>
                      <th>Organisation</th>
                      <th>Användarnamn</th>
                      <th>Profil ID</th>
                      <th>Abonnemangsform</th>
                      <th>Startdatum</th>
                      <th>Slutdatum</th>
                      <th>Avslut anmält</th>
                      <th style={{ width: "2.5rem" }} aria-label="Kontaktuppgifter"></th>
                      <th style={{ width: "2.5rem" }} aria-label="Ta bort konto"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {adminOrganizations.map((row) => {
                      const rowKey = row.profileId || `user-${row.userId}`;
                      const isSaving = adminOrgSavingProfileId === row.profileId;
                      const isOwnProfile =
                        (row.profileId && profileForm.profileId && row.profileId === profileForm.profileId) ||
                        (row.username && adminUsername && row.username === adminUsername);
                      const fmt = (iso) => (iso ? new Date(iso).toLocaleDateString("sv-SE", { year: "numeric", month: "short", day: "numeric" }) : "–");
                      const planValue = normalizeSubscriptionPlan(row.subscriptionPlan);
                      return (
                        <tr key={rowKey}>
                          <td>{row.organization || row.username || "–"}</td>
                          <td>{row.username || "–"}</td>
                          <td>{row.profileId || "–"}</td>
                          <td>
                            <select
                              value={planValue}
                              onChange={(e) => handleSaveOrgSubscriptionPlan(row.profileId, e.target.value)}
                              disabled={adminOrgSavingProfileId === row.profileId || !row.profileId}
                              className={`field-input admin-org-plan-select admin-org-plan-select-${planValue}`}
                              style={{ minWidth: "6rem" }}
                              aria-label="Abonnemangsform"
                              data-plan={planValue}
                            >
                              <option value="bas">Bas</option>
                              <option value="premium">Premium</option>
                            </select>
                            {adminOrgSavingProfileId === row.profileId ? (
                              <span className="muted" style={{ marginLeft: "0.35rem", fontSize: "0.8rem" }}>Sparar…</span>
                            ) : null}
                          </td>
                          <td className="admin-org-date">{fmt(row.premiumActivatedAt)}</td>
                          <td className="admin-org-date">{fmt(row.premiumEndsAt)}</td>
                          <td className="admin-org-date">{fmt(row.premiumAvslutRequestedAt)}</td>
                          <td>
                            {row.profileId ? (
                              <button
                                type="button"
                                className="icon-button admin-org-info-button"
                                onClick={() => handleOpenAdminOrgProfileModal(row)}
                                aria-label={`Visa profilinformation för ${row.organization || row.username || "organisationen"}`}
                                title="Visa profilinformation"
                              >
                                ℹ
                              </button>
                            ) : null}
                          </td>
                          <td>
                            {!isOwnProfile && row.profileId ? (
                              <button
                                type="button"
                                className="icon-button danger"
                                disabled={adminDeleteProfileLoading}
                                onClick={() => handleDeleteOrgAccount(row)}
                                aria-label="Ta bort konto"
                                title="Ta bort konto"
                              >
                                🗑
                              </button>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

                <h3 className="admin-subsection-title admin-subsection-title-spaced">Eventlänkar</h3>
                <p className="muted" style={{ marginBottom: "1rem" }}>
                  Alla publika eventsidor. Klicka på länken för att öppna anmälningssidan.
                </p>
                {adminEventLinksLoading ? (
                  <p className="muted">Laddar...</p>
                ) : adminEventLinks.length === 0 ? (
                  <p className="muted">Inga event med länk hittades.</p>
                ) : (
                  (() => {
                    const filters = adminEventLinksColumnFilters;
                    const filtered = adminEventLinks.filter((r) => {
                      if (filters.customer && String(r.customer || "–").trim() !== filters.customer) return false;
                      if (filters.eventName && String(r.eventName || "–").trim() !== filters.eventName) return false;
                      return true;
                    });
                    const sorted = [...filtered].sort((a, b) =>
                      compareAdminEventLinks(a, b, adminEventLinksSort.key, adminEventLinksSort.dir)
                    );
                    const totalFiltered = sorted.length;
                    const totalPages = Math.max(1, Math.ceil(totalFiltered / adminEventLinksPageSize));
                    const page = Math.min(Math.max(1, adminEventLinksPage), totalPages);
                    const start = (page - 1) * adminEventLinksPageSize;
                    const paged = sorted.slice(start, start + adminEventLinksPageSize);
                    const { customers, eventNames } = adminEventLinksDistinctValues;
                    const setColumnFilter = (key, value) => {
                      setAdminEventLinksColumnFilters((prev) => ({ ...prev, [key]: value }));
                      setAdminEventLinksPage(1);
                    };
                    const hasActiveFilter = !!filters.customer || !!filters.eventName;
                    const clearFilters = () => {
                      setAdminEventLinksColumnFilters({ customer: "", eventName: "" });
                      setAdminEventLinksPage(1);
                    };
                    return (
                      <>
                        <div className="admin-payments-filter-row">
                          <p style={{ margin: 0 }}>
                            <strong>Antal event:</strong> {totalFiltered}
                            {hasActiveFilter ? (
                              <span className="muted" style={{ marginLeft: "0.5rem" }}>
                                (filtrerat från {adminEventLinks.length})
                              </span>
                            ) : null}
                          </p>
                          {hasActiveFilter ? (
                            <button
                              type="button"
                              className="admin-payments-clear-filters"
                              onClick={clearFilters}
                              title="Rensa alla filter"
                              aria-label="Rensa alla filter"
                            >
                              ✕
                            </button>
                          ) : null}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "1rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
                          <label className="field" style={{ marginBottom: 0 }}>
                            <span className="field-label" style={{ marginRight: "0.5rem" }}>Visa:</span>
                            <select
                              value={adminEventLinksPageSize}
                              onChange={(e) => {
                                setAdminEventLinksPageSize(Number(e.target.value));
                                setAdminEventLinksPage(1);
                              }}
                              className="admin-payments-filter-select"
                              style={{ width: "auto", maxWidth: "none" }}
                            >
                              <option value={10}>10</option>
                              <option value={25}>25</option>
                              <option value={50}>50</option>
                              <option value={100}>100</option>
                            </select>
                          </label>
                          <label className="field" style={{ marginBottom: 0 }}>
                            <span className="field-label" style={{ marginRight: "0.5rem" }}>Sortera:</span>
                            <select
                              value={`${adminEventLinksSort.key}:${adminEventLinksSort.dir}`}
                              onChange={(e) => {
                                const [key, dir] = e.target.value.split(":");
                                setAdminEventLinksSort({ key, dir });
                                setAdminEventLinksPage(1);
                              }}
                              className="admin-payments-filter-select"
                              style={{ width: "auto", maxWidth: "none", minWidth: "14rem" }}
                              aria-label="Sortera eventlänkar"
                            >
                              {ADMIN_EVENT_LINKS_SORT_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <div className="table-wrap">
                          <table className="table admin-event-links-table">
                            <thead>
                              <tr>
                                <th>
                                  <div>
                                    <button
                                      type="button"
                                      className={`sort-button ${adminEventLinksSort.key === "customer" ? "is-active" : ""}`}
                                      onClick={() => {
                                        setAdminEventLinksSort((s) => ({
                                          key: "customer",
                                          dir: s.key === "customer" && s.dir === "asc" ? "desc" : "asc"
                                        }));
                                        setAdminEventLinksPage(1);
                                      }}
                                    >
                                      Kund {adminEventLinksSort.key === "customer" ? (adminEventLinksSort.dir === "asc" ? "↑" : "↓") : ""}
                                    </button>
                                  </div>
                                  <select
                                    className="admin-payments-filter-select"
                                    value={filters.customer}
                                    onChange={(e) => setColumnFilter("customer", e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label="Filtrera kund"
                                  >
                                    <option value="">Alla</option>
                                    {customers.map((v) => (
                                      <option key={v} value={v}>
                                        {v}
                                      </option>
                                    ))}
                                  </select>
                                </th>
                                <th>
                                  <div>
                                    <button
                                      type="button"
                                      className={`sort-button ${adminEventLinksSort.key === "eventName" ? "is-active" : ""}`}
                                      onClick={() => {
                                        setAdminEventLinksSort((s) => ({
                                          key: "eventName",
                                          dir: s.key === "eventName" && s.dir === "asc" ? "desc" : "asc"
                                        }));
                                        setAdminEventLinksPage(1);
                                      }}
                                    >
                                      Eventnamn {adminEventLinksSort.key === "eventName" ? (adminEventLinksSort.dir === "asc" ? "↑" : "↓") : ""}
                                    </button>
                                  </div>
                                  <select
                                    className="admin-payments-filter-select"
                                    value={filters.eventName}
                                    onChange={(e) => setColumnFilter("eventName", e.target.value)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label="Filtrera eventnamn"
                                  >
                                    <option value="">Alla</option>
                                    {eventNames.map((v) => (
                                      <option key={v} value={v}>
                                        {v}
                                      </option>
                                    ))}
                                  </select>
                                </th>
                                <th>
                                  <button
                                    type="button"
                                    className={`sort-button ${adminEventLinksSort.key === "eventDate" ? "is-active" : ""}`}
                                    onClick={() => {
                                      setAdminEventLinksSort((s) => ({
                                        key: "eventDate",
                                        dir: s.key === "eventDate" && s.dir === "asc" ? "desc" : "asc"
                                      }));
                                      setAdminEventLinksPage(1);
                                    }}
                                  >
                                    Eventdatum {adminEventLinksSort.key === "eventDate" ? (adminEventLinksSort.dir === "asc" ? "↑" : "↓") : ""}
                                  </button>
                                </th>
                                <th>
                                  <button
                                    type="button"
                                    className={`sort-button ${adminEventLinksSort.key === "updatedAt" ? "is-active" : ""}`}
                                    onClick={() => {
                                      setAdminEventLinksSort((s) => ({
                                        key: "updatedAt",
                                        dir: s.key === "updatedAt" && s.dir === "asc" ? "desc" : "asc"
                                      }));
                                      setAdminEventLinksPage(1);
                                    }}
                                  >
                                    Senast uppdaterad{" "}
                                    {adminEventLinksSort.key === "updatedAt" ? (adminEventLinksSort.dir === "asc" ? "↑" : "↓") : ""}
                                  </button>
                                </th>
                                <th>Eventlänk</th>
                              </tr>
                            </thead>
                            <tbody>
                              {paged.map((r) => {
                                const eventUrl = r.slug ? `${window.location.origin}/e/${encodeURIComponent(r.slug)}` : "";
                                const dateLabel = formatAdminEventDateLabel(r.eventStartDate, r.eventEndDate);
                                const updatedLabel = formatAdminEventUpdatedAt(r.updatedAt);
                                return (
                                  <tr key={r.id}>
                                    <td>{r.customer || "–"}</td>
                                    <td>{r.eventName || "–"}</td>
                                    <td className="admin-event-date">{dateLabel}</td>
                                    <td className="admin-event-updated">{updatedLabel}</td>
                                    <td>
                                      {eventUrl ? (
                                        <a href={eventUrl} target="_blank" rel="noreferrer" className="admin-event-link-url">
                                          {eventUrl}
                                        </a>
                                      ) : (
                                        "–"
                                      )}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        {totalFiltered > 0 ? (
                          <nav className="admin-payments-pagination" aria-label="Sidnavigering eventlänkar">
                            <span className="admin-payments-pagination-info">
                              Visar {start + 1}–{Math.min(start + adminEventLinksPageSize, totalFiltered)} av {totalFiltered}
                            </span>
                            <div className="admin-payments-pagination-controls">
                              <button
                                type="button"
                                className="admin-payments-pagination-btn"
                                disabled={page <= 1}
                                onClick={() => setAdminEventLinksPage(1)}
                                aria-label="Första sidan"
                              >
                                «
                              </button>
                              <button
                                type="button"
                                className="admin-payments-pagination-btn"
                                disabled={page <= 1}
                                onClick={() => setAdminEventLinksPage((p) => Math.max(1, p - 1))}
                                aria-label="Föregående sida"
                              >
                                ‹
                              </button>
                              <button
                                type="button"
                                className={`admin-payments-pagination-btn admin-payments-pagination-num ${page === 1 ? "is-current" : ""}`}
                                onClick={() => setAdminEventLinksPage(1)}
                                aria-label="Sida 1"
                                aria-current={page === 1 ? "page" : undefined}
                              >
                                1
                              </button>
                              {totalPages > 1 ? (
                                <button
                                  type="button"
                                  className={`admin-payments-pagination-btn admin-payments-pagination-num ${page === totalPages ? "is-current" : ""}`}
                                  onClick={() => setAdminEventLinksPage(totalPages)}
                                  aria-label={`Sida ${totalPages}`}
                                  aria-current={page === totalPages ? "page" : undefined}
                                >
                                  {totalPages}
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="admin-payments-pagination-btn"
                                disabled={page >= totalPages}
                                onClick={() => setAdminEventLinksPage((p) => Math.min(totalPages, p + 1))}
                                aria-label="Nästa sida"
                              >
                                ›
                              </button>
                              <button
                                type="button"
                                className="admin-payments-pagination-btn"
                                disabled={page >= totalPages}
                                onClick={() => setAdminEventLinksPage(totalPages)}
                                aria-label="Sista sidan"
                              >
                                »
                              </button>
                            </div>
                            <span className="admin-payments-pagination-info admin-payments-pagination-suffix">
                              Sida {page} av {totalPages}
                            </span>
                          </nav>
                        ) : null}
                      </>
                    );
                  })()
                )}
              </div>
            ) : null}
            </div>
          </div>
        ) : null}
        {token && adminSection === "payout" ? (
          <div className="section">
            <h2>Utbetalning</h2>
            <p className="muted">
              Här ser du intäkterna från betalda anmälningar för alla dina event. För att begära utbetalning måste du godkänna villkoren nedan och skicka begäran. Var noga med att du har angett rätt organisation och bankuppgifter i din profil.
              Vid slututbetalning efter avslutat event dras en utbetalningsavgift på{" "}
              <strong>{(payoutSummary.payoutFeeAmount ?? 45).toLocaleString("sv-SE")} kr exkl. moms</strong>{" "}
              (totalt{" "}
              <strong>
                {(payoutSummary.payoutFeeAmountInclVat ??
                  Math.round((payoutSummary.payoutFeeAmount ?? 45) * 1.25 * 100) / 100
                ).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                kr inkl. {payoutSummary.payoutFeeVatRatePercent ?? 25} % moms
              </strong>
              ).
            </p>
            <div className="table-wrap" style={{ marginBottom: "1.5rem" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: "2.5rem" }}>Välj</th>
                    <th>Event</th>
                    <th>Antal betalda</th>
                    <th>Intäkter totalt</th>
                    <th>Kvar att utbetala</th>
                    <th>Utbetalning (exkl.avg.)</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {payoutSummary.events.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="muted">
                        Inga event med betalda anmälningar.
                      </td>
                    </tr>
                  ) : payoutEventsToShow.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="muted">
                        Inga event kvar att begära utbetalning för (alla är utbetald eller pågår).
                      </td>
                    </tr>
                  ) : (
                    payoutEventsToShow.map((ev) => {
                      const isLocked = payoutEventIdsWithOngoingRequest.has(ev.id);
                      const daysAfter = payoutSummary.payoutDaysAfterEvent ?? 1;
                      const addDaysToStr = (str, n) => {
                        if (!str || !str.match(/^\d{4}-\d{2}-\d{2}$/)) return null;
                        const d = new Date(Number(str.slice(0, 4)), Number(str.slice(5, 7)) - 1, Number(str.slice(8, 10)));
                        d.setDate(d.getDate() + n);
                        const y = d.getFullYear();
                        const m = String(d.getMonth() + 1).padStart(2, "0");
                        const da = String(d.getDate()).padStart(2, "0");
                        return `${y}-${m}-${da}`;
                      };
                      const todayStr = () => {
                        const d = new Date();
                        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
                      };
                      const firstDayAllowed = ev.endDate ? addDaysToStr(ev.endDate, daysAfter) : null;
                      const isEligible = firstDayAllowed && firstDayAllowed <= todayStr();
                      const cannotSelect = isLocked || !isEligible;
                      const eligibleFromText =
                        !isEligible && firstDayAllowed
                          ? `Tillgänglig från ${new Date(firstDayAllowed + "T12:00:00").toLocaleDateString("sv-SE", {
                              day: "numeric",
                              month: "short",
                              year: "numeric"
                            })}`
                          : null;
                      return (
                        <tr key={ev.id}>
                          <td>
                            <label className="checkbox-field" style={{ margin: 0 }}>
                              <input
                                type="checkbox"
                                checked={payoutSelectedEventIds.includes(ev.id)}
                                onChange={() => !cannotSelect && togglePayoutEvent(ev.id)}
                                disabled={cannotSelect}
                                aria-label={
                                  isLocked
                                    ? `${ev.name} – begäran pågår`
                                    : !isEligible
                                      ? `${ev.name} – ${eligibleFromText || "saknar slutdatum"}`
                                      : `Välj ${ev.name} för utbetalning`
                                }
                              />
                            </label>
                          </td>
                          <td>{ev.name}</td>
                          <td>{ev.paidCount}</td>
                          <td>
                            {ev.totalRevenue.toLocaleString("sv-SE", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2
                            })}{" "}
                            SEK
                          </td>
                          <td>
                            {(Number(ev.remainingRevenue ?? ev.totalRevenue) || 0).toLocaleString("sv-SE", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2
                            })}{" "}
                            SEK
                            {ev.hasPartialPayout && !ev.hasPaidPayoutRequest ? (
                              <span className="muted" style={{ display: "block", fontSize: "0.82rem" }}>
                                Delutbetalt:{" "}
                                {(Number(ev.disbursedGross) || 0).toLocaleString("sv-SE", {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2
                                })}{" "}
                                SEK
                              </span>
                            ) : null}
                          </td>
                          <td>
                            {payoutSelectedEventIds.includes(ev.id) && payoutTotals.selectedSum > 0
                              ? `${(Math.round(((Number(ev.remainingRevenue ?? ev.totalRevenue) || 0) * payoutTotals.net / payoutTotals.selectedSum) * 100) / 100).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SEK`
                              : "–"}
                          </td>
                          <td>
                            {isLocked ? (
                              <span className="payout-status-badge">Begäran pågår</span>
                            ) : ev.hasPartialPayout && !ev.hasPaidPayoutRequest ? (
                              <span className="payout-status-badge payout-status-badge-partial">Delutbetald</span>
                            ) : eligibleFromText ? (
                              <span className="muted" style={{ fontSize: "0.9rem" }}>{eligibleFromText}</span>
                            ) : !ev.endDate ? (
                              <span className="muted" style={{ fontSize: "0.9rem" }}>Saknar slutdatum</span>
                            ) : (
                              "–"
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {payoutEventsToShow.length > 0 ? (
                  <tfoot>
                    <tr>
                      <td />
                      <td>
                        <strong>Summa (valda)</strong>
                      </td>
                      <td />
                      <td />
                      <td>
                        <strong>
                          {payoutTotals.selectedSum.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                          SEK
                        </strong>
                      </td>
                      <td>
                        <strong>
                          {payoutTotals.net.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                          SEK
                        </strong>
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
            {payoutSelectedEventIds.length > 0 && payoutTotals.fee > 0 ? (
              <p className="muted admin-info-text" style={{ marginTop: "-0.25rem", marginBottom: "1.5rem" }}>
                Utbetalningsavgift (slututbetalning):{" "}
                {payoutTotals.feeExclVat.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                kr exkl. moms +{" "}
                {payoutTotals.feeVat.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                kr moms ({payoutSummary.payoutFeeVatRatePercent ?? 25} %) ={" "}
                {payoutTotals.feeInclVat.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                kr inkl. moms
              </p>
            ) : null}
            {showPayoutTermsToaster ? (
              <div
                className="admin-toaster-overlay"
                style={{
                  position: "fixed",
                  inset: 0,
                  zIndex: 10000,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  background: "rgba(0,0,0,0.4)"
                }}
                role="dialog"
                aria-modal="true"
                aria-labelledby="payout-terms-toaster-title"
              >
                <div
                  className="admin-toaster"
                  style={{
                    background: "var(--bg, #fff)",
                    padding: "1.25rem 1.5rem",
                    borderRadius: "8px",
                    boxShadow: "0 4px 20px rgba(0,0,0,0.2)",
                    maxWidth: "420px",
                    maxHeight: "85vh",
                    overflow: "auto"
                  }}
                >
                  <h3 id="payout-terms-toaster-title" style={{ margin: "0 0 1rem 0", fontWeight: 600 }}>
                    Villkor för utbetalning
                  </h3>
                  <div style={{ fontSize: "0.95rem", lineHeight: 1.5 }}>
                    <p style={{ margin: "0 0 0.75rem 0" }}>
                      Utbetalning sker enligt gällande avtal. Du begär att intäkterna från valda event betalas ut till din angivna organisation och bankkonto.
                    </p>
                    <p style={{ margin: "0 0 0.75rem 0" }}>
                      Vid slututbetalning efter avslutat event dras en utbetalningsavgift på{" "}
                      <strong>{(payoutSummary.payoutFeeAmount ?? 45).toLocaleString("sv-SE")} kr exkl. moms</strong>{" "}
                      plus moms ({payoutSummary.payoutFeeVatRatePercent ?? 25} %), totalt{" "}
                      <strong>
                        {(payoutSummary.payoutFeeAmountInclVat ??
                          Math.round((payoutSummary.payoutFeeAmount ?? 45) * 1.25 * 100) / 100
                        ).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                        kr inkl. moms
                      </strong>{" "}
                      per begäran. Avgiften gäller inte delutbetalningar. Det belopp som faktiskt utbetalas är intäkterna minus denna avgift.
                    </p>
                    <p style={{ margin: 0 }}>
                      Genom att skicka begäran godkänner du dessa villkor.
                    </p>
                  </div>
                  <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "1.25rem" }}>
                    <button
                      type="button"
                      className="button"
                      onClick={() => setShowPayoutTermsToaster(false)}
                    >
                      Stäng
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            <form className="admin-form" onSubmit={handlePayoutRequest}>
              <label className="checkbox-field" style={{ marginBottom: "1rem" }}>
                <input
                  type="checkbox"
                  checked={payoutTermsAccepted}
                  onChange={(e) => setPayoutTermsAccepted(e.target.checked)}
                />
                <span className="field-label">
                  Jag godkänner{" "}
                  <button
                    type="button"
                    className="link-button"
                    style={{ padding: 0, margin: 0, verticalAlign: "baseline" }}
                    onClick={(e) => {
                      e.preventDefault();
                      setShowPayoutTermsToaster(true);
                    }}
                  >
                    villkoren för utbetalning
                  </button>{" "}
                  och begär att intäkterna ovan betalas ut enligt gällande avtal.
                </span>
              </label>
              <div className="admin-actions">
                <button
                  type="submit"
                  className="button"
                  disabled={payoutLoading}
                >
                  {payoutLoading ? "Skickar..." : "Skicka begäran om utbetalning"}
                </button>
              </div>
              {payoutMessage ? (
                <p className={payoutMessage.startsWith("Begäran") ? "admin-verification-sent" : "admin-error"} style={{ marginTop: "1rem" }}>
                  {payoutMessage}
                </p>
              ) : null}
            </form>
            {(myPayoutRequests || []).filter((r) => r.status === "betald").length > 0 ||
            (myPayoutDisbursements || []).length > 0 ? (
              <>
                <h3 style={{ marginTop: "2rem", marginBottom: "0.75rem" }}>Utbetalningar</h3>
                <div className="table-wrap">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th>Event</th>
                        <th>Belopp</th>
                        <th>Datum</th>
                        <th style={{ width: "4rem", textAlign: "right" }}>Kvitto</th>
                      </tr>
                    </thead>
                    <tbody>
                      {myPayoutDisbursements.map((r) => (
                        <tr key={`partial-${r.id}`}>
                          <td>
                            <span className="payout-status-badge payout-status-badge-partial">Delutbetald</span>
                            {r.eventFullyPaid ? (
                              <span className="muted" style={{ display: "block", fontSize: "0.8rem" }}>
                                Ingår i utbetalning
                              </span>
                            ) : null}
                          </td>
                          <td>{r.eventNames || "–"}</td>
                          <td>
                            {(r.netAmount ?? 0).toLocaleString("sv-SE", {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2
                            })}{" "}
                            SEK
                          </td>
                          <td>
                            {r.requestedAt
                              ? new Date(r.requestedAt).toLocaleString("sv-SE", {
                                  dateStyle: "short",
                                  timeStyle: "short"
                                })
                              : "–"}
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button
                              type="button"
                              className="icon-button"
                              title="Ladda ner delutbetalningskvitto (PDF)"
                              onClick={async () => {
                                try {
                                  await downloadPayoutReceipt("partial", r.id, "delutbetalningskvitto");
                                } catch (err) {
                                  setPayoutMessage(err.message || "Kunde inte ladda ner kvitto.");
                                }
                              }}
                              aria-label="Ladda ner delutbetalningskvitto PDF"
                            >
                              <svg
                                width="18"
                                height="18"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                <polyline points="7 10 12 15 17 10" />
                                <line x1="12" y1="15" x2="12" y2="3" />
                              </svg>
                            </button>
                          </td>
                        </tr>
                      ))}
                      {myPayoutRequests
                        .filter((r) => r.status === "betald")
                        .map((r) => (
                          <tr key={`request-${r.id}`}>
                            <td>
                              <span className="payout-status-badge-utbetald">Utbetald</span>
                              {r.isFinalPayout ? (
                                <span className="muted" style={{ display: "block", fontSize: "0.8rem" }}>
                                  Slututbetalning
                                </span>
                              ) : null}
                            </td>
                            <td>{r.eventNames || "–"}</td>
                            <td>
                              {(r.netAmount != null ? r.netAmount : r.amount ?? 0).toLocaleString("sv-SE", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                              })}{" "}
                              SEK
                            </td>
                            <td>
                              {r.requestedAt
                                ? new Date(r.requestedAt).toLocaleString("sv-SE", {
                                    dateStyle: "short",
                                    timeStyle: "short"
                                  })
                                : "–"}
                            </td>
                            <td style={{ textAlign: "right" }}>
                              <button
                                type="button"
                                className="icon-button"
                                title="Ladda ner kvitto (PDF)"
                                onClick={async () => {
                                  try {
                                    await downloadPayoutReceipt("request", r.id, "utbetalningskvitto");
                                  } catch (err) {
                                    setPayoutMessage(err.message || "Kunde inte ladda ner kvitto.");
                                  }
                                }}
                                aria-label="Ladda ner kvitto PDF"
                              >
                                <svg
                                  width="18"
                                  height="18"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="2"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                                  <polyline points="7 10 12 15 17 10" />
                                  <line x1="12" y1="15" x2="12" y2="3" />
                                </svg>
                              </button>
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
        {token && adminSection === "profile" ? (
          <div className="section">
            <h2>Profil</h2>
            <form className="admin-form" onSubmit={handleProfileSubmit}>
              <div className="subscription-plan-box">
                <div className="subscription-plan-label-row">
                  <span className="field-label">Abonnemang</span>
                  <button
                    type="button"
                    className="subscription-plan-info-btn"
                    onClick={() => setSubscriptionPlanInfoOpen(true)}
                    aria-label="Visa priser och info om abonnemang"
                    title="Visa priser och info"
                  >
                    i
                  </button>
                </div>
                <fieldset className="subscription-plan-options" aria-label="Välj abonnemang">
                  {(() => {
                    const premiumEndsAt = profileForm.premium_ends_at ? new Date(profileForm.premium_ends_at) : null;
                    const todayStart = new Date();
                    todayStart.setHours(0, 0, 0, 0);
                    const activePlan = normalizeSubscriptionPlan(activeSubscriptionPlan);
                    const premiumCancelled = Boolean(profileForm.premium_avslut_requested_at);
                    const isPremiumActive = activePlan === "premium" && (!premiumCancelled || !premiumEndsAt || premiumEndsAt >= todayStart);
                    const basDisabled = isPremiumActive;
                    return (
                      <>
                        <label className={`subscription-plan-option ${basDisabled ? "is-disabled" : ""}`} title={basDisabled ? "Bas kan inte väljas med aktivt Premium-abonnemang." : ""}>
                          <input
                            type="radio"
                            name="subscriptionPlan"
                            value="bas"
                            checked={normalizeSubscriptionPlan(profileForm.subscriptionPlan) === "bas"}
                            onChange={() => setProfileForm((prev) => ({ ...prev, subscriptionPlan: "bas" }))}
                            disabled={basDisabled}
                            aria-disabled={basDisabled}
                          />
                          <span>Bas</span>
                        </label>
                        <label className="subscription-plan-option">
                          <input
                            type="radio"
                            name="subscriptionPlan"
                            value="premium"
                            checked={normalizeSubscriptionPlan(profileForm.subscriptionPlan) === "premium"}
                            onChange={() => setProfileForm((prev) => ({ ...prev, subscriptionPlan: "premium" }))}
                          />
                          <span>Premium</span>
                        </label>
                      </>
                    );
                  })()}
                </fieldset>
                <button
                  type="submit"
                  name="action"
                  value="subscription"
                  className={`button subscription-plan-activate${
                    normalizeSubscriptionPlan(activeSubscriptionPlan) === "bas"
                      ? " subscription-plan-activate-flash"
                      : ""
                  }`}
                  disabled={profileLoading}
                >
                  Spara abonnemangsval
                </button>
                <div className="subscription-plan-status">
                  <div className="subscription-plan-status-row">
                    <span className="subscription-plan-status-label">Abonnemang:</span>
                    <span className={`subscription-plan-badge subscription-plan-badge-${normalizeSubscriptionPlan(activeSubscriptionPlan)}`}>
                      {formatAdminSubscriptionPlanLabel(activeSubscriptionPlan)}
                    </span>
                  </div>
                  {normalizeSubscriptionPlan(activeSubscriptionPlan) === "bas" ? (
                    <p className="subscription-plan-upgrade-hint muted">
                      Bas ingår vid registrering – abonnemang med begränsade funktioner.
                    </p>
                  ) : null}
                  {normalizeSubscriptionPlan(activeSubscriptionPlan) === "premium" ? (
                    <div className="subscription-plan-premium-dates">
                      {profileForm.premium_avslut_requested_at && profileForm.premium_ends_at ? (
                        <div className="subscription-plan-credits">Giltig till {new Date(profileForm.premium_ends_at).toLocaleDateString("sv-SE", { year: "numeric", month: "long", day: "numeric" })}</div>
                      ) : (
                        <div className="subscription-plan-credits">Tillsvidare</div>
                      )}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Profil-ID (kan inte ändras)</span>
                  <input
                    type="text"
                    value={profileForm.profileId || "–"}
                    readOnly
                    disabled
                    className="field-readonly"
                    aria-readonly="true"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Användarnamn</span>
                  <input
                    type="text"
                    value={adminUsername ?? "–"}
                    readOnly
                    disabled
                    className="field-readonly"
                    aria-readonly="true"
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Förnamn</span>
                  <input
                    name="firstName"
                    type="text"
                    value={profileForm.firstName}
                    onChange={handleProfileChange}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Efternamn</span>
                  <input
                    name="lastName"
                    type="text"
                    value={profileForm.lastName}
                    onChange={handleProfileChange}
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Organisation</span>
                  <input
                    name="organization"
                    type="text"
                    value={profileForm.organization}
                    onChange={handleProfileChange}
                    placeholder="Fylls i via Hämta (bolag) eller skriv manuellt (t.ex. ideell förening)"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Organisationsnummer</span>
                  <div className="field-with-action">
                    <input
                      name="orgNumber"
                      type="text"
                      value={profileForm.orgNumber}
                      onChange={handleProfileChange}
                      onBlur={() => {
                        if ((profileForm.orgNumber || "").replace(/\D/g, "").length === 10) {
                          fetchCompanyByOrgNumber();
                        } else {
                          setCompanyLookupError("");
                        }
                      }}
                      placeholder="t.ex. 556677-8899"
                    />
                    <button
                      type="button"
                      className="button button-small"
                      disabled={companyLookupLoading || (profileForm.orgNumber || "").replace(/\D/g, "").length !== 10}
                      onClick={fetchCompanyByOrgNumber}
                      title="Hämta företagsnamn från Bolagsverket"
                    >
                      {companyLookupLoading ? "…" : "Hämta"}
                    </button>
                  </div>
                  {companyLookupError ? (
                    <span className="field-hint field-hint-error">{companyLookupError}</span>
                  ) : null}
                </label>
              </div>
              <div className="subscription-plan-box admin-profile-moms-box">
                <p className="admin-profile-moms-heading">
                  <span className="field-label">Moms</span>{" "}
                  <span className="muted admin-vat-rate-heading-hint">
                    Välj vad som gäller för din verksamhet. Det påverkar hur moms redovisas på kvitton till deltagare och utbetalningar till organisationen.
                  </span>
                </p>
                <fieldset className="subscription-plan-options" aria-label="Momsstatus för verksamheten">
                  <label className="subscription-plan-option">
                    <input
                      type="radio"
                      name="vatExempt"
                      checked={profileForm.vatExempt !== true}
                      onChange={() => setProfileForm((prev) => ({ ...prev, vatExempt: false }))}
                    />
                    <span>Verksamhet med moms (ej momsbefriad)</span>
                  </label>
                  <label className="subscription-plan-option">
                    <input
                      type="radio"
                      name="vatExempt"
                      checked={profileForm.vatExempt === true}
                      onChange={() => setProfileForm((prev) => ({ ...prev, vatExempt: true }))}
                    />
                    <span>Momsbefriad verksamhet</span>
                  </label>
                </fieldset>
              </div>
              <label className="field">
                <span className="field-label">Adress</span>
                <input
                  name="address"
                  type="text"
                  value={profileForm.address}
                  onChange={handleProfileChange}
                />
              </label>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Post.nr</span>
                  <input
                    name="postalCode"
                    type="text"
                    value={profileForm.postalCode}
                    onChange={handleProfileChange}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Ort</span>
                  <input
                    name="city"
                    type="text"
                    value={profileForm.city}
                    onChange={handleProfileChange}
                  />
                </label>
              </div>
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Email (kan inte ändras)</span>
                  <input
                    name="email"
                    type="email"
                    value={profileForm.email || "–"}
                    readOnly
                    disabled
                    className="field-readonly"
                    aria-readonly="true"
                  />
                </label>
                <label className="field">
                  <span className="field-label">Mob.nr</span>
                  <input
                    name="phone"
                    type="tel"
                    value={profileForm.phone}
                    onChange={handleProfileChange}
                  />
                </label>
              </div>
              <label className="field">
                <span className="field-label">BG-nummer</span>
                <input
                  name="bgNumber"
                  type="text"
                  value={profileForm.bgNumber}
                  onChange={handleProfileChange}
                />
              </label>
              <div className="admin-actions">
                <button className="button" type="submit" name="action" value="save_profile" disabled={profileLoading}>
                  Spara profil
                </button>
              </div>
            </form>

            {showPremiumConfirm ? (
              <div className="modal-overlay" onClick={() => { setShowPremiumConfirm(false); setShowPremiumAvslutaInfo(false); }}>
                <div className="modal premium-confirm-modal" onClick={(e) => e.stopPropagation()}>
                  <div className="modal-header">
                    <h3>{(() => {
                      const pe = profileForm.premium_ends_at ? new Date(profileForm.premium_ends_at) : null;
                      const todayStart = new Date();
                      todayStart.setHours(0, 0, 0, 0);
                      const premiumCancelled = Boolean(profileForm.premium_avslut_requested_at);
                      const hasActivePremium = normalizeSubscriptionPlan(activeSubscriptionPlan) === "premium" && (!premiumCancelled || !pe || pe >= todayStart);
                      return hasActivePremium ? "Premium-abonnemang" : "Aktivera Premium";
                    })()}</h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => { setShowPremiumConfirm(false); setShowPremiumAvslutaInfo(false); }}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="modal-body">
                    {(() => {
                      const pe = profileForm.premium_ends_at ? new Date(profileForm.premium_ends_at) : null;
                      const todayStart = new Date();
                      todayStart.setHours(0, 0, 0, 0);
                      const premiumCancelled = Boolean(profileForm.premium_avslut_requested_at);
                      const hasActivePremium = normalizeSubscriptionPlan(activeSubscriptionPlan) === "premium" && (!premiumCancelled || !pe || pe >= todayStart);
                      if (hasActivePremium && showPremiumAvslutaInfo) {
                        return (
                          <p className="premium-confirm-text">
                            Abonnemanget upphör automatiskt att gälla när utgångsdatumet ({profileForm.premium_ends_at ? new Date(profileForm.premium_ends_at).toLocaleDateString("sv-SE", { year: "numeric", month: "long", day: "numeric" }) : ""}) har passerat. Du behöver inte göra något – du behåller Premium till dess.
                          </p>
                        );
                      }
                      if (hasActivePremium) {
                        const endLabel = profileForm.premium_ends_at
                          ? new Date(profileForm.premium_ends_at).toLocaleDateString("sv-SE", { year: "numeric", month: "long", day: "numeric" })
                          : "–";
                        return (
                          <p className="premium-confirm-text">
                            {premiumCancelled
                              ? `Du har redan Premium-abonnemang, giltigt till ${endLabel}. Efter detta övergår kontot till Bas-abonnemang.`
                              : "Du har redan Premium-abonnemang, tillsvidare."}
                          </p>
                        );
                      }
                      return (
                        <>
                          <p className="premium-confirm-text">
                            {premiumPriceYear == null
                              ? "Premium gäller i ett år från aktiveringsdatum."
                              : Number(premiumPriceYear) <= 0
                                ? "Premium kostar 0 kr (12 mån) från aktiveringsdatum. Därefter 1995kr/år, vi påminner dig när det blir aktuellt."
                                : `När du aktiverar Premium betalar du ${Number(premiumPriceYear).toLocaleString("sv-SE")} kr för ett år. Abonnemanget gäller i ett år från aktiveringsdatum.`}
                          </p>
                          <p className="premium-confirm-question">
                            {premiumPriceYear != null && Number(premiumPriceYear) <= 0
                              ? "Vill du aktivera Premium?"
                              : "Vill du köpa abonnemanget?"}
                          </p>
                        </>
                      );
                    })()}
                  </div>
                  <div className="modal-footer">
                    {(() => {
                      const pe = profileForm.premium_ends_at ? new Date(profileForm.premium_ends_at) : null;
                      const todayStart = new Date();
                      todayStart.setHours(0, 0, 0, 0);
                      const premiumCancelled = Boolean(profileForm.premium_avslut_requested_at);
                      const hasActivePremium = normalizeSubscriptionPlan(activeSubscriptionPlan) === "premium" && (!premiumCancelled || !pe || pe >= todayStart);
                      const premiumEnded = Boolean(profileForm.premium_avslut_requested_at);
                      if (hasActivePremium && (showPremiumAvslutaInfo || premiumEnded)) {
                        return (
                          <div className="premium-confirm-actions">
                            <button
                              type="button"
                              className="button"
                              onClick={handlePremiumReactivate}
                              disabled={premiumReactivateLoading}
                            >
                              {premiumReactivateLoading ? "Aktiverar…" : "Aktivera igen"}
                            </button>
                            <button type="button" className="button button-outline" onClick={() => { setShowPremiumConfirm(false); setShowPremiumAvslutaInfo(false); }}>
                              Stäng
                            </button>
                          </div>
                        );
                      }
                      if (hasActivePremium) {
                        return (
                          <button type="button" className="button" onClick={handlePremiumAvslut}>
                            Avsluta abonnemang
                          </button>
                        );
                      }
                      return (
                        <div className="premium-confirm-buy">
                          {premiumDiscountAvailable ? (
                            <div className="premium-code-block">
                              <label className="field">
                                <span className="field-label">Rabattkod</span>
                                <div className="premium-code-row">
                                  <input
                                    type="text"
                                    value={premiumPurchaseCode}
                                    onChange={(event) => {
                                      setPremiumPurchaseCode(event.target.value);
                                      setPremiumPurchaseCodeError("");
                                    }}
                                    placeholder="Valfritt"
                                    autoComplete="off"
                                    maxLength={32}
                                    disabled={Boolean(premiumPurchaseApplied) || premiumPurchaseCodeChecking}
                                  />
                                  <button
                                    type="button"
                                    className="button button-outline premium-code-toggle"
                                    onClick={applyPremiumPurchaseCode}
                                    disabled={Boolean(premiumPurchaseApplied) || premiumPurchaseCodeChecking || !premiumPurchaseCode.trim()}
                                    aria-label="Lägg till rabattkod"
                                  >
                                    +
                                  </button>
                                </div>
                              </label>
                              {premiumPurchaseApplied ? (
                                <div className="premium-code-applied">
                                  <p>
                                    Rabattkoden är tillagd
                                    {Number(premiumPurchaseApplied.percent) > 0
                                      ? ` (${premiumPurchaseApplied.percent} %).`
                                      : "."}{" "}
                                    {Number(premiumPurchaseApplied.amountSek) <= 0
                                      ? "Premium aktiveras utan betalning."
                                      : `Du betalar ${Number(premiumPurchaseApplied.amountSek).toLocaleString("sv-SE")} kr.`}
                                  </p>
                                  <button
                                    type="button"
                                    className="button button-outline premium-code-toggle"
                                    onClick={() => {
                                      setPremiumPurchaseApplied(null);
                                      setPremiumPurchaseCode("");
                                      setPremiumPurchaseCodeNotice(false);
                                      setPremiumPurchaseCodeError("");
                                    }}
                                    aria-label="Ta bort rabattkod"
                                  >
                                    −
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                          {premiumPurchaseCodeError ? <p className="admin-error">{premiumPurchaseCodeError}</p> : null}
                          <div className="premium-confirm-actions">
                            <button type="button" className="button button-outline" onClick={() => setShowPremiumConfirm(false)}>
                              Nej
                            </button>
                            <button type="button" className="button" onClick={handlePremiumConfirmYes} disabled={profileLoading || premiumPaymentLoading}>
                              {premiumPaymentLoading ? "Startar…" : premiumPriceYear != null && Number(premiumPriceYear) <= 0 ? "Aktivera" : "Köp abonnemang"}
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                </div>
              </div>
            ) : null}


            <h2 className="profile-password-title">Byt lösenord</h2>
            <form className="admin-form" onSubmit={handlePasswordSubmit}>
              <label className="field">
                <span className="field-label">Nuvarande lösenord</span>
                <input
                  name="currentPassword"
                  type="password"
                  value={passwordForm.currentPassword}
                  onChange={handlePasswordChange}
                />
              </label>
              <label className="field">
                <span className="field-label">Nytt lösenord</span>
                <input
                  name="newPassword"
                  type="password"
                  value={passwordForm.newPassword}
                  onChange={handlePasswordChange}
                  autoComplete="new-password"
                />
                <span className="field-hint">{PASSWORD_STRENGTH_HINT}</span>
              </label>
              <label className="field">
                <span className="field-label">Bekräfta nytt lösenord</span>
                <input
                  name="confirmPassword"
                  type="password"
                  value={passwordForm.confirmPassword}
                  onChange={handlePasswordChange}
                />
              </label>
              <div className="admin-actions">
                <button className="button" type="submit" disabled={passwordLoading}>
                  Uppdatera lösenord
                </button>
              </div>
            </form>
          </div>
        ) : null}
        {token && adminSection === "help" ? (
          <div className="section help-guide">
            <h2>Hjälp – kom igång med Kyrkevent.se</h2>
            <p className="muted">
              Här följer en genomgång av hur du sätter upp ett event från start till mål: profil, framsida, eventinställningar,
              betalningar, utbetalningar, incheckning och anonymisering.
            </p>
            <p>
              <strong>Exempel.</strong> Så här kan en färdig anmälningssida se ut för deltagaren:{" "}
              <a href="https://www.kyrkevent.se/e/kyrkokonsert-gqarszlxozheaqdilvcx" target="_blank" rel="noreferrer">
                Kyrkokonsert
              </a>
              .
            </p>

            <h3>1. Börja med profilen</h3>
            <ul>
              <li>
                <strong>Organisation och uppgifter</strong> – fyll i organisationsnamn, organisationsnummer, adress och kontaktuppgifter.
                Dessa används som säljare på kvitton och i utbetalningskvitton.
              </li>
              <li>
                <strong>Bank-/BG-uppgifter</strong> – ange BG/IBAN m.m. korrekt, det är hit utbetalningarna går när du begär utbetalning.
              </li>
              <li>
                <strong>Profil-ID</strong> – skapas automatiskt, 5 tecken. Det används bl.a. i betalningar (t.ex. som första del i
                referensen till betalningsleverantören).
              </li>
              <li>
                <strong>Abonnemang</strong> – alla konton får Bas vid registrering med biljettpriser och onlinebetalning. Serviceavgift tas ut per beställning enligt pristrappan. Premium (0 kr i 12 mån, därefter 1995kr/år) kan köpas för utökad funktionalitet framöver.
              </li>
            </ul>

            <p>
              Eventet skapar du under <strong>Hem</strong>. Ange namn och datum där. Namnet går inte att ändra i efterhand. Datum styr
              när anmälan stängs och när utbetalning kan ske. Själva sidan bygger du sedan i menyerna <strong>Framsida</strong> och{" "}
              <strong>Eventinställningar</strong>. Båda har flikar.
            </p>

            <h3>2. Framsida</h3>
            <p className="muted">
              Flikarna under Framsida är delarna på den publika sidan. De flesta kan aktiveras eller döljas, och flera rubriker kan bytas ut.
            </p>
            <h4>Sektionsordning</h4>
            <p>Styr i vilken ordning sektionerna visas. Flytta med pilarna.</p>
            <h4>Eventbeskrivning</h4>
            <p>Rubrik och brödtext överst på sidan. Texten kan formateras med fetstil, listor och länkar.</p>
            <h4>Call to action</h4>
            <p>Knappen som leder till anmälan. Här sätter du knapptext och bredd, eller döljer knappen.</p>
            <h4>Program</h4>
            <p>Programpunkter med tid och beskrivning.</p>
            <h4>FAQ</h4>
            <p>Frågor och svar. Rubriken på sidan kan bytas ut.</p>
            <h4>Personer</h4>
            <p>Medverkande med bild och text. Rubriken kan bytas ut.</p>
            <h4>Partner</h4>
            <p>Logotyper och länkar till partners. Rubriken kan bytas ut.</p>
            <h4>Galleri</h4>
            <p>Bilder från eventet. Rubriken kan bytas ut.</p>
            <h4>Plats</h4>
            <p>Adress och beskrivning. Använd adressförslagen (gata, nummer, ort) så att platsen blir tydlig.</p>
            <h4>Kontakt</h4>
            <p>Organisation, adress, telefon, e-post, hemsida och valfri text. Bara ifyllda fält visas.</p>

            <h3>3. Eventinställningar</h3>
            <p className="muted">
              Flikarna under Eventinställningar styr anmälan och utseende. Statistik har en egen flik.
            </p>
            <h4>Inställningar</h4>
            <ul>
              <li>
                <strong>Senaste anmälningsdag</strong> – stäng anmälan ett visst datum, även om eventet är senare. Lämnas rutan tom används
                eventdatum. Efter datumet är anmälan stängd.
              </li>
              <li>
                <strong>Text i bekräftelsemail</strong> – valfri text som läggs till i bekräftelsen, både för vanliga anmälningar och biljetter.
              </li>
              <li>
                <strong>Bild och video</strong> – vad som visas högst upp på sidan. Vid video används den uppladdade stillbilden som länkförhandsvisning när eventlänken delas.
              </li>
              <li>
                <strong>Språk</strong> – visa eller dölj Google-översättning, och välj om besökaren ska mötas av svenska eller engelska.
              </li>
              <li>
                <strong>Tema</strong> – färgtema för sidan. Förhandsgranska för att se hur deltagaren möter sidan.
              </li>
              <li>
                <strong>Momssats</strong> – vilken moms som gäller för biljetterna till eventet.
              </li>
            </ul>
            <h4>Biljetter</h4>
            <ul>
              <li>
                <strong>Vanlig anmälan</strong> – lägger du inte upp någon biljett visas inget val. Deltagaren fyller i formuläret och skickar
                in anmälan, utan biljettval och utan betalning.
              </li>
              <li>
                <strong>Biljettpriser</strong> – lägg till biljetter (t.ex. vuxen, ungdom, tidig bokning) med pris och valfritt maxantal.
                En biljett kan inaktiveras utan att tas bort. När 5 eller färre finns kvar visas ”Fåtal biljetter kvar”, och vid 0 visas ”Slutsålt”.
                Vid onlinebetalning tas en serviceavgift ut av deltagaren (se avsnitt 6).
              </li>
              <li>
                <strong>Rabattkoder</strong> – koden gäller det här eventet. Samma kod (t.ex. EARLYBIRD) kan användas på flera event utan att krocka.
              </li>
            </ul>
            <h4>Formulär</h4>
            <ul>
              <li>
                <strong>Standardfält</strong> – namn och e-post visas alltid. Telefon, ort, organisation och rabattkod kan visas eller döljas.
              </li>
              <li>
                <strong>Liten textbox och större textbox</strong> – korta respektive längre svar, högst 200 respektive 1 000 tecken.
                Båda kan göras obligatoriska och kan tas med i bekräftelsemailet.
              </li>
              <li>
                <strong>Checkbox</strong> – en kryssruta. Kan göras obligatorisk.
              </li>
              <li>
                <strong>Checkbox flerval</strong> – fältnamnet blir rubrik. Alternativen lägger du till med plusknappen (minst två, högst 20).
                Ange lägst antal som måste kryssas i och högst antal som får kryssas i. 0 som lägst betyder att fältet är valfritt. 1 eller mer
                betyder att minst så många alternativ måste väljas. När max är nått går det inte att kryssa i fler förrän ett val tas bort.
                Flervalet tar en egen rad på formuläret.
              </li>
              <li>
                <strong>Rullgardinsmeny</strong> – fältnamnet blir etikett. Besökaren väljer ett av alternativen (upp till 50). Fältet kan göras obligatoriskt.
              </li>
              <li>
                <strong>Radioknappar</strong> – fältnamnet blir rubrik. Alternativen lägger du till med plusknappen (minst två, högst 20).
                Besökaren kan välja ett alternativ. Fältet kan göras obligatoriskt och tar en egen rad på formuläret.
              </li>
              <li>
                <strong>Informations text och radbrytning</strong> – text som bara visas på formuläret, respektive en tom rad som delar upp fälten.
                De sparar inget svar och syns inte i bokningslistan.
              </li>
              <li>
                <strong>Bekräftelsemail</strong> – för checkbox, checkbox flerval, radioknappar, rullgardinsmeny och textboxar kan du kryssa i
                ”Inkludera information i bekräftelsemail”. Svaret läggs då under välkomsttexten i bekräftelsen.
                För informations text och radbrytning är valet inaktivt.
              </li>
              <li>
                <strong>Ordning</strong> – ändras med pilarna i listan eller genom att dra fälten i förhandsvisningen. De flesta fält kan ligga två i bredd.
                Informations text, radbrytning, checkbox flerval och radioknappar tar en egen rad.
              </li>
            </ul>
            <h4>Sociala medier</h4>
            <p>
              Länkar till era profiler. Aktivera de plattformar som ska synas och välj ikonernas form och färg. Placeringen på framsidan
              styrs under Framsida, fliken Sektionsordning.
            </p>
            <h3>Statistik</h3>
            <p>
              Egen flik till höger om Eventinställningar, med underflikarna Biljettval, Formulärsvar och Besökare.
            </p>

            <h3>4. Publicera och dela din sida</h3>
            <ul>
              <li>
                <strong>Förhandsgranska event</strong> – använd knappen för att se sidan som deltagare ser den.
              </li>
              <li>
                <strong>Länk att dela</strong> – URL:en till förhandsgranskningen är samma länk som du delar på webb, sociala medier eller
                i utskick.
              </li>
            </ul>

            <h3>5. Bokningar, betalningar och kvitton</h3>
            <ul>
              <li>
                <strong>Bokningslista</strong> – under Bokningar ser du alla anmälningar.
                <ul>
                  <li>
                    <strong>Kolumner</strong> – textfält, textrutor, kryssrutor, flerval, rullgardiner och radioknappar kan visas som kolumner.
                    Kryssrutor visas som Ja eller Nej. Flervalsfält visas från start, med de valda alternativen åtskilda med kommatecken.
                    Radioknappar visas också från start, en kolumn per fältnamn med det alternativ som valdes.
                    Övriga egna fält är dolda tills du tar fram dem under Visa/dölj kolumner. Informations text och radbrytning syns inte i listan.
                  </li>
                  <li>
                    <strong>Filter i flervalskolumnen</strong> – tratt-ikonen i kolumnrubriken. Första klicket på ett alternativ kräver att det är valt,
                    andra klicket utesluter det och tredje klicket tar bort filtret. Flera alternativ i samma grupp gäller samtidigt, och filter i flera
                    kolumner kombineras.
                  </li>
                  <li>
                    <strong>Excel</strong> – när du exporterar kan du kryssa i Egna kolumner för flervalsalternativen. Utan den rutan hamnar valen i en
                    kolumn med kommatecken. Med rutan ikryssad blir varje alternativ en egen kolumn med Ja eller Nej.
                  </li>
                </ul>
              </li>
              <li>
                <strong>Betalstatus</strong> – betalda, väntande, avbrutna m.m. visas som tydliga statuspiller i listan.
              </li>
              <li>
                <strong>Kvitton</strong> – deltagaren får kvitto via e-post. På sidan efter betalning visas samma information: säljare,
                ordernummer, belopp, eventuell serviceavgift och moms.
              </li>
            </ul>

            <h3>6. Avgifter i biljett- och betalprocessen</h3>
            <ul>
              <li>
                <strong>Biljettpris</strong> – det pris du anger på biljetten är det pris som deltagaren utgår från innan eventuella
                avgifter läggs till.
              </li>
              <li>
                <strong>Serviceavgift</strong> – vid onlinebetalning tas en serviceavgift ut per beställning (efter eventuell rabatt).
                Avgiften betalas av deltagaren och ingår inte i din utbetalning. Nivåerna baseras på biljettbeloppet:
                <ul>
                  {serviceFeeTierLines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                Vid flera biljetter i samma beställning baseras avgiften på det totala biljettbeloppet efter rabatt. Avgiften
                visas tydligt för deltagaren på betalningssidan och i kvittot.
              </li>
              <li>
                <strong>Sammanställning</strong> – i betalningsbekräftelsen (och kvittot på e-post) ser deltagaren uppdelning mellan
                biljettbelopp, serviceavgift, eventuell rabatt, moms och totalbelopp.
              </li>
            </ul>

            <h3>7. Utbetalningar</h3>
            <ul>
              <li>
                <strong>När kan du begära utbetalning?</strong> – i fliken Utbetalning ser du intäkter per event. Utbetalning kan bara
                begäras efter att eventets slutdatum (plus eventuell fördröjning) har passerat.
              </li>
              <li>
                <strong>Handläggningstid</strong> – när du skickar in en förfrågan om utbetalning går den till vår ekonomiavdelning som
                behandlar utbetalningen inom cirka 10 dagar.
              </li>
              <li>
                <strong>Välj event för utbetalning</strong> – markera ett eller flera event och begär utbetalning. Systemet räknar
                ihop intäkterna från de valda eventen och visar summa, eventuell avgift och nettoutbetalning.
              </li>
              <li>
                <strong>Utbetalningsavgift</strong> – vid slututbetalning efter avslutat event dras en avgift på{" "}
                <strong>{(payoutSummary.payoutFeeAmount ?? 45).toLocaleString("sv-SE")} kr exkl. moms</strong> plus{" "}
                {payoutSummary.payoutFeeVatRatePercent ?? 25} % moms (totalt{" "}
                <strong>
                  {(payoutSummary.payoutFeeAmountInclVat ??
                    Math.round((payoutSummary.payoutFeeAmount ?? 45) * 1.25 * 100) / 100
                  ).toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{" "}
                  kr inkl. moms
                </strong>
                ) per utbetalningsbegäran. Momsuppdelningen visas på utbetalningskvittot.
              </li>
              <li>
                <strong>Utbetalningskvitto (PDF)</strong> – när du markerar en utbetalning som betald kan du ladda ner ett
                utbetalningskvitto som PDF. Där framgår antal bokningar, totalbelopp, moms, utbetalande och mottagande organisation,
                betalmetod och utbetalningsdatum.
              </li>
              <li>
                <span>
                  Godkänn och skicka begäran om utbetalning, senare kan du ladda ner kvitto för transaktionerna nedan
                </span>
                <div
                  style={{
                    marginTop: "0.5rem",
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.5rem"
                  }}
                >
                  <img
                    src="/help-payout-1.png"
                    alt="Exempel: begära utbetalning"
                    style={{ maxWidth: "66%", borderRadius: "6px" }}
                  />
                  <img
                    src="/help-payout-2.png"
                    alt="Exempel: lista över pågående/begärda utbetalningar"
                    style={{ maxWidth: "66%", borderRadius: "6px" }}
                  />
                  <img
                    src="/help-payout-3.png"
                    alt="Exempel: utbetald utbetalning med kvitto"
                    style={{ maxWidth: "66%", borderRadius: "6px" }}
                  />
                </div>
              </li>
            </ul>

            <h3>8. Anonymisering av bokningar och GDPR</h3>
            <p className="muted" style={{ marginTop: 0 }}>
              GDPR (EU:s dataskyddsförordning) styr hur personuppgifter får behandlas. Plattformen följer principer om
              minimering, lagringsbegränsning och rätt till radering. Här beskrivs vad deltagare och arrangör godkänner samt
              vilka åtgärder som finns.
            </p>
            <ul>
              <li>
                <strong>Vad deltagaren (köparen) godkänner</strong> – vid bokning accepterar deltagaren att sina uppgifter
                (namn, e-post, telefon m.m.) används för att hantera anmälan, betalning, kvitto och eventuell kommunikation
                kring eventet. Uppgifterna lagras så länge det behövs för dessa ändamål och enligt plattformens rutiner
                (inklusive anonymisering efter utbetalning).
              </li>
              <li>
                <strong>Vad arrangören (admin) godkänner</strong> – som arrangör ansvarar du för att behandla deltagarnas
                personuppgifter lagligt och transparent. Du ska endast använda uppgifterna för att genomföra eventet och
                utbetalning, och följa riktlinjerna för anonymisering så att uppgifter inte behålls längre än nödvändigt.
              </li>
              <li>
                <strong>GDPR-principer och åtgärder</strong> – minimering (endast nödvändiga uppgifter), lagringsbegränsning
                (uppgifter tas bort eller anonymiseras när de inte längre behövs), och rätt till radering respekteras.
                Anonymisering är en åtgärd som gör att personuppgifter ersätts eller tas bort så att personen inte kan
                identifieras, medan aggregerad statistik (antal bokningar, belopp) fortfarande kan användas för redovisning.
              </li>
              <li>
                <strong>När sker anonymisering?</strong> – anonymisering sker som rutinåtgärd tidigast 60 dagar efter eventets
                slutdatum och efter att relevanta utbetalningar är genomförda.
              </li>
              <li>
                <strong>Vad innebär anonymisering i systemet?</strong> – personuppgifter som namn, e-post m.m. tas bort eller
                ersätts så att individen inte längre kan identifieras. Summerad statistik (antal, belopp) kan fortfarande
                användas.
              </li>
            </ul>

            <h3>9. QR-kod incheckning</h3>
            <p>
              I dörren skannas deltagarnas QR-koder med kameran. Du som arrangör startar det i fliken QR-kod incheckning med
              knappen <strong>Starta QR-incheckning från denna enhet</strong>. Andra som ska hjälpa till behöver inte ditt lösenord.
            </p>
            <ul>
              <li>
                <strong>Fliken QR-kod incheckning</strong> – på eventet finns en länk och en pinkod. Länken ger bara incheckning för det
                eventet, inte resten av admin.
              </li>
              <li>
                <strong>När länken fungerar</strong> – från två dagar före eventets startdatum till och med eventets sista dag.
                Tidigare än så står det att incheckningen inte är öppen ännu. Dagen efter eventet har länken gått ut och går inte att använda.
                Ett försök utanför de dagarna räknas inte som fel pinkod. Knappen Starta QR-incheckning från denna enhet, som du själv använder, påverkas inte.
              </li>
              <li>
                <strong>Så använder hjälparen länken</strong> – öppna länken och fyll i pinkoden en gång på den mobilen. Därefter kan kameran
                användas för att skanna QR-koder, söka och checka in.
              </li>
              <li>
                <strong>Formulärsvar vid incheckning</strong> – när en biljett har ifyllda kryssrutor, flerval eller textrutor syns en liten
                infoknapp till höger om namnet. Tryck på den för att läsa svaren. Rutan går att scrolla om det är mycket text.
              </li>
              <li>
                <strong>Skicka via e-post</strong> – fyll i en adress så skickas den aktuella länken och pinkoden.
              </li>
              <li>
                <strong>Skapa ny länk och pinkod</strong> – ersätter de nuvarande. Den gamla länken slutar fungera, och den som har den behöver
                få en ny giltig länk.
              </li>
              <li>
                <strong>Fel pinkod</strong> – efter 10 felaktiga försök låses länken. En lyckad inloggning nollställer räknaren. En låst länk
                låses upp genom att du skapar en ny länk och pinkod.
              </li>
            </ul>

            <p className="muted" style={{ marginTop: "1.5rem" }}>
              Om du är osäker på något steg: börja alltid med att kontrollera att profilen är komplett, därefter att eventet har rätt
              datum, plats och biljetter, och titta sedan i flikarna Bokningar och Utbetalning för detaljer kring betalningar och
              utbetalningar.
            </p>

            <div className="admin-help-contact">
              <h3>Problem eller frågor?</h3>
              <p className="muted" style={{ marginTop: 0 }}>
                Om något inte fungerar som det ska, hör av dig så hjälper vi dig.
              </p>
              <p>
                E-post: <a href="mailto:kontakt@lonetec.se">kontakt@lonetec.se</a>
                <br />
                Telefon: <a href="tel:+46101998640">010-199 86 40</a>
              </p>
            </div>
          </div>
        ) : null}
        {token && selectedEventId && adminSection !== "profile" && adminSection !== "help" ? (
          <div className="admin-actions admin-event-actions">
            <button
              className="button button-outline"
              type="button"
              onClick={() => setSelectedEventId("")}
            >
              ← Tillbaka till eventlistan
            </button>
            {selectedEvent ? (
              <>
                <a
                  className="button button-outline"
                  href={`/e/${selectedEvent.slug}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  👁 Förhandsgranska event
                </a>
              </>
            ) : null}
          </div>
        ) : null}

        {shareModalOpen && ownSelectedEvent && adminSection === "bookings" ? (
          <div className="modal-overlay" onClick={() => !shareSubmitting && setShareModalOpen(false)}>
            <div
              className="modal admin-share-event-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="share-event-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <h3 id="share-event-title">Dela eventbehörighet</h3>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShareModalOpen(false)}
                  aria-label="Stäng"
                  disabled={shareSubmitting}
                >
                  ✕
                </button>
              </div>
              <form onSubmit={submitEventShare}>
                <div className="modal-body">
                  <p className="muted" style={{ marginTop: 0 }}>
                    Ange e-postadressen till ett befintligt konto. Personen kan se och redigera det här eventet, men inte begära utbetalning.
                  </p>
                  <label className="field">
                    <span className="field-label">E-postadress</span>
                    <input
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      value={shareEmail}
                      placeholder="namn@exempel.se"
                      onChange={(event) => {
                        setShareEmail(event.target.value);
                        setShareError("");
                        setShareNotice("");
                      }}
                      required
                    />
                  </label>
                  {shareError ? <p className="admin-error">{shareError}</p> : null}
                  {shareNotice ? <p className="muted">{shareNotice}</p> : null}
                  <h4 className="admin-share-list-title">Delas med</h4>
                  {eventSharesLoading ? <p className="muted">Laddar…</p> : null}
                  {!eventSharesLoading && eventShares.length === 0 ? (
                    <p className="muted">Eventet är inte delat med någon ännu.</p>
                  ) : null}
                  {eventShares.length > 0 ? (
                    <ul className="admin-share-list">
                      {eventShares.map((share) => (
                        <li key={share.id}>
                          <span className="admin-share-email">{share.email}</span>
                          <button
                            type="button"
                            className="button button-outline button-small"
                            disabled={shareRemovingId === share.id}
                            onClick={() => removeEventShare(share.id)}
                          >
                            {shareRemovingId === share.id ? "Tar bort…" : "Ta bort"}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="button button-outline"
                    onClick={() => setShareModalOpen(false)}
                    disabled={shareSubmitting}
                  >
                    Stäng
                  </button>
                  <button className="button" type="submit" disabled={shareSubmitting || !shareEmail.trim()}>
                    {shareSubmitting ? "Delar…" : "Dela"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        ) : null}

        {token &&
        isAssistingOrganizationEvent &&
        selectedEvent &&
        (adminSection === "bookings" || adminSection === "frontpage" || adminSection === "settings" || adminSection === "statistics" || adminSection === "checkin") ? (
          <div className="admin-assist-banner" role="status">
            Du redigerar <strong>{selectedEvent.name}</strong>
            {assistOrgLabel ? (
              <>
                {" "}
                för <strong>{assistOrgLabel}</strong>
              </>
            ) : null}
            . Ändringarna sparas på organisationens event.
          </div>
        ) : null}

        {token &&
        isSharedWithMeEvent &&
        selectedEvent &&
        (adminSection === "bookings" || adminSection === "frontpage" || adminSection === "settings" || adminSection === "statistics" || adminSection === "checkin") ? (
          <div className="admin-assist-banner" role="status">
            Det här eventet delas med dig
            {sharedSelectedEvent?.sharedByName || sharedSelectedEvent?.sharedByOrganization ? (
              <>
                {" "}
                av{" "}
                {sharedSelectedEvent?.sharedByName ? <strong>{sharedSelectedEvent.sharedByName}</strong> : null}
                {sharedSelectedEvent?.sharedByName && sharedSelectedEvent?.sharedByOrganization ? ", " : null}
                {sharedSelectedEvent?.sharedByOrganization ? (
                  <strong>{sharedSelectedEvent.sharedByOrganization}</strong>
                ) : null}
              </>
            ) : null}
            . Du kan redigera det, men inte begära utbetalning.
          </div>
        ) : null}

        {token && selectedEventId && (adminSection === "bookings" || adminSection === "frontpage" || adminSection === "settings" || adminSection === "statistics" || adminSection === "checkin") ? (
          <nav className="admin-event-tabs" role="tablist" aria-label="Event">
            {[
              { id: "bookings", label: "Bokningar" },
              { id: "frontpage", label: "Framsida" },
              { id: "settings", label: "Eventinställningar" },
              { id: "statistics", label: "Statistik" },
              { id: "checkin", label: "QR-kod incheckning" }
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                className={`admin-event-tab ${adminSection === tab.id ? "is-active" : ""}`}
                aria-selected={adminSection === tab.id}
                onClick={() => {
                  if (adminSection === tab.id) return;
                  setAdminSection(tab.id);
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        ) : null}

        {adminSection !== "profile" && adminSection !== "payout" && adminSection !== "admin" && adminSection !== "help" && (statusMessage || error || (token && !selectedEventId)) ? (
          <div className="section">
            {statusMessage ? <p className="admin-error">{statusMessage}</p> : null}
            {error ? <p className="admin-error">{error}</p> : null}

            {token && !selectedEventId ? (
              <div className="admin-events">
                <div className="admin-events-top-row">
                  <div className="admin-info-text">
                    <p style={{ marginTop: 0, fontWeight: 600 }}>Skapa ditt nya event här!</p>
                    <ul style={{ marginBottom: 0, paddingLeft: "1.25rem" }}>
                      <li>Var noga med att ange rätt namn eftersom det inte går att ändra efteråt.</li>
                      <li>Ange specifikt datum för när ditt event äger rum.</li>
                      <li>Glöm inte att ha din profil uppdaterad med samtliga uppgifter innan du börjar skapa event.</li>
                      <li>I menyn efter att du har gått in på ditt skapade event kan du ändra färger, lägga till formulär, skapa biljetter och rabattkoder m.m.</li>
                      <li>När du är klar med ditt event – Klicka på Förhandsgranska event – Detta är också den länk som du skall dela med dig av för anmälan</li>
                    </ul>
                  </div>
                  <div className="admin-events-plan-wrap">
                    <div className="admin-events-plan-card admin-events-message-card">
                      <span className="admin-events-plan-label">Meddelande</span>
                      {(() => {
                        const badgeCount = organizerMessages.filter((message) => organizerMessageShowsBadge(message)).length;
                        const hasUnread = organizerMessages.some((message) => !message.openedAt);
                        const hasMessages = organizerMessages.length > 0;
                        return (
                          <button
                            type="button"
                            className={`admin-events-message-button${hasUnread ? " is-unread" : ""}`}
                            disabled={!hasMessages}
                            aria-label={
                              hasMessages
                                ? badgeCount > 0
                                  ? `Visa meddelanden, ${badgeCount} nya`
                                  : "Visa meddelanden"
                                : "Inga meddelanden"
                            }
                            onClick={() => {
                              openOrganizerMessages();
                            }}
                          >
                            <MessageEnvelopeIcon />
                            {badgeCount > 0 ? (
                              <span className="admin-events-message-badge">{badgeCount}</span>
                            ) : null}
                          </button>
                        );
                      })()}
                      {organizerMessages.length === 0 ? (
                        <span className="admin-events-date">Inga meddelanden</span>
                      ) : null}
                    </div>
                    <div className="admin-events-plan-card">
                      <span className="admin-events-plan-label">Abonnemang</span>
                      <span className={`admin-events-plan-badge subscription-plan-badge subscription-plan-badge-${normalizeSubscriptionPlan(activeSubscriptionPlan)}`}>
                        {formatAdminSubscriptionPlanLabel(activeSubscriptionPlan)}
                      </span>
                      {normalizeSubscriptionPlan(activeSubscriptionPlan) === "bas" ? (
                        <button
                          type="button"
                          className="admin-events-plan-update-link"
                          onClick={() => {
                            setAdminSection("profile");
                            loadProfile(token).catch(() => setError("Kunde inte ladda profilen."));
                          }}
                        >
                          Uppdatera
                        </button>
                      ) : null}
                      {normalizeSubscriptionPlan(activeSubscriptionPlan) === "premium" ? (
                        <div className="admin-events-premium-dates">
                          {profileForm.premium_avslut_requested_at && profileForm.premium_ends_at ? (
                            <span className="admin-events-date">Till {new Date(profileForm.premium_ends_at).toLocaleDateString("sv-SE", { year: "numeric", month: "short", day: "numeric" })}</span>
                          ) : (
                            <span className="admin-events-date">Tillsvidare</span>
                          )}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
                {organizerMessagesOpen
                  ? createPortal(
                      <div
                        className="modal-overlay"
                        style={{ zIndex: 10000 }}
                        onClick={() => setOrganizerMessagesOpen(false)}
                        role="presentation"
                      >
                        <div
                          className="modal admin-message-modal"
                          onClick={(event) => event.stopPropagation()}
                          role="dialog"
                          aria-modal="true"
                          aria-labelledby="organizer-messages-title"
                        >
                          <div className="modal-header">
                            <h3 id="organizer-messages-title">
                              {organizerMessages.length === 1 ? "Meddelande" : "Meddelanden"}
                            </h3>
                          </div>
                          <div className="modal-body">
                            {organizerMessages.map((message) => (
                              <article key={message.id} className="admin-message-item">
                                <div className="admin-message-item-head">
                                  <p className="muted admin-message-item-date">{formatMessageDay(message.createdAt)}</p>
                                  <button
                                    type="button"
                                    className="icon-button danger"
                                    aria-label="Ta bort meddelande"
                                    title="Ta bort meddelande"
                                    disabled={organizerMessageDismissingId === message.id}
                                    onClick={() => dismissOrganizerMessage(message.id)}
                                  >
                                    🗑
                                  </button>
                                </div>
                                <p className="admin-message-item-body">{message.body}</p>
                              </article>
                            ))}
                            {organizerMessageDismissError ? (
                              <p className="admin-error">{organizerMessageDismissError}</p>
                            ) : null}
                          </div>
                          <div className="modal-footer">
                            <button type="button" className="button" onClick={() => setOrganizerMessagesOpen(false)}>
                              OK
                            </button>
                          </div>
                        </div>
                      </div>,
                      document.body
                    )
                  : null}
                <h2>Dina event</h2>
                <form className="admin-form admin-new-event-form" onSubmit={handleEventSubmit}>
                  <div className="admin-new-event-row">
                    <label className="field admin-new-event-name">
                      <span className="field-label">Nytt event</span>
                      <input
                        name="name"
                        type="text"
                        value={eventForm.name}
                        onChange={handleEventChange}
                        placeholder="Namn på event"
                        required
                      />
                    </label>
                    <div className="admin-new-event-kind">
                      <label className="admin-new-event-radio">
                        <input
                          type="radio"
                          name="dateType"
                          checked={eventForm.dateType === "single"}
                          onChange={() => setEventFormDateType("single")}
                        />
                        <span>En dag</span>
                      </label>
                      <label className="admin-new-event-radio">
                        <input
                          type="radio"
                          name="dateType"
                          checked={eventForm.dateType === "range"}
                          onChange={() => setEventFormDateType("range")}
                        />
                        <span>Start–slut</span>
                      </label>
                    </div>
                    {eventForm.dateType === "single" ? (
                      <label className="field admin-new-event-date">
                        <span className="field-label">Datum</span>
                        <input
                          name="singleDate"
                          type="date"
                          value={eventForm.singleDate}
                          onChange={handleEventChange}
                          required
                        />
                      </label>
                    ) : (
                      <>
                        <label className="field admin-new-event-date">
                          <span className="field-label">Start</span>
                          <input
                            name="startDate"
                            type="date"
                            value={eventForm.startDate}
                            onChange={handleEventChange}
                            required
                          />
                        </label>
                        <label className="field admin-new-event-date">
                          <span className="field-label">Slut</span>
                          <input
                            name="endDate"
                            type="date"
                            value={eventForm.endDate}
                            onChange={handleEventChange}
                            required
                          />
                        </label>
                      </>
                    )}
                    <div className="admin-actions">
                      <button className="button" type="submit" disabled={eventLoading}>
                        Skapa event
                      </button>
                    </div>
                  </div>
                  {profileShowsVatRate ? (
                    <EventVatRateField
                      value={eventForm.vatRatePercent}
                      onChange={(percent) => setEventForm((prev) => ({ ...prev, vatRatePercent: percent }))}
                      onOpenHelp={() => setVatRateHelpOpen(true)}
                    />
                  ) : null}
                </form>
                {events.length > 0 ? (
                  <>
                  <div className="admin-event-list-filter">
                    <div className="field-row">
                      <label className="field">
                        <span className="field-label">Visa från</span>
                        <input
                          type="date"
                          value={eventListFrom}
                          onChange={(event) => setEventListFrom(event.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Visa till</span>
                        <input
                          type="date"
                          value={eventListTo}
                          onChange={(event) => setEventListTo(event.target.value)}
                        />
                      </label>
                      <div className="admin-actions">
                        <button
                          className="button button-outline"
                          type="button"
                          onClick={() => {
                            setEventListFrom(eventListFromOneYearAgo());
                            setEventListTo("");
                          }}
                        >
                          Ett år tillbaka
                        </button>
                        <button
                          className="button button-outline"
                          type="button"
                          onClick={() => {
                            setEventListFrom(defaultEventListFromDate());
                            setEventListTo("");
                          }}
                        >
                          Rensa filter
                        </button>
                      </div>
                    </div>
                    <p className="muted">
                      {!eventListTo && eventListFrom === defaultEventListFromDate()
                        ? "Visar event från tre veckor tillbaka och alla kommande."
                        : !eventListTo && eventListFrom === eventListFromOneYearAgo()
                          ? "Visar event från ett år tillbaka och alla kommande."
                          : "Visar event i det valda intervallet."}
                    </p>
                  </div>
                  {events.some((item) => eventMatchesDateFilter(item, eventListFrom, eventListTo)) ? (
                  <div className="partner-grid admin-event-grid">
                    {events.filter((item) => eventMatchesDateFilter(item, eventListFrom, eventListTo)).map((item) => {
                      const isActive = String(selectedEventId) === String(item.id);
                      const formatEventDateShort = (dateStr) => {
                        if (!dateStr) return null;
                        const d = new Date(`${String(dateStr).slice(0, 10)}T12:00:00`);
                        if (Number.isNaN(d.getTime())) return null;
                        return d.toLocaleDateString("sv-SE", { day: "numeric", month: "long" });
                      };
                      const startLabel = formatEventDateShort(item.event_start_date);
                      const endLabel = formatEventDateShort(item.event_end_date);
                      const dateLabel =
                        startLabel && endLabel && String(item.event_start_date).slice(0, 10) !== String(item.event_end_date).slice(0, 10)
                          ? `${startLabel} – ${endLabel}`
                          : startLabel;
                      return (
                        <div
                          key={item.id}
                          role="button"
                          tabIndex={0}
                          className={`partner-card admin-event-card ${isActive ? "is-active" : ""}`}
                          onClick={() => openOwnEvent(item)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              openOwnEvent(item);
                            }
                          }}
                        >
                          {Number(item.newBookingCount) > 0 ? (
                            <span className="admin-event-new-bookings">
                              <svg className="admin-event-new-bookings-icon" viewBox="0 0 32 32" aria-hidden="true">
                                <path
                                  className="admin-event-bell-wave admin-event-bell-wave-1"
                                  d="M24.2 9.2c1.5 1.7 2.3 3.8 2.3 6"
                                  fill="none"
                                  stroke="#7dd3f7"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                />
                                <path
                                  className="admin-event-bell-wave admin-event-bell-wave-2"
                                  d="M26.8 6.6c2.3 2.6 3.5 5.6 3.5 8.8"
                                  fill="none"
                                  stroke="#7dd3f7"
                                  strokeWidth="1.6"
                                  strokeLinecap="round"
                                />
                                <g className="admin-event-bell">
                                  <path
                                    fill="#556678"
                                    d="M16 3.4a1.35 1.35 0 0 1 1.35 1.35v.55A6.7 6.7 0 0 1 22.9 12v3.1l1.7 2.9a1.15 1.15 0 0 1-1 1.75H8.4a1.15 1.15 0 0 1-1-1.75l1.7-2.9V12a6.7 6.7 0 0 1 5.55-6.7v-.55A1.35 1.35 0 0 1 16 3.4z"
                                  />
                                  <circle cx="16" cy="22.7" r="2.05" fill="#7dd3f7" />
                                </g>
                              </svg>
                              <span className="admin-event-new-bookings-count">
                                {item.newBookingCount > 99 ? "99+" : item.newBookingCount}
                              </span>
                              <span className="admin-event-new-bookings-toast" role="tooltip">
                                {item.newBookingCount === 1
                                  ? "1 ny anmälan"
                                  : `${item.newBookingCount} nya anmälningar`}
                              </span>
                              <span className="sr-only">
                                {item.newBookingCount === 1
                                  ? "1 ny anmälan sedan senaste inloggningen"
                                  : `${item.newBookingCount} nya anmälningar sedan senaste inloggningen`}
                              </span>
                            </span>
                          ) : null}
                          <button
                            type="button"
                            className="icon-button admin-event-delete"
                            onClick={(event) => {
                              event.stopPropagation();
                              handleEventDelete(item);
                            }}
                            aria-label={`Ta bort ${item.name}`}
                          >
                          ✕
                          </button>
                          <div className="admin-event-icon" aria-hidden="true">
                            📅
                          </div>
                          <div className="partner-name admin-event-name">{item.name}</div>
                          {dateLabel ? (
                            <div className="admin-event-date">{dateLabel}</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  ) : (
                    <p className="muted">Inga event i det valda intervallet.</p>
                  )}
                  </>
                ) : (
                  <p className="muted">Inga event skapade ännu.</p>
                )}
                {isAdminUser ? (
                  <div className="admin-org-events">
                    <h2>Organisationers event</h2>
                    <p className="muted">
                      Välj en organisation för att öppna och redigera dess event. Funktionen finns bara för kontot admin.
                    </p>
                    <label className="field admin-org-events-select">
                      <span className="field-label">Organisation</span>
                      <select
                        value={assistOrgUserId}
                        onChange={(event) => {
                          const nextUserId = event.target.value;
                          setAssistOrgUserId(nextUserId);
                          const row = adminOrganizations.find((item) => String(item.userId) === nextUserId);
                          setAssistOrgLabel(row ? organizationOptionLabel(row) : "");
                          loadOrganizationEvents(nextUserId);
                        }}
                        aria-label="Välj organisation"
                      >
                        <option value="">Välj organisation</option>
                        {adminOrganizations
                          .filter((row) => row.userId != null && Number(row.userId) !== Number(adminUserId))
                          .map((row) => (
                            <option key={row.profileId || row.userId} value={String(row.userId)}>
                              {organizationOptionLabel(row)}
                            </option>
                          ))}
                      </select>
                    </label>
                    {adminOrganizationsLoading && adminOrganizations.length === 0 ? (
                      <p className="muted">Laddar organisationer…</p>
                    ) : null}
                    {assistEventsError ? <p className="admin-error">{assistEventsError}</p> : null}
                    {assistOrgUserId && assistEventsLoading ? <p className="muted">Laddar event…</p> : null}
                    {assistOrgUserId && !assistEventsLoading && !assistEventsError && assistEvents.length === 0 ? (
                      <p className="muted">Organisationen har inga event.</p>
                    ) : null}
                    {assistEvents.length > 0 ? (
                      <div className="partner-grid admin-event-grid">
                        {assistEvents.map((item) => {
                          const dateLabel = formatAdminEventDateLabel(item.event_start_date, item.event_end_date);
                          return (
                            <div
                              key={item.id}
                              role="button"
                              tabIndex={0}
                              className="partner-card admin-event-card"
                              onClick={() => {
                                setAssistedEvent(item);
                                setSelectedEventId(String(item.id));
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" || event.key === " ") {
                                  event.preventDefault();
                                  setAssistedEvent(item);
                                  setSelectedEventId(String(item.id));
                                }
                              }}
                            >
                              <div className="admin-event-icon" aria-hidden="true">
                                📅
                              </div>
                              <div className="partner-name admin-event-name">{item.name}</div>
                              {dateLabel && dateLabel !== "–" ? <div className="admin-event-date">{dateLabel}</div> : null}
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {sharedEvents.length > 0 ? (
                  <div className="admin-shared-events">
                    <h2>Event som delas med dig</h2>
                    <p className="muted">
                      Du kan öppna och redigera dessa event. Utbetalning kan bara begäras av ägaren.
                    </p>
                    <div className="admin-event-list-filter">
                      <div className="field-row">
                        <label className="field">
                          <span className="field-label">Visa från</span>
                          <input
                            type="date"
                            value={sharedEventListFrom}
                            onChange={(event) => setSharedEventListFrom(event.target.value)}
                          />
                        </label>
                        <label className="field">
                          <span className="field-label">Visa till</span>
                          <input
                            type="date"
                            value={sharedEventListTo}
                            onChange={(event) => setSharedEventListTo(event.target.value)}
                          />
                        </label>
                        <div className="admin-actions">
                          <button
                            className="button button-outline"
                            type="button"
                            onClick={() => {
                              setSharedEventListFrom(eventListFromOneYearAgo());
                              setSharedEventListTo("");
                            }}
                          >
                            Ett år tillbaka
                          </button>
                          <button
                            className="button button-outline"
                            type="button"
                            onClick={() => {
                              setSharedEventListFrom("");
                              setSharedEventListTo("");
                            }}
                          >
                            Visa alla
                          </button>
                          <button
                            className="button button-outline"
                            type="button"
                            onClick={() => {
                              setSharedEventListFrom(sharedEventListFromDate());
                              setSharedEventListTo("");
                            }}
                          >
                            Rensa filter
                          </button>
                        </div>
                      </div>
                      <p className="muted">
                        {!sharedEventListTo && sharedEventListFrom === sharedEventListFromDate()
                          ? "Visar event från tre månader tillbaka och alla kommande."
                          : !sharedEventListFrom && !sharedEventListTo
                            ? "Visar alla event som delas med dig."
                            : "Visar event i det valda intervallet."}
                      </p>
                    </div>
                    {sharedEvents.some((item) => eventMatchesDateFilter(item, sharedEventListFrom, sharedEventListTo)) ? (
                    <div className="partner-grid admin-event-grid">
                      {sharedEvents.filter((item) => eventMatchesDateFilter(item, sharedEventListFrom, sharedEventListTo)).map((item) => {
                        const dateLabel = formatAdminEventDateLabel(item.event_start_date, item.event_end_date);
                        return (
                          <div
                            key={item.id}
                            role="button"
                            tabIndex={0}
                            className="partner-card admin-event-card"
                            onClick={() => openOwnEvent(item)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" || event.key === " ") {
                                event.preventDefault();
                                openOwnEvent(item);
                              }
                            }}
                          >
                            {Number(item.newBookingCount) > 0 ? (
                              <span className="admin-event-new-bookings">
                                <svg className="admin-event-new-bookings-icon" viewBox="0 0 32 32" aria-hidden="true">
                                  <path
                                    className="admin-event-bell-wave admin-event-bell-wave-1"
                                    d="M24.2 9.2c1.5 1.7 2.3 3.8 2.3 6"
                                    fill="none"
                                    stroke="#7dd3f7"
                                    strokeWidth="1.6"
                                    strokeLinecap="round"
                                  />
                                  <path
                                    className="admin-event-bell-wave admin-event-bell-wave-2"
                                    d="M26.8 6.6c2.3 2.6 3.5 5.6 3.5 8.8"
                                    fill="none"
                                    stroke="#7dd3f7"
                                    strokeWidth="1.6"
                                    strokeLinecap="round"
                                  />
                                  <g className="admin-event-bell">
                                    <path
                                      fill="#556678"
                                      d="M16 3.4a1.35 1.35 0 0 1 1.35 1.35v.55A6.7 6.7 0 0 1 22.9 12v3.1l1.7 2.9a1.15 1.15 0 0 1-1 1.75H8.4a1.15 1.15 0 0 1-1-1.75l1.7-2.9V12a6.7 6.7 0 0 1 5.55-6.7v-.55A1.35 1.35 0 0 1 16 3.4z"
                                    />
                                    <circle cx="16" cy="22.7" r="2.05" fill="#7dd3f7" />
                                  </g>
                                </svg>
                                <span className="admin-event-new-bookings-count">
                                  {item.newBookingCount > 99 ? "99+" : item.newBookingCount}
                                </span>
                                <span className="sr-only">
                                  {item.newBookingCount === 1
                                    ? "1 ny anmälan sedan senaste inloggningen"
                                    : `${item.newBookingCount} nya anmälningar sedan senaste inloggningen`}
                                </span>
                              </span>
                            ) : null}
                            <div className="admin-event-icon" aria-hidden="true">
                              📅
                            </div>
                            <div className="partner-name admin-event-name">{item.name}</div>
                            {dateLabel && dateLabel !== "–" ? <div className="admin-event-date">{dateLabel}</div> : null}
                            <div className="admin-event-shared-by">
                              {item.sharedByName ? (
                                <div className="admin-event-date">Delas av {item.sharedByName}</div>
                              ) : null}
                              {item.sharedByOrganization ? (
                                <div className="admin-event-date">{item.sharedByOrganization}</div>
                              ) : null}
                              {!item.sharedByName && !item.sharedByOrganization ? (
                                <div className="admin-event-date">Delas med dig</div>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    ) : (
                      <p className="muted">Inga event i det valda intervallet.</p>
                    )}
                  </div>
                ) : null}
              </div>
          ) : null}
          </div>
        ) : null}

          {token && selectedEventId && adminSection === "checkin" ? (
            <div className="section admin-checkin-access">
              <h2>QR-kod incheckning</h2>
              <p className="muted">
                Skicka länken till den som ska hjälpa till i dörren. Pinkoden fylls i en gång på den mobilen.
                Länken ger bara incheckning för det här eventet, inte resten av admin. Den fungerar från två dagar före
                eventet och till och med eventets sista dag.
              </p>
              {selectedEvent ? (
                <a
                  className="button admin-checkin-access-start"
                  href={`/admin/check-in?eventId=${encodeURIComponent(selectedEvent.id)}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Starta QR-incheckning från denna enhet
                </a>
              ) : null}
              {checkInAccessError ? <p className="admin-error">{checkInAccessError}</p> : null}
              {checkInAccess ? (
                <>
                  <div className="admin-checkin-access-link-block">
                    <label className="field admin-checkin-access-link">
                      <span className="field-label">Länk</span>
                      <div className="field-with-action field-with-copy">
                        <input
                          type="text"
                          readOnly
                          size={`${window.location.origin}${checkInAccess.path}`.length}
                          value={`${window.location.origin}${checkInAccess.path}`}
                          aria-label="Länk till incheckning"
                        />
                        <CopyEventUrlButton url={`${window.location.origin}${checkInAccess.path}`} />
                      </div>
                    </label>
                  </div>
                  <div className="admin-checkin-access-pin">
                    <span className="field-label">Pinkod</span>
                    <strong>{checkInAccess.pin}</strong>
                    <CopyEventUrlButton url={checkInAccess.pin} />
                  </div>
                  <p className="muted">
                    {checkInAccess.locked
                      ? "Länken är låst efter 10 felaktiga försök. Skapa en ny länk och pinkod."
                      : `${checkInAccess.attemptsLeft} försök kvar innan länken låses. En lyckad inloggning nollställer räknaren.`}
                  </p>
                  <CheckInLinkQr url={`${window.location.origin}${checkInAccess.path}`} />
                  <button
                    type="button"
                    className="button admin-checkin-access-regenerate"
                    disabled={checkInAccessBusy}
                    onClick={() => setCheckInRegenerateConfirm(true)}
                  >
                    {checkInAccessBusy ? "Skapar…" : "Skapa ny länk och pinkod"}
                  </button>
                  <label className="field admin-checkin-access-mail">
                    <span className="field-label">Skicka via e-post</span>
                    <div className="field-with-action">
                      <input
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={checkInMailTo}
                        placeholder="namn@exempel.se"
                        aria-label="E-postadress som ska få länken och pinkoden"
                        onChange={(event) => {
                          setCheckInMailTo(event.target.value);
                          setCheckInMailMessage("");
                          setCheckInMailError("");
                        }}
                      />
                      <button
                        type="button"
                        className="button button-small"
                        disabled={checkInMailBusy || !checkInMailTo.trim()}
                        onClick={() => {
                          const email = checkInMailTo.trim();
                          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                            setCheckInMailError("Ange en giltig e-postadress.");
                            setCheckInMailMessage("");
                            return;
                          }
                          setCheckInMailBusy(true);
                          setCheckInMailError("");
                          setCheckInMailMessage("");
                          fetch(`${API_BASE}/admin/events/${selectedEventId}/check-in-access/email`, {
                            method: "POST",
                            headers: {
                              Authorization: `Bearer ${token}`,
                              "Content-Type": "application/json"
                            },
                            body: JSON.stringify({ email })
                          })
                            .then(async (res) => {
                              const data = await res.json().catch(() => ({}));
                              if (!res.ok || !data.ok) {
                                throw new Error(data.error || "Kunde inte skicka e-posten.");
                              }
                              setCheckInMailMessage(`Länk och pinkod har skickats till ${email}.`);
                            })
                            .catch((err) => setCheckInMailError(err.message || "Kunde inte skicka e-posten."))
                            .finally(() => setCheckInMailBusy(false));
                        }}
                      >
                        {checkInMailBusy ? "Skickar…" : "Skicka"}
                      </button>
                    </div>
                    <span className="muted">Mottagaren får den här länken och pinkoden.</span>
                    {checkInMailError ? <span className="admin-error">{checkInMailError}</span> : null}
                    {checkInMailMessage ? <span className="muted">{checkInMailMessage}</span> : null}
                  </label>
                  {checkInRegenerateConfirm ? (
                    <div
                      className="toaster-overlay"
                      onClick={() => !checkInAccessBusy && setCheckInRegenerateConfirm(false)}
                      aria-hidden="false"
                    >
                      <div
                        className="toaster toaster-confirm"
                        onClick={(event) => event.stopPropagation()}
                        role="dialog"
                        aria-labelledby="checkin-regenerate-title"
                        aria-modal="true"
                      >
                        <h3 id="checkin-regenerate-title" className="toaster-title">Skapa ny länk och pinkod</h3>
                        <p className="toaster-message">
                          En ny länk och en ny pinkod ersätter de nuvarande. Den gamla länken slutar fungera.
                        </p>
                        {checkInAccessError ? <p className="admin-error">{checkInAccessError}</p> : null}
                        <div className="toaster-actions">
                          <button
                            type="button"
                            className="button button-outline"
                            onClick={() => setCheckInRegenerateConfirm(false)}
                            disabled={checkInAccessBusy}
                          >
                            Avbryt
                          </button>
                          <button
                            type="button"
                            className="button"
                            disabled={checkInAccessBusy}
                            onClick={() => {
                              setCheckInAccessBusy(true);
                              setCheckInAccessError("");
                              fetch(`${API_BASE}/admin/events/${selectedEventId}/check-in-access`, {
                                method: "POST",
                                headers: { Authorization: `Bearer ${token}` }
                              })
                                .then(async (res) => {
                                  const data = await res.json().catch(() => ({}));
                                  if (!res.ok || !data.ok) {
                                    throw new Error(data.error || "Kunde inte skapa en ny länk.");
                                  }
                                  setCheckInAccess(data);
                                  setCheckInRegenerateConfirm(false);
                                  setCheckInMailMessage("");
                                })
                                .catch((err) => setCheckInAccessError(err.message || "Kunde inte skapa en ny länk."))
                                .finally(() => setCheckInAccessBusy(false));
                            }}
                          >
                            {checkInAccessBusy ? "Skapar…" : "Skapa ny"}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </>
              ) : checkInAccessError ? null : (
                <p className="muted">Laddar länk…</p>
              )}
            </div>
          ) : null}

          {token && selectedEventId && adminSection === "bookings" ? (
            <div className="section admin-bookings">
              <div className="admin-bookings-event-head">
                {selectedEvent?.name ? (
                  <h2 className="admin-bookings-event-name">{selectedEvent.name}</h2>
                ) : (
                  <span />
                )}
                {ownSelectedEvent ? (
                  <button
                    type="button"
                    className={`button button-outline admin-share-event-button${eventShares.length > 0 ? " is-active" : ""}`}
                    aria-label={
                      eventShares.length > 0
                        ? `Dela eventbehörighet, delas med ${eventShares.length} ${eventShares.length === 1 ? "konto" : "konton"}`
                        : "Dela eventbehörighet"
                    }
                    title={
                      eventShares.length > 0
                        ? `Delas med ${eventShares.length} ${eventShares.length === 1 ? "konto" : "konton"}`
                        : "Dela eventbehörighet"
                    }
                    onClick={() => {
                      setShareEmail("");
                      setShareError("");
                      setShareNotice("");
                      setShareModalOpen(true);
                      loadEventShares(selectedEventId);
                    }}
                  >
                    <ShareEventIcon />
                    Dela eventbehörighet
                    {eventShares.length > 0 ? (
                      <span className="admin-share-event-count">{eventShares.length}</span>
                    ) : null}
                  </button>
                ) : null}
              </div>
              <div className="admin-event-url-row">
                <label className="field">
                  <span className="field-label">Sidans URL</span>
                  <div className="field-with-action field-with-copy">
                    <input
                      type="text"
                      readOnly
                      value={selectedEvent?.slug ? `${window.location.origin}/e/${selectedEvent.slug}` : ""}
                      className="admin-event-url-input"
                      aria-label="Eventets webbadress"
                    />
                    <CopyEventUrlButton url={selectedEvent?.slug ? `${window.location.origin}/e/${selectedEvent.slug}` : ""} />
                  </div>
                </label>
              </div>
              <div className="admin-bookings-heading-row">
                <h2>Bokningar</h2>
                <button
                  type="button"
                  className="icon-button admin-bookings-info-button"
                  onClick={() => setBookingsInfoModalOpen(true)}
                  aria-label="Visa information om betalning, återbetalning och makulering"
                  title="Hur fungerar betalning, återbetalning och makulering?"
                >
                  ℹ
                </button>
              </div>
              <EventOverviewStats
                paidCount={paidCount}
                freeCount={freeCount}
                totalCount={totalBookingCount}
                revenueText={paidTotalText}
                vatLabel={bookingsVatRateLabel}
                pageViews={adminEventViews}
                onMoreClick={() => {
                  setAdminSection("statistics");
                  window.scrollTo({ top: 0, behavior: "smooth" });
                }}
              />
              <div className="admin-actions admin-bookings-toolbar">
                <label className="field admin-bookings-search">
                  <span className="field-label">Sök i listan</span>
                  <input
                    type="search"
                    value={bookingsSearchQuery}
                    onChange={(event) => setBookingsSearchQuery(event.target.value)}
                    placeholder="Namn, e-post, organisation, biljett, ordernr, rabattkod…"
                    aria-label="Sök i bokningslistan"
                  />
                </label>
                {bookingsSearchQuery.trim() || choiceFilterActive ? (
                  <p className="muted admin-bookings-search-meta">
                    Visar {sortedBookings.length} av {bookings.length} bokningar
                  </p>
                ) : null}
                <button
                  className="button button-outline"
                  type="button"
                  onClick={handleRefreshBookingsList}
                  disabled={bookingsRefreshLoading}
                >
                  {bookingsRefreshLoading ? "Uppdaterar…" : "Uppdatera lista"}
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => {
                    setExcelSplitChoices(false);
                    setExcelExportOpen(true);
                  }}
                >
                  Exportera Excel
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => {
                    setBookingsPdfFields(BOOKINGS_PDF_DEFAULT_FIELDS);
                    setBookingsPdfModalOpen(true);
                  }}
                  disabled={bookingsPdfExporting}
                >
                  {bookingsPdfExporting ? "Skapar PDF…" : "Exportera PDF"}
                </button>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => setBookingColumnModalOpen(true)}
                >
                  Visa/dölj kolumner
                </button>
              </div>
              <div className="table-wrap admin-table-wide">
                <table className="table">
                  <thead>
                    <tr>
                      {bookingColumnVisibility.name ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "name" ? "is-active" : ""}`}
                            onClick={() => handleSort("name")}
                          >
                            Namn
                            {sort.key === "name" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.email ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "email" ? "is-active" : ""}`}
                            onClick={() => handleSort("email")}
                          >
                            Email
                            {sort.key === "email" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.city ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "city" ? "is-active" : ""}`}
                            onClick={() => handleSort("city")}
                          >
                            Ort
                            {sort.key === "city" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.phone ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "phone" ? "is-active" : ""}`}
                            onClick={() => handleSort("phone")}
                          >
                            Telnr
                            {sort.key === "phone" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.organization ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "organization" ? "is-active" : ""}`}
                            onClick={() => handleSort("organization")}
                          >
                            Organisation
                            {sort.key === "organization" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.ticket ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "ticket" ? "is-active" : ""}`}
                            onClick={() => handleSort("ticket")}
                          >
                            Biljett
                            {sort.key === "ticket" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {/* Sponsring, Hjälpa till och Monterbord är borttagna */}
                      {bookingColumnVisibility.terms ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "terms" ? "is-active" : ""}`}
                            onClick={() => handleSort("terms")}
                          >
                            Villkor
                            {sort.key === "terms" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.payment_status ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "payment_status" ? "is-active" : ""}`}
                            onClick={() => handleSort("payment_status")}
                          >
                            Betalning
                            {sort.key === "payment_status" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.pris ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "pris" ? "is-active" : ""}`}
                            onClick={() => handleSort("pris")}
                          >
                            Pris
                            {sort.key === "pris" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.discount_code ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "discount_code" ? "is-active" : ""}`}
                            onClick={() => handleSort("discount_code")}
                          >
                            Rabattkod
                            {sort.key === "discount_code" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {bookingColumnVisibility.order_number ? (
                        <th>Ordernummer</th>
                      ) : null}
                      {bookingColumnVisibility.checked_in ? <th>Incheckad</th> : null}
                      {bookingColumnVisibility.created_at ? (
                        <th>
                          <button
                            type="button"
                            className={`sort-button ${sort.key === "created_at" ? "is-active" : ""}`}
                            onClick={() => handleSort("created_at")}
                          >
                            Skapad
                            {sort.key === "created_at" ? (
                              <span className="sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>
                            ) : null}
                          </button>
                        </th>
                      ) : null}
                      {listableCustomFieldsAdmin.map((field) =>
                        bookingCustomFieldVisibility[String(field.id)] === true ? (
                          <th key={`custom-header-${field.id}`}>
                            <div className="choice-col-head">
                              <span>{field.label}</span>
                              <ChoiceColumnFilter
                                field={field}
                                rules={choiceColumnFilters[String(field.id)]}
                                open={openChoiceFilterId === String(field.id)}
                                menuRef={choiceFilterMenuRef}
                                onToggle={() =>
                                  setOpenChoiceFilterId((current) =>
                                    current === String(field.id) ? null : String(field.id)
                                  )
                                }
                                onCycle={(option) => {
                                  setChoiceColumnFilters((prev) => {
                                    const fieldKey = String(field.id);
                                    const fieldRules = { ...(prev[fieldKey] || {}) };
                                    const current = fieldRules[option];
                                    if (!current) fieldRules[option] = "must";
                                    else if (current === "must") fieldRules[option] = "exclude";
                                    else delete fieldRules[option];
                                    const next = { ...prev };
                                    if (Object.keys(fieldRules).length === 0) delete next[fieldKey];
                                    else next[fieldKey] = fieldRules;
                                    return next;
                                  });
                                }}
                                onClear={() => {
                                  setChoiceColumnFilters((prev) => {
                                    const next = { ...prev };
                                    delete next[String(field.id)];
                                    return next;
                                  });
                                }}
                              />
                            </div>
                          </th>
                        ) : null
                      )}
                      <th className="admin-booking-void-header" aria-label="Åtgärd">
                        Åtgärd
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                  {sortedBookings.length === 0 ? (
                      <tr>
                        <td
                          colSpan={
                            Object.values(bookingColumnVisibility).filter(Boolean).length +
                            listableCustomFieldsAdmin.filter(
                              (field) => bookingCustomFieldVisibility[String(field.id)] === true
                            ).length +
                            1
                          }
                          className="muted"
                        >
                          {bookings.length === 0
                            ? "Inga bokningar ännu."
                            : "Inga bokningar matchar filtret."}
                        </td>
                      </tr>
                    ) : (
                    pagedBookings.map((booking) => (
                        <tr key={booking.id} className={booking.voided_at ? "admin-booking-row-voided" : ""}>
                          {bookingColumnVisibility.name ? <td>{booking.name}</td> : null}
                          {bookingColumnVisibility.email ? <td>{booking.email}</td> : null}
                          {bookingColumnVisibility.city ? <td>{booking.city}</td> : null}
                          {bookingColumnVisibility.phone ? <td>{booking.phone}</td> : null}
                          {bookingColumnVisibility.organization ? <td>{booking.organization}</td> : null}
                          {bookingColumnVisibility.ticket ? <td>{booking.ticket || "-"}</td> : null}
                          {bookingColumnVisibility.terms ? <td>{booking.terms ? "Ja" : "Nej"}</td> : null}
                          {bookingColumnVisibility.payment_status ? (
                            <td className="admin-booking-payment-cell">
                              <div className="admin-booking-payment-badges">
                                {getBookingStatusBadges(booking).map((badge, index) => (
                                  <span
                                    key={`${booking.id}-status-${index}`}
                                    className={`status-pill admin-booking-payment-pill status-payment-${badge.variant}`}
                                    title={badge.title}
                                  >
                                    {badge.label}
                                  </span>
                                ))}
                              </div>
                            </td>
                          ) : null}
                          {bookingColumnVisibility.pris ? (
                            <td>
                              {formatPriceValue(booking.pris)}
                              {getBookingRefundAmount(booking) > 0 ? (
                                <div className="admin-booking-refunded-note">
                                  {getBookingRefundAmount(booking).toLocaleString("sv-SE", {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2
                                  })}{" "}
                                  SEK återbetalt
                                </div>
                              ) : null}
                            </td>
                          ) : null}
                          {bookingColumnVisibility.discount_code ? (
                            <td>{booking.discount_code || "–"}</td>
                          ) : null}
                          {bookingColumnVisibility.order_number ? (
                            <td>{booking.order_number || "–"}</td>
                          ) : null}
                          {bookingColumnVisibility.checked_in ? (
                            <td className="admin-booking-checkin-cell">
                              {booking.checked_in_at ? (
                                <span className="admin-booking-checked" title={new Date(booking.checked_in_at).toLocaleString("sv-SE")}>
                                  ✓
                                </span>
                              ) : null}
                            </td>
                          ) : null}
                          {bookingColumnVisibility.created_at ? (
                            <td>
                              {booking.created_at
                                ? new Date(booking.created_at).toLocaleString("sv-SE")
                                : ""}
                            </td>
                          ) : null}
                          {listableCustomFieldsAdmin.map((field) =>
                            bookingCustomFieldVisibility[String(field.id)] === true ? (
                              <td key={`custom-${booking.id}-${field.id}`}>
                                {getBookingCustomFieldValue(booking, field)}
                              </td>
                            ) : null
                          )}
                          <td className="admin-booking-void-cell">
                            <div className="admin-booking-action-icons">
                              <button
                                type="button"
                                className="admin-booking-receipt-button"
                                title="Visa kvitto"
                                aria-label="Visa kvitto"
                                onClick={() => openReceiptModal(booking)}
                              >
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <path d="M6 2.75h12a1 1 0 0 1 1 1v17.1l-2.1-1.15-2.1 1.15-2.1-1.15-2.1 1.15-2.1-1.15-2.5 1.35V3.75a1 1 0 0 1 1-1z" />
                                  <line x1="8.5" y1="7.5" x2="15.5" y2="7.5" />
                                  <line x1="8.5" y1="11" x2="15.5" y2="11" />
                                  <line x1="8.5" y1="14.5" x2="13" y2="14.5" />
                                </svg>
                              </button>
                              {booking.voided_at ? (
                                <button
                                  type="button"
                                  className="admin-booking-void-button is-voided"
                                  title="Makulerad – klicka för att ångra"
                                  aria-label="Ångra makulering"
                                  onClick={() => handleVoidBooking(booking, false)}
                                >
                                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <polyline points="9 14 4 9 9 4" />
                                    <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                                  </svg>
                                </button>
                              ) : (
                                <>
                                  {canRefundBooking(booking) ? (
                                    selectedEventRefundLockedByPayout ? (
                                      <span
                                        className="admin-booking-void-button is-locked"
                                        title="Återbetalning låst – utbetalning är begärd eller genomförd för eventet"
                                        aria-label="Återbetalning låst"
                                      >
                                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                                          <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                                        </svg>
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        className="admin-booking-refund-button"
                                        title="Återbetala biljett (pengar tillbaka via Mollie, status sätts till Återbetald)"
                                        aria-label="Återbetala biljett"
                                        onClick={() => openRefundModal(booking)}
                                      >
                                        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                                          <path d="M3 3v5h5" />
                                          <text x="12.5" y="15.5" fontSize="8.5" fontWeight="700" textAnchor="middle" fill="currentColor" stroke="none">kr</text>
                                        </svg>
                                      </button>
                                    )
                                  ) : null}
                                  <button
                                    type="button"
                                    className="admin-booking-void-button"
                                    title="Makulera anmälan"
                                    aria-label="Makulera anmälan"
                                    onClick={() => handleVoidBooking(booking, true)}
                                  >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                      <circle cx="12" cy="12" r="10" />
                                      <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
                                    </svg>
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            {bookingsInfoModalOpen ? (
              <div className="modal-overlay" onClick={() => setBookingsInfoModalOpen(false)}>
                <div
                  className="modal admin-bookings-info-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="bookings-info-title"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="modal-header">
                    <h3 id="bookings-info-title">Betalning, återbetalning och makulering</h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setBookingsInfoModalOpen(false)}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="modal-body admin-bookings-info-content">
                    <section>
                      <h4>Status i listan</h4>
                      <ul>
                        <li>
                          <strong>Betald</strong> – biljetten är betald via Mollie och räknas med i intäkter och
                          utbetalningar.
                        </li>
                        <li>
                          <strong>Delåterbetald</strong> – en del av biljettpriset har återbetalats. Det återbetalda
                          beloppet dras av i intäkter och utbetalningar.
                        </li>
                        <li>
                          <strong>Återbetald</strong> – hela biljettpriset har återbetalats och räknas inte längre med
                          i intäkter eller utbetalningar.
                        </li>
                        <li>
                          <strong>Makulerad</strong> – administrativ markering i listan. Makulerade anmälningar räknas
                          inte med i antal betalande, antal gratis eller totalt antal.
                        </li>
                      </ul>
                      <p className="field-hint">
                        En post kan ha flera statusar samtidigt, till exempel <strong>Betald</strong> och{" "}
                        <strong>Makulerad</strong>.
                      </p>
                    </section>
                    <section>
                      <h4>Åtgärdskolumnen längst till höger</h4>
                      <ul>
                        <li>
                          <strong>Kvitto</strong> (kvittoikon) – visar uträkningen för just den bokningen. Därifrån
                          kan du skicka kvittot igen till den registrerade e-postadressen.
                        </li>
                        <li>
                          <strong>Återbetala</strong> (ikon med cirkelpil och kr) – öppnar dialog där du anger belopp.
                          Pengarna går tillbaka via Mollie till kundens betalsätt. Detta kan inte ångras i systemet.
                        </li>
                        <li>
                          <strong>Makulera</strong> (förbudscirkel) – markerar anmälan som makulerad i listan. Posten
                          ligger kvar men visas överstruken med statusen Makulerad.
                        </li>
                        <li>
                          <strong>Ångra makulering</strong> (bakåtpil) – tar bort makuleringsmarkeringen. Visas bara
                          på makulerade poster.
                        </li>
                      </ul>
                    </section>
                    <section>
                      <h4>Intäkter och utbetalningar</h4>
                      <ul>
                        <li>
                          Summeringen ovanför listan baseras på betalda biljetter minus eventuella
                          återbetalningar (<em>Antal betalande</em> och <em>Totala intäkter</em>).
                          <em>Antal gratis</em> räknar bekräftade anmälningar med biljettpris 0 kr samt helt
                          återbetalda biljetter (som inte är makulerade).
                          <em>Totalt antal</em> är summan av betalande och gratis. Makulerade anmälningar räknas inte med.
                        </li>
                        <li>
                          Delåterbetalda biljetter räknas kvar under <em>Antal betalande</em> så länge det återstår
                          intäkt efter återbetalningen.
                        </li>
                        <li>
                          <em>Totala intäkter</em> baseras fortfarande på betalda biljetter minus återbetalningar och
                          påverkas inte av makulering (samma som vid utbetalning).
                        </li>
                        <li>
                          Om utbetalning redan är begärd eller genomförd för eventet är återbetalning låst. Makulering
                          går fortfarande att göra och ångra.
                        </li>
                      </ul>
                    </section>
                    <section>
                      <h4>Pris-kolumnen</h4>
                      <p>
                        Under biljettpriset visas texten <em>X,XX SEK återbetalt</em> om en hel- eller delåterbetalning
                        har gjorts.
                      </p>
                    </section>
                  </div>
                  <div className="modal-footer">
                    <button
                      type="button"
                      className="button"
                      onClick={() => setBookingsInfoModalOpen(false)}
                    >
                      Stäng
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {refundModal ? (
              <div className="toaster-overlay" onClick={() => !refundSubmitting && setRefundModal(null)}>
                <div
                  className="toaster admin-refund-toaster"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="refund-dialog-title"
                  onClick={(e) => e.stopPropagation()}
                >
                  <h3 id="refund-dialog-title" className="toaster-title">
                    Återbetala biljett
                  </h3>
                  {refundModal.loading ? (
                    <p className="muted">Kontrollerar betalning…</p>
                  ) : refundModal.error && !refundModal.eligibility ? (
                    <p className="field-hint field-hint-error">{refundModal.error}</p>
                  ) : refundModal.eligibility ? (
                    <>
                      <p className="toaster-message">
                        <strong>{refundModal.booking.name}</strong>
                        {refundModal.booking.email ? ` (${refundModal.booking.email})` : ""}
                        <br />
                        Biljett: {refundModal.booking.ticket || "–"}
                        <br />
                        Biljettpris:{" "}
                        {Number(refundModal.eligibility.ticketPrice).toLocaleString("sv-SE", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2
                        })}{" "}
                        SEK
                      </p>
                      {refundModal.eligibility.cartNote ? (
                        <p className="field-hint admin-refund-cart-note">{refundModal.eligibility.cartNote}</p>
                      ) : null}
                      <p className="field-hint">
                        Max för denna biljett:{" "}
                        <strong>
                          {Number(refundModal.eligibility.maxRefundAmount).toLocaleString("sv-SE", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2
                          })}{" "}
                          SEK
                        </strong>
                        . Serviceavgift återbetalas inte automatiskt.
                      </p>
                      <label className="field">
                        <span className="field-label">Belopp att återbetala (SEK)</span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          max={refundModal.eligibility.maxRefundAmount}
                          value={refundModal.amount}
                          onChange={(e) =>
                            setRefundModal((prev) => ({ ...prev, amount: e.target.value, error: "" }))
                          }
                        />
                      </label>
                      {refundModal.error ? (
                        <p className="field-hint field-hint-error">{refundModal.error}</p>
                      ) : null}
                      <p className="field-hint">
                        Pengarna går tillbaka via Mollie till kundens betalsätt. Detta kan inte ångras i
                        systemet.
                      </p>
                    </>
                  ) : null}
                  <div className="toaster-actions">
                    <button
                      type="button"
                      className="button button-outline"
                      disabled={refundSubmitting}
                      onClick={() => setRefundModal(null)}
                    >
                      Avbryt
                    </button>
                    <button
                      type="button"
                      className="button button-danger"
                      disabled={
                        refundSubmitting || refundModal.loading || !refundModal.eligibility
                      }
                      onClick={submitRefund}
                    >
                      {refundSubmitting ? "Skickar…" : "Bekräfta återbetalning"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {receiptModal ? (
              <>
              <div
                className="toaster-overlay"
                onClick={() => {
                  if (!receiptModal.sending && !receiptModal.confirmOpen) setReceiptModal(null);
                }}
              >
                <div
                  className="toaster admin-receipt-toaster"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="receipt-dialog-title"
                  onClick={(e) => e.stopPropagation()}
                >
                  <h3 id="receipt-dialog-title" className="toaster-title">
                    Kvitto
                  </h3>
                  {receiptModal.loading ? (
                    <p className="muted">Hämtar kvitto…</p>
                  ) : receiptModal.error && !receiptModal.receipt ? (
                    <p className="field-hint field-hint-error">{receiptModal.error}</p>
                  ) : receiptModal.receipt ? (
                    <>
                      <p className="toaster-message admin-receipt-intro">
                        <strong>{receiptModal.receipt.name || receiptModal.booking.name || "–"}</strong>
                        {receiptModal.receipt.email ? ` (${receiptModal.receipt.email})` : ""}
                      </p>
                      <div className="receipt admin-receipt-preview">
                        {receiptModal.receipt.createdAt ? (
                          <div className="receipt-row">
                            <span>Datum & tid</span>
                            <strong>
                              {new Date(receiptModal.receipt.createdAt).toLocaleString("sv-SE", {
                                year: "numeric",
                                month: "2-digit",
                                day: "2-digit",
                                hour: "2-digit",
                                minute: "2-digit"
                              })}
                            </strong>
                          </div>
                        ) : null}
                        <div className="receipt-row">
                          <span>Ordernummer</span>
                          <strong>{receiptModal.receipt.orderNumber || "–"}</strong>
                        </div>
                        {receiptModal.receipt.eventName ? (
                          <div className="receipt-row">
                            <span>Event</span>
                            <strong>{receiptModal.receipt.eventName}</strong>
                          </div>
                        ) : null}
                        {receiptModal.receipt.hasPrice ? (
                          <>
                            <div className="receipt-row">
                              <span>Betalning</span>
                              <strong>{receiptModal.receipt.paymentMethod || "Online"}</strong>
                            </div>
                            <div className="receipt-row">
                              <span>Säljare</span>
                              <strong>{receiptModal.receipt.sellerName || "–"}</strong>
                            </div>
                            {receiptModal.receipt.sellerOrgNumber ? (
                              <div className="receipt-row">
                                <span>Organisationsnummer</span>
                                <strong>{receiptModal.receipt.sellerOrgNumber}</strong>
                              </div>
                            ) : null}
                            {receiptModal.receipt.sellerAddress ? (
                              <div className="receipt-row">
                                <span>Adress</span>
                                <strong>{receiptModal.receipt.sellerAddress}</strong>
                              </div>
                            ) : null}
                            {receiptModal.receipt.ticket ? (
                              <div className="receipt-row">
                                <span>Biljett</span>
                                <strong>{receiptModal.receipt.ticket}</strong>
                              </div>
                            ) : null}
                            {receiptModal.receipt.discountPercent ? (
                              <div className="receipt-row">
                                <span>Rabatt</span>
                                <strong>{receiptModal.receipt.discountPercent}%</strong>
                              </div>
                            ) : null}
                            <div className="receipt-divider" aria-hidden="true" />
                            <table className="receipt-price-table">
                              <thead>
                                <tr>
                                  <th scope="col">Beskrivning</th>
                                  <th scope="col">Exkl.moms</th>
                                  <th scope="col">Moms</th>
                                  <th scope="col">Total</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(receiptModal.receipt.priceTableRows || []).map((row) => (
                                  <tr key={row.label}>
                                    <th scope="row">{row.label}</th>
                                    <td>{formatReceiptSek(row.net)}</td>
                                    <td>{formatReceiptSek(row.vatAmount)}</td>
                                    <td>{formatReceiptSek(row.total)}</td>
                                  </tr>
                                ))}
                                <tr className="receipt-price-table-total">
                                  <th scope="row">Totalt att betala</th>
                                  <td>{formatReceiptSek(receiptModal.receipt.netAmount)}</td>
                                  <td />
                                  <td>{formatReceiptSek(receiptModal.receipt.totalAmount)}</td>
                                </tr>
                              </tbody>
                            </table>
                            {receiptModal.receipt.showVatExemptNote ? (
                              <p className="receipt-price-footnote">* Momsbefriad verksamhet (biljett).</p>
                            ) : null}
                          </>
                        ) : (
                          <>
                            {receiptModal.receipt.ticket ? (
                              <div className="receipt-row">
                                <span>Biljett</span>
                                <strong>{receiptModal.receipt.ticket}</strong>
                              </div>
                            ) : null}
                            {receiptModal.receipt.sellerName ? (
                              <div className="receipt-row">
                                <span>Arrangör</span>
                                <strong>{receiptModal.receipt.sellerName}</strong>
                              </div>
                            ) : null}
                            <p className="receipt-price-footnote">Bokningsbekräftelse utan belopp.</p>
                          </>
                        )}
                      </div>
                      {receiptModal.receipt.hasPrice && receiptModal.receipt.issuerName ? (
                        <div className="receipt-issuer-note">
                          <div className="receipt-issuer-note-row">
                            <span>Biljett såld genom</span>
                            <em>{receiptModal.receipt.issuerName}</em>
                          </div>
                          {receiptModal.receipt.issuerOrgNumber ? (
                            <div className="receipt-issuer-note-row">
                              <span>Organisationsnummer</span>
                              <em>{receiptModal.receipt.issuerOrgNumber}</em>
                            </div>
                          ) : null}
                          {receiptModal.receipt.issuerAddress ? (
                            <div className="receipt-issuer-note-row">
                              <span>Adress</span>
                              <em>{receiptModal.receipt.issuerAddress}</em>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  ) : null}
                  {receiptModal.sendError && !receiptModal.confirmOpen ? (
                    <p className="field-hint field-hint-error">{receiptModal.sendError}</p>
                  ) : null}
                  <div className="toaster-actions">
                    <button
                      type="button"
                      className="button button-outline"
                      disabled={receiptModal.sending}
                      onClick={() => setReceiptModal(null)}
                    >
                      Stäng
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={
                        receiptModal.loading ||
                        receiptModal.sending ||
                        !receiptModal.receipt?.canResend
                      }
                      title={
                        receiptModal.receipt && !receiptModal.receipt.canResend
                          ? "Bokningen saknar e-postadress"
                          : undefined
                      }
                      onClick={() =>
                        setReceiptModal((prev) =>
                          prev ? { ...prev, confirmOpen: true, sendError: "" } : prev
                        )
                      }
                    >
                      Skicka igen
                    </button>
                  </div>
                </div>
              </div>
              {receiptModal.confirmOpen ? (
                <div
                  className="toaster-overlay admin-receipt-confirm-overlay"
                  onClick={() => {
                    if (!receiptModal.sending) {
                      setReceiptModal((prev) =>
                        prev ? { ...prev, confirmOpen: false, sendError: "" } : prev
                      );
                    }
                  }}
                >
                  <div
                    className="toaster toaster-confirm admin-receipt-confirm"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="receipt-resend-confirm-title"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <h3 id="receipt-resend-confirm-title" className="toaster-title">
                      Bekräfta utskick
                    </h3>
                    <p className="toaster-message">
                      Vill du skicka kvittot igen till{" "}
                      <strong>
                        {receiptModal.receipt?.email || receiptModal.booking.email || "den registrerade adressen"}
                      </strong>
                      ?
                    </p>
                    {receiptModal.sendError ? (
                      <p className="field-hint field-hint-error">{receiptModal.sendError}</p>
                    ) : null}
                    <div className="toaster-actions">
                      <button
                        type="button"
                        className="button button-outline"
                        disabled={receiptModal.sending}
                        onClick={() =>
                          setReceiptModal((prev) =>
                            prev ? { ...prev, confirmOpen: false, sendError: "" } : prev
                          )
                        }
                      >
                        Avbryt
                      </button>
                      <button
                        type="button"
                        className="button"
                        disabled={receiptModal.sending}
                        onClick={submitResendReceipt}
                      >
                        {receiptModal.sending ? "Skickar…" : "Skicka kvitto"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
              </>
            ) : null}
            {voidModal ? (
              <div className="toaster-overlay" onClick={() => !voidSubmitting && setVoidModal(null)}>
                <div
                  className="toaster admin-refund-toaster"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="void-dialog-title"
                  onClick={(e) => e.stopPropagation()}
                >
                  <h3 id="void-dialog-title" className="toaster-title">
                    {voidModal.shouldVoid ? "Makulera anmälan" : "Ångra makulering"}
                  </h3>
                  <p className="toaster-message">
                    <strong>{voidModal.booking.name}</strong>
                    {voidModal.booking.email ? ` (${voidModal.booking.email})` : ""}
                    <br />
                    Biljett: {voidModal.booking.ticket || "–"}
                  </p>
                  <p className="field-hint">
                    {voidModal.shouldVoid
                      ? "Posten ligger kvar i listan men markeras som Makulerad. Makulering påverkar inte intäkter eller utbetalningar."
                      : "Makuleringsmarkeringen tas bort från posten."}
                  </p>
                  <div className="toaster-actions">
                    <button
                      type="button"
                      className="button button-outline"
                      disabled={voidSubmitting}
                      onClick={() => setVoidModal(null)}
                    >
                      Avbryt
                    </button>
                    <button
                      type="button"
                      className="button button-danger"
                      disabled={voidSubmitting}
                      onClick={confirmVoidBooking}
                    >
                      {voidSubmitting
                        ? "Sparar…"
                        : voidModal.shouldVoid
                        ? "Bekräfta makulering"
                        : "Ångra makulering"}
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {sortedBookings.length > 0 ? (
              <div className="admin-actions">
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() => setBookingsPage((prev) => Math.max(1, prev - 1))}
                  disabled={safeBookingsPage === 1}
                >
                  Föregående
                </button>
                <span className="muted">
                  Sida {safeBookingsPage} av {totalBookingPages}
                </span>
                <button
                  className="button button-outline"
                  type="button"
                  onClick={() =>
                    setBookingsPage((prev) => Math.min(totalBookingPages, prev + 1))
                  }
                  disabled={safeBookingsPage === totalBookingPages}
                >
                  Nästa
                </button>
              </div>
            ) : null}
            {excelExportOpen ? (
              <div className="modal-overlay" onClick={() => { if (!excelExporting) setExcelExportOpen(false); }}>
                <div
                  className="modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="excel-export-title"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="modal-header">
                    <h3 id="excel-export-title">Exportera till Excel</h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setExcelExportOpen(false)}
                      disabled={excelExporting}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="modal-body">
                    {listableCustomFieldsAdmin.some((field) => field.field_type === "checkbox_multi") ? (
                      <>
                        <label className="field checkbox-field">
                          <span className="field-label">Egna kolumner för flervalsalternativen</span>
                          <input
                            type="checkbox"
                            checked={excelSplitChoices}
                            onChange={(event) => setExcelSplitChoices(event.target.checked)}
                            disabled={excelExporting}
                          />
                        </label>
                        <p className="muted choice-builder-hint">
                          {excelSplitChoices
                            ? "Varje alternativ blir en egen kolumn med Ja eller Nej, så de går att filtrera var för sig."
                            : "Flervalsalternativen hamnar i samma kolumn, åtskilda med kommatecken."}
                        </p>
                      </>
                    ) : (
                      <p className="muted">Vill du exportera listan?</p>
                    )}
                    <div className="admin-actions excel-export-actions">
                      <button className="button" type="button" onClick={handleExportBookings} disabled={excelExporting}>
                        {excelExporting ? "Exporterar…" : "Exportera"}
                      </button>
                      <button
                        className="button button-outline"
                        type="button"
                        onClick={() => setExcelExportOpen(false)}
                        disabled={excelExporting}
                      >
                        Avbryt
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            {bookingsPdfModalOpen ? (
              <div
                className="modal-overlay"
                onClick={() => {
                  if (!bookingsPdfExporting) setBookingsPdfModalOpen(false);
                }}
              >
                <div
                  className="modal bookings-pdf-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="bookings-pdf-title"
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="modal-header">
                    <h3 id="bookings-pdf-title">Exportera PDF</h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setBookingsPdfModalOpen(false)}
                      disabled={bookingsPdfExporting}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="modal-body">
                    <p className="muted">
                      {bookingsPdfFields.length} av {BOOKINGS_PDF_FIELD_LIMIT} fält valda.
                      {bookingsPdfFields.length >= BOOKINGS_PDF_FIELD_LIMIT
                        ? " Övriga fält är avstängda."
                        : ""}
                    </p>
                    <div className="bookings-pdf-fields">
                      {BOOKINGS_PDF_FIELD_OPTIONS.map((field) => {
                        const checked = bookingsPdfFields.includes(field.key);
                        const disabled =
                          bookingsPdfExporting || (!checked && bookingsPdfFields.length >= BOOKINGS_PDF_FIELD_LIMIT);
                        return (
                          <label
                            key={field.key}
                            className={`field checkbox-field${disabled && !checked ? " is-disabled" : ""}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => {
                                setBookingsPdfFields((prev) => {
                                  if (prev.includes(field.key)) return prev.filter((key) => key !== field.key);
                                  if (prev.length >= BOOKINGS_PDF_FIELD_LIMIT) return prev;
                                  return [...prev, field.key];
                                });
                              }}
                            />
                            <span className="field-label">{field.label}</span>
                          </label>
                        );
                      })}
                      {listableCustomFieldsAdmin.length > 0 ? <h4>Extra fält</h4> : null}
                      {listableCustomFieldsAdmin.map((field) => {
                        const key = `custom:${field.id}`;
                        const checked = bookingsPdfFields.includes(key);
                        const disabled =
                          bookingsPdfExporting || (!checked && bookingsPdfFields.length >= BOOKINGS_PDF_FIELD_LIMIT);
                        return (
                          <label
                            key={key}
                            className={`field checkbox-field${disabled && !checked ? " is-disabled" : ""}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={disabled}
                              onChange={() => {
                                setBookingsPdfFields((prev) => {
                                  if (prev.includes(key)) return prev.filter((item) => item !== key);
                                  if (prev.length >= BOOKINGS_PDF_FIELD_LIMIT) return prev;
                                  return [...prev, key];
                                });
                              }}
                            />
                            <span className="field-label">{field.label || "Fält"}</span>
                          </label>
                        );
                      })}
                    </div>
                    <div className="admin-actions excel-export-actions">
                      <button
                        className="button"
                        type="button"
                        onClick={handleExportBookingsPdf}
                        disabled={bookingsPdfExporting || bookingsPdfFields.length === 0}
                      >
                        {bookingsPdfExporting ? "Skapar PDF…" : "Exportera"}
                      </button>
                      <button
                        className="button button-outline"
                        type="button"
                        onClick={() => setBookingsPdfModalOpen(false)}
                        disabled={bookingsPdfExporting}
                      >
                        Avbryt
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            {bookingColumnModalOpen ? (
              <div className="modal-overlay" onClick={() => setBookingColumnModalOpen(false)}>
                <div
                  className="modal"
                  onClick={(event) => {
                    event.stopPropagation();
                  }}
                >
                  <div className="modal-header">
                    <h3>Visa/dölj kolumner</h3>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => setBookingColumnModalOpen(false)}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </div>
                  <div className="modal-body">
                    <div className="booking-column-bulk-actions">
                      <button
                        type="button"
                        className="button button-outline button-small"
                        onClick={handleShowAllBookingColumns}
                      >
                        Visa alla
                      </button>
                      <button
                        type="button"
                        className="button button-outline button-small"
                        onClick={handleHideAllBookingColumns}
                      >
                        Dölj alla
                      </button>
                    </div>
                    <div className="field-row">
                      {BOOKING_COLUMN_OPTIONS.map((col) => (
                        <label key={col.key} className="field checkbox-field">
                          <span className="field-label">{col.label}</span>
                          <input
                            type="checkbox"
                            checked={bookingColumnVisibility[col.key]}
                            onChange={(event) =>
                              setBookingColumnVisibility((prev) => ({
                                ...prev,
                                [col.key]: event.target.checked
                              }))
                            }
                          />
                        </label>
                      ))}
                    </div>
                    {listableCustomFieldsAdmin.length > 0 ? (
                      <>
                        <h4>Extra fält</h4>
                        <div className="field-row">
                          {listableCustomFieldsAdmin.map((field) => (
                            <label key={field.id} className="field checkbox-field">
                              <span className="field-label">{field.label}</span>
                              <input
                                type="checkbox"
                                checked={bookingCustomFieldVisibility[String(field.id)] === true}
                                onChange={(event) =>
                                  setBookingCustomFieldVisibility((prev) => ({
                                    ...prev,
                                    [String(field.id)]: event.target.checked
                                  }))
                                }
                              />
                            </label>
                          ))}
                        </div>
                      </>
                    ) : null}
                  </div>
                  <div className="modal-footer">
                    <button
                      className="button button-outline"
                      type="button"
                      onClick={() => setBookingColumnModalOpen(false)}
                    >
                      Stäng
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            </div>
          ) : null}

          {token && selectedEventId && adminSection === "frontpage" ? (
            <div className="section admin-tabbed-frame">
              <div className="admin-tabbed-frame__bar">
                <nav className="admin-main-tabs admin-main-tabs--frontpage" role="tablist" aria-label="Framsidans sektioner">
                  {FRONTPAGE_EDITOR_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      className={`admin-main-tab ${frontpageTab === tab.id ? "is-active" : ""}`}
                      aria-selected={frontpageTab === tab.id}
                      onClick={() => setFrontpageTab(tab.id)}
                    >
                      {tab.label}
                    </button>
                  ))}
                </nav>
              </div>
              <div className="admin-tabbed-frame__body">
              {frontpageTab === "order" ? (
              <div>
                <h2>Sektionsordning på framsidan</h2>
                <p className="muted">Ordningen nedan styr i vilken ordning sektionerna visas på den publika sidan. Använd pilarna för att flytta.</p>
                <ul className="section-order-list">
                  {adminSectionOrder.map((key, index) => (
                    <li key={key} className="section-order-item">
                      <span className="section-order-arrows">
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Flytta upp"
                          disabled={index === 0}
                          onClick={() => handleSectionOrderMove(index, "up")}
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          className="icon-button"
                          aria-label="Flytta ner"
                          disabled={index === adminSectionOrder.length - 1}
                          onClick={() => handleSectionOrderMove(index, "down")}
                        >
                          ↓
                        </button>
                      </span>
                      <span className="section-order-label">{sectionOrderLabels[key] ?? key}</span>
                      <SectionOrderStatus
                        active={
                          key === "form" ||
                          adminSectionVisibility[SECTION_ORDER_ACTIVE_FIELD[key]] === true
                        }
                      />
                    </li>
                  ))}
                </ul>
              </div>
              ) : null}
              {frontpageTab === "formButton" ? (
              <div>
                <div className="section-header">
                  <h2>Call to action</h2>
                  <SectionVisibilityToggle
                    name="showFormButton"
                    checked={adminSectionVisibility.showFormButton}
                    invertName="invertFormButton"
                    invertChecked={adminSectionVisibility.invertFormButton}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <label className="field">
                  <span className="field-label">Knapptext</span>
                  <input
                    type="text"
                    value={adminSectionLabels.formButton}
                    onChange={(e) => handleSectionLabelChange("formButton", e.target.value)}
                    onBlur={saveAdminSectionLabels}
                    placeholder="Anmäl dig här"
                    aria-label="Text på knappen till anmälan"
                  />
                </label>
                <fieldset className="gallery-mode-picker">
                  <legend className="field-label">Knappbredd</legend>
                  <div className="gallery-mode-options">
                    {[
                      { id: "wide", label: "Bred" },
                      { id: "medium", label: "Mellan" },
                      { id: "small", label: "Small" }
                    ].map((option) => (
                      <label key={option.id} className="gallery-mode-option">
                        <input
                          type="radio"
                          name="formButtonWidth"
                          value={option.id}
                          checked={adminFormButtonWidth === option.id}
                          onChange={() => handleFormButtonWidthChange(option.id)}
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div
                  className="cta-admin-preview"
                  style={THEMES[pendingTheme] || THEMES[selectedEvent?.theme] || THEMES.default}
                >
                  <p className="cta-admin-preview__label">Förhandsvisning</p>
                  <div className={`section-form-button section-form-button--${adminFormButtonWidth}`}>
                    <button
                      type="button"
                      className={`button${adminFormButtonWidth === "wide" ? " full-width" : ""}`}
                    >
                      {adminSectionLabels.formButton.trim() || "Anmäl dig här"}
                    </button>
                  </div>
                </div>
                <p className="muted">
                  Visar en knapp på framsidan som tar besökaren direkt till anmälningsformuläret.
                  Ändra var den hamnar på den publika sidan under fliken Sektionsordning.
                </p>
              </div>
              ) : null}
              {frontpageTab === "program" ? (
              <div>
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>Program</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.program}
                        onChange={(e) => handleSectionLabelChange("program", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för Program"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showProgram"
                    checked={adminSectionVisibility.showProgram}
                    invertName="invertProgram"
                    invertChecked={adminSectionVisibility.invertProgram}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <form className="admin-form" onSubmit={handleProgramSubmit}>
                  <div className="field">
                    <span className="field-label">Tid eller Rubrik</span>
                    <span className="field-hint">
                      (Vid endast rubrik, hoppa över Beskrivning för att texten inte skall se ihoptryckt ut.
                      Markera text och klicka Fet, Kursiv eller Understryk.)
                    </span>
                    <ProgramFormattedInput
                      editorRef={programTimeEditorRef}
                      placeholder="09:00 eller Rubrik"
                      onChange={(html) => setProgramForm((prev) => ({ ...prev, time: html }))}
                    />
                  </div>
                  <div className="field">
                    <span className="field-label">Beskrivning</span>
                    <ProgramFormattedInput
                      editorRef={programDescriptionEditorRef}
                      placeholder="Registrering"
                      onChange={(html) =>
                        setProgramForm((prev) => ({ ...prev, description: html }))
                      }
                    />
                  </div>
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      {editingId ? "Spara" : "Lägg till"}
                    </button>
                    {editingId ? (
                      <button className="button button-outline" type="button" onClick={handleProgramCancel}>
                        Avbryt
                      </button>
                    ) : (
                      <button
                        className="button button-outline"
                        type="button"
                        onClick={handleAddProgramDivider}
                      >
                        Lägg till avgränsare
                      </button>
                    )}
                  </div>
                </form>
                {programItems.length > 0 ? (
                  <div className="program program-list">
                    {programItems.map((item) => (
                      <div
                        className={`program-item program-admin-item ${
                          isProgramDivider(item) ? "program-divider-item " : ""
                        }${draggingId === item.id ? "is-dragging" : ""}`}
                        key={item.id}
                        draggable
                        onDragStart={() => handleDragStart(item.id)}
                        onDragOver={handleDragOver}
                        onDrop={() => handleDrop(item.id)}
                      >
                        <div className="program-details">
                          <span className="drag-handle" aria-hidden="true">
                            ≡
                          </span>
                          {isProgramDivider(item) ? (
                            <>
                              <hr className="program-divider" />
                              <span className="program-divider-label">Avgränsare</span>
                            </>
                          ) : (
                            <>
                              <span
                                className="program-time"
                                dangerouslySetInnerHTML={{ __html: item.time_text }}
                              />
                              <span
                                className="program-title"
                                dangerouslySetInnerHTML={{ __html: item.description }}
                              />
                            </>
                          )}
                        </div>
                        <div className="program-actions">
                          {isProgramDivider(item) ? null : (
                            <button
                              type="button"
                              className="icon-button edit"
                              onClick={() => handleProgramEdit(item)}
                            >
                              Redigera
                            </button>
                          )}
                          <button
                            type="button"
                            className="icon-button danger"
                            onClick={() => handleProgramDelete(item)}
                            aria-label="Ta bort"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="muted">Inga programpunkter ännu.</p>
                )}
              </div>
              ) : null}

              {frontpageTab === "text" ? (
              <div>
                <div className="section-header">
                  <h2>Eventbeskrivning</h2>
                  <SectionVisibilityToggle
                    name="showText"
                    checked={adminSectionVisibility.showText}
                    invertName="invertText"
                    invertChecked={adminSectionVisibility.invertText}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <form className="admin-form" onSubmit={handleHeroSubmit}>
                  <label className="field">
                    <span className="field-label">Rubrik</span>
                    <input
                      name="title"
                      type="text"
                      value={heroForm.title}
                      onChange={handleHeroChange}
                      required
                    />
                  </label>
                  <div className="editor-toolbar">
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("bold")}>
                      Fet
                    </button>
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("italic")}>
                      Kursiv
                    </button>
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("underline")}>
                      Understryk
                    </button>
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("insertUnorderedList")}>
                      Punktlista
                    </button>
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("justifyLeft")}>
                      Vänster
                    </button>
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("justifyCenter")}>
                      Centrera
                    </button>
                    <button type="button" className="icon-button" onClick={() => applyHeroCommand("justifyRight")}>
                      Höger
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => {
                        const url = window.prompt("Länk (https://...)");
                        if (url) {
                          applyHeroCommand("createLink", url);
                        }
                      }}
                    >
                      Länk
                    </button>
                    <select
                      className="editor-select"
                      onChange={(event) => applyHeroCommand("fontSize", event.target.value)}
                      defaultValue="3"
                    >
                      <option value="2">Liten</option>
                      <option value="3">Normal</option>
                      <option value="4">Stor</option>
                      <option value="5">Extra stor</option>
                    </select>
                  </div>
                  <div
                    className="editor"
                    contentEditable
                    ref={heroEditorRef}
                    onInput={handleHeroInput}
                    onPaste={handleHeroPaste}
                    suppressContentEditableWarning
                  ></div>
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      Spara
                    </button>
                  </div>
                </form>
              </div>
              ) : null}

              {frontpageTab === "place" ? (
              <div>
                <div className="section-header">
                  <h2>Plats</h2>
                  <SectionVisibilityToggle
                    name="showPlace"
                    checked={adminSectionVisibility.showPlace}
                    invertName="invertPlace"
                    invertChecked={adminSectionVisibility.invertPlace}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <form className="admin-form" onSubmit={handlePlaceSubmit}>
                  <label className="field">
                    <span className="field-label">Adress</span>
                    <div className="place-address-autocomplete" ref={placeAddressSuggestionsRef}>
                      <input
                        name="address"
                        type="text"
                        placeholder="Folkungagatan 90, Stockholm"
                        value={placeForm.address}
                        onChange={handlePlaceChange}
                        onFocus={() => placeForm.address.trim().length >= 2 && placeAddressSuggestions.length > 0 && setPlaceAddressSuggestionsOpen(true)}
                        required
                        autoComplete="off"
                        aria-autocomplete="list"
                        aria-expanded={placeAddressSuggestionsOpen && placeAddressSuggestions.length > 0}
                        aria-controls="place-address-suggestions-list"
                        id="place-address-input"
                      />
                      {placeAddressSuggestionsLoading ? (
                        <span className="place-address-autocomplete-loading" aria-hidden="true">Söker…</span>
                      ) : null}
                      {placeAddressSuggestionsOpen && placeAddressSuggestions.length > 0 ? (
                        <ul
                          id="place-address-suggestions-list"
                          className="place-address-suggestions"
                          role="listbox"
                          aria-labelledby="place-address-input"
                        >
                          {placeAddressSuggestions.map((item, idx) => (
                            <li
                              key={idx}
                              role="option"
                              className="place-address-suggestion-item"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setPlaceForm((prev) => ({ ...prev, address: item.display_name }));
                                setPlaceAddressSuggestionsOpen(false);
                                setPlaceAddressSuggestions([]);
                              }}
                            >
                              {item.display_name}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  </label>
                  <label className="field">
                    <span className="field-label">Beskrivning</span>
                    <textarea
                      name="description"
                      rows="3"
                      value={placeForm.description}
                      onChange={handlePlaceChange}
                    ></textarea>
                  </label>
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      Spara
                    </button>
                  </div>
                </form>
                <div
                  className="place-admin-preview"
                  style={THEMES[pendingTheme] || THEMES[selectedEvent?.theme] || THEMES.default}
                >
                  <p className="place-admin-preview__label">Förhandsvisning</p>
                  <div className="place-admin-preview__section">
                    <h2>Plats</h2>
                    <PlaceCard address={placeForm.address} description={placeForm.description} />
                  </div>
                </div>
              </div>
              ) : null}

              {frontpageTab === "contact" ? (
              <div>
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>Kontakt</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.contact || ""}
                        onChange={(e) => handleSectionLabelChange("contact", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för Kontakt"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showContact"
                    checked={adminSectionVisibility.showContact === true}
                    invertName="invertContact"
                    invertChecked={adminSectionVisibility.invertContact}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <p className="muted">Bara ifyllda fält visas på sidan. Om inget är ifyllt visas inte sektionen.</p>
                <form
                  className="admin-form contact-admin-fields"
                  onSubmit={(event) => {
                    event.preventDefault();
                    saveAdminContact();
                    showToast("Kontaktuppgifterna är sparade.");
                  }}
                >
                  {CONTACT_FIELDS.map((field) => {
                    if (field.key === "city") return null;
                    if (field.key === "postalCode") {
                      return (
                        <div className="field-row contact-postal-row" key="postal-city">
                          <label className="field">
                            <span className="field-label">Postnummer</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              autoComplete="postal-code"
                              maxLength={5}
                              placeholder="12345"
                              aria-label="Postnummer, fem siffror"
                              value={adminContact.postalCode || ""}
                              onChange={(event) => {
                                const postalCode = event.target.value.replace(/\D/g, "").slice(0, 5);
                                setAdminContact((prev) => ({ ...prev, postalCode }));
                              }}
                              onBlur={(event) => {
                                const postalCode = event.target.value.replace(/\D/g, "").slice(0, 5);
                                const next = { ...adminContact, postalCode };
                                setAdminContact(next);
                                saveAdminContact(next);
                              }}
                            />
                          </label>
                          <label className="field">
                            <span className="field-label">Ort</span>
                            <input
                              type="text"
                              autoComplete="address-level2"
                              value={adminContact.city || ""}
                              onChange={(event) =>
                                setAdminContact((prev) => ({ ...prev, city: event.target.value }))
                              }
                              onBlur={(event) => {
                                const next = { ...adminContact, city: event.target.value };
                                setAdminContact(next);
                                saveAdminContact(next);
                              }}
                            />
                          </label>
                        </div>
                      );
                    }
                    return (
                    <label className="field" key={field.key}>
                      <span className="field-label">{field.label}</span>
                      <input
                        type={field.key === "email" ? "email" : field.key === "phone" ? "tel" : "text"}
                        value={adminContact[field.key] || ""}
                        onChange={(event) =>
                          setAdminContact((prev) => ({ ...prev, [field.key]: event.target.value }))
                        }
                        onBlur={(event) => {
                          const next = { ...adminContact, [field.key]: event.target.value };
                          setAdminContact(next);
                          saveAdminContact(next);
                        }}
                      />
                    </label>
                    );
                  })}
                  <label className="field contact-note-field">
                    <span className="field-label">Information</span>
                    <textarea
                      rows={4}
                      value={adminContact.note || ""}
                      onChange={(event) =>
                        setAdminContact((prev) => ({ ...prev, note: event.target.value }))
                      }
                      onBlur={(event) => {
                        const next = { ...adminContact, note: event.target.value };
                        setAdminContact(next);
                        saveAdminContact(next);
                      }}
                    />
                  </label>
                  <div className="admin-actions contact-note-field">
                    <button className="button" type="submit">
                      Spara
                    </button>
                  </div>
                </form>
                <div
                  className="place-admin-preview"
                  style={THEMES[pendingTheme] || THEMES[selectedEvent?.theme] || THEMES.default}
                >
                  <p className="place-admin-preview__label">Förhandsvisning</p>
                  <div className="place-admin-preview__section">
                    <h2>{adminSectionLabels.contact?.trim() || "Kontakt"}</h2>
                    <ContactDetails contact={adminContact} />
                    {CONTACT_FIELDS.every((field) => !String(adminContact[field.key] || "").trim()) &&
                    !String(adminContact.note || "").trim() ? (
                      <p className="muted">Inga uppgifter ifyllda.</p>
                    ) : null}
                  </div>
                </div>
              </div>
              ) : null}

              {frontpageTab === "faq" ? (
              <div>
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>FAQ</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.faq}
                        onChange={(e) => handleSectionLabelChange("faq", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för FAQ"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showFaq"
                    checked={adminSectionVisibility.showFaq}
                    invertName="invertFaq"
                    invertChecked={adminSectionVisibility.invertFaq}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <div className="admin-form">
                  <div className="field">
                    <span className="field-label">
                      Detta är ett textfält som du kan använda för extra information, välj att visa eller inte visa det.
                    </span>
                    <label className="field checkbox-field">
                      <span className="field-label">Använd expandering</span>
                      <input
                        type="checkbox"
                        checked={adminFaqCollapse}
                        onChange={handleFaqCollapseChange}
                      />
                    </label>
                    <p className="muted" style={{ marginTop: 0 }}>
                      Om texten är längre än 20 rader visas bara början på eventsidan, med en pil för att visa mer.
                    </p>
                    <div className="editor-toolbar">
                      <button type="button" className="icon-button" onClick={() => applyFaqCommand("bold")}>
                        Fet
                      </button>
                      <button type="button" className="icon-button" onClick={() => applyFaqCommand("italic")}>
                        Kursiv
                      </button>
                      <button type="button" className="icon-button" onClick={() => applyFaqCommand("underline")}>
                        Understryk
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => applyFaqCommand("insertUnorderedList")}
                      >
                        Punktlista
                      </button>
                      <button type="button" className="icon-button" onClick={() => applyFaqCommand("justifyLeft")}>
                        Vänster
                      </button>
                      <button type="button" className="icon-button" onClick={() => applyFaqCommand("justifyCenter")}>
                        Centrera
                      </button>
                      <button type="button" className="icon-button" onClick={() => applyFaqCommand("justifyRight")}>
                        Höger
                      </button>
                      <button
                        type="button"
                        className="icon-button"
                        onClick={() => {
                          const url = window.prompt("Länk (https://...)");
                          if (url) {
                            applyFaqCommand("createLink", url);
                          }
                        }}
                      >
                        Länk
                      </button>
                      <select
                        className="editor-select"
                        onChange={(event) => applyFaqCommand("fontSize", event.target.value)}
                        defaultValue="3"
                      >
                        <option value="2">Liten</option>
                        <option value="3">Normal</option>
                        <option value="4">Stor</option>
                        <option value="5">Extra stor</option>
                      </select>
                    </div>
                    <div
                      className="editor"
                      contentEditable
                      ref={faqEditorRef}
                      onInput={handleFaqInput}
                      onPaste={handleFaqPaste}
                      suppressContentEditableWarning
                    ></div>
                  </div>
                  <div className="admin-actions">
                    <button
                      type="button"
                      className="button"
                      onClick={() => {
                        handleFaqInput();
                        saveAdminSectionLabels();
                      }}
                    >
                      Spara FAQ
                    </button>
                  </div>
                </div>
              </div>
              ) : null}

              {frontpageTab === "speakers" ? (
              <div>
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>Personer</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.speakers}
                        onChange={(e) => handleSectionLabelChange("speakers", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för Personer"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showSpeakers"
                    checked={adminSectionVisibility.showSpeakers}
                    invertName="invertSpeakers"
                    invertChecked={adminSectionVisibility.invertSpeakers}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <div className="field">
                  <span className="field-label">Layout på webbsidan</span>
                  <p className="muted" style={{ marginTop: "0.25rem", marginBottom: "0.5rem" }}>
                    På mobil visas alltid bild ovanför och text under. Valet gäller större skärmar.
                  </p>
                  <div className="field-row">
                    <label className="checkbox-field">
                      <input
                        type="radio"
                        name="speakersLayout"
                        checked={adminSpeakersLayout === "grid"}
                        onChange={() => handleSpeakersLayoutChange("grid")}
                      />
                      <span className="field-label">Bild ovanför, text under (rutnät)</span>
                    </label>
                    <label className="checkbox-field">
                      <input
                        type="radio"
                        name="speakersLayout"
                        checked={adminSpeakersLayout === "list"}
                        onChange={() => handleSpeakersLayoutChange("list")}
                      />
                      <span className="field-label">Bild till vänster, text till höger (lista)</span>
                    </label>
                  </div>
                </div>
                <form className="admin-form" onSubmit={handleSpeakerSubmit}>
                  <label className="field">
                    <span className="field-label">Namn</span>
                    <input
                      name="name"
                      type="text"
                      value={speakerForm.name}
                      onChange={handleSpeakerChange}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Bio</span>
                    <textarea
                      name="bio"
                      rows="4"
                      value={speakerForm.bio}
                      onChange={handleSpeakerChange}
                    ></textarea>
                  </label>
                  <div className="field">
                    <span className="field-label">Bild</span>
                    <label className="file-upload">
                      <input
                        ref={speakerImageInputRef}
                        className="file-upload-input"
                        name="image"
                        type="file"
                        accept="image/*"
                        aria-label="Välj bild för talare"
                        onChange={handleSpeakerChange}
                        required={!speakerEditingId}
                      />
                      <span className="file-upload-face" aria-hidden="true">
                        <svg className="file-upload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <path d="M12 16V4m0 0 8 8m-8-8-8 8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M4 20h16" strokeLinecap="round" />
                        </svg>
                        Välj bild
                      </span>
                    </label>
                    {speakerForm.image ? (
                      <p className="file-upload-selected">
                        Vald fil:{" "}
                        <span className="file-upload-selected-name" title={speakerForm.image.name}>
                          {speakerForm.image.name}
                        </span>
                      </p>
                    ) : null}
                  </div>
                  {speakerEditingId ? (
                    <p className="muted">Lämna tomt om du vill behålla bilden.</p>
                  ) : null}
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      {speakerEditingId ? "Spara" : "Lägg till"}
                    </button>
                    {speakerEditingId ? (
                      <button className="button button-outline" type="button" onClick={handleSpeakerCancel}>
                        Avbryt
                      </button>
                    ) : null}
                  </div>
                </form>
                {speakers.length > 0 ? (
                  <>
                    <p className="muted" style={{ marginTop: "1rem", marginBottom: "0.75rem" }}>
                      Använd pilarna för att ändra i vilken ordning talarna visas på webbsidan.
                    </p>
                    <div
                      className={`speakers admin-speakers${
                        adminSpeakersLayout === "list" ? " speakers--list" : ""
                      }`}
                    >
                      {speakers.map((speaker, index) => (
                        <div className="speaker-card admin-speaker-card" key={speaker.id}>
                          <span className="admin-speaker-order-arrows section-order-arrows">
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Flytta ${speaker.name || "talare"} upp`}
                              disabled={index === 0}
                              onClick={() => handleSpeakerMove(index, "up")}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Flytta ${speaker.name || "talare"} ner`}
                              disabled={index === speakers.length - 1}
                              onClick={() => handleSpeakerMove(index, "down")}
                            >
                              ↓
                            </button>
                          </span>
                          <img
                            className="speaker-photo"
                            src={resolveAssetUrl(speaker.image_url)}
                            alt={speaker.name}
                          />
                          <div className="speaker-body">
                            <div className="speaker-name">{speaker.name}</div>
                            <SpeakerBio bio={speaker.bio} />
                          </div>
                          <button
                            type="button"
                            className="icon-button edit"
                            onClick={() => handleSpeakerEdit(speaker)}
                          >
                            Redigera
                          </button>
                          <button
                            type="button"
                            className="icon-button danger"
                            onClick={() => handleSpeakerDelete(speaker)}
                          >
                            Ta bort
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="muted">Inga personer ännu.</p>
                )}
              </div>
              ) : null}

              {frontpageTab === "partners" ? (
              <div>
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>Partner</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.partners}
                        onChange={(e) => handleSectionLabelChange("partners", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för Partner"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showPartners"
                    checked={adminSectionVisibility.showPartners}
                    invertName="invertPartners"
                    invertChecked={adminSectionVisibility.invertPartners}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <form className="admin-form" onSubmit={handlePartnerSubmit}>
                  <label className="field">
                    <span className="field-label">URL</span>
                    <input
                      name="url"
                      type="url"
                      value={partnerForm.url}
                      onChange={handlePartnerChange}
                      placeholder="https://"
                    />
                  </label>
                  <p className="muted" style={{ marginTop: "-0.25rem" }}>
                    Partnerloggor kan vara upp till 5&nbsp;MB (bildfil).
                  </p>
                  <div className="field">
                    <span className="field-label">Logga</span>
                    <label className="file-upload">
                      <input
                        ref={partnerImageInputRef}
                        className="file-upload-input"
                        name="image"
                        type="file"
                        accept="image/*"
                        aria-label="Välj partnerlogga"
                        onChange={handlePartnerChange}
                        required={!partnerEditingId}
                      />
                      <span className="file-upload-face" aria-hidden="true">
                        <svg className="file-upload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <path d="M12 16V4m0 0 8 8m-8-8-8 8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M4 20h16" strokeLinecap="round" />
                        </svg>
                        Välj logga
                      </span>
                    </label>
                    {partnerForm.image ? (
                      <p className="file-upload-selected">
                        Vald fil:{" "}
                        <span className="file-upload-selected-name" title={partnerForm.image.name}>
                          {partnerForm.image.name}
                        </span>
                      </p>
                    ) : null}
                  </div>
                  {partnerEditingId ? (
                    <p className="muted">Lämna tomt om du vill behålla loggan.</p>
                  ) : null}
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      {partnerEditingId ? "Spara" : "Lägg till"}
                    </button>
                    {partnerEditingId ? (
                      <button className="button button-outline" type="button" onClick={handlePartnerCancel}>
                        Avbryt
                      </button>
                    ) : null}
                  </div>
                </form>
                {partners.length > 0 ? (
                  <>
                    <p className="muted" style={{ marginTop: "1rem", marginBottom: "0.75rem" }}>
                      Använd pilarna för att ändra i vilken ordning partnerloggorna visas på webbsidan.
                    </p>
                    <div className="partner-grid admin-partners">
                      {partners.map((partner, index) => (
                        <div className="partner-card admin-partner-card" key={partner.id}>
                          <span className="admin-partner-order-arrows section-order-arrows">
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Flytta partner ${index + 1} upp`}
                              disabled={index === 0}
                              onClick={() => handlePartnerMove(index, "up")}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Flytta partner ${index + 1} ner`}
                              disabled={index === partners.length - 1}
                              onClick={() => handlePartnerMove(index, "down")}
                            >
                              ↓
                            </button>
                          </span>
                          {partner.url ? (
                            <a href={partner.url} target="_blank" rel="noreferrer">
                              <img
                                className="partner-logo"
                                src={resolveAssetUrl(partner.image_url)}
                                alt={partner.name || "Partnerlogo"}
                              />
                            </a>
                          ) : (
                            <img
                              className="partner-logo"
                              src={resolveAssetUrl(partner.image_url)}
                              alt={partner.name || "Partnerlogo"}
                            />
                          )}
                          <button
                            type="button"
                            className="icon-button edit"
                            onClick={() => handlePartnerEdit(partner)}
                          >
                            Redigera
                          </button>
                          <button
                            type="button"
                            className="icon-button danger"
                            onClick={() => handlePartnerDelete(partner)}
                          >
                            Ta bort
                          </button>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <p className="muted">Inga partners ännu.</p>
                )}
              </div>
              ) : null}

              {frontpageTab === "gallery" ? (
              <div>
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>Galleri</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.gallery}
                        onChange={(e) => handleSectionLabelChange("gallery", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för Galleri"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showGallery"
                    checked={adminSectionVisibility.showGallery}
                    invertName="invertGallery"
                    invertChecked={adminSectionVisibility.invertGallery}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <p className="muted" style={{ marginTop: 0 }}>
                  Ladda upp bilder och välj hur galleriet visas på eventsidan — stilla rutnät, bildspel eller flytande karusell.
                  Max {MAX_GALLERY_IMAGES_PER_EVENT} bilder per event ({galleryImages.length}/{MAX_GALLERY_IMAGES_PER_EVENT}).
                  Bilder komprimeras automatiskt vid uppladdning.
                </p>
                <fieldset className="gallery-mode-picker">
                  <legend className="field-label">Presentation</legend>
                  <div className="gallery-mode-options">
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="galleryMode"
                        value="grid"
                        checked={adminGalleryMode === "grid"}
                        onChange={() => handleGalleryModeChange("grid")}
                      />
                      <span>Stilla rutnät</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="galleryMode"
                        value="slideshow"
                        checked={adminGalleryMode === "slideshow"}
                        onChange={() => handleGalleryModeChange("slideshow")}
                      />
                      <span>Bildspel</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="galleryMode"
                        value="marquee"
                        checked={adminGalleryMode === "marquee"}
                        onChange={() => handleGalleryModeChange("marquee")}
                      />
                      <span>Flytande karusell</span>
                    </label>
                  </div>
                </fieldset>
                <div className="field">
                  <span className="field-label">Ladda upp bild</span>
                  <label
                    className={`file-upload${
                      galleryImages.length >= MAX_GALLERY_IMAGES_PER_EVENT ? " file-upload--disabled" : ""
                    }`}
                  >
                    <input
                      ref={galleryImageInputRef}
                      className="file-upload-input"
                      type="file"
                      accept="image/*"
                      aria-label="Välj bild till galleriet"
                      disabled={galleryImages.length >= MAX_GALLERY_IMAGES_PER_EVENT}
                      onChange={handleGalleryUpload}
                    />
                    <span className="file-upload-face" aria-hidden="true">
                      <svg className="file-upload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="M12 16V4m0 0 8 8m-8-8-8 8" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M4 20h16" strokeLinecap="round" />
                      </svg>
                      Välj bild
                    </span>
                  </label>
                </div>
                <p className="muted" style={{ marginTop: "-0.25rem" }}>
                  {galleryImages.length >= MAX_GALLERY_IMAGES_PER_EVENT
                    ? "Galleriet är fullt. Ta bort en bild om du vill ladda upp en ny."
                    : "Upp till 8 MB per fil före komprimering (JPG, PNG, HEIC m.m.)."}
                </p>
                {galleryImages.length > 0 ? (
                  <>
                    <p className="muted" style={{ marginTop: "1rem", marginBottom: "0.75rem" }}>
                      Använd pilarna för att ändra ordning. Förhandsvisning nedan motsvarar valt presentationsläge.
                    </p>
                    <div className="admin-gallery-thumbs">
                      {galleryImages.map((img, index) => (
                        <div className="admin-gallery-thumb" key={img.id}>
                          <span className="admin-gallery-order-arrows section-order-arrows">
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Flytta bild ${index + 1} upp`}
                              disabled={index === 0}
                              onClick={() => handleGalleryMove(index, "up")}
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Flytta bild ${index + 1} ner`}
                              disabled={index === galleryImages.length - 1}
                              onClick={() => handleGalleryMove(index, "down")}
                            >
                              ↓
                            </button>
                          </span>
                          <img src={resolveAssetUrl(img.image_url)} alt="" />
                          <button
                            type="button"
                            className="icon-button danger"
                            onClick={() => handleGalleryDelete(img)}
                          >
                            Ta bort
                          </button>
                        </div>
                      ))}
                    </div>
                    <div className="admin-gallery-preview">
                      <EventGallery
                        images={galleryImages}
                        mode={adminGalleryMode}
                        resolveAssetUrl={resolveAssetUrl}
                      />
                    </div>
                  </>
                ) : (
                  <p className="muted">Inga bilder i galleriet ännu.</p>
                )}
              </div>
              ) : null}
              </div>
            </div>
          ) : null}

          {token && selectedEventId && adminSection === "settings" ? (
            <div className="section admin-tabbed-frame">
              <div className="admin-tabbed-frame__bar">
                <nav className="admin-main-tabs" role="tablist" aria-label="Eventinställningar">
                  <button
                    type="button"
                    role="tab"
                    className={`admin-main-tab ${eventSettingsTab === "general" ? "is-active" : ""}`}
                    aria-selected={eventSettingsTab === "general"}
                    onClick={() => setEventSettingsTab("general")}
                  >
                    Inställningar
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className={`admin-main-tab ${eventSettingsTab === "tickets" ? "is-active" : ""}`}
                    aria-selected={eventSettingsTab === "tickets"}
                    onClick={() => setEventSettingsTab("tickets")}
                  >
                    Biljetter
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className={`admin-main-tab ${eventSettingsTab === "form" ? "is-active" : ""}`}
                    aria-selected={eventSettingsTab === "form"}
                    onClick={() => setEventSettingsTab("form")}
                  >
                    Formulär
                  </button>
                  <button
                    type="button"
                    role="tab"
                    className={`admin-main-tab ${eventSettingsTab === "social" ? "is-active" : ""}`}
                    aria-selected={eventSettingsTab === "social"}
                    onClick={() => setEventSettingsTab("social")}
                  >
                    Sociala medier
                  </button>
                </nav>
              </div>
              <div className="admin-tabbed-frame__body">
                {eventSettingsTab === "general" ? (
                  <>
              {(() => {
                const startRaw = selectedEvent?.event_start_date;
                const endRaw = selectedEvent?.event_end_date;
                const toDateStr = (v) => {
                  if (v == null) return null;
                  if (typeof v === "string") return v.slice(0, 10);
                  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
                  return null;
                };
                const startStr = toDateStr(startRaw);
                const endStr = toDateStr(endRaw);
                if (!startStr) return null;
                const parseLocalDate = (str) => {
                  const parts = str.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                  if (!parts) return null;
                  const [, y, m, d] = parts.map(Number);
                  const date = new Date(y, m - 1, d);
                  return Number.isNaN(date.getTime()) ? null : date;
                };
                const startDate = parseLocalDate(startStr);
                const endDate = endStr ? parseLocalDate(endStr) : startDate;
                if (!startDate) return null;
                const fmtLong = (d) =>
                  d.toLocaleDateString("sv-SE", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
                const fmtShort = (d, withYear = false) =>
                  d.toLocaleDateString("sv-SE", {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    ...(withYear ? { year: "numeric" } : {})
                  });
                return (
                  <p className="muted" style={{ marginBottom: "1rem" }}>
                    <strong>Eventdatum:</strong>{" "}
                    {startStr === endStr || !endStr || !endDate
                      ? fmtLong(startDate)
                      : `${fmtShort(startDate)} – ${fmtShort(endDate, true)}`}
                  </p>
                );
              })()}
              {(() => {
                const startRaw = selectedEvent?.event_start_date;
                const endRaw = selectedEvent?.event_end_date;
                const toDateStr = (v) => {
                  if (v == null) return null;
                  if (typeof v === "string") return v.slice(0, 10);
                  if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
                  return null;
                };
                const maxDeadline = toDateStr(endRaw ?? startRaw);
                return (
                  <div className="section">
                    <h2>Senaste anmälningsdag</h2>
                    <p className="field-hint" style={{ marginBottom: "0.75rem" }}>
                      Efter detta datum låses anmälan (samma som när eventdatumet passerat). Lämna tomt för att använda eventdatum som gräns.
                    </p>
                    <label className="field">
                      <span className="field-label">Datum</span>
                      <input
                        type="date"
                        value={registrationDeadlineInput}
                        onChange={(e) => setRegistrationDeadlineInput(e.target.value)}
                        max={maxDeadline || undefined}
                        style={{ maxWidth: "12rem" }}
                      />
                    </label>
                    {!maxDeadline && (
                      <p className="field-hint" style={{ marginTop: "0.35rem", color: "var(--muted)" }}>
                        Ange eventdatum (under Event) först om du vill sätta senaste anmälningsdag.
                      </p>
                    )}
                    <button
                      type="button"
                      className="button"
                      style={{ marginTop: "0.5rem" }}
                      disabled={
                        registrationDeadlineSaving ||
                        !selectedEventId ||
                        !token ||
                        !maxDeadline ||
                        (maxDeadline && registrationDeadlineInput && registrationDeadlineInput > maxDeadline)
                      }
                      onClick={async () => {
                        if (!token || !selectedEventId) return;
                        setRegistrationDeadlineSaving(true);
                        try {
                          const response = await fetch(
                            `${API_BASE}/admin/events/${selectedEventId}`,
                            {
                              method: "PUT",
                              headers: {
                                "Content-Type": "application/json",
                                Authorization: `Bearer ${token}`
                              },
                              body: JSON.stringify({
                                theme: selectedEvent?.theme || "default",
                                registrationDeadline: registrationDeadlineInput.trim() || ""
                              })
                            }
                          );
                          if (!response.ok) {
                            const data = await response.json().catch(() => ({}));
                            throw new Error(data.error || "Kunde inte spara.");
                          }
                          const data = await response.json();
                          if (data?.event) {
                            applySavedEvent(data.event);
                          }
                        } catch (err) {
                          setStatusMessage(err?.message || "Kunde inte spara senaste anmälningsdag.");
                        } finally {
                          setRegistrationDeadlineSaving(false);
                        }
                      }}
                    >
                      {registrationDeadlineSaving ? "Sparar..." : "Spara"}
                    </button>
                  </div>
                );
              })()}
              {profileShowsVatRate ? (
                <div className="section">
                  <h2 className="admin-vat-rate-section-title">
                    Momssats för eventet{" "}
                    <span className="muted admin-vat-rate-heading-hint">({EVENT_VAT_RATE_HINT})</span>
                  </h2>
                  <p className="field-hint" style={{ marginBottom: "0.75rem" }}>
                    Påverkar kvitton och bekräftelsemail.
                  </p>
                  <EventVatRateField
                    showHeading={false}
                    value={eventVatRateInput}
                    onChange={setEventVatRateInput}
                    onOpenHelp={() => setVatRateHelpOpen(true)}
                  />
                  <button
                    type="button"
                    className="button"
                    style={{ marginTop: "0.5rem" }}
                    disabled={eventVatRateSaving || !token || !selectedEventId}
                    onClick={async () => {
                      if (!token || !selectedEventId) return;
                      setEventVatRateSaving(true);
                      try {
                        const response = await fetch(`${API_BASE}/admin/events/${selectedEventId}`, {
                          method: "PUT",
                          headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${token}`
                          },
                          body: JSON.stringify({
                            theme: selectedEvent?.theme || "default",
                            vatRatePercent: eventVatRateInput
                          })
                        });
                        if (!response.ok) {
                          const data = await response.json().catch(() => ({}));
                          throw new Error(data.error || "Kunde inte spara momssats.");
                        }
                        const data = await response.json();
                        if (data?.event) {
                          applySavedEvent(data.event);
                        }
                        setStatusMessage("Momssats sparad.");
                      } catch (err) {
                        setStatusMessage(err?.message || "Kunde inte spara momssats.");
                      } finally {
                        setEventVatRateSaving(false);
                      }
                    }}
                  >
                    {eventVatRateSaving ? "Sparar..." : "Spara momssats"}
                  </button>
                </div>
              ) : null}
              <div className="section">
                <h2>Text i bekräftelsemail</h2>
                <p className="field-hint" style={{ marginBottom: "0.5rem" }}>
                  Den här texten läggs till längst ned i bekräftelsemailet vid anmälan – både för
                  gratisanmälningar och biljetter med pris. Formulärval som du inkluderar visas direkt under texten.
                </p>
                <label className="field">
                  <span className="field-label">Tillvalstext</span>
                  <textarea
                    value={eventConfirmationNoteInput}
                    onChange={(e) => setEventConfirmationNoteInput(e.target.value)}
                    rows={4}
                    placeholder="Till exempel praktisk information, kontaktuppgifter eller annan viktig info som ska finnas i bekräftelsemailet."
                  />
                </label>
                <button
                  type="button"
                  className="button"
                  style={{ marginTop: "0.5rem" }}
                  disabled={!token || !selectedEventId}
                  onClick={async () => {
                    if (!token || !selectedEventId) return;
                    try {
                      const response = await fetch(`${API_BASE}/admin/events/${selectedEventId}`, {
                        method: "PUT",
                        headers: {
                          "Content-Type": "application/json",
                          Authorization: `Bearer ${token}`
                        },
                        body: JSON.stringify({
                          theme: selectedEvent?.theme || "default",
                          confirmationNote: eventConfirmationNoteInput
                        })
                      });
                      if (!response.ok) {
                        const data = await response.json().catch(() => ({}));
                        throw new Error(data.error || "Kunde inte spara texten.");
                      }
                      const data = await response.json();
                      if (data?.event) {
                        applySavedEvent(data.event);
                      }
                    } catch (err) {
                      setStatusMessage(err?.message || "Kunde inte spara texten för bekräftelsemail.");
                    }
                  }}
                >
                  Spara text
                </button>
              </div>
              <div className="section">
                <h2>Bild och video</h2>
                <div className="field-hint hero-image-upload-hint">
                  <p>
                    Välj vad som ska visas högst upp på eventsidan. Du kan ha både bild och video uppladdade och
                    växla med valen nedan.
                  </p>
                  <ul>
                    <li>
                      <strong>Bild</strong> – stillbilden visas på eventsidan. Samma bild används som{" "}
                      <strong>länkförhandsvisning</strong> när någon delar eventlänken, till exempel i Messenger,
                      iMessage, Facebook eller andra forum.
                    </li>
                    <li>
                      <strong>Video</strong> – filmen visas på eventsidan. Ladda också upp en stillbild under valet
                      Bild. Den bilden blir länkförhandsvisningen i den delade länken, så att mottagaren ser en bild
                      i stället för en tom länk. Videon spelas inte upp i förhandsvisningen. Utan uppladdad bild
                      används Kyrkevents logotyp.
                    </li>
                  </ul>
                </div>
                <fieldset className="gallery-mode-picker">
                  <legend className="field-label">Bakgrund</legend>
                  <div className="gallery-mode-options">
                    {[
                      { id: "image", label: "Bild" },
                      { id: "video", label: "Video" }
                    ].map((option) => (
                      <label key={option.id} className="gallery-mode-option">
                        <input
                          type="radio"
                          name="heroBackgroundKind"
                          value={option.id}
                          checked={heroBackgroundKind === option.id}
                          onChange={() => handleHeroBackgroundKindChange(option.id)}
                        />
                        <span>{option.label}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <div className="field">
                  <span className="field-label">
                    {heroBackgroundKind === "video" ? "Ladda upp video" : "Ladda upp bild"}
                  </span>
                  {heroBackgroundKind === "video" ? (
                    <div className="field-hint hero-image-upload-hint">
                      <p>
                        Videon visas på eventsidan. Länkförhandsvisningen hämtas från stillbilden under valet{" "}
                        <strong>Bild</strong> – byt dit, ladda upp bilden och växla tillbaka till Video.
                      </p>
                      <p>
                        <strong>Rekommenderat:</strong> kort, tyst, liggande video i ungefär <strong>2:1-format</strong>{" "}
                        (MP4 eller WebM), max <strong>40 MB</strong>. Videon spelas automatiskt i loop bakom texten.
                      </p>
                      <p>
                        Samma proportioner som eventbilden: inte stående, och höjden minst 35 % av bredden.
                      </p>
                      <p>
                        Undvik text, knappar eller datum inbakade i videon – det dubbleras med texten som sidan lägger ovanpå.
                      </p>
                    </div>
                  ) : (
                    <div className="field-hint hero-image-upload-hint">
                      <p>
                        Bilden visas på eventsidan när <strong>Bild</strong> är valt. Den används också som
                        länkförhandsvisning när eventlänken delas, även om du senare visar video på sidan.
                      </p>
                      <p>
                        <strong>Rekommenderat:</strong> liggande bild i ungefär <strong>2:1-format</strong>, t.ex.{" "}
                        <strong>1200×600 px</strong> eller <strong>1600×800 px</strong>. Hela loggans bredd ska synas –
                        viktig text läggs ovanpå bilden automatiskt på eventsidan.
                      </p>
                      <p>
                        <strong>Tillåtet:</strong> liggande och kvadratiska bilder där höjden är minst 35 % av bredden
                        (t.ex. 1200×600, 1600×800 eller 1000×1000).
                      </p>
                      <p>
                        <strong>Blockeras vid uppladdning:</strong> stående bilder (höjd större än bredd) och för låga
                        liggande bilder (t.ex. 1200×400) – då blir eventnamn, knapp och datum ihoptryckta på mobil.
                      </p>
                      <p>
                        <strong>Undvik också:</strong>
                      </p>
                      <ul>
                        <li>
                          Bilder där loggan tar upp mycket höjd med stora tomma ytor ovanför/under.
                        </li>
                        <li>
                          Mycket text, knappar eller datum <strong>inbakade i själva bilden</strong> – det dubbleras med
                          texten som sidan lägger ovanpå.
                        </li>
                      </ul>
                    </div>
                  )}
                  {heroBackgroundKind === "video" ? (
                    <label className="file-upload">
                      <input
                        className="file-upload-input"
                        name="heroVideo"
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                        aria-label="Välj eventvideo"
                        disabled={heroMediaUploading}
                        onChange={handleHeroVideoChange}
                      />
                      <span className="file-upload-face" aria-hidden="true">
                        <svg className="file-upload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <path d="M12 16V4m0 0 8 8m-8-8-8 8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M4 20h16" strokeLinecap="round" />
                        </svg>
                        {heroMediaUploading ? "Laddar upp…" : "Välj video"}
                      </span>
                    </label>
                  ) : (
                    <label className="file-upload">
                      <input
                        className="file-upload-input"
                        name="heroImage"
                        type="file"
                        accept="image/*"
                        aria-label="Välj eventbild"
                        disabled={heroMediaUploading}
                        onChange={handleHeroImageChange}
                      />
                      <span className="file-upload-face" aria-hidden="true">
                        <svg className="file-upload-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <path d="M12 16V4m0 0 8 8m-8-8-8 8" strokeLinecap="round" strokeLinejoin="round" />
                          <path d="M4 20h16" strokeLinecap="round" />
                        </svg>
                        {heroMediaUploading ? "Laddar upp…" : "Välj bild"}
                      </span>
                    </label>
                  )}
                </div>
                <div className="hero-overlay-options">
                  <label className="field checkbox-field">
                    <span className="field-label">Visa eventnamn</span>
                    <input
                      name="showEventName"
                      type="checkbox"
                      checked={heroOverlay.showEventName}
                      onChange={handleHeroOverlayChange}
                    />
                  </label>
                  <div className="hero-overlay-option">
                    <label className="field checkbox-field">
                      <span className="field-label">Visa knapp</span>
                      <input
                        name="showCtaButton"
                        type="checkbox"
                        checked={heroOverlay.showCtaButton}
                        onChange={handleHeroOverlayChange}
                      />
                    </label>
                    {heroOverlay.showCtaButton ? (
                      <fieldset className="gallery-mode-picker hero-overlay-extra">
                        <legend className="field-label">Knappbredd</legend>
                        <div className="gallery-mode-options">
                          {[
                            { id: "small", label: "Liten" },
                            { id: "medium", label: "Mellan" },
                            { id: "large", label: "Stor" }
                          ].map((option) => (
                            <label key={option.id} className="gallery-mode-option">
                              <input
                                type="radio"
                                name="heroCtaButtonWidth"
                                value={option.id}
                                checked={heroOverlay.ctaButtonWidth === option.id}
                                onChange={() => handleHeroCtaWidthChange(option.id)}
                              />
                              <span>{option.label}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ) : null}
                  </div>
                  <div className="hero-overlay-option">
                    <label className="field checkbox-field">
                      <span className="field-label">Visa datum och plats</span>
                      <input
                        name="showDatePlace"
                        type="checkbox"
                        checked={heroOverlay.showDatePlace}
                        onChange={handleHeroOverlayChange}
                      />
                    </label>
                    {heroOverlay.showDatePlace ? (
                      <div className="hero-overlay-time">
                        <label className="field checkbox-field">
                          <span className="field-label">Visa tid</span>
                          <input
                            name="showEventTime"
                            type="checkbox"
                            checked={heroOverlay.showEventTime}
                            onChange={handleHeroOverlayChange}
                          />
                        </label>
                        <label className="field">
                          <span className="field-label">Tid</span>
                          <input
                            type="time"
                            name="eventTime"
                            value={heroOverlay.eventTime}
                            onChange={handleHeroEventTimeChange}
                            disabled={!heroOverlay.showEventTime}
                            step="60"
                            aria-label="Tid som visas med datum och plats, format HH:mm"
                          />
                        </label>
                        <p className="muted">
                          Kryssa i Visa tid och välj en tid i formatet HH:mm. Den visas tillsammans med datum och plats.
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
                <p className="muted hero-overlay-toggles-hint">
                  Styr vad som läggs ovanpå eventbilden eller videon på eventsidan. Alla tre är aktiverade som standard.
                </p>
                {(() => {
                  const preview =
                    heroBackgroundKind === "video"
                      ? heroVideoUrl
                        ? { type: "video", url: heroVideoUrl }
                        : { type: null, url: "" }
                      : heroImageUrl
                        ? { type: "image", url: heroImageUrl }
                        : { type: null, url: "" };
                  if (!preview.url) {
                    return (
                      <p className="muted">
                        {heroBackgroundKind === "video" ? "Ingen video uppladdad." : "Ingen bild uppladdad."}
                      </p>
                    );
                  }
                  return (
                    <>
                      <HeroBannerMiniPreview
                        imageUrl={resolveAssetUrl(heroImageUrl)}
                        videoUrl={resolveAssetUrl(heroVideoUrl)}
                        mediaType={preview.type}
                        eventName={selectedEvent?.name}
                        ctaLabel={adminSectionLabels.formButton}
                        dateLabel={formatEventDateHeroRange(
                          selectedEvent?.event_start_date,
                          selectedEvent?.event_end_date
                        )}
                        placeLabel={String(place.address || "").trim()}
                        showEventName={heroOverlay.showEventName}
                        showCtaButton={heroOverlay.showCtaButton}
                        showDatePlace={heroOverlay.showDatePlace}
                        ctaButtonWidth={heroOverlay.ctaButtonWidth}
                        showEventTime={heroOverlay.showEventTime}
                        eventTime={heroOverlay.eventTime}
                        theme={THEMES[pendingTheme] || THEMES[selectedEvent?.theme] || THEMES.default}
                      />
                      <div className="admin-actions">
                        <button className="button button-outline" type="button" onClick={handleHeroImageRemove}>
                          {preview.type === "video" ? "Ta bort video" : "Ta bort bild"}
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
              <div className="section">
                <h2>Språk</h2>
                <div className="field-row">
                  <label className="field checkbox-field">
                    <span className="field-label">Visa Google-översättning</span>
                    <input
                      name="showTranslate"
                      type="checkbox"
                      checked={adminSectionVisibility.showTranslate}
                      onChange={handleSectionVisibilityChange}
                    />
                  </label>
                </div>
                {adminSectionVisibility.showTranslate ? (
                  <label className="field admin-translate-default-field">
                    <span className="field-label">Standardspråk för besökare</span>
                    <p className="muted" style={{ marginTop: "0.25rem", marginBottom: "0.5rem" }}>
                      Eventets innehåll skrivs på svenska. Välj om besökaren ska se svenska direkt eller engelsk översättning när sidan laddas. Besökaren kan fortfarande byta språk i menyn. Engelsk länk: lägg till <code>/en</code> i slutet av event-URL:en (t.ex. <code>/e/mitt-event/en</code>).
                    </p>
                    <select
                      value={adminTranslateDefaultLanguage}
                      onChange={handleTranslateDefaultLanguageChange}
                      className="admin-payments-filter-select"
                      style={{ width: "auto", minWidth: "12rem", maxWidth: "none" }}
                      aria-label="Standardspråk för Google-översättning"
                    >
                      {TRANSLATE_DEFAULT_LANGUAGE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              <div className="section">
                <h2>Tema</h2>
                <p className="field-label">Färgtema för eventet – välj en palett och spara</p>
                <div className="theme-picker-list">
                  {THEME_OPTIONS.map((opt) => {
                    const isSelected = pendingTheme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        className={`theme-picker-card ${isSelected ? "theme-picker-card--selected" : ""}`}
                        onClick={() => setPendingTheme(opt.id)}
                      >
                        <div className="theme-picker-swatches" aria-hidden>
                          {opt.colors.map((hex, i) => (
                            <span key={i} className="theme-picker-swatch" style={{ backgroundColor: hex }} />
                          ))}
                        </div>
                        <span className="theme-picker-label">{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="button theme-save-btn"
                  disabled={
                    themeSaving ||
                    !selectedEventId ||
                    pendingTheme === (selectedEvent?.theme || "default")
                  }
                  onClick={async () => {
                    if (!token || !selectedEventId) return;
                    setThemeSaving(true);
                    try {
                      const response = await fetch(
                        `${API_BASE}/admin/events/${selectedEventId}`,
                        {
                          method: "PUT",
                          headers: {
                            "Content-Type": "application/json",
                            Authorization: `Bearer ${token}`
                          },
                          body: JSON.stringify({ theme: pendingTheme })
                        }
                      );
                      if (!response.ok) throw new Error("Event theme update failed");
                      const data = await response.json();
                      if (data?.event) {
                        applySavedEvent(data.event);
                      }
                    } catch {
                      setStatusMessage("Kunde inte uppdatera temat.");
                    } finally {
                      setThemeSaving(false);
                    }
                  }}
                >
                  {themeSaving ? "Sparar..." : "Spara"}
                </button>
              </div>
                  </>
                ) : null}
                {eventSettingsTab === "form" ? (
              <div className="section">
                <h2>Formulärfält</h2>
                <p className="muted" style={{ marginTop: 0 }}>
                  Standardfälten ligger fast och kan bara stängas av. Namn och e-post visas alltid.
                  Egna fält lägger du till nedan och sorterar genom att dra dem i förhandsvisningen.
                </p>
                <h3 className="form-fields-subtitle">Standardfält</h3>
                <div className="standard-field-list">
                  {BASE_FORM_ITEMS.map((item) => (
                    <div className="standard-field-row" key={item.key}>
                      <span>{item.label}</span>
                      {item.canHide === false ? (
                        <span className="muted">Alltid på</span>
                      ) : (
                        <label className="standard-field-toggle">
                          <input
                            type="checkbox"
                            checked={adminSectionVisibility[item.visibilityKey] !== false}
                            onChange={(e) =>
                              handleSectionVisibilityChange({
                                target: {
                                  name: item.visibilityKey,
                                  checked: e.target.checked
                                }
                              })
                            }
                          />
                          <span>Visa</span>
                        </label>
                      )}
                    </div>
                  ))}
                </div>
                <h3 className="form-fields-subtitle">Lägg till fält</h3>
                <form className="admin-form" onSubmit={handleCustomFieldSubmit}>
                  <label className="field">
                    <span className="field-label">Fältnamn</span>
                    <input
                      name="label"
                      type="text"
                      value={customFieldForm.label}
                      onChange={handleCustomFieldFormChange}
                      required={customFieldForm.fieldType !== "linebreak"}
                      disabled={customFieldForm.fieldType === "linebreak"}
                    />
                  </label>
                  <div className="field">
                    <span className="field-label">Typ</span>
                    <div className="form-type-picker" role="listbox" aria-label="Fälttyp">
                      {FORM_FIELD_TYPES.map((type) => {
                        const selected = customFieldForm.fieldType === type.id;
                        return (
                          <button
                            key={type.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            className={`form-type-tile${selected ? " form-type-tile--selected" : ""}`}
                            onClick={() => selectCustomFieldType(type.id)}
                          >
                            <FormFieldTypeIcon type={type.id} />
                            <span className="form-type-tile-label">{type.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  {isOptionListField(customFieldForm.fieldType) ? (
                    <div className="choice-builder">
                      <div className="choice-options">
                        {customFieldForm.options.map((option, index) => (
                          <div className="choice-option-row" key={index}>
                            <label className="field">
                              <span className="field-label">Alternativ {index + 1}</span>
                              <input
                                type="text"
                                value={option}
                                maxLength={200}
                                onChange={(event) => updateChoiceOption(index, event.target.value)}
                                placeholder="Beskrivning för alternativet"
                              />
                            </label>
                            {customFieldForm.options.length > 2 ? (
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => removeChoiceOption(index)}
                                aria-label={`Ta bort alternativ ${index + 1}`}
                              >
                                ✕
                              </button>
                            ) : null}
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="button button-outline choice-add"
                        onClick={addChoiceOption}
                        disabled={customFieldForm.options.length >= optionListLimit(customFieldForm.fieldType)}
                      >
                        + Lägg till alternativ
                      </button>
                      {customFieldForm.fieldType === "checkbox_multi" ? (
                      <div className="choice-limits">
                        <label className="field">
                          <span className="field-label">Lägst antal som måste kryssas i</span>
                          <input
                            type="number"
                            min={0}
                            max={customFieldForm.options.length}
                            value={customFieldForm.minChoices}
                            onChange={(event) => {
                              const next = Math.min(
                                customFieldForm.options.length,
                                Math.max(0, Number(event.target.value) || 0)
                              );
                              setCustomFieldForm((prev) => ({
                                ...prev,
                                minChoices: next,
                                maxChoices: Math.max(Number(prev.maxChoices) || 1, next)
                              }));
                            }}
                          />
                        </label>
                        <label className="field">
                          <span className="field-label">Högst antal som får kryssas i</span>
                          <input
                            type="number"
                            min={Math.max(1, Number(customFieldForm.minChoices) || 0)}
                            max={customFieldForm.options.length}
                            value={customFieldForm.maxChoices}
                            onChange={(event) => {
                              const next = Math.min(
                                customFieldForm.options.length,
                                Math.max(
                                  Math.max(1, Number(customFieldForm.minChoices) || 0),
                                  Number(event.target.value) || 1
                                )
                              );
                              setCustomFieldForm((prev) => ({ ...prev, maxChoices: next }));
                            }}
                          />
                        </label>
                      </div>
                      ) : null}
                      <p className="muted choice-builder-hint">
                        {customFieldForm.fieldType === "select"
                          ? "Fältnamnet blir etikett på rullgardinsmenyn. Besökaren kan välja ett av alternativen."
                          : customFieldForm.fieldType === "radio"
                            ? "Fältnamnet blir rubrik. Besökaren kan välja ett av alternativen."
                          : "Fältnamnet blir rubrik över alternativen. Lägst antal 0 betyder att fältet kan lämnas tomt. Lägst 1 eller mer måste kryssas i. När högsta antalet är nått går det inte att kryssa i fler förrän ett val tas bort."}
                      </p>
                    </div>
                  ) : null}
                  <div className="field-flag-row">
                    {customFieldForm.fieldType === "checkbox_multi" ? null : (
                    <label className={`field checkbox-field${customFieldForm.fieldType === "paragraph" || customFieldForm.fieldType === "linebreak" ? " is-disabled" : ""}`}>
                      <span className="field-label">Obligatoriskt</span>
                      <input
                        name="required"
                        type="checkbox"
                        checked={customFieldForm.required}
                        onChange={handleCustomFieldFormChange}
                        disabled={customFieldForm.fieldType === "paragraph" || customFieldForm.fieldType === "linebreak"}
                      />
                    </label>
                    )}
                    <label className={`field checkbox-field${!canIncludeFieldInConfirmation(customFieldForm.fieldType) ? " is-disabled" : ""}`}>
                      <span className="field-label">Inkludera information i bekräftelsemail</span>
                      <input
                        name="includeInConfirmation"
                        type="checkbox"
                        checked={
                          canIncludeFieldInConfirmation(customFieldForm.fieldType) &&
                          customFieldForm.includeInConfirmation
                        }
                        onChange={handleCustomFieldFormChange}
                        disabled={!canIncludeFieldInConfirmation(customFieldForm.fieldType)}
                      />
                    </label>
                  </div>
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      Lägg till
                    </button>
                  </div>
                </form>
                <h3 className="form-fields-subtitle">Egna fält</h3>
                {customFieldsAdmin.length === 0 ? (
                  <p className="muted">Inga egna fält ännu.</p>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th></th>
                          <th>Fältnamn</th>
                          <th>Typ</th>
                          <th>Visa</th>
                          <th>Obligatoriskt</th>
                          <th>Inkludera i mail</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {adminMergedFormFieldOrder
                          .filter((itemKey) => String(itemKey).startsWith("custom:"))
                          .map((itemKey, index, customOrderKeys) => {
                          const customId = customOrderId(itemKey);
                          const field = customFieldsAdmin.find((f) => String(f.id) === customId);
                          if (!field) return null;
                          return (
                            <tr key={String(itemKey)}>
                              <td>
                                <span className="section-order-arrows">
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label={`Flytta ${field.label || "fält"} upp`}
                                    disabled={index === 0}
                                    onClick={() => moveCustomFormField(itemKey, "up")}
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    className="icon-button"
                                    aria-label={`Flytta ${field.label || "fält"} ner`}
                                    disabled={index === customOrderKeys.length - 1}
                                    onClick={() => moveCustomFormField(itemKey, "down")}
                                  >
                                    ↓
                                  </button>
                                </span>
                              </td>
                              <td>
                                {String(editingCustomFieldId) === String(field.id) ? (
                                  <div className="choice-edit">
                                    <input
                                      type="text"
                                      value={
                                        field.field_type === "linebreak" ? field.label || "Radbrytning" : editingCustomFieldLabel
                                      }
                                      onChange={(event) => setEditingCustomFieldLabel(event.target.value)}
                                      disabled={field.field_type === "linebreak"}
                                      aria-label="Fältnamn"
                                    />
                                    {isOptionListField(field.field_type) ? (
                                      <div className="choice-options">
                                        {editingCustomFieldOptions.map((option, optionIndex) => (
                                          <div className="choice-option-row" key={optionIndex}>
                                            <input
                                              type="text"
                                              value={option}
                                              maxLength={200}
                                              aria-label={`Alternativ ${optionIndex + 1}`}
                                              onChange={(event) => {
                                                const next = [...editingCustomFieldOptions];
                                                next[optionIndex] = event.target.value;
                                                setEditingCustomFieldOptions(next);
                                              }}
                                            />
                                            {editingCustomFieldOptions.length > 2 ? (
                                              <button
                                                type="button"
                                                className="icon-button"
                                                aria-label={`Ta bort alternativ ${optionIndex + 1}`}
                                                onClick={() => {
                                                  const next = editingCustomFieldOptions.filter((_, itemIndex) => itemIndex !== optionIndex);
                                                  const minChoices = Math.min(Math.max(0, editingCustomFieldMinChoices), next.length);
                                                  const maxChoices = Math.min(
                                                    next.length,
                                                    Math.max(minChoices || 1, editingCustomFieldMaxChoices)
                                                  );
                                                  setEditingCustomFieldOptions(next);
                                                  setEditingCustomFieldMinChoices(minChoices);
                                                  setEditingCustomFieldMaxChoices(maxChoices);
                                                }}
                                              >
                                                ✕
                                              </button>
                                            ) : null}
                                          </div>
                                        ))}
                                        <button
                                          type="button"
                                          className="button button-outline button-small"
                                          onClick={() => {
                                            if (editingCustomFieldOptions.length >= optionListLimit(field.field_type)) return;
                                            setEditingCustomFieldOptions((prev) => [...prev, ""]);
                                          }}
                                        >
                                          + Lägg till alternativ
                                        </button>
                                        {field.field_type === "checkbox_multi" ? (
                                        <div className="choice-limits">
                                          <label className="field">
                                            <span className="field-label">Lägst antal som måste kryssas i</span>
                                            <input
                                              type="number"
                                              min={0}
                                              max={editingCustomFieldOptions.length}
                                              value={editingCustomFieldMinChoices}
                                              onChange={(event) => {
                                                const next = Math.min(
                                                  editingCustomFieldOptions.length,
                                                  Math.max(0, Number(event.target.value) || 0)
                                                );
                                                setEditingCustomFieldMinChoices(next);
                                                setEditingCustomFieldMaxChoices((current) => Math.max(current, next));
                                              }}
                                            />
                                          </label>
                                          <label className="field">
                                            <span className="field-label">Högst antal som får kryssas i</span>
                                            <input
                                              type="number"
                                              min={Math.max(1, Number(editingCustomFieldMinChoices) || 0)}
                                              max={editingCustomFieldOptions.length}
                                              value={editingCustomFieldMaxChoices}
                                              onChange={(event) =>
                                                setEditingCustomFieldMaxChoices(
                                                  Math.min(
                                                    editingCustomFieldOptions.length,
                                                    Math.max(
                                                      Math.max(1, Number(editingCustomFieldMinChoices) || 0),
                                                      Number(event.target.value) || 1
                                                    )
                                                  )
                                                )
                                              }
                                            />
                                          </label>
                                        </div>
                                        ) : null}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : (
                                  <>
                                    {field.label}
                                    {field.field_type === "checkbox_multi" && Array.isArray(field.options) ? (
                                      <div className="muted">
                                        {field.options.length} alternativ · minst {field.min_choices || 0} · högst {field.max_choices || field.options.length}
                                      </div>
                                    ) : (field.field_type === "select" || field.field_type === "radio") && Array.isArray(field.options) ? (
                                      <div className="muted">{field.options.length} alternativ</div>
                                    ) : null}
                                  </>
                                )}
                              </td>
                              <td>{formFieldTypeLabel(field.field_type)}</td>
                              <td>
                                {String(editingCustomFieldId) === String(field.id) ? (
                                  <input
                                    type="checkbox"
                                    checked={editingCustomFieldVisible}
                                    onChange={(event) => setEditingCustomFieldVisible(event.target.checked)}
                                    aria-label={`Visa ${field.label || "fält"} på formuläret`}
                                  />
                                ) : field.is_visible === false ? (
                                  "Nej"
                                ) : (
                                  "Ja"
                                )}
                              </td>
                              <td>
                                {field.field_type === "checkbox_multi" ? (
                                  `Minst ${
                                    field.is_required
                                      ? Math.max(Number(field.min_choices) || 0, 1)
                                      : Number(field.min_choices) || 0
                                  }`
                                ) : String(editingCustomFieldId) === String(field.id) ? (
                                  <input
                                    type="checkbox"
                                    checked={editingCustomFieldRequired}
                                    onChange={(event) => setEditingCustomFieldRequired(event.target.checked)}
                                    disabled={field.field_type === "paragraph" || field.field_type === "linebreak"}
                                    aria-label={`Obligatoriskt ${field.label || "fält"}`}
                                  />
                                ) : field.is_required ? (
                                  "Ja"
                                ) : (
                                  "Nej"
                                )}
                              </td>
                              <td>
                                {String(editingCustomFieldId) === String(field.id) ? (
                                  <input
                                    type="checkbox"
                                    checked={
                                      canIncludeFieldInConfirmation(field.field_type) &&
                                      editingCustomFieldIncludeInConfirmation
                                    }
                                    onChange={(event) =>
                                      setEditingCustomFieldIncludeInConfirmation(event.target.checked)
                                    }
                                    disabled={!canIncludeFieldInConfirmation(field.field_type)}
                                    aria-label="Inkludera information i bekräftelsemail"
                                  />
                                ) : canIncludeFieldInConfirmation(field.field_type) ? (
                                  field.include_in_confirmation ? "Ja" : "Nej"
                                ) : (
                                  "–"
                                )}
                              </td>
                              <td>
                                <div className="program-actions">
                                  {String(editingCustomFieldId) === String(field.id) ? (
                                    <>
                                      <button
                                        type="button"
                                        className="icon-button edit"
                                        onClick={() => saveCustomFieldLabel(field)}
                                      >
                                        Spara
                                      </button>
                                      <button
                                        type="button"
                                        className="icon-button"
                                        onClick={cancelCustomFieldEdit}
                                      >
                                        Avbryt
                                      </button>
                                    </>
                                  ) : (
                                    <button
                                      type="button"
                                      className="icon-button edit"
                                      onClick={() => startCustomFieldEdit(field)}
                                    >
                                      Redigera
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="icon-button danger"
                                    onClick={() => handleCustomFieldDelete(field)}
                                  >
                                    Ta bort
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="form-preview">
                  <h3 className="form-fields-subtitle">Förhandsvisning</h3>
                  <p className="muted form-preview-hint">
                    <span className="form-preview-info-icon" aria-hidden="true">i</span>
                    <span>Dra ett eget fält till den markerade rutan över, under eller bredvid. Sidan använder samma placering. Standardfälten går inte att flytta.</span>
                  </p>
                  <div className="form-preview-fields">
                    {adminMergedFormFieldOrder.map((itemKey) => {
                      if (String(itemKey).startsWith("custom:")) return null;
                      const base = BASE_FORM_ITEMS.find((item) => item.key === itemKey);
                      if (!base) return null;
                      if (base.canHide !== false && adminSectionVisibility[base.visibilityKey] === false) {
                        return null;
                      }
                      const previewControl =
                        base.key === "name" ? (
                          <div className="form-name-row">
                            <label className="field">
                              <span className="field-label">Förnamn</span>
                              <input type="text" disabled tabIndex={-1} />
                            </label>
                            <label className="field">
                              <span className="field-label">Efternamn</span>
                              <input type="text" disabled tabIndex={-1} />
                            </label>
                          </div>
                        ) : (
                          <label className="field">
                            <span className="field-label">{base.label}</span>
                            <input type="text" disabled tabIndex={-1} placeholder={base.key === "discountCode" ? "Ange rabattkod" : ""} />
                          </label>
                        );
                      return (
                        <div
                          key={String(itemKey)}
                          className={`form-preview-card${
                            base.key === "name" || base.key === "discountCode" ? " form-preview-card--span" : ""
                          }`}
                        >
                          {previewControl}
                        </div>
                      );
                    })}
                    {buildCustomFieldRows(adminFormFieldOrder, customFieldsAdmin).map((row) => {
                      const anchorId = row.slots[0]?.id;
                      const dropHere =
                        formDropPlace && String(formDropPlace.id) === String(anchorId) ? formDropPlace.position : "";
                      const dragField = customFieldsAdmin.find(
                        (item) => String(item.id) === customOrderId(draggingFormItemKey)
                      );
                      return (
                        <div
                          key={row.slots.map((slot) => slot.id).join("-")}
                          className="form-layout-block"
                          onDragOver={(event) => {
                            if (!dragField) return;
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                            const position = customFieldDropPosition(event, row, dragField);
                            setFormDropPlace((prev) =>
                              prev && String(prev.id) === String(anchorId) && prev.position === position
                                ? prev
                                : { id: anchorId, position }
                            );
                          }}
                          onDrop={(event) => {
                            event.preventDefault();
                            if (!dragField || !anchorId) return;
                            applyCustomFieldDrop(anchorId, customFieldDropPosition(event, row, dragField));
                            endFormFieldDrag();
                          }}
                        >
                          {dropHere ? <div className={`form-drop-marker form-drop-marker--${dropHere}`} /> : null}
                          <div className={`form-layout-row${row.full ? " form-layout-row--full" : ""}`}>
                            {row.slots.map((slot) => {
                              const field = slot.field;
                              const itemKey = `custom:${slot.id}`;
                              const hidden = field?.is_visible === false;
                              const previewControl =
                                field.field_type === "linebreak" ? (
                                  <div className="form-linebreak" aria-hidden="true" />
                                ) : field.field_type === "paragraph" ? (
                                  <div className="form-static-text">{field.label}</div>
                                ) : field.field_type === "textarea" ? (
                                  <label className="field">
                                    <span className="field-label">{field.label}</span>
                                    <textarea rows="3" disabled tabIndex={-1} />
                                  </label>
                                ) : field.field_type === "checkbox" ? (
                                  <label className="field checkbox-field">
                                    <span className="field-label">{field.label}</span>
                                    <input type="checkbox" disabled tabIndex={-1} />
                                  </label>
                                ) : field.field_type === "checkbox_multi" ? (
                                  <CheckboxChoiceGroup
                                    label={field.label}
                                    options={field.options}
                                    maxChoices={field.max_choices}
                                    minChoices={field.min_choices}
                                    value={[]}
                                    disabled
                                    onChange={() => {}}
                                  />
                                ) : field.field_type === "select" ? (
                                  <label className="field">
                                    <span className="field-label">{field.label}</span>
                                    <select disabled tabIndex={-1} defaultValue="">
                                      <option value="">Välj...</option>
                                      {(Array.isArray(field.options) ? field.options : []).map((option) => (
                                        <option key={option} value={option}>
                                          {option}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                ) : field.field_type === "radio" ? (
                                  <RadioChoiceGroup
                                    label={field.label}
                                    options={field.options}
                                    name={`preview-radio-${field.id}`}
                                    value=""
                                    disabled
                                    onChange={() => {}}
                                  />
                                ) : (
                                  <label className="field">
                                    <span className="field-label">{field.label}</span>
                                    <input type="text" disabled tabIndex={-1} />
                                  </label>
                                );
                              return (
                                <div key={slot.id} className="form-layout-slot">
                                  <div
                                    className={`form-preview-card form-preview-card--draggable${
                                      hidden ? " is-hidden-field" : ""
                                    }${draggingFormItemKey === itemKey ? " is-dragging" : ""}`}
                                    draggable
                                    onDragStart={(event) => beginFormFieldDrag(event, itemKey)}
                                    onDragEnd={endFormFieldDrag}
                                  >
                                    <span className="drag-handle" title="Dra för att flytta" aria-label="Dra för att flytta">
                                      ≡
                                    </span>
                                    {hidden ? <span className="form-preview-hidden-label">Dold</span> : null}
                                    {previewControl}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
                ) : null}
                {eventSettingsTab === "tickets" ? (
                  <>
              <div className="section">
                <h2>Biljettpriser</h2>
                <div className="admin-info-text admin-service-fee-tiers">
                  <p>
                    <strong>Vanlig anmälan.</strong> Du behöver inte lägga upp några biljetter. Utan biljetter visas inget
                    val för deltagaren. De fyller i formuläret och skickar in anmälan, utan biljettval och utan betalning.
                  </p>
                  {(normalizeSubscriptionPlan(profileForm.subscriptionPlan) === "bas" ||
                    normalizeSubscriptionPlan(profileForm.subscriptionPlan) === "premium") ? (
                    <p>
                      <strong>Biljetter med pris.</strong> Lägger du upp biljetter väljer deltagaren ett alternativ. Vid
                      onlinebetalning tillkommer en serviceavgift per beställning. Avgiften betalas av deltagaren och
                      ingår inte i din utbetalning. En biljett som kostar 0 kr har ingen serviceavgift. Består
                      beställningen bara av sådana biljetter skickas anmälan in direkt, utan betalning. I en blandad
                      beställning betalas bara biljetterna som kostar pengar, och serviceavgiften räknas på den summan.
                    </p>
                  ) : null}
                </div>
                {priceSectionError ? (
                  <p className="admin-error admin-error-inline">
                    {priceSectionError}
                    <button
                      type="button"
                      className="admin-error-dismiss"
                      onClick={() => setPriceSectionError("")}
                      aria-label="Stäng"
                    >
                      ✕
                    </button>
                  </p>
                ) : null}
                <form className="admin-form" onSubmit={handlePriceSubmit}>
                  <div className="field-row">
                    <label className="field">
                      <span className="field-label">Namn</span>
                      <input
                        name="name"
                        type="text"
                        value={priceForm.name}
                        onChange={handlePriceChange}
                        required
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Pris</span>
                      <input
                        name="amount"
                        type="number"
                        min="0"
                        step="1"
                        value={priceForm.amount}
                        onChange={handlePriceChange}
                        required
                      />
                      {ticketPriceCap != null ? (
                        <span className="muted">
                          Högsta tillåtna biljettpris är {Number(ticketPriceCap).toLocaleString("sv-SE")} kr.
                        </span>
                      ) : null}
                    </label>
                  </div>
                  {(() => {
                    const previewAmount = Number(priceForm.amount);
                    if (!Number.isFinite(previewAmount) || previewAmount <= 0) return null;
                    const previewFee = calcServiceFeeAmount(previewAmount);
                    return (
                      <p className="admin-info-text admin-service-fee-preview">
                        Serviceavgift vid köp av en biljett till detta pris (utan rabatt):{" "}
                        <strong>{previewFee.toLocaleString("sv-SE")} kr</strong> per beställning.
                      </p>
                    );
                  })()}
                  <div className="field-row">
                    <label className="field">
                      <span className="field-label">Antal biljetter</span>
                      <input
                        name="maxQuantity"
                        type="number"
                        min="1"
                        step="1"
                        value={priceForm.maxQuantity || ""}
                        onChange={handlePriceChange}
                        placeholder="Lämna tomt för obegränsat"
                      />
                      <span className="muted">Valfritt. Gäller bara den här biljetten, inte hela eventet.</span>
                    </label>
                    <div className="field">
                      <label className="field checkbox-field price-sales-end-toggle">
                        <span className="field-label">Sista köpdag</span>
                        <input
                          type="checkbox"
                          checked={priceForm.useSalesEnd === true}
                          onChange={(event) =>
                            setPriceForm((prev) => ({
                              ...prev,
                              useSalesEnd: event.target.checked,
                              salesEndDate: event.target.checked ? prev.salesEndDate : "",
                              showSalesEndOnCard: event.target.checked ? prev.showSalesEndOnCard : false
                            }))
                          }
                        />
                      </label>
                      {priceForm.useSalesEnd ? (
                        <label className="field">
                          <span className="field-label">Datum</span>
                          <input
                            name="salesEndDate"
                            type="date"
                            required
                            min={
                              priceForm.useSalesStart && priceForm.salesStartDate
                                ? priceForm.salesStartDate
                                : undefined
                            }
                            value={priceForm.salesEndDate || ""}
                            onChange={handlePriceChange}
                          />
                          <span className="muted">
                            Biljetten kan köpas den dagen, inte dagen efter.
                          </span>
                        </label>
                      ) : null}
                      {priceForm.useSalesEnd ? (
                        <label className="field checkbox-field price-sales-end-toggle">
                          <span className="field-label">Visa sista köpdag på biljettkortet</span>
                          <input
                            type="checkbox"
                            checked={priceForm.showSalesEndOnCard === true}
                            onChange={(event) =>
                              setPriceForm((prev) => ({
                                ...prev,
                                showSalesEndOnCard: event.target.checked
                              }))
                            }
                          />
                        </label>
                      ) : null}
                      <label className="field checkbox-field price-sales-end-toggle">
                        <span className="field-label">Aktiveringsdag</span>
                        <input
                          type="checkbox"
                          checked={priceForm.useSalesStart === true}
                          onChange={(event) =>
                            setPriceForm((prev) => ({
                              ...prev,
                              useSalesStart: event.target.checked,
                              salesStartDate: event.target.checked ? prev.salesStartDate : ""
                            }))
                          }
                        />
                      </label>
                      {priceForm.useSalesStart ? (
                        <label className="field">
                          <span className="field-label">Datum</span>
                          <input
                            name="salesStartDate"
                            type="date"
                            required
                            min={todayDateInputValue()}
                            max={
                              priceForm.useSalesEnd && priceForm.salesEndDate
                                ? priceForm.salesEndDate
                                : undefined
                            }
                            value={priceForm.salesStartDate || ""}
                            onChange={handlePriceChange}
                          />
                          <span className="muted">
                            Endast idag eller senare. Biljetten syns på eventsidan från och med detta datum.
                          </span>
                        </label>
                      ) : null}
                    </div>
                  </div>
                  {(() => {
                    const steps = priceForm.priceSteps || [];
                    const ladderFull = steps.length >= MAX_TICKET_PRICE_STEPS;
                    const canAddPriceStep = !ladderFull;
                    const ladderWindowStart = priceForm.useSalesStart ? priceForm.salesStartDate : "";
                    const ladderWindowEnd = priceForm.useSalesEnd ? priceForm.salesEndDate : "";
                    const ladderConflict = ticketPriceStepConflict(
                      steps,
                      ladderWindowStart,
                      ladderWindowEnd
                    );
                    return (
                      <div className="price-ladder">
                        <div>
                          <span className="field-label">Prisstege</span>
                          <p className="muted">
                            Valfritt. Priset höjs på valda datum, högst fyra gånger. Varje datum måste ligga efter det förra. Datum som passerat går inte att välja. Om aktiveringsdag eller sista köpdag används måste höjningen ligga inom det spannet.
                          </p>
                        </div>
                        <div className="price-ladder-row">
                          {steps.length === 0 ? (
                            <button
                              type="button"
                              className="price-ladder-add"
                              onClick={addPriceStep}
                              disabled={!canAddPriceStep}
                              aria-label="Lägg till prishöjning"
                              title={ladderFull ? "Högst fyra höjningar" : "Lägg till prishöjning"}
                            >
                              +
                            </button>
                          ) : null}
                          <div className="price-ladder-steps">
                        {steps.map((step, index) => {
                          const bounds = priceStepDateBounds(
                            steps,
                            index,
                            priceForm.useSalesStart ? priceForm.salesStartDate : "",
                            priceForm.useSalesEnd ? priceForm.salesEndDate : ""
                          );
                          const previousAmount =
                            index === 0
                              ? roundTicketAmount(priceForm.amount)
                              : roundTicketAmount(steps[index - 1]?.amount);
                          const minAmount = previousAmount == null ? 0 : previousAmount + 1;
                          return (
                            <div className="price-ladder-step" key={`price-step-${index}`}>
                              <span className="field-label price-ladder-label is-price">Pris från och med</span>
                              <span className="field-label price-ladder-label is-date">Datum</span>
                              {index === 0 ? (
                                <button
                                  type="button"
                                  className="price-ladder-add"
                                  onClick={addPriceStep}
                                  disabled={!canAddPriceStep}
                                  aria-label="Lägg till prishöjning"
                                  title={ladderFull ? "Högst fyra höjningar" : "Lägg till prishöjning"}
                                >
                                  +
                                </button>
                              ) : (
                                <span className="price-ladder-add-spacer" aria-hidden="true" />
                              )}
                              <input
                                className="is-price"
                                type="number"
                                min={minAmount}
                                step="1"
                                value={step.amount}
                                onChange={(event) => updatePriceStep(index, { amount: event.target.value })}
                              />
                              <input
                                className="is-date"
                                type="date"
                                min={bounds.min || undefined}
                                max={bounds.max || undefined}
                                value={step.date || ""}
                                onChange={(event) => updatePriceStep(index, { date: event.target.value })}
                              />
                              <button
                                type="button"
                                className="button button-outline button-small price-ladder-remove"
                                onClick={() => removePriceStep(index)}
                              >
                                Ta bort
                              </button>
                            </div>
                          );
                        })}
                          </div>
                        </div>
                        {ladderConflict ? <p className="admin-error admin-error-inline">{ladderConflict}</p> : null}
                      </div>
                    );
                  })()}
                  <label className="field">
                    <span className="field-label">Beskrivning</span>
                    <textarea
                      name="description"
                      rows="3"
                      value={priceForm.description}
                      onChange={handlePriceChange}
                    ></textarea>
                  </label>
                  <label className="field checkbox-field section-toggle">
                    <span className="field-label">Aktiv</span>
                    <input
                      name="isActive"
                      type="checkbox"
                      checked={priceForm.isActive !== false}
                      onChange={(event) =>
                        setPriceForm((prev) => ({ ...prev, isActive: event.target.checked }))
                      }
                    />
                  </label>
                  <div className="admin-actions">
                    <button
                      className="button"
                      type="submit"
                    >
                      {priceEditingId ? "Spara" : "Lägg till"}
                    </button>
                    {priceEditingId ? (
                      <button className="button button-outline" type="button" onClick={handlePriceCancel}>
                        Avbryt
                      </button>
                    ) : null}
                  </div>
                </form>
                {pricesAdmin.length > 0 ? (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Namn</th>
                          <th>Pris</th>
                          <th>Antal</th>
                          <th>Sista köpdag</th>
                          <th>Status</th>
                          <th>Beskrivning</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {pricesAdmin.map((price) => (
                          <tr
                            key={price.id}
                            className={price.is_active === false ? "price-row-inactive" : undefined}
                          >
                            <td>{price.name}</td>
                            <td>
                              {Number(price.current_amount ?? price.amount).toLocaleString("sv-SE")} kr
                              {Array.isArray(price.price_steps) && price.price_steps.length > 0 ? (
                                <div className="muted">
                                  Start {Number(price.amount).toLocaleString("sv-SE")} kr
                                  {price.price_steps.map((step) => (
                                    <div key={step.date}>
                                      {Number(step.amount).toLocaleString("sv-SE")} kr {formatDateOnlySv(step.date)}
                                    </div>
                                  ))}
                                </div>
                              ) : null}
                            </td>
                            <td>
                              {price.max_quantity == null
                                ? "Obegränsat"
                                : `${price.max_quantity}${
                                    typeof price.sold_count === "number"
                                      ? ` (${price.sold_count} sålda)`
                                      : ""
                                  }`}
                            </td>
                            <td>
                              {price.sales_start_date ? (
                                <div className="muted">
                                  Från {formatDateOnlySv(price.sales_start_date)}
                                  {price.on_sale === false ? " · syns inte än" : ""}
                                </div>
                              ) : null}
                              {price.sales_end_date ? (
                                <>
                                  {formatDateOnlySv(price.sales_end_date)}
                                  {price.sales_open === false ? (
                                    <div className="muted">Avslutad</div>
                                  ) : price.show_sales_end_on_card ? (
                                    <div className="muted">Visas på kortet</div>
                                  ) : null}
                                </>
                              ) : price.sales_start_date ? null : (
                                "–"
                              )}
                            </td>
                            <td>
                              <span
                                className={`ticket-status-badge ${
                                  price.is_active === false ? "is-inactive" : "is-active"
                                }`}
                              >
                                {price.is_active === false ? "Inaktiv" : "Aktiv"}
                              </span>
                            </td>
                            <td>{price.description || "-"}</td>
                            <td>
                              <div className="admin-table-actions">
                                <button
                                  type="button"
                                  className="icon-button edit"
                                  onClick={() => handlePriceToggleActive(price)}
                                >
                                  {price.is_active === false ? "Aktivera" : "Inaktivera"}
                                </button>
                                <button
                                  type="button"
                                  className="icon-button edit"
                                  onClick={() => handlePriceEdit(price)}
                                >
                                  Redigera
                                </button>
                                <button
                                  type="button"
                                  className="icon-button danger"
                                  onClick={() => handlePriceDelete(price)}
                                >
                                  Ta bort
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">Inga biljetter ännu. Deltagaren gör då en vanlig anmälan, utan biljettval och utan betalning.</p>
                )}
              </div>

              <div className="section">
                <h2>Rabattkoder</h2>
                <form className="admin-form" onSubmit={handleDiscountSubmit}>
                  <label className="field">
                    <span className="field-label">Kod</span>
                    <input
                      name="code"
                      type="text"
                      value={discountForm.code}
                      onChange={handleDiscountChange}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Procent</span>
                    <input
                      name="percent"
                      type="number"
                      min="1"
                      max="100"
                      step="1"
                      value={discountForm.percent}
                      onChange={handleDiscountChange}
                      required
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Antal (max)</span>
                    <input
                      name="maxUses"
                      type="number"
                      min="1"
                      step="1"
                      value={discountForm.maxUses}
                      onChange={handleDiscountChange}
                      placeholder="Lämna tomt för obegränsat"
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Utgångsdatum</span>
                    <input
                      name="expiresAt"
                      type="date"
                      value={discountForm.expiresAt}
                      onChange={handleDiscountChange}
                    />
                  </label>
                  <div className="admin-actions">
                    <button className="button" type="submit">
                      {discountEditingId ? "Spara" : "Lägg till"}
                    </button>
                    {discountEditingId ? (
                      <button className="button button-outline" type="button" onClick={handleDiscountCancel}>
                        Avbryt
                      </button>
                    ) : null}
                  </div>
                </form>
                {discounts.length > 0 ? (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Kod</th>
                          <th>Procent</th>
                          <th>Antal</th>
                          <th>Utgångsdatum</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {discounts.map((discount) => (
                          <tr key={discount.id}>
                            <td>{discount.code}</td>
                            <td>{discount.percent}%</td>
                            <td>{discount.max_uses ? discount.max_uses : "Obegränsat"}</td>
                            <td>
                              {discount.expires_at
                                ? new Date(discount.expires_at).toLocaleDateString("sv-SE")
                                : "-"}
                            </td>
                            <td>
                              <button
                                type="button"
                                className="icon-button edit"
                                onClick={() => handleDiscountEdit(discount)}
                              >
                                Redigera
                              </button>
                              <button
                                type="button"
                                className="icon-button danger"
                                onClick={() => handleDiscountDelete(discount)}
                              >
                                Ta bort
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted">Inga rabattkoder ännu.</p>
                )}
              </div>
                  </>
                ) : null}
                {eventSettingsTab === "social" ? (
              <div className="section">
                <div className="section-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "1rem", flexWrap: "wrap" }}>
                    <h2>Sociala medier</h2>
                    <label className="field" style={{ marginBottom: 0, maxWidth: "260px" }}>
                      <input
                        type="text"
                        value={adminSectionLabels.social}
                        onChange={(e) => handleSectionLabelChange("social", e.target.value)}
                        onBlur={saveAdminSectionLabels}
                        placeholder="Byt ut rubriknamn"
                        aria-label="Byt ut rubriknamn för Sociala medier"
                      />
                    </label>
                  </div>
                  <SectionVisibilityToggle
                    name="showSocial"
                    checked={adminSectionVisibility.showSocial}
                    invertName="invertSocial"
                    invertChecked={adminSectionVisibility.invertSocial}
                    onChange={handleSectionVisibilityChange}
                  />
                </div>
                <p className="muted" style={{ marginTop: 0 }}>
                  Klistra in länkar till era profiler. Aktivera de plattformar ni vill visa och välj
                  ikonernas form och färg. Sektionens placering på framsidan ställer du in med pilarna
                  under <strong>Framsida</strong>.
                </p>

                <div className="social-admin-platforms">
                  {SOCIAL_PLATFORMS.map((platform) => {
                    const urlField = `${platform.key}Url`;
                    const showField = `show${platform.key.charAt(0).toUpperCase()}${platform.key.slice(1)}`;
                    return (
                      <div className="social-admin-platform" key={platform.key}>
                        <div className="social-admin-platform__head">
                          <span className="social-admin-platform__name">
                            <span
                              className="social-admin-platform__icon"
                              style={{ color: SOCIAL_BRAND_COLORS[platform.key] }}
                              aria-hidden="true"
                            >
                              <SocialGlyph platform={platform.key} />
                            </span>
                            {platform.label}
                          </span>
                          <label className="field checkbox-field section-toggle">
                            <span className="field-label">Aktivera</span>
                            <input
                              type="checkbox"
                              checked={adminSocial[showField]}
                              onChange={() => handleSocialToggle(showField)}
                            />
                          </label>
                        </div>
                        <label className="field" style={{ marginBottom: 0 }}>
                          <span className="field-label">Länk till {platform.label}</span>
                          <input
                            type="url"
                            inputMode="url"
                            value={adminSocial[urlField]}
                            onChange={(e) => handleSocialUrlChange(urlField, e.target.value)}
                            onBlur={saveAdminSocialUrls}
                            placeholder={`https://www.${platform.key}.com/...`}
                            disabled={!adminSocial[showField]}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>

                <fieldset className="gallery-mode-picker" style={{ marginTop: "1.5rem" }}>
                  <legend className="field-label">Ikonfärg</legend>
                  <div className="gallery-mode-options">
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconStyle"
                        value="color"
                        checked={adminSocial.iconStyle === "color"}
                        onChange={() => handleSocialStyleChange("iconStyle", "color")}
                      />
                      <span>Plattformsfärger</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconStyle"
                        value="mono"
                        checked={adminSocial.iconStyle === "mono"}
                        onChange={() => handleSocialStyleChange("iconStyle", "mono")}
                      />
                      <span>Enfärgad (temafärg)</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconStyle"
                        value="grayscale"
                        checked={adminSocial.iconStyle === "grayscale"}
                        onChange={() => handleSocialStyleChange("iconStyle", "grayscale")}
                      />
                      <span>Gråskala</span>
                    </label>
                  </div>
                </fieldset>

                <fieldset className="gallery-mode-picker">
                  <legend className="field-label">Ikonform</legend>
                  <div className="gallery-mode-options">
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconShape"
                        value="circle"
                        checked={adminSocial.iconShape === "circle"}
                        onChange={() => handleSocialStyleChange("iconShape", "circle")}
                      />
                      <span>Rund</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconShape"
                        value="rounded"
                        checked={adminSocial.iconShape === "rounded"}
                        onChange={() => handleSocialStyleChange("iconShape", "rounded")}
                      />
                      <span>Rundade hörn</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconShape"
                        value="square"
                        checked={adminSocial.iconShape === "square"}
                        onChange={() => handleSocialStyleChange("iconShape", "square")}
                      />
                      <span>Fyrkantig</span>
                    </label>
                    <label className="gallery-mode-option">
                      <input
                        type="radio"
                        name="socialIconShape"
                        value="plain"
                        checked={adminSocial.iconShape === "plain"}
                        onChange={() => handleSocialStyleChange("iconShape", "plain")}
                      />
                      <span>Endast ikon</span>
                    </label>
                  </div>
                </fieldset>

                <label className="field" style={{ marginTop: "0.5rem" }}>
                  <span className="field-label">Text under ikonerna</span>
                  <textarea
                    rows={2}
                    value={adminSocial.caption}
                    onChange={(e) => handleSocialUrlChange("caption", e.target.value)}
                    onBlur={saveAdminSocialUrls}
                    placeholder="T.ex. Följ oss för senaste nytt!"
                    maxLength={500}
                  />
                </label>

                <div className="social-admin-preview">
                  <span className="field-label">Förhandsvisning</span>
                  {(() => {
                    const previewItems = SOCIAL_PLATFORMS.filter((platform) => {
                      const showField = `show${platform.key.charAt(0).toUpperCase()}${platform.key.slice(1)}`;
                      const urlField = `${platform.key}Url`;
                      return adminSocial[showField] && adminSocial[urlField] && adminSocial[urlField].trim();
                    }).map((platform) => ({
                      platform: platform.key,
                      label: platform.label,
                      url: adminSocial[`${platform.key}Url`]
                    }));
                    return previewItems.length > 0 ? (
                      <SocialLinks
                        items={previewItems}
                        iconStyle={adminSocial.iconStyle}
                        iconShape={adminSocial.iconShape}
                        caption={adminSocial.caption}
                      />
                    ) : (
                      <p className="muted" style={{ marginTop: "0.5rem" }}>
                        Aktivera en plattform och klistra in en länk för att se förhandsvisning.
                      </p>
                    );
                  })()}
                </div>
              </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {token && selectedEventId && adminSection === "statistics" ? (
            <div className="section admin-tabbed-frame">
              <EventAnalytics
                apiBase={API_BASE}
                token={token}
                eventId={selectedEventId}
                bookings={bookings}
                formFields={customFieldsAdmin}
                overview={{
                  paidCount,
                  freeCount,
                  totalCount: totalBookingCount,
                  revenueText: paidTotalText,
                  vatLabel: bookingsVatRateLabel,
                  pageViews: adminEventViews
                }}
              />
            </div>
          ) : null}

        </div>
      </div>
  );
};

function VerifyEmailPage() {
  const [status, setStatus] = useState("loading");
  const [message, setMessage] = useState("");
  const fetchedRef = useRef(false);
  useEffect(() => {
    if (fetchedRef.current) return;
    fetchedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    if (!token) {
      setStatus("error");
      setMessage("Länk saknar verifieringskod.");
      return;
    }
    fetch(`${API_BASE}/admin/verify-email?token=${encodeURIComponent(token)}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.ok) {
          setStatus("success");
          setMessage(data.message || "E-post verifierad.");
        } else {
          setStatus("error");
          setMessage(data.error || "Verifiering misslyckades.");
        }
      })
      .catch(() => {
        setStatus("error");
        setMessage("Nätverksfel.");
      });
  }, []);
  return (
    <div className="admin-auth">
      <div className="admin-auth-card">
        <a href="/admin" className="admin-auth-back">
          ← Tillbaka till inloggning
        </a>
        <h2>Verifiera e-post</h2>
        {status === "loading" && <p className="muted">Verifierar...</p>}
        {status === "success" && (
          <>
            <p className="admin-verification-sent">{message}</p>
            <a href="/admin" className="button">
              Gå till inloggning
            </a>
          </>
        )}
        {status === "error" && (
          <>
            <p className="admin-error">{message}</p>
            <a href="/admin" className="button">
              Tillbaka till inloggning
            </a>
          </>
        )}
      </div>
    </div>
  );
}

function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [status, setStatus] = useState("form");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const params = new URLSearchParams(window.location.search);
  const token = params.get("token") || "";

  useEffect(() => {
    if (!token) {
      setStatus("error");
      setMessage("Länk saknar återställningskod.");
    }
  }, [token]);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!token) {
      setStatus("error");
      setMessage("Länk saknar återställningskod.");
      return;
    }
    if (!password || !confirm) {
      setMessage("Fyll i båda fälten.");
      setStatus("form");
      return;
    }
    if (password !== confirm) {
      setMessage("Lösenorden matchar inte.");
      setStatus("form");
      return;
    }
    const passwordError = getPasswordStrengthError(password);
    if (passwordError) {
      setMessage(passwordError);
      setStatus("form");
      return;
    }
    setSubmitting(true);
    setMessage("");
    fetch(`${API_BASE}/admin/password-reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password })
    })
      .then((r) => r.json())
      .then((data) => {
        if (data.ok) {
          setStatus("success");
          setMessage(data.message || "Lösenordet är uppdaterat. Du kan nu logga in.");
        } else {
          setStatus("error");
          setMessage(data.error || "Kunde inte uppdatera lösenordet.");
        }
      })
      .catch(() => {
        setStatus("error");
        setMessage("Nätverksfel. Försök igen senare.");
      })
      .finally(() => {
        setSubmitting(false);
      });
  };

  return (
    <div className="admin-auth">
      <div className="admin-auth-card">
        <a href="/admin" className="admin-auth-back">
          ← Tillbaka till inloggning
        </a>
        <h2>Återställ lösenord</h2>
        {status === "form" && (
          <form className="admin-form" onSubmit={handleSubmit}>
            <label className="field">
              <span className="field-label">Nytt lösenord</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                required
              />
              <span className="field-hint">{PASSWORD_STRENGTH_HINT}</span>
            </label>
            <label className="field">
              <span className="field-label">Bekräfta nytt lösenord</span>
              <input
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                required
              />
            </label>
            {message ? <p className="admin-error">{message}</p> : null}
            <div className="admin-actions">
              <button className="button" type="submit" disabled={submitting || !token}>
                Spara nytt lösenord
              </button>
            </div>
          </form>
        )}
        {status === "success" && (
          <>
            <p className="admin-verification-sent">{message}</p>
            <a href="/admin" className="button">
              Gå till inloggning
            </a>
          </>
        )}
        {status === "error" && (
          <>
            <p className="admin-error">{message}</p>
            <a href="/admin" className="button">
              Tillbaka till inloggning
            </a>
          </>
        )}
      </div>
    </div>
  );
}

function App() {
  const [form, setForm] = useState({
    firstName: "",
    lastName: "",
    email: "",
    city: "",
    phone: "",
    organization: "",
    terms: false,
    priceId: "",
    discountCode: ""
  });
  const [showTermsInfo, setShowTermsInfo] = useState(false);
  const [customFields, setCustomFields] = useState([]);
  const [customFieldValues, setCustomFieldValues] = useState({});
  const [paymentError, setPaymentError] = useState("");
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [bookingCart, setBookingCart] = useState([]);
  const [cartDiscountCode, setCartDiscountCode] = useState("");
  const [cartDiscountPercent, setCartDiscountPercent] = useState(0);
  const [isEventInPast, setIsEventInPast] = useState(false);
  const [serviceFeeTierLines, setServiceFeeTierLines] = useState(() => buildServiceFeeTierLines());

  const pathNorm = normalizePublicPath(window.location.pathname);
  const urlRequestsEnglish = isEnglishUrlPath(window.location.pathname);
  const checkInLinkToken = pathNorm.startsWith("/check-in/")
    ? decodeURIComponent(pathNorm.slice("/check-in/".length))
    : "";
  const isCheckInRoute = pathNorm === "/admin/check-in" || Boolean(checkInLinkToken);
  const isAdminRoute = window.location.pathname.startsWith("/admin");
  const isPaymentStatusRoute = window.location.pathname.startsWith("/payment-status");
  const isVerifyEmailRoute =
    window.location.pathname === "/verify-email" ||
    window.location.pathname.replace(/\/+$/, "") === "/verify-email";
  const isResetPasswordRoute =
    window.location.pathname === "/reset-password" ||
    window.location.pathname.replace(/\/+$/, "") === "/reset-password";
  const isLandingRoute = pathNorm === "/" || pathNorm === "" || pathNorm === "/en" || pathNorm === "/funktioner";
  const sitePage = findSitePage(pathNorm);
  const eventSlug = getEventSlugFromPath();
  const [event, setEvent] = useState(null);
  const [eventError, setEventError] = useState("");
  const [eventLoading, setEventLoading] = useState(false);
  const [place, setPlace] = useState({ address: "", description: "" });
  const [speakers, setSpeakers] = useState([]);
  const [partners, setPartners] = useState([]);
  const [galleryImages, setGalleryImages] = useState([]);
  const [galleryMode, setGalleryMode] = useState("grid");
  const [formButtonWidth, setFormButtonWidth] = useState("wide");
  const [prices, setPrices] = useState([]);
  const [hero, setHero] = useState({
    title: "",
    bodyHtml: "",
    imageUrl: "",
    videoUrl: "",
    backgroundKind: "image",
    ...heroOverlayFromData({})
  });
  const [heroImageError, setHeroImageError] = useState(false);
  const [sectionVisibility, setSectionVisibility] = useState({
    showProgram: true,
    showPlace: true,
    showText: true,
    showSpeakers: true,
    showPartners: true,
    showName: true,
    showEmail: true,
    showPhone: true,
    showCity: true,
    showOrganization: true,
    showTranslate: true,
    showDiscountCode: true,
    showFormButton: false,
    showSocial: false,
    translateDefaultLanguage: "sv"
  });
  const [social, setSocial] = useState({
    instagramUrl: "",
    facebookUrl: "",
    linkedinUrl: "",
    showInstagram: true,
    showFacebook: true,
    showLinkedin: true,
    iconStyle: "color",
    iconShape: "rounded",
    caption: ""
  });
  const [contact, setContact] = useState(emptyContact);
  const [eventSectionsLoaded, setEventSectionsLoaded] = useState(false);
  const translateMountedEventIdRef = useRef(null);
  const [formFieldOrder, setFormFieldOrder] = useState([]);
  const publicDefaultSectionOrder = ["text", "formButton", "program", "faq", "form", "speakers", "partners", "gallery", "social", "place", "contact"];
  const [sectionOrder, setSectionOrder] = useState([...publicDefaultSectionOrder]);
  const [programItems, setProgramItems] = useState([]);
  const [sectionLabels, setSectionLabels] = useState({
    program: "",
    speakers: "",
    partners: "",
    faq: "",
    gallery: "",
    formButton: "",
    social: "",
    contact: ""
  });
  const [speakersLayout, setSpeakersLayout] = useState("grid");
  const [faqText, setFaqText] = useState("");
  const [faqCollapse, setFaqCollapse] = useState(false);
  const pageRef = useRef(null);
  const heroBannerRef = useRef(null);
  const heroBannerContentRef = useRef(null);
  const heroBannerTitleRef = useRef(null);
  const heroBannerCtaRef = useRef(null);
  const heroScrollHintRef = useRef(null);
  const heroBgParallaxRef = useRef(null);
  const heroParallaxRafRef = useRef(null);
  const [heroScrollHintVisible, setHeroScrollHintVisible] = useState(true);

  const heroEventDateLabel = useMemo(
    () => formatEventDateHeroRange(event?.event_start_date, event?.event_end_date),
    [event?.event_start_date, event?.event_end_date]
  );
  const heroPlaceLabel = place.address?.trim() || "";
  const heroMetaLabel = buildHeroOverlayMeta(heroEventDateLabel, heroPlaceLabel, hero);
  const heroTitleText = event?.name || hero.title || "Event";
  const heroBackground = resolveHeroBackground(hero);

  useEffect(() => {
    fetchServiceFeeTiers(API_BASE)
      .then((tiers) => setServiceFeeTierLines(buildServiceFeeTierLines(tiers)))
      .catch(() => {});
  }, []);

  // Hero-banner: parallax på loggan så den scrollar långsammare än texten.
  useEffect(() => {
    if (!heroBackground.url) return undefined;

    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return undefined;

    const parallaxFactor = 0.38;

    const updateHeroParallax = () => {
      heroParallaxRafRef.current = null;
      const bgEl = heroBgParallaxRef.current;
      const heroEl = heroBannerRef.current;
      if (!bgEl || !heroEl) return;
      const scrollY = window.scrollY;
      const heroHeight = heroEl.offsetHeight;
      if (scrollY > heroHeight * 1.25) {
        bgEl.style.transform = "";
        return;
      }
      bgEl.style.transform = `translate3d(0, ${scrollY * parallaxFactor}px, 0)`;
    };

    const onScroll = () => {
      if (heroParallaxRafRef.current != null) return;
      heroParallaxRafRef.current = requestAnimationFrame(updateHeroParallax);
    };

    updateHeroParallax();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", updateHeroParallax, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", updateHeroParallax);
      if (heroParallaxRafRef.current != null) {
        cancelAnimationFrame(heroParallaxRafRef.current);
      }
      if (heroBgParallaxRef.current) {
        heroBgParallaxRef.current.style.transform = "";
      }
    };
  }, [heroBackground.url]);

  useLayoutEffect(() => {
    const titleEl = heroBannerTitleRef.current;
    if (!titleEl || !heroBackground.url || hero.showEventName === false) {
      return undefined;
    }

    const sync = () => syncHeroBannerTitleSize(titleEl);

    sync();
    window.addEventListener("resize", sync);
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    resizeObserver?.observe(titleEl);
    if (heroBannerRef.current) {
      resizeObserver?.observe(heroBannerRef.current);
    }
    if (document.fonts?.ready) {
      document.fonts.ready.then(sync).catch(() => {});
    }

    return () => {
      window.removeEventListener("resize", sync);
      resizeObserver?.disconnect();
      titleEl.classList.remove("hero-banner-title--compact", "hero-banner-title--compact-extra");
    };
  }, [heroBackground.url, hero.showEventName, heroTitleText]);

  useLayoutEffect(() => {
    const contentEl = heroBannerContentRef.current;
    const hintEl = heroScrollHintRef.current;
    if (!contentEl || !hintEl || !heroBackground.url || !heroScrollHintVisible) {
      return undefined;
    }

    const sync = () => {
      const anchor = heroBannerCtaRef.current || heroBannerTitleRef.current;
      syncHeroScrollHintPosition(contentEl, anchor, hintEl);
    };

    sync();
    window.addEventListener("resize", sync);
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(sync) : null;
    resizeObserver?.observe(contentEl);
    if (heroBannerCtaRef.current) {
      resizeObserver?.observe(heroBannerCtaRef.current);
    }
    if (heroBannerTitleRef.current) {
      resizeObserver?.observe(heroBannerTitleRef.current);
    }
    if (document.fonts?.ready) {
      document.fonts.ready.then(sync).catch(() => {});
    }

    return () => {
      window.removeEventListener("resize", sync);
      resizeObserver?.disconnect();
    };
  }, [
    heroBackground.url,
    heroScrollHintVisible,
    hero.showEventName,
    hero.showCtaButton,
    hero.showDatePlace,
    hero.ctaButtonWidth,
    hero.showEventTime,
    hero.eventTime,
    heroTitleText,
    sectionLabels.formButton,
    heroEventDateLabel,
    heroPlaceLabel,
    heroMetaLabel
  ]);

  useEffect(() => {
    if (!heroBackground.url) return undefined;
    setHeroScrollHintVisible(true);
    const onScroll = () => {
      if (window.scrollY > 48) {
        setHeroScrollHintVisible(false);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [heroBackground.url]);

  // Scroll-reveal: sektioner tonas in och glider uppåt när de rullas in i vyn.
  // Styrs via inline-styles (inte className) så att React inte skriver över
  // effekten vid täta omrenderingar (t.ex. när man skriver i anmälningsformuläret).
  useLayoutEffect(() => {
    const container = pageRef.current;
    if (!container) return undefined;

    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const sections = Array.from(
      container.querySelectorAll(":scope > .section")
    );
    if (sections.length === 0) return undefined;

    const reveal = (el) => {
      el.dataset.revealDone = "1";
      el.style.opacity = "1";
      el.style.transform = "none";
    };

    if (prefersReduced || typeof IntersectionObserver === "undefined") {
      sections.forEach(reveal);
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            reveal(entry.target);
            observer.unobserve(entry.target);
          }
        });
      },
      // threshold 0 = tona in så snart någon del av sektionen kommer in i vyn.
      // Viktigt för höga sektioner (t.ex. talare på mobil där korten staplas):
      // en procent-tröskel av hela ytan kan annars aldrig nås och sektionen
      // skulle förbli osynlig.
      { threshold: 0, rootMargin: "0px 0px -10% 0px" }
    );

    sections.forEach((el) => {
      if (el.dataset.revealDone === "1") return;
      if (el.dataset.revealInit !== "1") {
        el.dataset.revealInit = "1";
        el.style.opacity = "0";
        el.style.transform = "translateY(48px)";
        el.style.transition =
          "opacity 1.1s ease, transform 1.1s cubic-bezier(0.22, 1, 0.36, 1)";
        el.style.willChange = "opacity, transform";
      }
      observer.observe(el);
    });

    return () => observer.disconnect();
  }, [
    eventSectionsLoaded,
    sectionOrder,
    sectionVisibility,
    speakers,
    partners,
    galleryImages,
    programItems,
    hero,
    faqText,
    prices,
    bookingCart
  ]);

  useEffect(() => {
    const themeKeys = Object.keys(THEMES.default);
    const isPublicEvent =
      !isAdminRoute &&
      !isPaymentStatusRoute &&
      !isLandingRoute &&
      !isVerifyEmailRoute &&
      !isResetPasswordRoute &&
      !isCheckInRoute;
    if (!isPublicEvent) {
      themeKeys.forEach((key) => document.documentElement.style.removeProperty(key));
      return;
    }
    const themeName = event?.theme || "default";
    const theme = THEMES[themeName] || THEMES.default;
    Object.entries(theme).forEach(([key, value]) => {
      document.documentElement.style.setProperty(key, value);
    });
  }, [
    event,
    isAdminRoute,
    isPaymentStatusRoute,
    isLandingRoute,
    isVerifyEmailRoute,
    isResetPasswordRoute,
    isCheckInRoute
  ]);

  useEffect(() => {
    const isPublicEvent =
      !isAdminRoute &&
      !isPaymentStatusRoute &&
      !isLandingRoute &&
      !isVerifyEmailRoute &&
      !isResetPasswordRoute &&
      !isCheckInRoute;
    if (!isPublicEvent) {
      document.body.classList.remove("public-event-body");
      return undefined;
    }
    document.body.classList.add("public-event-body");
    return () => document.body.classList.remove("public-event-body");
  }, [
    isAdminRoute,
    isPaymentStatusRoute,
    isLandingRoute,
    isVerifyEmailRoute,
    isResetPasswordRoute,
    isCheckInRoute
  ]);

  useEffect(() => {
    if (isAdminRoute || isPaymentStatusRoute || isLandingRoute || sitePage) return;
    document.title = event?.name || SITE_TITLE;
  }, [event?.name, isAdminRoute, isPaymentStatusRoute, isLandingRoute, sitePage]);

  useEffect(() => {
    const noindex =
      isAdminRoute ||
      isPaymentStatusRoute ||
      isVerifyEmailRoute ||
      isResetPasswordRoute ||
      Boolean(eventSlug);
    if (isLandingRoute || sitePage) {
      setMetaRobots("index, follow");
      return;
    }
    if (noindex) setMetaRobots("noindex, follow");
  }, [
    isAdminRoute,
    isPaymentStatusRoute,
    isVerifyEmailRoute,
    isResetPasswordRoute,
    isLandingRoute,
    sitePage,
    eventSlug
  ]);

  useEffect(() => {
    if (!event || isAdminRoute || isPaymentStatusRoute || isVerifyEmailRoute || isResetPasswordRoute) {
      setIsEventInPast(false);
      return;
    }
    const toDateStr = (v) => {
      if (v == null) return null;
      if (typeof v === "string") return v.slice(0, 10);
      if (v instanceof Date && !Number.isNaN(v.getTime())) return v.toISOString().slice(0, 10);
      return null;
    };
    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const deadlineStr = toDateStr(event.registration_deadline);
    if (deadlineStr && todayStr > deadlineStr) {
      setIsEventInPast(true);
      return;
    }
    const startRaw = event.event_start_date;
    const endRaw = event.event_end_date;
    const dateStr = toDateStr(endRaw ?? startRaw);
    if (!dateStr) {
      setIsEventInPast(false);
      return;
    }
    const [y, m, d] = dateStr.split("-").map((n) => Number(n));
    const endDate = new Date(y, m - 1, d, 23, 59, 59, 999);
    setIsEventInPast(endDate.getTime() < now.getTime());
  }, [event, isAdminRoute, isPaymentStatusRoute, isVerifyEmailRoute, isResetPasswordRoute]);

  useEffect(() => {
    if (isAdminRoute || isPaymentStatusRoute) {
      return undefined;
    }
    if (!eventSectionsLoaded || !sectionVisibility.showTranslate || !event?.id) {
      if (!sectionVisibility.showTranslate) {
        removeGoogleTranslateArtifacts();
        translateMountedEventIdRef.current = null;
      }
      return undefined;
    }

    const defaultLanguage = urlRequestsEnglish
      ? "en"
      : normalizeTranslateDefaultLanguage(sectionVisibility.translateDefaultLanguage);
    let cancelled = false;
    let waitTimer;

    const mountAndApply = async () => {
      if (cancelled) return;
      if (requestGoogleTranslateReloadIfNeeded(defaultLanguage, event.id)) {
        return;
      }
      const container = document.getElementById("google_translate_element");
      if (!container) {
        waitTimer = window.setTimeout(mountAndApply, 50);
        return;
      }
      if (!window.google?.translate?.TranslateElement) {
        waitTimer = window.setTimeout(mountAndApply, 100);
        return;
      }

      if (translateMountedEventIdRef.current !== event.id) {
        removeGoogleTranslateArtifacts();
        if (defaultLanguage === "sv") {
          clearGoogleTranslateCookies();
        }
        container.innerHTML = "";
        new window.google.translate.TranslateElement(
          {
            pageLanguage: "sv",
            includedLanguages: "sv,en",
            autoDisplay: false
          },
          "google_translate_element"
        );
        translateMountedEventIdRef.current = event.id;
      }

      if (defaultLanguage === "en") {
        await waitForGoogleTranslateApplied();
      }
      await syncGoogleTranslateDropdownWhenReady(defaultLanguage);
      bindGoogleTranslateUrlSync();
    };

    window.googleTranslateElementInit = () => {
      void mountAndApply();
    };

    if (window.google?.translate?.TranslateElement) {
      void mountAndApply();
    } else if (!document.getElementById("google-translate-script")) {
      const script = document.createElement("script");
      script.id = "google-translate-script";
      script.src = "//translate.google.com/translate_a/element.js?cb=googleTranslateElementInit";
      script.async = true;
      document.body.appendChild(script);
    } else {
      void mountAndApply();
    }

    return () => {
      cancelled = true;
      if (waitTimer) window.clearTimeout(waitTimer);
    };
  }, [
    isAdminRoute,
    isPaymentStatusRoute,
    event?.id,
    eventSectionsLoaded,
    sectionVisibility.showTranslate,
    sectionVisibility.translateDefaultLanguage,
    urlRequestsEnglish
  ]);

  useEffect(() => {
    const pathNorm = normalizePublicPath(window.location.pathname);
    const isHome = pathNorm === "/" || pathNorm === "" || pathNorm === "/en";
    if (!isHome || isAdminRoute) return undefined;
    const visitorId = getOrCreateVisitorId();
    fetch(demoRequestUrl("/site/view"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
      page: "home",
      visitorId: visitorId || "",
      referrer: document.referrer || ""
    })
    }).catch(() => {});
    return undefined;
  }, [isAdminRoute, isLandingRoute]);

  useEffect(() => {
    if (isAdminRoute || isPaymentStatusRoute || isVerifyEmailRoute || isResetPasswordRoute || isCheckInRoute) {
      return;
    }
    if (!eventSlug) {
      if (isLandingRoute || sitePage) {
        return;
      }
      setEvent(null);
      setEventError("");
      const loadDefaultEvent = async () => {
        setEventLoading(true);
        const response = await fetch(`${API_BASE}/events`);
        if (!response.ok) {
          throw new Error("Events fetch failed");
        }
        const data = await response.json();
        const firstEvent = data.events?.[0];
        if (firstEvent?.slug) {
          const enSuffix = urlRequestsEnglish ? "/en" : "";
          window.location.replace(`/e/${firstEvent.slug}${enSuffix}`);
          return;
        }
        setEventError("Inga event tillgängliga ännu.");
      };
      loadDefaultEvent()
        .catch(() => setEventError("Kunde inte ladda event."))
        .finally(() => setEventLoading(false));
      return;
    }
    const loadEvent = async () => {
      setEventLoading(true);
      setEvent(null);
      const response = await fetch(`${API_BASE}/events/${eventSlug}`);
      if (!response.ok) {
        throw new Error("Event fetch failed");
      }
      const data = await response.json();
      setEvent(data.event || null);
      setEventError("");
      try {
        const visitorId = getOrCreateVisitorId();
        await fetch(`${API_BASE}/events/${eventSlug}/view`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            referrer: document.referrer || "",
            visitorId: visitorId || ""
          })
        });
      } catch {
        // ignore tracking errors
      }
    };
    loadEvent()
      .catch(() => {
        setEvent(null);
        setEventError("Eventet kunde inte hittas.");
      })
      .finally(() => setEventLoading(false));
  }, [eventSlug, isAdminRoute, isPaymentStatusRoute, isVerifyEmailRoute, isResetPasswordRoute, isCheckInRoute, isLandingRoute, sitePage]);

  useEffect(() => {
    if (!event?.slug || !eventSectionsLoaded) return undefined;
    const root = pageRef.current;
    if (!root) return undefined;
    const allowed = new Set([
      "hero",
      "text",
      "formButton",
      "program",
      "faq",
      "form",
      "speakers",
      "partners",
      "gallery",
      "social",
      "place",
      "contact"
    ]);
    const visibleSince = new Map();
    const pending = new Map();
    const mark = (key, start, end) => {
      const ms = end - start;
      if (!allowed.has(key) || ms < 200) return;
      pending.set(key, (pending.get(key) || 0) + ms);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        if (document.visibilityState === "hidden") return;
        const now = performance.now();
        for (const entry of entries) {
          const key = entry.target.getAttribute("data-track-section");
          if (!key) continue;
          const onScreen = entry.isIntersecting && entry.intersectionRatio >= 0.35;
          if (onScreen) {
            if (!visibleSince.has(key)) visibleSince.set(key, now);
          } else if (visibleSince.has(key)) {
            mark(key, visibleSince.get(key), now);
            visibleSince.delete(key);
          }
        }
      },
      { threshold: [0, 0.35, 0.6, 1] }
    );
    root.querySelectorAll("[data-track-section]").forEach((element) => observer.observe(element));
    const settle = () => {
      const now = performance.now();
      if (document.visibilityState === "hidden") {
        for (const [key, start] of visibleSince) mark(key, start, now);
        visibleSince.clear();
        return;
      }
      for (const [key, start] of visibleSince) {
        mark(key, start, now);
        visibleSince.set(key, now);
      }
    };
    const send = () => {
      settle();
      const sections = [];
      for (const [key, ms] of pending) {
        const rounded = Math.round(ms);
        if (rounded >= 1000) sections.push({ key, ms: Math.min(rounded, 60000) });
      }
      if (sections.length === 0) return;
      for (const row of sections) pending.set(row.key, Math.max(0, (pending.get(row.key) || 0) - row.ms));
      const slug = event.slug;
      fetch(`${API_BASE}/events/${encodeURIComponent(slug)}/section-views`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          visitorId: getOrCreateVisitorId() || "",
          sections
        }),
        keepalive: true
      }).catch(() => {
        for (const row of sections) pending.set(row.key, (pending.get(row.key) || 0) + row.ms);
      });
    };
    const timer = window.setInterval(send, 15000);
    const onHide = () => {
      if (document.visibilityState === "hidden") send();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", send);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", send);
      observer.disconnect();
      send();
    };
  }, [event?.slug, eventSectionsLoaded, sectionOrder]);

  const loadProgramItems = async (eventId) => {
    const response = await fetch(`${API_BASE}/program?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Program fetch failed");
    }
    const data = await response.json();
    setProgramItems(data.items || []);
  };

  const loadPlace = async (eventId) => {
    const response = await fetch(`${API_BASE}/place?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Place fetch failed");
    }
    const data = await response.json();
    setPlace({ address: data.address || "", description: data.description || "" });
  };

  const loadPrices = async (eventId) => {
    const response = await fetch(`${API_BASE}/prices?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Prices fetch failed");
    }
    const data = await response.json();
    setPrices(data.prices || []);
  };

  const loadHero = async (eventId) => {
    const response = await fetch(`${API_BASE}/hero?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Hero fetch failed");
    }
    const data = await response.json();
    setHero({
      title: data.title || "",
      bodyHtml: data.bodyHtml || "",
      imageUrl: data.imageUrl || "",
      videoUrl: data.videoUrl || "",
      backgroundKind: parseHeroBackgroundKind(data.backgroundKind),
      ...heroOverlayFromData(data)
    });
  };

  const loadSectionVisibility = async (eventId) => {
    const response = await fetch(`${API_BASE}/sections?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Sections fetch failed");
    }
    const data = await response.json();
    setSectionVisibility({
      showProgram: data.sections?.showProgram !== false,
      showPlace: data.sections?.showPlace !== false,
      showText: data.sections?.showText !== false,
      showSpeakers: data.sections?.showSpeakers !== false,
      showPartners: data.sections?.showPartners !== false,
      // För- och Efternamn & Email ska alltid vara på även publikt
      showName: true,
      showEmail: true,
      showPhone: data.sections?.showPhone !== false,
      showCity: data.sections?.showCity !== false,
      showOrganization: data.sections?.showOrganization !== false,
      showTranslate: data.sections?.showTranslate !== false,
      showDiscountCode: data.sections?.showDiscountCode !== false,
      showFaq: data.sections?.showFaq || false,
      showGallery: data.sections?.showGallery === true,
      showFormButton: data.sections?.showFormButton === true,
      showSocial: data.sections?.showSocial === true,
      showContact: data.sections?.showContact === true,
      invertText: data.sections?.invertText === true,
      invertProgram: data.sections?.invertProgram === true,
      invertFaq: data.sections?.invertFaq === true,
      invertSpeakers: data.sections?.invertSpeakers === true,
      invertPartners: data.sections?.invertPartners === true,
      invertGallery: data.sections?.invertGallery === true,
      invertPlace: data.sections?.invertPlace === true,
      invertFormButton: data.sections?.invertFormButton === true,
      invertSocial: data.sections?.invertSocial === true,
      invertContact: data.sections?.invertContact === true,
      translateDefaultLanguage: normalizeTranslateDefaultLanguage(data.sections?.translateDefaultLanguage)
    });
    setSocial({
      instagramUrl: data.sections?.socialInstagramUrl ?? "",
      facebookUrl: data.sections?.socialFacebookUrl ?? "",
      linkedinUrl: data.sections?.socialLinkedinUrl ?? "",
      showInstagram: data.sections?.socialShowInstagram !== false,
      showFacebook: data.sections?.socialShowFacebook !== false,
      showLinkedin: data.sections?.socialShowLinkedin !== false,
      iconStyle: ["color", "mono", "grayscale"].includes(data.sections?.socialIconStyle)
        ? data.sections.socialIconStyle
        : "color",
      iconShape: ["circle", "rounded", "square", "plain"].includes(data.sections?.socialIconShape)
        ? data.sections.socialIconShape
        : "rounded",
      caption: data.sections?.socialCaption ?? ""
    });
    setSectionOrder(mergeSectionOrder(data.sections?.sectionOrder, publicDefaultSectionOrder));
    setSectionLabels({
      program: data.sections?.sectionLabelProgram ?? "",
      speakers: data.sections?.sectionLabelSpeakers ?? "",
      partners: data.sections?.sectionLabelPartners ?? "",
      faq: data.sections?.sectionLabelFaq ?? "",
      gallery: data.sections?.sectionLabelGallery ?? "",
      formButton: data.sections?.sectionLabelFormButton ?? "",
      social: data.sections?.sectionLabelSocial ?? "",
      contact: data.sections?.sectionLabelContact ?? ""
    });
    setContact(contactFromSections(data.sections));
    const mode = data.sections?.galleryMode;
    setGalleryMode(mode === "slideshow" || mode === "marquee" ? mode : "grid");
    setFormButtonWidth(parseFormButtonWidth(data.sections?.formButtonWidth));
    setSpeakersLayout(data.sections?.speakersLayout === "list" ? "list" : "grid");
    setFaqText(data.sections?.faqText || "");
    setFaqCollapse(data.sections?.faqCollapse === true);
    setFormFieldOrder(Array.isArray(data.sections?.formFieldOrder) ? data.sections.formFieldOrder : []);
  };

  const loadSpeakers = async (eventId) => {
    const response = await fetch(`${API_BASE}/speakers?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Speakers fetch failed");
    }
    const data = await response.json();
    setSpeakers(data.speakers || []);
  };

  const loadPartners = async (eventId) => {
    const response = await fetch(`${API_BASE}/partners?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Partners fetch failed");
    }
    const data = await response.json();
    setPartners(data.partners || []);
  };

  const loadGallery = async (eventId) => {
    const response = await fetch(`${API_BASE}/gallery?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Gallery fetch failed");
    }
    const data = await response.json();
    setGalleryImages(data.images || []);
  };

  const loadCustomFields = async (eventId) => {
    const response = await fetch(`${API_BASE}/custom-fields?eventId=${eventId}`);
    if (!response.ok) {
      throw new Error("Custom fields fetch failed");
    }
    const data = await response.json();
    const fields = data.fields || [];
    setCustomFields(fields);
    setCustomFieldValues((prev) => {
      const next = { ...prev };
      fields.forEach((field) => {
        if (!(field.id in next)) {
          next[field.id] =
            field.field_type === "checkbox"
              ? false
              : field.field_type === "checkbox_multi"
                ? []
                : "";
        }
      });
      return next;
    });
  };

  useEffect(() => {
    if (isAdminRoute || !event?.id) {
      setEventSectionsLoaded(false);
      return undefined;
    }
    let alive = true;
    setEventSectionsLoaded(false);
    translateMountedEventIdRef.current = null;
    loadSectionVisibility(event.id)
      .catch(() =>
        setSectionVisibility({
          showProgram: true,
          showPlace: true,
          showText: true,
          showSpeakers: true,
          showPartners: true,
          showName: true,
          showEmail: true,
          showPhone: true,
          showOrganization: true,
          showTranslate: true,
          showDiscountCode: true,
          showSocial: false,
          translateDefaultLanguage: "sv"
        })
      )
      .finally(() => {
        if (alive) setEventSectionsLoaded(true);
      });
    loadProgramItems(event.id).catch(() => setProgramItems([]));
    loadPlace(event.id).catch(() => setPlace({ address: "", description: "" }));
    loadSpeakers(event.id).catch(() => setSpeakers([]));
    loadPartners(event.id).catch(() => setPartners([]));
    loadGallery(event.id).catch(() => setGalleryImages([]));
    loadPrices(event.id).catch(() => setPrices([]));
    loadHero(event.id).catch(() =>
      setHero({
        title: "",
        bodyHtml: "",
        imageUrl: "",
        videoUrl: "",
        backgroundKind: "image",
        ...heroOverlayFromData({})
      })
    );
    loadCustomFields(event.id).catch(() => setCustomFields([]));
    return () => {
      alive = false;
    };
  }, [event, isAdminRoute]);

  useEffect(() => {
    setHeroImageError(false);
  }, [heroBackground.url]);

  useEffect(() => {
    if (isAdminRoute || !event?.id) {
      return;
    }
    const currentEventId = String(event.id);
    const handleStorage = (storageEvent) => {
      if (storageEvent.key === buildStorageKey("programUpdatedAt", currentEventId)) {
        loadProgramItems(event.id).catch(() => setProgramItems([]));
      }
      if (storageEvent.key === buildStorageKey("placeUpdatedAt", currentEventId)) {
        loadPlace(event.id).catch(() => setPlace({ address: "", description: "" }));
      }
      if (storageEvent.key === buildStorageKey("speakersUpdatedAt", currentEventId)) {
        loadSpeakers(event.id).catch(() => setSpeakers([]));
      }
      if (storageEvent.key === buildStorageKey("partnersUpdatedAt", currentEventId)) {
        loadPartners(event.id).catch(() => setPartners([]));
      }
      if (storageEvent.key === buildStorageKey("galleryUpdatedAt", currentEventId)) {
        loadGallery(event.id).catch(() => setGalleryImages([]));
        loadSectionVisibility(event.id).catch(() => {});
      }
      if (storageEvent.key === buildStorageKey("heroUpdatedAt", currentEventId)) {
        loadHero(event.id).catch(() =>
      setHero({
        title: "",
        bodyHtml: "",
        imageUrl: "",
        videoUrl: "",
        backgroundKind: "image",
        ...heroOverlayFromData({})
      })
    );
      }
      if (storageEvent.key === buildStorageKey("pricesUpdatedAt", currentEventId)) {
        loadPrices(event.id).catch(() => setPrices([]));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [event, isAdminRoute]);

  const trackPartnerClick = (partnerId) => {
    const id = Number(partnerId);
    if (!eventSlug || !Number.isInteger(id) || id <= 0) return;
    fetch(`${API_BASE}/events/${encodeURIComponent(eventSlug)}/partner-click`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ partnerId: id }),
      keepalive: true
    }).catch(() => {});
  };

  const trackSocialClick = (platform) => {
    const key = String(platform || "").trim().toLowerCase();
    if (!eventSlug || !key) return;
    fetch(`${API_BASE}/events/${encodeURIComponent(eventSlug)}/social-click`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ platform: key }),
      keepalive: true
    }).catch(() => {});
  };

  const handleChange = (event) => {
    const { name, value, type, checked } = event.target;
    setForm((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value
    }));
  };

  const handleCustomFieldChange = (fieldId, type, value) => {
    const limit = customFieldTextLimit(type);
    const nextValue = limit ? String(value ?? "").slice(0, limit) : value;
    setCustomFieldValues((prev) => ({
      ...prev,
      [fieldId]: type === "checkbox" ? Boolean(value) : nextValue
    }));
  };

  const resetBookingForm = () => {
    setForm({
      firstName: "",
      lastName: "",
      email: "",
      city: "",
      phone: "",
      organization: "",
      terms: false,
      priceId: "",
      discountCode: ""
    });
    const emptyCustom = {};
    customFields.forEach((f) => {
      if (f.field_type === "paragraph" || f.field_type === "linebreak") {
        return;
      }
      emptyCustom[f.id] =
        f.field_type === "checkbox" ? false : f.field_type === "checkbox_multi" ? [] : "";
    });
    setCustomFieldValues(emptyCustom);
  };

  const handleAddToCart = (ev) => {
    ev.preventDefault();
    if (!event?.id) {
      setPaymentError("Saknar event för bokningen.");
      return;
    }
    for (const field of customFields) {
      if (field.is_visible === false) continue;
      const value = customFieldValues[field.id];
      if (field.field_type === "checkbox_multi") {
        const picked = Array.isArray(value) ? value : [];
        const optionCount = Array.isArray(field.options) ? field.options.length : 0;
        const limit = Math.min(
          Math.max(1, Number(field.max_choices) || optionCount || 1),
          Math.max(optionCount, 1)
        );
        const minimum = field.is_required
          ? Math.max(Number(field.min_choices) || 0, 1)
          : Math.max(0, Number(field.min_choices) || 0);
        if (picked.length > limit) {
          setPaymentError(`I "${field.label}" får högst ${limit} alternativ kryssas i.`);
          return;
        }
        if (picked.length < minimum) {
          setPaymentError(
            minimum === 1
              ? `Välj minst ett alternativ under "${field.label}".`
              : `Välj minst ${minimum} alternativ under "${field.label}".`
          );
          return;
        }
        continue;
      }
      if (field.field_type === "select" || field.field_type === "radio") {
        if (field.is_required && !String(value || "").trim()) {
          setPaymentError(`Välj ett alternativ under "${field.label}".`);
          return;
        }
        continue;
      }
      if (!field.is_required) continue;
      if (field.field_type === "checkbox") {
        if (!value) {
          setPaymentError(`Fältet "${field.label}" måste markeras.`);
          return;
        }
      } else if (!String(value || "").trim()) {
        setPaymentError(`Fältet "${field.label}" måste fyllas i.`);
        return;
      }
    }
    const selectedPrice = prices.find((price) => String(price.id) === String(form.priceId));
    const hasPrices = prices.length > 0;
    if (hasPrices && !selectedPrice) {
      setPaymentError("Välj ett biljettalternativ.");
      return;
    }
    if (selectedPrice && selectedPrice.sales_open === false) {
      setPaymentError(`Biljetten "${selectedPrice.name}" går inte längre att köpa.`);
      return;
    }
    if (selectedPrice && selectedPrice.remaining != null) {
      const alreadyInCart = bookingCart.filter((item) => item.priceName === selectedPrice.name).length;
      const remainingAfterCart = Math.max(0, selectedPrice.remaining - alreadyInCart);
      if (remainingAfterCart <= 0) {
        setPaymentError(
          selectedPrice.remaining <= 0
            ? `Biljetten "${selectedPrice.name}" är slutsåld.`
            : `Det finns bara ${selectedPrice.remaining} biljetter kvar av "${selectedPrice.name}".`
        );
        return;
      }
    }
    setPaymentError("");
    const fullName = [form.firstName.trim(), form.lastName.trim()].filter(Boolean).join(" ");
    const payload = {
      eventId: event.id,
      name: fullName,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
      email: form.email.trim(),
      city: form.city.trim(),
      phone: form.phone.trim(),
      organization: form.organization.trim(),
      terms: true,
      priceId: selectedPrice ? selectedPrice.id : "",
      priceName: selectedPrice ? selectedPrice.name : "Anmälan",
      priceAmount: selectedPrice ? payableTicketAmount(selectedPrice) : 0,
      customFields: customFields
        .map((field) => ({
          id: field.id,
          value: customFieldValues[field.id]
        }))
        .filter((entry) => {
          const field = customFields.find((f) => String(f.id) === String(entry.id));
          if (!field) return false;
          if (field.field_type === "paragraph" || field.field_type === "linebreak") return false;
          if (field.is_visible === false) return false;
          return true;
        })
    };
    setBookingCart((prev) => [...prev, payload]);
    resetBookingForm();
  };

  const getMergedPublicFormFieldOrder = () => {
    const baseKeys = ["name", "email", "city", "phone", "organization", "discountCode"];
    const customKeys = customFields.map((f) => `custom:${f.id}`);
    const customSet = new Set(customKeys);
    const savedCustom = [];
    const seen = new Set();
    (Array.isArray(formFieldOrder) ? formFieldOrder : []).forEach((raw) => {
      const key = String(raw || "").trim();
      if (key === "custom") {
        customKeys.forEach((customKey) => {
          if (!seen.has(customKey)) {
            savedCustom.push(customKey);
            seen.add(customKey);
          }
        });
        return;
      }
      if (key.startsWith("custom:") && customSet.has(key) && !seen.has(key)) {
        savedCustom.push(key);
        seen.add(key);
      }
    });
    customKeys.forEach((key) => {
      if (!seen.has(key)) savedCustom.push(key);
    });
    return [...baseKeys, ...savedCustom];
  };

  const handleApplyDiscountCode = async () => {
    const code = form.discountCode.trim();
    if (!code) {
      setCartDiscountCode("");
      setCartDiscountPercent(0);
      setPaymentError("");
      return;
    }
    if (!event?.id) {
      setPaymentError("Saknar event för rabattkod.");
      return;
    }
    try {
      setPaymentError("");
      const response = await fetch(`${API_BASE}/discounts/preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: event.id, code })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) {
        throw new Error(data.error || "Ogiltig rabattkod.");
      }
      setCartDiscountCode(data.discount.code);
      setCartDiscountPercent(Number(data.discount.percent) || 0);
    } catch (error) {
      setCartDiscountCode("");
      setCartDiscountPercent(0);
      setPaymentError(error?.message || "Kunde inte kontrollera rabattkod.");
    }
  };

  const handleCheckout = async () => {
    if (bookingCart.length === 0) return;
    if (paymentLoading) return;
    const requestedByName = {};
    for (const item of bookingCart) {
      const name = String(item.priceName || "").trim();
      if (!name) continue;
      requestedByName[name] = (requestedByName[name] || 0) + 1;
    }
    for (const [ticketName, requested] of Object.entries(requestedByName)) {
      const price = prices.find((entry) => entry.name === ticketName);
      if (price && price.sales_open === false) {
        setPaymentError(`Biljetten "${ticketName}" går inte längre att köpa.`);
        return;
      }
      if (!price || price.remaining == null) continue;
      if (requested > price.remaining) {
        setPaymentError(
          price.remaining === 0
            ? `Biljetten "${ticketName}" är slutsåld.`
            : `Det finns bara ${price.remaining} biljetter kvar av "${ticketName}".`
        );
        return;
      }
    }
    setPaymentError("");
    setPaymentLoading(true);
    try {
      const discount = cartDiscountCode.trim();
      const items = bookingCart.map((item) => ({
        ...item,
        discountCode: discount
      }));
      const visitorId = getOrCreateVisitorId();
      const response = await fetch(`${API_BASE}/payments/start-cart`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, visitorId: visitorId || "" })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || "Kunde inte starta betalning.");
      }
      if (data.direct === true && data.cart === true) {
        sessionStorage.setItem(
          "directBookingSummary",
          JSON.stringify({
            cart: true,
            count: data.bookings?.length ?? bookingCart.length,
            names: (data.bookings || []).map((b) => b.name).filter((n) => !!n),
            eventName: data.eventName || event?.name || "Event",
            sellerName: data.sellerName || null,
            sellerOrgNumber: data.sellerOrgNumber || null,
            sellerAddress: data.sellerAddress || null,
            issuerName: data.issuerName || null,
            issuerOrgNumber: data.issuerOrgNumber || null,
            issuerAddress: data.issuerAddress || null,
            orderNumber: data.orderNumber || null
          })
        );
        setBookingCart([]);
        window.location.href = `${window.location.origin}/payment-status?direct=1`;
        return;
      }
      if (!data.checkoutUrl || !data.verifyToken) {
        throw new Error("Missing checkout URL");
      }
      setBookingCart([]);
      localStorage.setItem("pendingVerifyToken", data.verifyToken);
      window.location.href = data.checkoutUrl;
    } catch (error) {
      setPaymentError(error?.message || "Kunde inte starta betalning.");
    } finally {
      setPaymentLoading(false);
    }
  };

  const removeFromCart = (index) => {
    setBookingCart((prev) => prev.filter((_, i) => i !== index));
  };

  if (isPaymentStatusRoute) {
    return <PaymentStatusPage />;
  }

  if (isResetPasswordRoute) {
    return <ResetPasswordPage />;
  }

  if (isVerifyEmailRoute) {
    return <VerifyEmailPage />;
  }

  if (checkInLinkToken) {
    return <CheckInLinkPage linkToken={checkInLinkToken} />;
  }

  if (pathNorm === "/admin/check-in") {
    return <AdminCheckInPage />;
  }

  if (isAdminRoute) {
    return <AdminPage />;
  }

  if (sitePage?.placement === "about") {
    return <AboutKyrkeventPage />;
  }

  if (isLandingRoute || sitePage) {
    return <LandingPage initialSection={sitePage?.path || ""} />;
  }

  if (event?.ended) {
    return (
      <div className="page public-event-page event-ended-page">
        <p className="event-ended-notice" role="status">Detta event är avslutat</p>
      </div>
    );
  }

  return (
    <div className="page public-event-page" ref={pageRef}>
      {event && heroBackground.url && !heroImageError ? (
        <div className="hero hero--banner" ref={heroBannerRef} data-track-section="hero">
          {sectionVisibility.showTranslate && eventSectionsLoaded ? (
            <div className="translate-row translate-row--overlay notranslate">
              <div id="google_translate_element" className="notranslate" />
            </div>
          ) : null}
          <div className="hero-banner-bg" aria-hidden="true">
            <div className="hero-banner-bg-parallax" ref={heroBgParallaxRef}>
              {heroBackground.type === "video" ? (
                <video
                  className="hero-image"
                  src={resolveAssetUrl(heroBackground.url)}
                  autoPlay
                  muted
                  loop
                  playsInline
                  preload="metadata"
                  onError={() => setHeroImageError(true)}
                />
              ) : (
                <img
                  className="hero-image"
                  src={resolveAssetUrl(heroBackground.url)}
                  alt=""
                  onError={() => setHeroImageError(true)}
                />
              )}
              <div className="hero-banner-shade" aria-hidden="true" />
            </div>
          </div>
          <div className="hero-banner-content" ref={heroBannerContentRef}>
            <div className="hero-banner-stack">
              {hero.showEventName !== false ? (
                <h1 className="hero-banner-title" ref={heroBannerTitleRef}>
                  {heroTitleText}
                </h1>
              ) : null}
              {hero.showCtaButton !== false && !event.ended ? (
                <button
                  type="button"
                  className={`button hero-banner-cta hero-banner-cta--${parseHeroCtaWidth(hero.ctaButtonWidth)}`}
                  ref={heroBannerCtaRef}
                  onClick={scrollToRegistrationForm}
                >
                  {sectionLabels.formButton.trim() || "Anmäl dig här"}
                </button>
              ) : null}
              {hero.showDatePlace !== false && heroMetaLabel ? (
                <p className="hero-banner-meta">{heroMetaLabel}</p>
              ) : null}
            </div>
            <button
              type="button"
              ref={heroScrollHintRef}
              className={`hero-scroll-hint${heroScrollHintVisible ? "" : " is-hidden"}`}
              aria-label="Scrolla ner för mer innehåll"
              onClick={() => {
                setHeroScrollHintVisible(false);
                scrollPastHeroBanner();
              }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" aria-hidden="true">
                <path d="M12 5v14" strokeLinecap="round" />
                <path d="M6 13l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
        </div>
      ) : event && sectionVisibility.showTranslate && eventSectionsLoaded ? (
        <div className="translate-row notranslate">
          <span className="translate-label">Språk</span>
          <div id="google_translate_element" className="notranslate" />
        </div>
      ) : null}
      {eventLoading ? <p className="muted">Laddar event...</p> : null}
      {!event && eventError ? <p className="admin-error">{eventError}</p> : null}
      {event ? sectionOrder.map((key) => {
        const sectionClass = (invertKey, extra = "") =>
          ["section", extra, sectionVisibility[invertKey] ? "section--invert" : ""].filter(Boolean).join(" ");
        if (key === "text" && sectionVisibility.showText && (hero.title || hero.bodyHtml)) {
          return (
            <div className={sectionClass("invertText")} key="text" data-track-section="text">
              {hero.title ? <h2>{hero.title}</h2> : null}
              {hero.bodyHtml ? (
                <div
                  className="hero-body"
                  dangerouslySetInnerHTML={{ __html: hero.bodyHtml }}
                />
              ) : null}
            </div>
          );
        }
        if (key === "program" && sectionVisibility.showProgram) {
          return (
            <div className={sectionClass("invertProgram")} key="program" data-track-section="program">
              <h2>{sectionLabels.program.trim() || "Program"}</h2>
              {programItems.length > 0 ? (
                <div className="program">
                  {programItems.map((item) =>
                    isProgramDivider(item) ? (
                      <div className="program-item program-divider-row" key={item.id}>
                        <hr className="program-divider" />
                      </div>
                    ) : (
                      <div className="program-item" key={item.id}>
                        <span
                          className="program-time"
                          dangerouslySetInnerHTML={{ __html: item.time_text }}
                        />
                        <span
                          className="program-title"
                          dangerouslySetInnerHTML={{ __html: item.description }}
                        />
                      </div>
                    )
                  )}
                </div>
              ) : (
                <p className="muted">Programmet uppdateras snart.</p>
              )}
            </div>
          );
        }
        if (key === "faq" && sectionVisibility.showFaq) {
          return (
            <div className={sectionClass("invertFaq")} key="faq" data-track-section="faq">
              <h2>{sectionLabels.faq.trim() || "FAQ"}</h2>
              {faqText && faqText.trim() ? (
                <FaqCollapsible html={faqText} enabled={faqCollapse} />
              ) : (
                <p className="muted">FAQ uppdateras snart.</p>
              )}
            </div>
          );
        }
        if (key === "speakers" && sectionVisibility.showSpeakers) {
          return (
            <div className={sectionClass("invertSpeakers")} key="speakers" data-track-section="speakers">
              <h2>{sectionLabels.speakers.trim() || "Personer"}</h2>
              {speakers.length > 0 ? (
                <div className={`speakers${speakersLayout === "list" ? " speakers--list" : ""}`}>
                  {speakers.map((speaker) => (
                    <div className="speaker-card" key={speaker.id}>
                      <img
                        className="speaker-photo"
                        src={resolveAssetUrl(speaker.image_url)}
                        alt={speaker.name}
                      />
                      <div className="speaker-body">
                        <div className="speaker-name">{speaker.name}</div>
                        <SpeakerBio bio={speaker.bio} />
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">Personer uppdateras snart.</p>
              )}
            </div>
          );
        }
        if (key === "partners" && sectionVisibility.showPartners) {
          return (
            <div className={sectionClass("invertPartners")} key="partners" data-track-section="partners">
              <h2>{sectionLabels.partners.trim() || "Partner"}</h2>
              {partners.length > 0 ? (
                <div className="partner-grid">
                  {partners.map((partner) => (
                    <div className="partner-card" key={partner.id}>
                      {partner.url ? (
                        <a
                          href={partner.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => trackPartnerClick(partner.id)}
                        >
                          <img
                            className="partner-logo"
                            src={resolveAssetUrl(partner.image_url)}
                            alt={partner.name || "Partnerlogo"}
                          />
                        </a>
                      ) : (
                        <img
                          className="partner-logo"
                          src={resolveAssetUrl(partner.image_url)}
                          alt={partner.name || "Partnerlogo"}
                        />
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="muted">Partners uppdateras snart.</p>
              )}
            </div>
          );
        }
        if (key === "gallery" && sectionVisibility.showGallery && galleryImages.length > 0) {
          return (
            <div className={sectionClass("invertGallery", "section-gallery")} key="gallery" data-track-section="gallery">
              <h2>{sectionLabels.gallery.trim() || "Galleri"}</h2>
              <EventGallery
                images={galleryImages}
                mode={galleryMode}
                resolveAssetUrl={resolveAssetUrl}
              />
            </div>
          );
        }
        if (key === "social" && sectionVisibility.showSocial) {
          const socialItems = SOCIAL_PLATFORMS.filter((platform) => {
            const showField = `show${platform.key.charAt(0).toUpperCase()}${platform.key.slice(1)}`;
            const urlField = `${platform.key}Url`;
            return social[showField] && social[urlField] && social[urlField].trim();
          }).map((platform) => ({
            platform: platform.key,
            label: platform.label,
            url: social[`${platform.key}Url`]
          }));
          if (socialItems.length === 0) {
            return null;
          }
          return (
            <div className={sectionClass("invertSocial", "section-social")} key="social" data-track-section="social">
              <h2>{sectionLabels.social.trim() || "Följ oss"}</h2>
              <SocialLinks
                items={socialItems}
                iconStyle={social.iconStyle}
                iconShape={social.iconShape}
                caption={social.caption}
                onPlatformClick={trackSocialClick}
              />
            </div>
          );
        }
        if (key === "place" && sectionVisibility.showPlace) {
          return (
            <div className={sectionClass("invertPlace")} key="place" data-track-section="place">
              <h2>Plats</h2>
              <PlaceCard address={place.address} description={place.description} />
            </div>
          );
        }
        if (key === "contact" && sectionVisibility.showContact && contactHasDetails(contact)) {
          return (
            <div className={sectionClass("invertContact")} key="contact" data-track-section="contact">
              <h2>{sectionLabels.contact?.trim() || "Kontakt"}</h2>
              <ContactDetails contact={contact} />
            </div>
          );
        }
        if (key === "formButton" && sectionVisibility.showFormButton && !event.ended) {
          return (
            <div className={sectionClass("invertFormButton", `section-form-button section-form-button--${formButtonWidth}`)} key="formButton" data-track-section="formButton">
              <button
                type="button"
                className={`button${formButtonWidth === "wide" ? " full-width" : ""}`}
                onClick={scrollToRegistrationForm}
              >
                {sectionLabels.formButton.trim() || "Anmäl dig här"}
              </button>
            </div>
          );
        }
        if (key === "form" && !event.ended) {
          return (
            <div className="section" key="form" id="form-section" data-track-section="form">
              <h2>Anmäl dig här</h2>
              <form className="form" onSubmit={handleAddToCart} id="booking-form">
          {(() => {
            const order = getMergedPublicFormFieldOrder();
            const renderDiscount = () =>
              sectionVisibility.showDiscountCode && prices.length > 0 ? (
                <div className="field discount-field">
                  <span className="field-label">Rabattkod</span>
                  <div className="field-with-action">
                    <input
                      name="discountCode"
                      type="text"
                      value={form.discountCode}
                      onChange={handleChange}
                      placeholder="Ange rabattkod"
                    />
                    <button
                      type="button"
                      className="button button-outline button-small"
                      onClick={handleApplyDiscountCode}
                    >
                      Använd rabattkod
                    </button>
                  </div>
                  {cartDiscountCode ? (
                    <p className="muted">
                      Rabattkod: <strong>{cartDiscountCode}</strong>{" "}
                      <button
                        type="button"
                        className="icon-button-clear"
                        onClick={() => {
                          setCartDiscountCode("");
                          setCartDiscountPercent(0);
                        }}
                      >
                        <span aria-hidden="true">✕</span>
                        <span className="sr-only">Ta bort rabattkod</span>
                      </button>
                    </p>
                  ) : null}
                </div>
              ) : null;

            const renderCustomControl = (field) => {
              if (field.field_type === "linebreak") {
                return <div className="form-linebreak" aria-hidden="true" />;
              }
              if (field.field_type === "paragraph") {
                return (
                  <div className="form-static-text">
                    {(field.label || "").split("\n").map((line, idx) => (
                      <p key={idx} style={{ margin: idx === 0 ? 0 : "0.5rem 0 0" }}>
                        {line}
                      </p>
                    ))}
                  </div>
                );
              }
              if (field.field_type === "checkbox") {
                return (
                  <label className="field checkbox-field">
                    <span className="field-label">{field.label}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(customFieldValues[field.id])}
                      onChange={(event) =>
                        handleCustomFieldChange(field.id, field.field_type, event.target.checked)
                      }
                      required={field.is_required}
                    />
                  </label>
                );
              }
              if (field.field_type === "checkbox_multi") {
                return (
                  <CheckboxChoiceGroup
                    label={field.label}
                    options={field.options}
                    maxChoices={field.max_choices}
                    minChoices={field.min_choices}
                    value={customFieldValues[field.id]}
                    onChange={(next) => handleCustomFieldChange(field.id, field.field_type, next)}
                  />
                );
              }
              if (field.field_type === "select" || field.field_type === "radio") {
                const options = Array.isArray(field.options) ? field.options : [];
                if (field.field_type === "radio") {
                  return (
                    <RadioChoiceGroup
                      label={field.label}
                      options={options}
                      name={`custom-radio-${field.id}`}
                      value={customFieldValues[field.id] ?? ""}
                      required={field.is_required}
                      onChange={(next) => handleCustomFieldChange(field.id, field.field_type, next)}
                    />
                  );
                }
                return (
                  <label className="field">
                    <span className="field-label">{field.label}</span>
                    <select
                      value={customFieldValues[field.id] ?? ""}
                      onChange={(event) =>
                        handleCustomFieldChange(field.id, field.field_type, event.target.value)
                      }
                      required={field.is_required}
                    >
                      <option value="">{field.is_required ? "Välj..." : "Inget valt"}</option>
                      {options.map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  </label>
                );
              }
              if (field.field_type === "textarea") {
                const textValue = String(customFieldValues[field.id] ?? "");
                const limit = customFieldTextLimit("textarea");
                return (
                  <label className="field">
                    <span className="field-label">{field.label}</span>
                    <textarea
                      rows="3"
                      maxLength={limit}
                      value={textValue}
                      onChange={(event) =>
                        handleCustomFieldChange(field.id, field.field_type, event.target.value)
                      }
                      required={field.is_required}
                    ></textarea>
                    <span className="field-char-count">
                      {textValue.length}/{limit}
                    </span>
                  </label>
                );
              }
              const textValue = String(customFieldValues[field.id] ?? "");
              const limit = customFieldTextLimit("text");
              return (
                <label className="field">
                  <span className="field-label">{field.label}</span>
                  <input
                    type="text"
                    maxLength={limit}
                    value={textValue}
                    onChange={(event) =>
                      handleCustomFieldChange(field.id, field.field_type, event.target.value)
                    }
                    required={field.is_required}
                  />
                  <span className="field-char-count">
                    {textValue.length}/{limit}
                  </span>
                </label>
              );
            };
            const customRows = buildCustomFieldRows(formFieldOrder, customFields);

            return (
              <>
            {order.map((k) => {
              if (k === "name") {
                if (!sectionVisibility.showName) return null;
                return (
                  <div className="form-name-row" key="name">
                    <label className="field">
                      <span className="field-label">Förnamn</span>
                      <input
                        name="firstName"
                        type="text"
                        value={form.firstName}
                        onChange={handleChange}
                        required
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Efternamn</span>
                      <input
                        name="lastName"
                        type="text"
                        value={form.lastName}
                        onChange={handleChange}
                      />
                    </label>
                  </div>
                );
              }
              if (k === "email") {
                if (!sectionVisibility.showEmail) return null;
                return (
                  <label className="field" key="email">
                    <span className="field-label">Email</span>
                    <input
                      name="email"
                      type="email"
                      value={form.email}
                      onChange={handleChange}
                      required
                    />
                  </label>
                );
              }
              if (k === "city") {
                if (!sectionVisibility.showCity) return null;
                return (
                  <label className="field" key="city">
                    <span className="field-label">Ort</span>
                    <input
                      name="city"
                      type="text"
                      value={form.city}
                      onChange={handleChange}
                      required
                    />
                  </label>
                );
              }
              if (k === "phone") {
                if (!sectionVisibility.showPhone) return null;
                return (
                  <label className="field" key="phone">
                    <span className="field-label">Telnr</span>
                    <input
                      name="phone"
                      type="tel"
                      value={form.phone}
                      onChange={handleChange}
                      required
                    />
                  </label>
                );
              }
              if (k === "organization") {
                if (!sectionVisibility.showOrganization) return null;
                return (
                  <label className="field" key="organization">
                    <span className="field-label">Organisation</span>
                    <input
                      name="organization"
                      type="text"
                      value={form.organization}
                      onChange={handleChange}
                      required
                    />
                  </label>
                );
              }
              if (k === "discountCode") {
                return <div key="discountCode">{renderDiscount()}</div>;
              }
              if (String(k).startsWith("custom:")) return null;
              return null;
            })}
            {customRows.map((row) => {
              const visibleSlots = row.slots.filter((slot) => slot.field && slot.field.is_visible !== false);
              if (visibleSlots.length === 0) return null;
              return (
                <div className="form-layout-block" key={row.slots.map((slot) => slot.id).join("-")}>
                  <div className={`form-layout-row${row.full ? " form-layout-row--full" : ""}`}>
                    {row.slots.map((slot) => (
                      <div key={slot.id} className="form-layout-slot">
                        {slot.field && slot.field.is_visible !== false ? renderCustomControl(slot.field) : null}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
              </>
            );
          })()}
          <label className="field checkbox-field form-terms">
            <span className="field-label">
              Jag godkänner {" "}
              <button
                type="button"
                className="link-button"
                onClick={() => setShowTermsInfo(true)}
              >
                villkor och hantering.
              </button>
            </span>
            <input
              name="terms"
              type="checkbox"
              checked={form.terms}
              onChange={handleChange}
              required
            />
          </label>
          {prices.length > 0 ? (
            <div className="pricing">
              <h3>Priser</h3>
              <p className="pricing-hint">Välj ett biljettalternativ nedan innan du går vidare.</p>
              <div className="pricing-grid">
                {prices.map((price) => {
                  const inCart = bookingCart.filter((item) => item.priceName === price.name).length;
                  const remaining =
                    price.remaining == null ? null : Math.max(0, price.remaining - inCart);
                  const salesClosed = price.sales_open === false;
                  const soldOut = !salesClosed && remaining === 0;
                  const unavailable = salesClosed || soldOut;
                  const fewLeft = !unavailable && remaining != null && remaining > 0 && remaining <= 5;
                  const salesEndLabel = price.sales_end_date ? formatDateOnlySv(price.sales_end_date) : "";
                  return (
                  <button
                    key={price.id}
                    type="button"
                    className={`pricing-card ${
                      String(form.priceId) === String(price.id) ? "is-selected" : ""
                    }${unavailable ? " is-sold-out" : ""}`}
                    disabled={unavailable}
                    aria-disabled={unavailable}
                    onClick={() => {
                      if (unavailable) return;
                      setForm((prev) => ({ ...prev, priceId: String(price.id) }));
                    }}
                  >
                    <div className="pricing-name">{price.name}</div>
                    <div className="pricing-price">
                      {payableTicketAmount(price).toLocaleString("sv-SE")} kr
                    </div>
                    {price.description ? (
                      <div className="pricing-desc">{price.description}</div>
                    ) : null}
                    {price.show_sales_end_on_card && salesEndLabel && !salesClosed ? (
                      <div className="pricing-desc">Kan köpas t.o.m. {salesEndLabel}</div>
                    ) : null}
                    {salesClosed ? (
                      <div className="pricing-availability is-sold-out">Ej tillgänglig</div>
                    ) : soldOut ? (
                      <div className="pricing-availability is-sold-out">Slutsålt</div>
                    ) : fewLeft ? (
                      <div className="pricing-availability is-few-left">Fåtal biljetter kvar</div>
                    ) : null}
                  </button>
                  );
                })}
              </div>
            </div>
          ) : null}
              <button
                className={`button full-width ${isEventInPast ? "button-disabled" : ""}`}
                type="submit"
                disabled={isEventInPast}
              >
                Lägg till
              </button>
          {bookingCart.length > 0 ? (
            <>
              <div className="booking-cart-list">
                {bookingCart.map((item, index) => {
                  const base = Number(item.priceAmount) || 0;
                  const percent = cartDiscountPercent || 0;
                  const discounted = discountedTicketAmount(base, percent);
                  const rabatt = Math.max(0, base - discounted);
                  return (
                    <div key={index} className="booking-cart-item">
                      <div className="booking-cart-text">
                        <div>
                          <strong>{item.name}</strong> – {item.priceName}
                        </div>
                        {prices.length > 0 ? (
                          <div className="booking-cart-price-row">
                            <span>Pris: {base.toLocaleString("sv-SE")} kr</span>
                            {percent > 0 ? (
                              <>
                                <span>Rabatt {percent}%: -{rabatt.toLocaleString("sv-SE")} kr</span>
                                <span>Att betala: {discounted.toLocaleString("sv-SE")} kr</span>
                              </>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        className="button button-outline button-small"
                        onClick={() => removeFromCart(index)}
                        aria-label="Ta bort"
                      >
                        Ta bort
                      </button>
                    </div>
                  );
                })}
                {prices.length > 0 ? (
                  <div className="booking-cart-summary">
                    {(() => {
                      const baseTotal = bookingCart.reduce(
                        (sum, item) => sum + (Number(item.priceAmount) || 0),
                        0
                      );
                      const percent = cartDiscountPercent || 0;
                      const discountedTotal = roundCartMoney(
                        bookingCart.reduce(
                          (sum, item) => sum + discountedTicketAmount(item.priceAmount, percent),
                          0
                        )
                      );
                      const rabattTotal = Math.max(0, baseTotal - discountedTotal);
                      const serviceFeeCart =
                        discountedTotal <= 0 ? 0 : calcServiceFeeAmount(discountedTotal);
                      const payableTotal = discountedTotal + serviceFeeCart;
                      return (
                        <>
                          <div>
                            <strong>Summa ord. pris:</strong>{" "}
                            {baseTotal.toLocaleString("sv-SE")} kr
                          </div>
                          {percent > 0 ? (
                            <div>
                              <strong>Rabatt totalt:</strong>{" "}
                              -{rabattTotal.toLocaleString("sv-SE")} kr ({percent}%)
                            </div>
                          ) : null}
                          {serviceFeeCart > 0 ? (
                            <div>
                              <strong>Serviceavgift:</strong>{" "}
                              {serviceFeeCart.toLocaleString("sv-SE")} kr
                            </div>
                          ) : null}
                          <div className="booking-cart-payable">
                            <strong>Att betala:</strong>{" "}
                            <strong>{payableTotal.toLocaleString("sv-SE")} kr</strong>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                ) : null}
              </div>
              <button
                type="button"
                className={`button full-width ${isEventInPast ? "button-disabled" : ""}`}
                onClick={handleCheckout}
                disabled={paymentLoading || isEventInPast}
              >
                {paymentLoading ? (
                  <span className="button-loading">
                    <span className="button-spinner" aria-hidden="true" />
                    <span>Startar bokning/betalning...</span>
                  </span>
                ) : (
                  "Checka ut och skicka in bokningen"
                )}
              </button>
              {paymentLoading ? (
                <p className="payment-loading-hint">
                  {bookingCart.reduce(
                    (sum, item) => sum + discountedTicketAmount(item.priceAmount, cartDiscountPercent),
                    0
                  ) <= 0
                    ? "Anmälan skickas in. Stäng inte fönstret medan sidan laddar."
                    : "Du skickas nu vidare till betalning. Stäng inte fönstret medan sidan laddar."}
                </p>
              ) : null}
            </>
          ) : null}
          {paymentError ? <p className="admin-error">{paymentError}</p> : null}
              </form>
            </div>
          );
        }
        return null;
      }) : null}

      <footer className="public-host-footer" aria-label="Kyrkevent sidfot">
        <a
          href="https://kyrkevent.se"
          target="_blank"
          rel="noreferrer"
          aria-label="Öppna kyrkevent.se"
        >
          <img
            src="/kyrkevent2.png"
            alt="Kyrkevent.se"
            className="public-host-footer-logo"
            loading="lazy"
          />
        </a>
        <div className="public-host-footer-text">Denna sida är skapad med kyrkevent.se - Anmälningar för Event och Kultur</div>
      </footer>

      {showTermsInfo ? (
        <div
          className="terms-toast"
          role="dialog"
          aria-modal="false"
          aria-label="Villkor för anmälan och personuppgiftsbehandling"
        >
          <div className="terms-toast-inner">
            <div className="terms-toast-header">
              <h3>Villkor för anmälan och personuppgiftsbehandling</h3>
              <button
                type="button"
                className="icon-button-clear"
                onClick={() => setShowTermsInfo(false)}
                aria-label="Stäng villkor"
              >
                <span aria-hidden="true">✕</span>
              </button>
            </div>
            <div className="terms-toast-body">
              <p>Genom att skicka in min anmälan godkänner jag följande villkor:</p>

              <h4>Betalning och serviceavgift</h4>
              <p>
                Vid köp av biljett online kan en serviceavgift tillkomma per beställning. Avgiften baseras på
                biljettbeloppet efter eventuell rabatt enligt följande nivåer: {serviceFeeTierLines.join("; ")}.
                Avgiften används för att hantera de digitala tjänsterna kring anmälan och betalning (t.ex. plattform,
                betalningsflöde och administrativ hantering).
              </p>

              <h4>Ändamål med personuppgiftsbehandling</h4>
              <p>
                Jag samtycker till att mina personuppgifter (exempelvis namn, e‑postadress,
                telefonnummer och övriga uppgifter jag frivilligt lämnar) behandlas i syfte
                att administrera min anmälan, kommunicera viktig information inför och efter
                eventet samt hantera praktiska arrangemang.
              </p>

              <h4>Rättslig grund</h4>
              <p>
                Behandlingen av mina uppgifter är nödvändig för att fullgöra avtalet om mitt
                deltagande i eventet. Eventuella ytterligare uppgifter som inte krävs för
                anmälan (t.ex. marknadsföringssamtycke) behandlas endast om jag väljer att
                lämna ett separat samtycke.
              </p>

              <h4>Lagringstid</h4>
              <p>
                Uppgifterna sparas endast så länge de behövs för arrangemanget och relaterad
                administration, och raderas därefter eller avidentifieras enligt gällande
                rutiner.
              </p>

              <h4>Delning av uppgifter</h4>
              <p>
                Uppgifterna kan delas med samarbetspartners som är direkt involverade i
                arrangemanget (t.ex. lokalvärdar, säkerhetsansvariga eller tekniska
                leverantörer), men endast i den omfattning som krävs för eventets
                genomförande. Uppgifterna lämnas aldrig vidare för externa
                marknadsföringsändamål utan uttryckligt samtycke.
              </p>

              <h4>Dina rättigheter</h4>
              <p>Jag informeras om att jag har rätt att:</p>
              <ul>
                <li>få tillgång till mina uppgifter</li>
                <li>begära rättelse eller radering</li>
                <li>invända mot behandling</li>
                <li>inge klagomål till Integritetsskyddsmyndigheten (IMY)</li>
              </ul>

              <h4>Kontaktuppgifter till personuppgiftsansvarig</h4>
              <p>
                Lonetec AB är personuppgiftsansvarig.
                <br />
                Kontakt: <a href="mailto:kontakt@lonetec.se">kontakt@lonetec.se</a>
                <br />
                Organisationsnummer: 556907–4189
              </p>
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
}

export default App;
