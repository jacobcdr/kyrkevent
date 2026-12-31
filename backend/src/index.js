import "./loadEnv.js";
import express from "express";
import cors from "cors";
import pg from "pg";

const { Pool } = pg;
const DATE_OID = 1082;
pg.types.setTypeParser(DATE_OID, (val) => (val != null ? String(val).trim() : null));
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { createMollieClient } from "@mollie/api-client";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
import crypto from "node:crypto";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import xlsx from "xlsx-js-style";
import { Resend } from "resend";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { captchaMatches, createDemoCaptchaCode, createDemoCaptchaPng } from "./demoCaptcha.js";
import { startHealthMonitor, sendDbMonitorAlert } from "./healthMonitor.js";
import { assertHeroImageAspectRatio, optimizeImageFile } from "./imageOptimize.js";
import {
  assertSafeVideoFile,
  INVALID_IMAGE_ERROR,
  isInvalidUploadError,
  isSafeUploadRequestPath,
  setSafeUploadHeaders
} from "./uploadSafety.js";
import { paymentStatusRedirectUrl } from "./paymentRedirect.js";
import {
  mollieWebhookUrl,
  parseMollieWebhookPaymentId,
  paymentAmountMatches,
  resolveBackendPublicUrl
} from "./paymentFulfillment.js";
import { startUploadsBackup } from "./uploadsBackup.js";
import { getUploadDirectoryStats, getVolumeStats } from "./uploadStats.js";
import {
  ANALYTICS_TZ,
  allocateWholePercents,
  buildFilterSql,
  fillDailySeries,
  fillHourlySeries,
  normalizeDeviceFilter,
  normalizeReferrerFilter,
  parseDeviceType,
  parseReferrer,
  parseVisitorId,
  resolveAnalyticsRange,
  resolveGeoFromRequest
} from "./analyticsUtils.js";
import {
  calcServiceFeeAmount,
  DEFAULT_SERVICE_FEE_TIERS,
  normalizeServiceFeeTiers,
  validateServiceFeeTiers
} from "./serviceFee.js";
import {
  aggregateServiceFees,
  buildPayoutClearingSie,
  buildPayoutSie,
  encodeSiePc8,
  parseSieVoucherDate,
  SIE_ACCOUNTS,
  stockholmYmd
} from "./sieExport.js";
import {
  normalizeHttpUrl,
  confirmationNoteToEmailHtml,
  confirmationNoteToPlainText,
  sanitizeConfirmationNoteHtml,
  sanitizeEventHtml,
  sanitizePartner,
  sanitizeProgramHtml,
  sanitizeProgramItem
} from "./sanitizeEventHtml.js";

const MAX_GALLERY_IMAGES_PER_EVENT = 10;
const DEFAULT_UPLOAD_DISK_LIMIT_BYTES = 1024 * 1024 * 1024;
const DEFAULT_UPLOAD_DISK_WARN_PERCENT = 80;
import {
  getDbConnectionTimeoutMs,
  isRetryableDbError,
  waitForDatabase,
  wrapPoolWithRetry
} from "./dbRetry.js";

const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || "";
const MOLLIE_API_KEY = process.env.MOLLIE_API_KEY || "";
const MOLLIE_AMOUNT = process.env.MOLLIE_AMOUNT || "";
const MOLLIE_CURRENCY = process.env.MOLLIE_CURRENCY || "SEK";
const BACKEND_PUBLIC_URL = resolveBackendPublicUrl({
  backendPublicUrl: process.env.BACKEND_PUBLIC_URL || "",
  backendHealthUrl: process.env.BACKEND_HEALTH_URL || ""
});
const MOLLIE_WEBHOOK_URL = mollieWebhookUrl(BACKEND_PUBLIC_URL);
const PAYMENT_RECONCILE_INTERVAL_MS = 20 * 1000;
const BAS_PRICE_DEFAULT = 95;
const BAS_PRICE_PER_EVENT = Math.max(1, Number(process.env.BAS_PRICE_PER_EVENT || String(BAS_PRICE_DEFAULT)) || BAS_PRICE_DEFAULT);
const PREMIUM_PRICE_DEFAULT = 1995;
const PLATFORM_SETTINGS_PREMIUM_PRICE_KEY = "premium_price_year";
const parsePremiumPriceYear = (value, fallback = null) => {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const parsed = Number(String(value).trim().replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000000) return fallback;
  return Math.round(parsed * 100) / 100;
};
let cachedPremiumPriceYear = parsePremiumPriceYear(process.env.PREMIUM_PRICE_YEAR, PREMIUM_PRICE_DEFAULT);
const getPremiumPriceYear = () => cachedPremiumPriceYear;
const premiumAmountFromPayload = (payload) => {
  const stored = parsePremiumPriceYear(payload?.amountSek, null);
  return stored == null ? getPremiumPriceYear() : stored;
};
const SERVICE_FEE_VAT_RATE_PERCENT = 25;
const SIE_BANK_ACCOUNT = String(process.env.SIE_BANK_ACCOUNT || SIE_ACCOUNTS.bank).replace(/\D/g, "") || SIE_ACCOUNTS.bank;
const SIE_VOUCHER_SERIES = String(process.env.SIE_VOUCHER_SERIES || "A").replace(/[^A-Za-z0-9]/g, "") || "A";
const SIE_FISCAL_YEAR_START = String(process.env.SIE_FISCAL_YEAR_START || "11-01").match(/^(\d{1,2})-(\d{1,2})$/);
const SIE_FISCAL_YEAR_START_MONTH = SIE_FISCAL_YEAR_START ? Number(SIE_FISCAL_YEAR_START[1]) : 11;
const SIE_FISCAL_YEAR_START_DAY = SIE_FISCAL_YEAR_START ? Number(SIE_FISCAL_YEAR_START[2]) : 1;
const PLATFORM_SETTINGS_SERVICE_FEE_KEY = "service_fee_tiers";
let cachedServiceFeeTiers = DEFAULT_SERVICE_FEE_TIERS.map((tier) => ({ ...tier }));

const getServiceFeeTiers = () => cachedServiceFeeTiers;

const loadServiceFeeTiersFromDb = async () => {
  try {
    const result = await pool.query(
      "SELECT value FROM platform_settings WHERE key = $1",
      [PLATFORM_SETTINGS_SERVICE_FEE_KEY]
    );
    if (result.rowCount > 0 && Array.isArray(result.rows[0].value)) {
      cachedServiceFeeTiers = normalizeServiceFeeTiers(result.rows[0].value);
    } else {
      cachedServiceFeeTiers = DEFAULT_SERVICE_FEE_TIERS.map((tier) => ({ ...tier }));
    }
  } catch {
    cachedServiceFeeTiers = DEFAULT_SERVICE_FEE_TIERS.map((tier) => ({ ...tier }));
  }
  return cachedServiceFeeTiers;
};

const saveServiceFeeTiersToDb = async (tiers) => {
  await pool.query(
    `
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW()
    `,
    [PLATFORM_SETTINGS_SERVICE_FEE_KEY, JSON.stringify(tiers)]
  );
  cachedServiceFeeTiers = tiers.map((tier) => ({ ...tier }));
  return cachedServiceFeeTiers;
};

const loadPremiumPriceFromDb = async () => {
  try {
    const result = await pool.query(
      "SELECT value FROM platform_settings WHERE key = $1",
      [PLATFORM_SETTINGS_PREMIUM_PRICE_KEY]
    );
    const stored = parsePremiumPriceYear(result.rows[0]?.value, null);
    if (stored != null) cachedPremiumPriceYear = stored;
  } catch {
    // Behåll senast kända pris om inställningen inte kan läsas.
  }
  return cachedPremiumPriceYear;
};

const savePremiumPriceToDb = async (priceYear) => {
  await pool.query(
    `
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW()
    `,
    [PLATFORM_SETTINGS_PREMIUM_PRICE_KEY, JSON.stringify(priceYear)]
  );
  cachedPremiumPriceYear = priceYear;
  return cachedPremiumPriceYear;
};
const PLATFORM_SETTINGS_PREMIUM_DISCOUNT_KEY = "premium_discount_codes";
const normalizePremiumDiscountCode = (code) =>
  String(code || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
const parsePremiumDiscountPercent = (value) => {
  const parsed = Number(String(value ?? "").trim().replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100) return null;
  return Math.round(parsed);
};
const normalizePremiumDiscountCodes = (value) => {
  const rows = Array.isArray(value) ? value : [];
  const seen = new Set();
  const codes = [];
  for (const row of rows) {
    const code = normalizePremiumDiscountCode(row?.code);
    const percent = parsePremiumDiscountPercent(row?.percent);
    if (!code || code.length > 32 || !/^[A-Z0-9-]+$/.test(code) || percent == null || seen.has(code)) continue;
    seen.add(code);
    codes.push({ code, percent });
    if (codes.length >= 50) break;
  }
  return codes;
};
let cachedPremiumDiscountCodes = [];
const getPremiumDiscountCodes = () => cachedPremiumDiscountCodes;
const loadPremiumDiscountCodesFromDb = async () => {
  try {
    const result = await pool.query(
      "SELECT value FROM platform_settings WHERE key = $1",
      [PLATFORM_SETTINGS_PREMIUM_DISCOUNT_KEY]
    );
    cachedPremiumDiscountCodes = normalizePremiumDiscountCodes(result.rows[0]?.value);
  } catch {
    cachedPremiumDiscountCodes = [];
  }
  return cachedPremiumDiscountCodes;
};
const savePremiumDiscountCodesToDb = async (codes) => {
  const normalized = normalizePremiumDiscountCodes(codes);
  await pool.query(
    `
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW()
    `,
    [PLATFORM_SETTINGS_PREMIUM_DISCOUNT_KEY, JSON.stringify(normalized)]
  );
  cachedPremiumDiscountCodes = normalized;
  return cachedPremiumDiscountCodes;
};
const premiumAmountAfterDiscount = (listPrice, discountCode) => {
  const code = normalizePremiumDiscountCode(discountCode);
  if (!code) {
    return { ok: true, amountSek: listPrice, code: "", percent: 0 };
  }
  const match = cachedPremiumDiscountCodes.find((row) => row.code === code);
  if (!match) {
    return { ok: false, error: "Ogiltig rabattkod." };
  }
  const amountSek = Math.max(0, Math.round(listPrice * (100 - match.percent)) / 100);
  return { ok: true, amountSek, code: match.code, percent: match.percent };
};
const PLATFORM_SETTINGS_TICKET_PRICE_CAP_KEY = "ticket_price_cap";
const TICKET_PRICE_CAP_MAX = 10000000;
let cachedTicketPriceCap = null;
const parseTicketPriceCap = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const parsed = Number(String(value).trim().replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > TICKET_PRICE_CAP_MAX) return null;
  return Math.round(parsed);
};
const getTicketPriceCap = () => cachedTicketPriceCap;
const loadTicketPriceCapFromDb = async () => {
  try {
    const result = await pool.query(
      "SELECT value FROM platform_settings WHERE key = $1",
      [PLATFORM_SETTINGS_TICKET_PRICE_CAP_KEY]
    );
    cachedTicketPriceCap =
      result.rowCount === 0 ? null : parseTicketPriceCap(result.rows[0]?.value);
  } catch {
    cachedTicketPriceCap = null;
  }
  return cachedTicketPriceCap;
};
const saveTicketPriceCapToDb = async (maxAmount) => {
  await pool.query(
    `
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW()
    `,
    [PLATFORM_SETTINGS_TICKET_PRICE_CAP_KEY, JSON.stringify(maxAmount)]
  );
  cachedTicketPriceCap = maxAmount;
  return cachedTicketPriceCap;
};
const PLATFORM_SETTINGS_PAYOUT_FEE_KEY = "payout_fee_amount";
const PAYOUT_FEE_DEFAULT = 45;
const parsePayoutFeeAmount = (value, fallback = null) => {
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  const parsed = Number(String(value).trim().replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000000) return fallback;
  return Math.round(parsed * 100) / 100;
};
let cachedPayoutFeeAmount = parsePayoutFeeAmount(process.env.PAYOUT_FEE_AMOUNT, PAYOUT_FEE_DEFAULT);
const getPayoutFeeAmount = () => cachedPayoutFeeAmount;
const loadPayoutFeeFromDb = async () => {
  try {
    const result = await pool.query(
      "SELECT value FROM platform_settings WHERE key = $1",
      [PLATFORM_SETTINGS_PAYOUT_FEE_KEY]
    );
    const stored = parsePayoutFeeAmount(result.rows[0]?.value, null);
    if (stored != null) cachedPayoutFeeAmount = stored;
  } catch {
    // Behåll senast kända avgift om inställningen inte kan läsas.
  }
  return cachedPayoutFeeAmount;
};
const savePayoutFeeToDb = async (amount) => {
  await pool.query(
    `
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW()
    `,
    [PLATFORM_SETTINGS_PAYOUT_FEE_KEY, JSON.stringify(amount)]
  );
  cachedPayoutFeeAmount = amount;
  return cachedPayoutFeeAmount;
};
const PLATFORM_SETTINGS_EVENT_INACTIVE_DAYS_KEY = "event_inactive_after_days";
const EVENT_INACTIVE_DAYS_MAX = 3650;
let cachedEventInactiveAfterDays = null;
const parseEventInactiveAfterDays = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  if (!/^\d+$/.test(String(value).trim())) return null;
  const parsed = Number(String(value).trim());
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > EVENT_INACTIVE_DAYS_MAX) return null;
  return parsed;
};
const getEventInactiveAfterDays = () => cachedEventInactiveAfterDays;
const loadEventInactiveAfterDaysFromDb = async () => {
  try {
    const result = await pool.query(
      "SELECT value FROM platform_settings WHERE key = $1",
      [PLATFORM_SETTINGS_EVENT_INACTIVE_DAYS_KEY]
    );
    cachedEventInactiveAfterDays =
      result.rowCount === 0 ? null : parseEventInactiveAfterDays(result.rows[0]?.value);
  } catch {
    cachedEventInactiveAfterDays = null;
  }
  return cachedEventInactiveAfterDays;
};
const saveEventInactiveAfterDaysToDb = async (days) => {
  await pool.query(
    `
      INSERT INTO platform_settings (key, value, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET
        value = EXCLUDED.value,
        updated_at = NOW()
    `,
    [PLATFORM_SETTINGS_EVENT_INACTIVE_DAYS_KEY, JSON.stringify(days)]
  );
  cachedEventInactiveAfterDays = days;
  return cachedEventInactiveAfterDays;
};
const ticketPriceCapViolation = async (amount, { eventId, priceId } = {}) => {
  const cap = getTicketPriceCap();
  if (cap == null) return null;
  const rounded = Math.round(Number(amount));
  if (!Number.isFinite(rounded) || rounded <= cap) return null;
  if (priceId != null && eventId != null) {
    const existing = await pool.query(
      "SELECT amount FROM prices WHERE id = $1 AND event_id = $2",
      [priceId, eventId]
    );
    const previous =
      existing.rowCount > 0 ? Math.round(Number(existing.rows[0].amount)) : null;
    if (previous != null && previous === rounded) return null;
  }
  return {
    ok: false,
    code: "ticket_price_cap",
    maxAmount: cap,
    error: `Biljettpriset får högst vara ${cap} kr.`
  };
};
const FRONTEND_URL = process.env.FRONTEND_URL || "";
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.resolve("uploads");
const RESEND_API_KEY = process.env.RESEND_API_KEY || "";
const RESEND_FROM = process.env.RESEND_FROM || "";
const TEST_EMAIL_NOTE =
  "Det här är ett testmail med exempeldata. Inget köp, ingen bokning och ingen utbetalning har gjorts.";
const applyTestEmailBanner = (message) => ({
  ...message,
  subject: `Test: ${message.subject || "Testmail"}`,
  text: message.text ? `${TEST_EMAIL_NOTE}\n\n${message.text}` : TEST_EMAIL_NOTE,
  html:
    `<p style="margin:0 0 16px;padding:10px 12px;background:#fff7ed;border:1px solid #fdba74;border-radius:8px;font-family:Arial,sans-serif;color:#9a3412;">${TEST_EMAIL_NOTE}</p>` +
    (message.html || "")
});
const RESEND_USAGE_API_KEY = process.env.RESEND_USAGE_API_KEY || RESEND_API_KEY;
const RESEND_MONTHLY_EMAIL_LIMIT = 3000;
const RECEIPT_SELLER = process.env.RECEIPT_SELLER || "Lonetec AB";
const RECEIPT_ISSUER = process.env.RECEIPT_ISSUER || "Lonetec AB";
const RECEIPT_SELLER_ORG_NUMBER = process.env.RECEIPT_SELLER_ORG_NUMBER || "556907-4189";
const RECEIPT_SELLER_VAT_NUMBER = process.env.RECEIPT_SELLER_VAT_NUMBER || "SE556907418901";
const RECEIPT_SELLER_ADDRESS =
  process.env.RECEIPT_SELLER_ADDRESS || "Övragärgesvägen 20, 56146 Huskvarna";
const RECEIPT_PAYMENT_METHOD = process.env.RECEIPT_PAYMENT_METHOD || "Online";
const ORDER_NUMBER_QR_CONTENT_ID = "order-number-qr";
const BOLAGSAPI_KEY = process.env.BOLAGSAPI_KEY || "";
const PAYOUT_EMAIL = process.env.PAYOUT_EMAIL || "";
const PAYOUT_DAYS_AFTER_EVENT = Math.max(0, parseInt(process.env.PAYOUT_DAYS_AFTER_EVENT || "1", 10) || 0);
const PAYOUT_FEE_VAT_RATE_PERCENT = 25;
const PARTIAL_PAYOUT_MAX_PERCENT = Math.min(
  100,
  Math.max(1, Number(process.env.PARTIAL_PAYOUT_MAX_PERCENT || "70") || 70)
);
const normalizeSubscriptionPlan = (plan) => {
  const key = String(plan || "bas").trim().toLowerCase();
  if (key === "premium") return "premium";
  return "bas";
};
const app = express();
const useSsl =
  String(process.env.PGSSL || "").toLowerCase() === "true" ||
  String(process.env.NODE_ENV || "").toLowerCase() === "production";

// Railway (och andra moln) ger ofta en enda connection string. Föredra privat URL om tillgänglig.
const databaseUrl = process.env.DATABASE_PRIVATE_URL || process.env.DATABASE_URL;
const poolConfig = databaseUrl
  ? {
      connectionString: databaseUrl,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined
    }
  : {
      host: process.env.PGHOST,
      port: process.env.PGPORT,
      user: process.env.PGUSER,
      password: process.env.PGPASSWORD,
      database: process.env.PGDATABASE,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined
    };
poolConfig.connectionTimeoutMillis = getDbConnectionTimeoutMs();
poolConfig.max = Math.max(1, Number(process.env.PG_POOL_MAX || 10) || 10);
const pool = wrapPoolWithRetry(new pg.Pool(poolConfig));

process.on("unhandledRejection", (reason) => {
  if (isRetryableDbError(reason)) {
    // eslint-disable-next-line no-console
    console.error("[db-retry] Ohanterat databasfel (processen fortsätter):", reason);
    return;
  }
  // eslint-disable-next-line no-console
  console.error("Unhandled rejection:", reason);
});

app.set("trust proxy", 1);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: "cross-origin" }
  })
);
function normalizeOrigins(urlList) {
  const list = String(urlList || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set();
  for (const url of list) {
    try {
      const u = new URL(url);
      const origin = u.origin;
      seen.add(origin);
      const host = u.hostname;
      if (host.startsWith("www.")) {
        seen.add(`${u.protocol}//${host.slice(4)}${u.port ? `:${u.port}` : ""}`);
      } else if (host && host !== "localhost" && !host.endsWith(".localhost")) {
        seen.add(`${u.protocol}//www.${host}${u.port ? `:${u.port}` : ""}`);
      }
    } catch (_) {
      seen.add(url);
    }
  }
  return [...seen];
}
const allowedOrigins = normalizeOrigins(FRONTEND_URL);
// Primär frontend-URL för länkar i e-post m.m.
const primaryFrontendUrl =
  allowedOrigins[0] ||
  String(FRONTEND_URL || "")
    .split(",")[0]
    .trim();

function getPaymentStatusRedirectUrl(req, res) {
  const redirectUrl = paymentStatusRedirectUrl({
    requestOrigin: req.get("origin") || "",
    allowedOrigins,
    primaryFrontendUrl
  });
  if (!redirectUrl) {
    res.status(500).json({ ok: false, error: "FRONTEND_URL is not set" });
    return "";
  }
  return redirectUrl;
}

function molliePaymentCreatePayload({ amountValue, description, redirectUrl }) {
  const payload = {
    amount: {
      currency: MOLLIE_CURRENCY,
      value: amountValue
    },
    description,
    redirectUrl
  };
  if (MOLLIE_WEBHOOK_URL) {
    payload.webhookUrl = MOLLIE_WEBHOOK_URL;
  }
  return payload;
}

const corsOptions = {
  origin: (origin, callback) => {
    // Om ingen FRONTEND_URL är satt, tillåt allt (t.ex. lokalt)
    if (!allowedOrigins.length) {
      callback(null, true);
      return;
    }
    // Om ingen origin (t.ex. curl, Postman) – tillåt
    if (!origin) {
      callback(null, true);
      return;
    }
    if (allowedOrigins.includes(origin)) {
      callback(null, true);
      return;
    }
    callback(new Error("Not allowed by CORS"));
  }
};
app.use(cors(corsOptions));
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use("/uploads", (req, res, next) => {
  if (!isSafeUploadRequestPath(req.path)) {
    res.status(404).json({ ok: false, error: "Not found" });
    return;
  }
  next();
});
app.use(
  "/uploads",
  express.static(UPLOAD_DIR, {
    index: false,
    fallthrough: false,
    setHeaders: setSafeUploadHeaders
  })
);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false
});
const signupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 8,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många registreringar. Försök igen om en stund." }
});
const passwordResetRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många återställningsförsök. Försök igen om en stund." }
});
const passwordResetSubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många återställningsförsök. Försök igen om en stund." }
});
const verifyEmailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många verifieringsförsök. Försök igen om en stund." }
});
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});
const bookingLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många anmälningar. Försök igen om en stund." }
});
const adminEmailLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 6,
  standardHeaders: true,
  legacyHeaders: false
});
const eventShareLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många delningsförsök. Försök igen om en stund." }
});
const refundLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många återbetalningsförsök. Försök igen om en stund." }
});
const receiptResendLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många kvitto-utskick. Försök igen om en stund." }
});
const demoRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många förfrågningar. Försök igen om en stund." }
});
const demoRequestDailyLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många förfrågningar. Försök igen om en stund." }
});
const siteViewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});
const sectionViewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false
});
const eventViewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false
});
const partnerClickLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false
});
const paymentWebhookLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false
});
const emailFooterClickLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: false,
  legacyHeaders: false,
  handler: (_req, res) => {
    res.redirect(302, "https://www.kyrkevent.se");
  }
});
const demoTokenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många förfrågningar. Försök igen om en stund." }
});

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

const ALLOWED_IMAGE_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".gif",
  ".webp",
  ".avif",
  ".heic",
  ".heif",
  ".bmp"
]);

const BLOCKED_IMAGE_EXTENSIONS = new Set([".svg", ".svgz", ".html", ".htm", ".xml", ".js", ".mjs", ".xhtml"]);
const BLOCKED_IMAGE_MIMES = new Set(["image/svg+xml", "image/svg"]);

const imageFileFilter = (_req, file, cb) => {
  const mime = String(file.mimetype || "").toLowerCase();
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (BLOCKED_IMAGE_MIMES.has(mime) || BLOCKED_IMAGE_EXTENSIONS.has(ext)) {
    cb(new Error(INVALID_IMAGE_ERROR));
    return;
  }
  if (mime.startsWith("image/") || ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    cb(null, true);
    return;
  }
  // Browsers/OS (t.ex. iPhone HEIC) skickar ibland application/octet-stream eller tom mimetype
  cb(new Error("Only image uploads are allowed"));
};

const handleMulterUpload =
  (middleware, sizeErrorMessage = "Bilden är för stor.") =>
  (req, res, next) => {
    middleware(req, res, (err) => {
      if (!err) {
        next();
        return;
      }
      const message =
        err.code === "LIMIT_FILE_SIZE"
          ? sizeErrorMessage
          : err.message || "Uppladdningen misslyckades.";
      res.status(400).json({ ok: false, error: message });
    });
  };

function unlinkUploadFile(imageUrl) {
  if (!imageUrl) return;
  const filePath = path.join(UPLOAD_DIR, path.basename(String(imageUrl)));
  fs.unlink(filePath, () => {});
}

function discardUploadedFile(multerFile) {
  if (!multerFile) return;
  const paths = new Set();
  if (multerFile.path) paths.add(multerFile.path);
  if (multerFile.filename) {
    const base = path.join(UPLOAD_DIR, path.basename(multerFile.filename)).replace(/\.[^.]+$/i, "");
    paths.add(`${base}.upload`);
    paths.add(`${base}.jpg`);
    paths.add(`${base}.png`);
    paths.add(`${base}.jpeg`);
  }
  for (const filePath of paths) {
    fs.unlink(filePath, () => {});
  }
}

function sendUploadFailure(res, error, fallbackMessage) {
  if (isInvalidUploadError(error)) {
    res.status(400).json({ ok: false, error: error.message || INVALID_IMAGE_ERROR });
    return;
  }
  res.status(500).json({ ok: false, error: fallbackMessage });
}

async function finalizeUploadedImage(multerFile, preset) {
  if (!multerFile?.filename) return null;
  const absolutePath = multerFile.path || path.join(UPLOAD_DIR, multerFile.filename);
  try {
    return await optimizeImageFile(absolutePath, preset);
  } catch (err) {
    console.error("[image-optimize]", preset, err.message || err);
    discardUploadedFile(multerFile);
    throw err;
  }
}

async function finalizeUploadedVideo(multerFile) {
  if (!multerFile?.filename) return null;
  const absolutePath = multerFile.path || path.join(UPLOAD_DIR, multerFile.filename);
  const originalExt = path.extname(multerFile.originalname || multerFile.filename || "").toLowerCase();
  try {
    const safeExt = await assertSafeVideoFile(absolutePath, originalExt);
    if (path.extname(multerFile.filename).toLowerCase() === safeExt) {
      return multerFile.filename;
    }
    const nextFilename = `${path.basename(multerFile.filename, path.extname(multerFile.filename))}${safeExt}`;
    const nextPath = path.join(UPLOAD_DIR, nextFilename);
    await fs.promises.rename(absolutePath, nextPath);
    multerFile.filename = nextFilename;
    multerFile.path = nextPath;
    return nextFilename;
  } catch (err) {
    discardUploadedFile(multerFile);
    throw err;
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, _file, cb) => {
    cb(null, `speaker-${Date.now()}-${Math.round(Math.random() * 1e9)}.upload`);
  }
});

const galleryStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, _file, cb) => {
    cb(null, `gallery-${Date.now()}-${Math.round(Math.random() * 1e9)}.upload`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: imageFileFilter
});

const galleryUpload = multer({
  storage: galleryStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: imageFileFilter
});

const ALLOWED_VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov"]);
const HERO_VIDEO_MAX_BYTES = 40 * 1024 * 1024;

const parseHeroBackgroundKind = (value) =>
  String(value || "").toLowerCase() === "video" ? "video" : "image";

const parseHeroCtaWidth = (value) => {
  const normalized = String(value || "").toLowerCase();
  return normalized === "small" || normalized === "large" ? normalized : "medium";
};

const sanitizeHeroEventTime = (value) => {
  const match = String(value ?? "")
    .trim()
    .match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  return match ? `${match[1]}:${match[2]}` : "";
};

const videoFileFilter = (_req, file, cb) => {
  const mime = String(file.mimetype || "").toLowerCase();
  const ext = path.extname(file.originalname || "").toLowerCase();
  if (mime.startsWith("video/") && (!ext || ALLOWED_VIDEO_EXTENSIONS.has(ext))) {
    cb(null, true);
    return;
  }
  if (ALLOWED_VIDEO_EXTENSIONS.has(ext)) {
    cb(null, true);
    return;
  }
  cb(new Error("Bara MP4, WebM eller MOV kan användas som eventvideo."));
};

const heroVideoStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, _file, cb) => {
    cb(null, `hero-video-${Date.now()}-${Math.round(Math.random() * 1e9)}.upload`);
  }
});

const heroVideoUpload = multer({
  storage: heroVideoStorage,
  limits: { fileSize: HERO_VIDEO_MAX_BYTES },
  fileFilter: videoFileFilter
});

const PROFILE_ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
const generateShortProfileId = () => {
  const bytes = crypto.randomBytes(5);
  let id = "";
  for (let i = 0; i < 5; i++) id += PROFILE_ID_CHARS[bytes[i] % 36];
  return id;
};

const mollie = MOLLIE_API_KEY ? createMollieClient({ apiKey: MOLLIE_API_KEY }) : null;
const resend = RESEND_API_KEY ? new Resend(RESEND_API_KEY) : null;

const countEmailRecipients = (payload) => {
  const to = payload?.to;
  if (Array.isArray(to)) {
    const count = to.filter((address) => String(address || "").trim()).length;
    return count || 1;
  }
  return 1;
};

const recordOutboundEmails = (count) => {
  const recipients = Math.max(1, Math.round(Number(count) || 0));
  pool
    .query("INSERT INTO outbound_emails (recipient_count) VALUES ($1)", [recipients])
    .catch((error) => {
      console.error("Failed to record outbound email", error);
    });
};

if (resend?.emails && typeof resend.emails.send === "function") {
  const originalSend = resend.emails.send.bind(resend.emails);
  resend.emails.send = async (payload, options) => {
    const result = await originalSend(payload, options);
    if (!result?.error) {
      recordOutboundEmails(countEmailRecipients(payload));
    }
    return result;
  };
}

const stockholmDateParts = (date) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Stockholm",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value || "";
  return { year: pick("year"), month: pick("month"), day: pick("day") };
};

const loadResendMonthlyUsage = async () => {
  if (!RESEND_USAGE_API_KEY) return null;
  const headers = {
    Authorization: `Bearer ${RESEND_USAGE_API_KEY}`,
    "User-Agent": "kyrkevent-bokning"
  };
  const { year, month } = stockholmDateParts(new Date());
  const startDate = `${year}-${month}-01T00:00:00+01:00`;
  const endDate = new Date().toISOString();
  const metricsUrl =
    "https://api.resend.com/emails/metrics?metrics=sent" +
    `&start_date=${encodeURIComponent(startDate)}` +
    `&end_date=${encodeURIComponent(endDate)}` +
    "&timezone=Europe/Stockholm";
  const [usageResponse, metricsResponse] = await Promise.all([
    fetch("https://api.resend.com/usage", { headers }),
    fetch(metricsUrl, { headers })
  ]);
  if (!metricsResponse.ok) {
    const body = await metricsResponse.json().catch(() => ({}));
    if (metricsResponse.status === 401 && body?.name === "restricted_api_key") {
      console.error(
        "Resend-nyckeln får bara skicka mail. Ändra den till Full access under API Keys på resend.com, eller sätt RESEND_USAGE_API_KEY till en nyckel med Full access."
      );
    } else {
      console.error("Resend metrics request failed", metricsResponse.status, body?.name || "");
    }
    return null;
  }
  const metrics = await metricsResponse.json().catch(() => null);
  const sent = Number(metrics?.totals?.sent);
  if (!Number.isFinite(sent)) return null;
  let limit = RESEND_MONTHLY_EMAIL_LIMIT;
  let resetsAt = null;
  if (usageResponse.ok) {
    const usage = await usageResponse.json().catch(() => null);
    const monthlyLimit = Number(usage?.emails?.monthly?.limit);
    if (Number.isFinite(monthlyLimit) && monthlyLimit > 0) limit = monthlyLimit;
    resetsAt = usage?.emails?.monthly?.resets_at || null;
  }
  return {
    sentThisMonth: sent,
    monthlyLimit: limit,
    resetsAt,
    source: "resend"
  };
};

const CLOUDFLARE_ACCOUNT_ID =
  process.env.CLOUDFLARE_ACCOUNT_ID || "dec1df5726f555bde1a7a449ba177feb";
const CLOUDFLARE_API_TOKEN = process.env.CLOUDFLARE_API_TOKEN || "";
const R2_BACKUP_BUCKET = process.env.R2_BACKUP_BUCKET || "kyrkevent";
const R2_BACKUP_PREFIX = process.env.R2_BACKUP_PREFIX || "postgres-backups/";
const R2_UPLOADS_PREFIX = process.env.R2_UPLOADS_PREFIX || "uploads/";
const BACKUP_OK_HOURS = 26;
const BACKUP_WARN_HOURS = 48;

const emptyBackupTarget = (prefix, extra = {}) => ({
  level: "error",
  prefix,
  latest: null,
  recent: [],
  count: 0,
  totalBytes: 0,
  last7Days: 0,
  truncated: false,
  error: "Kunde inte hämta backupstatus från R2.",
  ...extra
});

const summarizeR2Objects = (objects, prefix, recentLimit) => {
  const files = objects
    .filter((item) => item?.key && !String(item.key).endsWith("/"))
    .map((item) => {
      const key = String(item.key);
      const name = key.startsWith(prefix) ? key.slice(prefix.length) : key;
      return {
        name: name || key,
        lastModified: item.last_modified || null,
        size: Number(item.size) || 0
      };
    })
    .sort((a, b) => {
      const at = a.lastModified ? Date.parse(a.lastModified) : 0;
      const bt = b.lastModified ? Date.parse(b.lastModified) : 0;
      return bt - at;
    });
  const latest = files[0] || null;
  const latestMs = latest?.lastModified ? Date.parse(latest.lastModified) : NaN;
  const ageHours = Number.isFinite(latestMs) ? (Date.now() - latestMs) / 36e5 : null;
  let level = "critical";
  if (latest && ageHours != null && ageHours <= BACKUP_OK_HOURS) level = "ok";
  else if (latest && ageHours != null && ageHours <= BACKUP_WARN_HOURS) level = "warning";
  const weekAgo = Date.now() - 7 * 24 * 36e5;
  const last7Days = files.filter((file) => {
    const ms = file.lastModified ? Date.parse(file.lastModified) : NaN;
    return Number.isFinite(ms) && ms >= weekAgo;
  }).length;
  const totalBytes = files.reduce((sum, file) => sum + (Number(file.size) || 0), 0);
  return {
    level,
    prefix,
    latest,
    recent: files.slice(0, recentLimit),
    count: files.length,
    totalBytes,
    last7Days,
    error: null
  };
};

const listR2Prefix = async (prefix, recentLimit) => {
  const objects = [];
  let cursor = "";
  let truncated = false;
  for (let page = 0; page < 40; page += 1) {
    const params = new URLSearchParams({
      prefix,
      per_page: "1000"
    });
    if (cursor) params.set("cursor", cursor);
    const url =
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(CLOUDFLARE_ACCOUNT_ID)}` +
      `/r2/buckets/${encodeURIComponent(R2_BACKUP_BUCKET)}/objects?${params}`;
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}`,
        "User-Agent": "kyrkevent-bokning"
      }
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.success) {
      const code = body?.errors?.[0]?.code;
      console.error("R2 backup list failed", prefix, response.status, code || "");
      const denied = response.status === 401 || response.status === 403;
      return emptyBackupTarget(prefix, {
        error: denied
          ? "Cloudflare nekade läsning av R2. API-token behöver läsrättighet för R2."
          : "Kunde inte hämta backupstatus från R2."
      });
    }
    if (Array.isArray(body.result)) objects.push(...body.result);
    if (!body.result_info?.is_truncated || !body.result_info?.cursor) {
      truncated = false;
      break;
    }
    truncated = true;
    cursor = body.result_info.cursor;
  }
  return { ...summarizeR2Objects(objects, prefix, recentLimit), truncated };
};

const loadR2BackupStatus = async () => {
  if (!CLOUDFLARE_API_TOKEN) {
    return {
      configured: false,
      bucket: R2_BACKUP_BUCKET,
      database: emptyBackupTarget(R2_BACKUP_PREFIX, { level: "unconfigured", error: null }),
      uploads: emptyBackupTarget(R2_UPLOADS_PREFIX, { level: "unconfigured", error: null })
    };
  }
  const [database, uploads] = await Promise.all([
    listR2Prefix(R2_BACKUP_PREFIX, 8),
    listR2Prefix(R2_UPLOADS_PREFIX, 20)
  ]);
  return {
    configured: true,
    bucket: R2_BACKUP_BUCKET,
    database,
    uploads
  };
};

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

const calcReceiptVatBreakdown = ({ ticketAmount, serviceFee, vatExempt, vatRatePercent }) => {
  const ticket =
    typeof ticketAmount === "number" && Number.isFinite(ticketAmount) ? ticketAmount : 0;
  const fee =
    typeof serviceFee === "number" && Number.isFinite(serviceFee) && serviceFee > 0 ? serviceFee : 0;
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
};

const buildReceiptPriceTable = ({ ticketAmount, serviceFee, vatExempt, vatRatePercent }) => {
  const breakdown = calcReceiptVatBreakdown({ ticketAmount, serviceFee, vatExempt, vatRatePercent });
  const rows = [];
  const ticket =
    typeof ticketAmount === "number" && Number.isFinite(ticketAmount) && ticketAmount > 0
      ? ticketAmount
      : 0;
  if (ticket > 0) {
    rows.push({
      label: "Biljett",
      net: breakdown.ticketNet,
      vatAmount: breakdown.ticketVat,
      vatRatePercent: vatExempt ? 0 : vatRatePercent,
      total: ticket
    });
  }
  const fee =
    typeof serviceFee === "number" && Number.isFinite(serviceFee) && serviceFee > 0 ? serviceFee : 0;
  if (fee > 0) {
    rows.push({
      label: "Serviceavgift",
      net: breakdown.serviceFeeNet,
      vatAmount: breakdown.serviceFeeVat,
      vatRatePercent: SERVICE_FEE_VAT_RATE_PERCENT,
      total: fee
    });
  }
  return { rows, ...breakdown, showVatExemptNote: vatExempt === true && ticket > 0 };
};

const formatReceiptVatAmount = (amount, ratePercent) => {
  const formatted = formatSek(amount);
  if (typeof ratePercent !== "number" || !Number.isFinite(ratePercent)) return formatted;
  return `${formatted} (${ratePercent} %)`;
};

const renderReceiptPriceTableText = (priceTable) => {
  const lines = [
    "────────────────────────────────────────",
    "Beskrivning          Exkl.moms       Moms        Total"
  ];
  for (const row of priceTable.rows) {
    lines.push(
      `${row.label.padEnd(20)} ${formatSek(row.net).padStart(14)} ${formatReceiptVatAmount(row.vatAmount, row.vatRatePercent).padStart(18)} ${formatSek(row.total).padStart(10)}`
    );
  }
  lines.push(
    `${"Totalt att betala".padEnd(20)} ${formatSek(priceTable.netAmount).padStart(14)} ${"".padStart(10)} ${formatSek(priceTable.totalAmount).padStart(10)}`
  );
  if (priceTable.showVatExemptNote) {
    lines.push("* Momsbefriad verksamhet (biljett).");
  }
  lines.push("────────────────────────────────────────");
  return lines;
};

const renderReceiptPriceTableHtml = (priceTable) => {
  const cellStyle = "padding:8px 6px; border-bottom:1px solid #e5e7eb;";
  const headStyle = `${cellStyle} font-weight:600; font-size:13px; color:#374151;`;
  const numStyle = `${cellStyle} text-align:right; white-space:nowrap;`;
  const rowHtml = (cells, { bold = false } = {}) => {
    const weight = bold ? "font-weight:700;" : "";
    return `<tr>${cells
      .map(
        (cell, index) =>
          `<td style="${index === 0 ? cellStyle : numStyle}${weight}">${cell ?? ""}</td>`
      )
      .join("")}</tr>`;
  };
  const bodyRows = priceTable.rows
    .map((row) =>
      rowHtml([
        `<strong>${row.label}</strong>`,
        formatSek(row.net),
        formatReceiptVatAmount(row.vatAmount, row.vatRatePercent),
        formatSek(row.total)
      ])
    )
    .join("");
  const totalRow = rowHtml(
    [
      "<strong>Totalt att betala</strong>",
      `<strong>${formatSek(priceTable.netAmount)}</strong>`,
      "",
      `<strong>${formatSek(priceTable.totalAmount)}</strong>`
    ],
    { bold: true }
  );
  const footnote = priceTable.showVatExemptNote
    ? `<p style="margin:6px 0 0; font-size:12px; color:#64748b;">* Momsbefriad verksamhet (biljett).</p>`
    : "";
  return `
    <table style="border-collapse:collapse; width:100%; max-width:520px; margin-top:4px; font-size:14px;">
      <thead>
        <tr>
          <th style="${headStyle} text-align:left;">Beskrivning</th>
          <th style="${headStyle} text-align:right;">Exkl.moms</th>
          <th style="${headStyle} text-align:right;">Moms</th>
          <th style="${headStyle} text-align:right;">Total</th>
        </tr>
      </thead>
      <tbody>
        ${bodyRows}
        ${totalRow}
      </tbody>
    </table>
    ${footnote}
  `;
};

function formatOrgNumberDisplay(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (digits.length === 10) {
    return `${digits.slice(0, 6)}-${digits.slice(6)}`;
  }
  const trimmed = String(value || "").trim();
  return trimmed || "–";
}

function formatSekPdf(value) {
  return `${(Math.round((Number(value) || 0) * 100) / 100).toLocaleString("sv-SE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })} kr`;
}

function payoutPdfPageMetrics(doc) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  return { left, right, width: right - left };
}

function drawPayoutPdfHorizontalRule(doc, y, color = "#cbd5e1") {
  const { left, width } = payoutPdfPageMetrics(doc);
  doc.save().strokeColor(color).lineWidth(1).moveTo(left, y).lineTo(left + width, y).stroke().restore();
  return y + 10;
}

function drawPayoutPdfSectionTitle(doc, title, y) {
  const { left } = payoutPdfPageMetrics(doc);
  doc.fillColor("#334155").font("Helvetica-Bold").fontSize(11).text(title, left, y, { width: 500 });
  return doc.y + 8;
}

function drawPayoutPdfPartyColumn(doc, { x, width, heading, lines }) {
  const startY = doc.y;
  doc.fillColor("#64748b").font("Helvetica-Bold").fontSize(9).text(heading.toUpperCase(), x, startY, { width });
  let y = startY + 14;
  doc.fillColor("#334155").font("Helvetica").fontSize(10);
  for (const line of lines) {
    if (!line) continue;
    doc.text(line, x, y, { width });
    y = doc.y + 2;
  }
  return Math.max(y, startY + 14);
}

function drawPayoutPdfAmountTable(doc, startY, rows, options = {}) {
  const { left, width } = payoutPdfPageMetrics(doc);
  const labelWidth = width * 0.68;
  const amountWidth = width * 0.32;
  const rowHeight = 18;
  let y = startY;

  doc.save();
  doc.rect(left, y, width, rowHeight).fill("#f1f5f9");
  doc.fillColor("#334155").font("Helvetica-Bold").fontSize(9);
  doc.text("Beskrivning", left + 8, y + 5, { width: labelWidth - 16 });
  doc.text("Belopp", left + labelWidth, y + 5, { width: amountWidth - 8, align: "right" });
  y += rowHeight;

  rows.forEach((row, index) => {
    const isEmphasis = row.emphasis === true;
    const isDeduction = row.deduction === true;
    if (row.divider) {
      y = drawPayoutPdfHorizontalRule(doc, y + 2, "#e2e8f0") - 2;
      return;
    }
    if (index % 2 === 1 && !isEmphasis) {
      doc.rect(left, y, width, rowHeight).fill("#fafafa");
    }
    doc.fillColor(isDeduction ? "#991b1b" : isEmphasis ? "#0f172a" : "#334155");
    doc.font(isEmphasis ? "Helvetica-Bold" : "Helvetica").fontSize(isEmphasis ? 10 : 9.5);
    const amountText = `${isDeduction ? "- " : ""}${formatSekPdf(row.amount)}`;
    doc.text(row.label, left + 8, y + 5, { width: labelWidth - 16 });
    doc.text(amountText, left + labelWidth, y + 5, { width: amountWidth - 8, align: "right" });
    y += rowHeight;
  });

  if (options.totalRow) {
    y = drawPayoutPdfHorizontalRule(doc, y, "#cbd5e1") - 2;
    doc.rect(left, y, width, rowHeight + 2).fill("#eef2ff");
    doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(10);
    doc.text(options.totalRow.label, left + 8, y + 6, { width: labelWidth - 16 });
    doc.text(formatSekPdf(options.totalRow.amount), left + labelWidth, y + 6, {
      width: amountWidth - 8,
      align: "right"
    });
    y += rowHeight + 4;
  }

  doc.restore();
  doc.fillColor("#334155");
  return y + 6;
}

function writeSubscriptionPurchaseReceiptPdf(
  doc,
  {
    orderNumber,
    createdDate,
    productLabel,
    quantity,
    organization,
    buyerOrgNumber,
    fullName,
    unitPriceInclVat,
    netAmount,
    vatAmount,
    totalAmount
  }
) {
  const logoPath = path.resolve(__dirname, "..", "..", "frontend", "public", "kyrkevent2.png");
  if (fs.existsSync(logoPath)) {
    doc.image(logoPath, 50, 50, { width: 120 });
    doc.y = 50 + 55;
    doc.moveDown(1);
  }
  doc.fontSize(20).text("Kvitto", { continued: false });
  doc.moveDown();
  doc.fontSize(11);
  doc.text(`Ordernummer: ${orderNumber}`);
  doc.text(`Datum & tid: ${createdDate.toLocaleString("sv-SE")}`);
  doc.moveDown(0.5);
  doc.fontSize(12).text("Köpare", { underline: true });
  doc.fontSize(11);
  doc.text(`Organisation: ${organization || "–"}`);
  doc.text(`Orgnr: ${formatOrgNumberDisplay(buyerOrgNumber)}`);
  doc.text(`För- och efternamn: ${fullName || "–"}`);
  doc.moveDown(0.5);
  doc.text(`Produkt: ${productLabel}`);
  if (typeof unitPriceInclVat === "number" && Number.isFinite(unitPriceInclVat)) {
    const unitVatAmount = Math.round((unitPriceInclVat * 0.25 / 1.25) * 100) / 100;
    const unitNetAmount = Math.round((unitPriceInclVat - unitVatAmount) * 100) / 100;
    doc.text(`Styckpris (exkl. moms): ${formatSek(unitNetAmount)}`);
    doc.text(`Styckpris (inkl. moms): ${formatSek(unitPriceInclVat)}`);
  }
  if (quantity != null) {
    doc.text(`Antal: ${quantity} st`);
  }
  doc.text(`Summa (exkl. moms): ${formatSek(netAmount)}`);
  doc.text(`Moms (25%): ${formatSek(vatAmount)}`);
  doc.font("Helvetica-Bold").text(`Totalbelopp: ${formatSek(totalAmount)}`);
  doc.font("Helvetica");
  doc.moveDown(0.5);
  doc.text(`Betalningssätt: ${RECEIPT_PAYMENT_METHOD}`);
  doc.moveDown(0.5);
  doc.fontSize(12).text("Säljare", { underline: true });
  doc.fontSize(11);
  doc.text(`Säljare: ${RECEIPT_SELLER}`);
  doc.text(`Orgnr: ${RECEIPT_SELLER_ORG_NUMBER}`);
  doc.text(`VAT-nummer: ${RECEIPT_SELLER_VAT_NUMBER}`);
  doc.text(`Adress: ${RECEIPT_SELLER_ADDRESS}`);
  doc.moveDown();
  doc.fontSize(9).fillColor("#666");
  doc.text("Kontakt: kontakt@lonetec.se", { continued: false });
  doc.text("Lonetec AB – abonnemangskvitto", { continued: false });
  doc.fillColor("#000");
}

function createSubscriptionPurchaseReceiptPdfBuffer(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: "A4" });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    writeSubscriptionPurchaseReceiptPdf(doc, data);
    doc.end();
  });
}

function getSubscriptionPaymentDetails(payload) {
  const type = String(payload?.type || "").toLowerCase();
  if (type === "bas") {
    const qty = Math.min(5, Math.max(1, Math.floor(Number(payload?.quantity)) || 1));
    return {
      purchaseType: "bas",
      quantity: qty,
      amountSek: qty * BAS_PRICE_PER_EVENT,
      productLabel: "Bas-eventkrediter",
      unitPriceInclVat: BAS_PRICE_PER_EVENT
    };
  }
  if (type === "premium") {
    return {
      purchaseType: "premium",
      quantity: null,
      amountSek: premiumAmountFromPayload(payload),
      productLabel: "Premium-abonnemang (1 år)",
      unitPriceInclVat: premiumAmountFromPayload(payload)
    };
  }
  return null;
}

function buildSubscriptionReceiptPdfPayload({ profile, payload, createdDate, orderNumber }) {
  const details = getSubscriptionPaymentDetails(payload);
  if (!details || !profile) {
    return null;
  }
  const fullName = `${profile.first_name || ""} ${profile.last_name || ""}`.trim();
  const organization = String(profile.organization ?? "").trim() || "–";
  const vatAmount = Math.round((details.amountSek * 0.25 / 1.25) * 100) / 100;
  const netAmount = Math.round((details.amountSek - vatAmount) * 100) / 100;
  return {
    orderNumber,
    createdDate: createdDate instanceof Date ? createdDate : new Date(createdDate),
    productLabel: details.productLabel,
    quantity: details.quantity,
    organization,
    buyerOrgNumber: profile.org_number,
    fullName,
    unitPriceInclVat: details.unitPriceInclVat,
    netAmount,
    vatAmount,
    totalAmount: details.amountSek
  };
}

async function sendSubscriptionPurchaseReceiptEmail({
  profile,
  purchaseType,
  quantity,
  amountSek,
  orderNumber,
  createdDate,
  exampleOnly = false
}) {
  if (!resend || !RESEND_FROM || !profile?.email) {
    return;
  }
  const fullName = `${profile.first_name || ""} ${profile.last_name || ""}`.trim();
  const isBas = purchaseType === "bas";
  const productLabel = isBas ? "Bas-eventkrediter" : "Premium-abonnemang (1 år)";
  const payload = isBas ? { type: "bas", quantity } : { type: "premium", amountSek };
  const pdfData = buildSubscriptionReceiptPdfPayload({
    profile,
    payload,
    createdDate,
    orderNumber
  });
  if (!pdfData) {
    return;
  }
  const pdfBuffer = await createSubscriptionPurchaseReceiptPdfBuffer(pdfData);
  let subject = isBas ? "Kvitto – köp av Bas-eventkrediter" : "Kvitto – Premium-abonnemang";
  const filename = isBas ? `kvitto-bas-${orderNumber}.pdf` : `kvitto-premium-${orderNumber}.pdf`;
  let text = [
    `Hej ${fullName || ""}!`,
    "",
    isBas ? "Tack för ditt köp av Bas-eventkrediter." : "Tack för ditt köp av Premium-abonnemang.",
    "",
    "Kvitto finns bifogat som PDF.",
    "",
    "Vänliga hälsningar,",
    RECEIPT_SELLER
  ].join("\n");
  let html = `
    <div style="font-family: Arial, sans-serif; color:#111827;">
      <p>Hej ${fullName || ""}!</p>
      <p>Tack för ditt köp av <strong>${productLabel}</strong>.</p>
      <p>Kvitto finns bifogat som PDF.</p>
      <p style="margin-top:16px;">Vänliga hälsningar,<br/>${RECEIPT_SELLER}</p>
    </div>
  `;
  if (exampleOnly) {
    const banner = applyTestEmailBanner({ subject, text, html });
    subject = banner.subject;
    text = banner.text;
    html = banner.html;
  }
  const sent = await resend.emails.send({
    from: RESEND_FROM,
    to: profile.email,
    subject,
    text,
    html,
    attachments: [
      {
        filename,
        content: pdfBuffer.toString("base64"),
        contentType: "application/pdf"
      }
    ]
  });
  if (sent?.error) {
    return { ok: false, error: "Kunde inte skicka kvitto." };
  }
  return { ok: true };
}

const formatOrderNumber = (date) =>
  date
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

const VISITOR_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const normalizeVisitorId = (value) => {
  const id = String(value || "").trim();
  return VISITOR_ID_RE.test(id) ? id : "";
};

const eventIdFromPaymentPayload = (payload) => {
  if (!payload) return null;
  if (Array.isArray(payload.items) && payload.items[0]?.eventId) {
    return payload.items[0].eventId;
  }
  return payload.eventId || null;
};

const buildActivityCheckoutSummary = (items, extra = {}) => {
  const list = Array.isArray(items) ? items : [];
  const ticketNames = list.map((item) => item.priceName).filter(Boolean);
  const emails = [...new Set(list.map((item) => item.email).filter(Boolean))];
  const names = list.map((item) => item.name).filter(Boolean);
  return {
    ticketCount: list.length,
    tickets: ticketNames.slice(0, 3).join(", ") + (ticketNames.length > 3 ? " …" : ""),
    attendeeCount: names.length,
    email: emails[0] || "",
    ...extra
  };
};

const logEventActivity = async (eventId, activityType, data = {}) => {
  const normalizedEventId = normalizeEventId(eventId);
  if (!normalizedEventId || !activityType) return;
  try {
    const visitorId = normalizeVisitorId(data.visitorId);
    const orderNumber = data.orderNumber ? String(data.orderNumber).trim() : null;
    const paymentId = data.paymentId ? String(data.paymentId).trim() : null;
    const payload = data.payload && typeof data.payload === "object" ? data.payload : {};
    await pool.query(
      `
        INSERT INTO event_activity_log (event_id, visitor_id, activity_type, order_number, payment_id, payload)
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [normalizedEventId, visitorId, activityType, orderNumber, paymentId, JSON.stringify(payload)]
    );
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("Failed to log event activity", error);
  }
};

const ACTIVITY_LOG_RETENTION_DAYS = 90;

const purgeOldActivityLogs = async () => {
  try {
    const result = await pool.query(
      `
        DELETE FROM event_activity_log
        WHERE created_at < NOW() - ($1::int * INTERVAL '1 day')
      `,
      [ACTIVITY_LOG_RETENTION_DAYS]
    );
    const deleted = result.rowCount ?? 0;
    if (deleted > 0) {
      // eslint-disable-next-line no-console
      console.log(
        `Purged ${deleted} activity log entries older than ${ACTIVITY_LOG_RETENTION_DAYS} days`
      );
    }
    return deleted;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("Failed to purge old activity logs", error);
    return 0;
  }
};

const startActivityLogRetention = () => {
  purgeOldActivityLogs().catch(() => {});
  setInterval(
    () => {
      purgeOldActivityLogs().catch(() => {});
    },
    24 * 60 * 60 * 1000
  );
};

const normalizeEventId = (value) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
};

const slugify = (value) =>
  String(value || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

let defaultEventId = null;

const normalizeUsername = (value) => String(value || "").trim().toLowerCase();

const generateEventSuffix = () =>
  Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);

const normalizeQrOrderNumber = (raw) => {
  const digits = String(raw || "").replace(/\D/g, "");
  if (digits.length < 12) {
    return null;
  }
  return digits;
};

const BOOKING_RESOLVED_ORDER_EXPR = `TRIM(COALESCE(b.order_number,
  (SELECT po.payload->>'orderNumber' FROM payment_orders po
   WHERE po.booking_id = b.id OR b.id = ANY(COALESCE(po.booking_ids, ARRAY[]::integer[]))
   LIMIT 1), ''))`;

const CHECKIN_ANSWER_TYPES = new Set(["checkbox", "checkbox_multi", "text", "textarea"]);

const checkInFormAnswers = (customFields, fields) => {
  const values = new Map(
    (Array.isArray(customFields) ? customFields : []).map((entry) => [String(entry?.id), entry?.value])
  );
  const answers = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!CHECKIN_ANSWER_TYPES.has(field.field_type)) continue;
    const label = String(field.label || "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const value = values.get(String(field.id));
    if (field.field_type === "checkbox") {
      if (value === true) answers.push({ label, value: "Ja" });
      continue;
    }
    if (field.field_type === "checkbox_multi") {
      const picked = Array.isArray(value)
        ? value.map((item) => String(item || "").replace(/\s+/g, " ").trim()).filter(Boolean)
        : [];
      if (picked.length) answers.push({ label, value: picked.join("\n") });
      continue;
    }
    const limit = customFieldTextLimit(field.field_type);
    const text =
      field.field_type === "textarea"
        ? String(value ?? "").replace(/\r\n/g, "\n").trim()
        : String(value ?? "").replace(/\s+/g, " ").trim();
    const clipped = limit ? text.slice(0, limit) : text;
    if (clipped) answers.push({ label, value: clipped });
  }
  return answers;
};

const mapCheckInMatchRow = (row, formFields = []) => ({
  id: row.id,
  name: String(row.name || "").trim() || "–",
  ticket: row.ticket != null && String(row.ticket).trim() ? String(row.ticket).trim() : null,
  orderNumber: String(row.resolved_order || "").trim() || null,
  checkedIn: !!row.checked_in_at,
  formAnswers: checkInFormAnswers(row.custom_fields, formFields)
});

const loadCheckInCounts = async (eventId) => {
  const result = await pool.query(
    `
      SELECT
        COUNT(*) FILTER (WHERE checked_in_at IS NOT NULL)::int AS checked_in,
        COUNT(*)::int AS total
      FROM bookings
      WHERE event_id = $1
        AND voided_at IS NULL
        AND LOWER(payment_status) IN ('paid', 'manual', 'external')
    `,
    [eventId]
  );
  return {
    checkedIn: result.rows[0]?.checked_in ?? 0,
    total: result.rows[0]?.total ?? 0
  };
};

const loadCheckInFormFields = async (eventId) => {
  const result = await pool.query(
    `
      SELECT id, label, field_type
      FROM event_custom_fields
      WHERE event_id = $1
      ORDER BY position ASC, id ASC
    `,
    [eventId]
  );
  return result.rows;
};

const ALLOWED_EVENT_VAT_RATES = [6, 12, 25];

const normalizeEventVatRatePercent = (value) => {
  const n = Math.round(Number(value));
  return ALLOWED_EVENT_VAT_RATES.includes(n) ? n : 25;
};

const eventSharedWithUserCondition = (eventAlias, userParam) =>
  `EXISTS (
    SELECT 1 FROM event_shares es
    WHERE es.event_id = ${eventAlias}.id
      AND es.shared_with_user_id = ${userParam}
      AND es.owner_user_id = ${eventAlias}.user_id
  )`;

const eventVisibleToUserCondition = (eventAlias, userParam) =>
  `(${eventAlias}.user_id = ${userParam} OR ${eventSharedWithUserCondition(eventAlias, userParam)} OR EXISTS (SELECT 1 FROM admin_users au WHERE au.id = ${userParam} AND au.is_superadmin = TRUE))`;

const ensureEventOwnership = async (eventId, userId, res) => {
  const resolvedEventId = normalizeEventId(eventId);
  if (!resolvedEventId) {
    res.status(400).json({ ok: false, error: "Missing event" });
    return null;
  }
  const result = await pool.query(
    `SELECT e.id FROM events e WHERE e.id = $1 AND ${eventVisibleToUserCondition("e", "$2")}`,
    [resolvedEventId, userId]
  );
  if (result.rowCount === 0) {
    res.status(403).json({ ok: false, error: "Event access denied" });
    return null;
  }
  return resolvedEventId;
};

const ensureEventOwner = async (eventId, userId, res) => {
  const resolvedEventId = normalizeEventId(eventId);
  if (!resolvedEventId) {
    res.status(400).json({ ok: false, error: "Missing event" });
    return null;
  }
  const result = await pool.query(
    "SELECT id FROM events WHERE id = $1 AND user_id = $2",
    [resolvedEventId, userId]
  );
  if (result.rowCount === 0) {
    res.status(404).json({ ok: false, error: "Eventet hittades inte." });
    return null;
  }
  return resolvedEventId;
};

const MAX_EVENT_SHARES = 25;

const normalizeShareEmail = (value) => String(value || "").trim().toLowerCase();

const isPlausibleShareEmail = (email) =>
  email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

const defaultSectionVisibility = {
  showProgram: false,
  showPlace: false,
  showText: true,
  showSpeakers: false,
  showPartners: false,
  showName: true,
  showEmail: true,
  showPhone: true,
  showCity: true,
  showOrganization: false,
  showTranslate: false,
  showDiscountCode: true,
  sectionLabelProgram: "",
  sectionLabelSpeakers: "",
  sectionLabelPartners: "",
  showFaq: false,
  sectionLabelFaq: "",
  faqText: "",
  faqCollapse: false,
  showGallery: false,
  sectionLabelGallery: "",
  galleryMode: "grid",
  showFormButton: false,
  sectionLabelFormButton: "",
  formButtonWidth: "wide",
  showSocial: false,
  sectionLabelSocial: "",
  socialInstagramUrl: "",
  socialFacebookUrl: "",
  socialLinkedinUrl: "",
  socialShowInstagram: true,
  socialShowFacebook: true,
  socialShowLinkedin: true,
  socialIconStyle: "color",
  socialIconShape: "rounded",
  socialCaption: "",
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
  sectionLabelContact: "",
  contactOrganization: "",
  contactStreet: "",
  contactPostalCode: "",
  contactCity: "",
  contactPhone: "",
  contactEmail: "",
  contactWebsite: "",
  contactNote: "",
  invertContact: false
};

const DEFAULT_SECTION_ORDER = ["text", "formButton", "program", "faq", "form", "speakers", "partners", "gallery", "social", "place", "contact"];
const VALID_SECTION_ORDER_KEYS = new Set(DEFAULT_SECTION_ORDER);
const VALID_SPEAKERS_LAYOUTS = new Set(["grid", "list"]);
const VALID_GALLERY_MODES = new Set(["grid", "slideshow", "marquee"]);
const VALID_SOCIAL_ICON_STYLES = new Set(["color", "mono", "grayscale"]);
const VALID_SOCIAL_ICON_SHAPES = new Set(["circle", "rounded", "square", "plain"]);
const VALID_FORM_BUTTON_WIDTHS = new Set(["wide", "medium", "small"]);

function parseSocialIconStyle(value) {
  const normalized = String(value || "color").toLowerCase();
  return VALID_SOCIAL_ICON_STYLES.has(normalized) ? normalized : "color";
}

function parseSocialIconShape(value) {
  const normalized = String(value || "rounded").toLowerCase();
  return VALID_SOCIAL_ICON_SHAPES.has(normalized) ? normalized : "rounded";
}

function normalizeSocialUrl(value) {
  return normalizeHttpUrl(value).slice(0, 500);
}

function readHttpUrlOrReject(value, res) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const safe = normalizeHttpUrl(raw);
  if (!safe) {
    res.status(400).json({ ok: false, error: "Ange en giltig länk som börjar med https://" });
    return null;
  }
  return safe.slice(0, 500);
}

function parseSpeakersLayout(value) {
  const normalized = String(value || "grid").toLowerCase();
  return VALID_SPEAKERS_LAYOUTS.has(normalized) ? normalized : "grid";
}

const VALID_TRANSLATE_DEFAULT_LANGUAGES = new Set(["sv", "en"]);

function parseTranslateDefaultLanguage(value) {
  const normalized = String(value || "sv").toLowerCase();
  return VALID_TRANSLATE_DEFAULT_LANGUAGES.has(normalized) ? normalized : "sv";
}

function parseGalleryMode(value) {
  const normalized = String(value || "grid").toLowerCase();
  return VALID_GALLERY_MODES.has(normalized) ? normalized : "grid";
}

function parseFormButtonWidth(value) {
  const normalized = String(value || "wide").toLowerCase();
  return VALID_FORM_BUTTON_WIDTHS.has(normalized) ? normalized : "wide";
}

const EVENT_SECTIONS_SELECT = `
  show_program, show_place, show_text, show_speakers, show_partners,
  show_name, show_email, show_phone, show_city, show_organization, show_translate, show_discount_code,
  show_faq, show_gallery, section_order, form_field_order,
  section_label_program, section_label_speakers, section_label_partners, section_label_faq, section_label_gallery,
  faq_text, speakers_layout, translate_default_language, gallery_mode,
  show_form_button, section_label_form_button, form_button_width,
  show_social, section_label_social,
  social_instagram_url, social_facebook_url, social_linkedin_url,
  social_show_instagram, social_show_facebook, social_show_linkedin,
  social_icon_style, social_icon_shape, social_caption,
  faq_collapse,
  invert_text, invert_program, invert_faq, invert_speakers, invert_partners,
  invert_gallery, invert_place, invert_form_button, invert_social,
  show_contact, section_label_contact,
  contact_organization, contact_street, contact_postal_code, contact_city,
  contact_phone, contact_email, contact_website, contact_note, invert_contact
`;

function formatSectionsResponse(row, customIds = []) {
  return {
    showProgram: row.show_program,
    showPlace: row.show_place,
    showText: row.show_text,
    showSpeakers: row.show_speakers,
    showPartners: row.show_partners,
    showName: row.show_name,
    showEmail: row.show_email,
    showPhone: row.show_phone,
    showCity: row.show_city,
    showOrganization: row.show_organization,
    showTranslate: row.show_translate,
    showDiscountCode: row.show_discount_code,
    showFaq: row.show_faq,
    showGallery: row.show_gallery === true,
    sectionOrder: parseSectionOrder(row.section_order),
    formFieldOrder: parseFormFieldOrder(row.form_field_order, customIds),
    sectionLabelProgram: row.section_label_program ?? "",
    sectionLabelSpeakers: row.section_label_speakers ?? "",
    sectionLabelPartners: row.section_label_partners ?? "",
    sectionLabelFaq: row.section_label_faq ?? "",
    sectionLabelGallery: row.section_label_gallery ?? "",
    faqText: sanitizeEventHtml(row.faq_text ?? ""),
    faqCollapse: row.faq_collapse === true,
    speakersLayout: parseSpeakersLayout(row.speakers_layout),
    translateDefaultLanguage: parseTranslateDefaultLanguage(row.translate_default_language),
    galleryMode: parseGalleryMode(row.gallery_mode),
    showFormButton: row.show_form_button === true,
    sectionLabelFormButton: row.section_label_form_button ?? "",
    formButtonWidth: parseFormButtonWidth(row.form_button_width),
    showSocial: row.show_social === true,
    sectionLabelSocial: row.section_label_social ?? "",
    socialInstagramUrl: normalizeHttpUrl(row.social_instagram_url ?? ""),
    socialFacebookUrl: normalizeHttpUrl(row.social_facebook_url ?? ""),
    socialLinkedinUrl: normalizeHttpUrl(row.social_linkedin_url ?? ""),
    socialShowInstagram: row.social_show_instagram !== false,
    socialShowFacebook: row.social_show_facebook !== false,
    socialShowLinkedin: row.social_show_linkedin !== false,
    socialIconStyle: parseSocialIconStyle(row.social_icon_style),
    socialIconShape: parseSocialIconShape(row.social_icon_shape),
    socialCaption: row.social_caption ?? "",
    invertText: row.invert_text === true,
    invertProgram: row.invert_program === true,
    invertFaq: row.invert_faq === true,
    invertSpeakers: row.invert_speakers === true,
    invertPartners: row.invert_partners === true,
    invertGallery: row.invert_gallery === true,
    invertPlace: row.invert_place === true,
    invertFormButton: row.invert_form_button === true,
    invertSocial: row.invert_social === true,
    showContact: row.show_contact === true,
    sectionLabelContact: row.section_label_contact ?? "",
    contactOrganization: row.contact_organization ?? "",
    contactStreet: row.contact_street ?? "",
    contactPostalCode: row.contact_postal_code ?? "",
    contactCity: row.contact_city ?? "",
    contactPhone: row.contact_phone ?? "",
    contactEmail: row.contact_email ?? "",
    contactWebsite: normalizeHttpUrl(row.contact_website ?? ""),
    contactNote: row.contact_note ?? "",
    invertContact: row.invert_contact === true
  };
}

function parseSectionOrder(raw) {
  if (!raw) return [...DEFAULT_SECTION_ORDER];
  try {
    const arr = Array.isArray(raw) ? raw : JSON.parse(raw);
    if (!Array.isArray(arr)) return [...DEFAULT_SECTION_ORDER];
    const result = arr.filter((k) => VALID_SECTION_ORDER_KEYS.has(k));
    // Lägg till saknade nycklar på sin standardposition istället för sist.
    DEFAULT_SECTION_ORDER.forEach((key, defIndex) => {
      if (result.includes(key)) return;
      const preceding = DEFAULT_SECTION_ORDER.slice(0, defIndex).filter((k) => result.includes(k));
      const insertAt =
        preceding.length > 0 ? result.indexOf(preceding[preceding.length - 1]) + 1 : 0;
      result.splice(insertAt, 0, key);
    });
    return result;
  } catch {
    return [...DEFAULT_SECTION_ORDER];
  }
}

const DEFAULT_FORM_FIELD_ORDER = ["name", "email", "city", "phone", "organization", "custom", "discountCode"];
const VALID_FORM_FIELD_BASE_KEYS = new Set(["name", "email", "city", "phone", "organization", "discountCode"]);

function parseCustomOrderToken(key) {
  const match = /^custom:(\d+)(@2)?$/.exec(String(key || "").trim());
  if (!match) return null;
  return {
    id: Number(match[1]),
    beside: match[2] === "@2",
    key: `custom:${match[1]}${match[2] ? "@2" : ""}`
  };
}

function parseFormFieldOrder(raw, customFieldIds = []) {
  const customIds = customFieldIds.map((id) => Number(id)).filter(Number.isFinite);
  const customIdSet = new Set(customIds);
  const normalize = (k) => String(k || "").trim();
  const onlyValid = (key) => {
    if (VALID_FORM_FIELD_BASE_KEYS.has(key)) return true;
    if (key === "custom") return true;
    return parseCustomOrderToken(key) !== null;
  };

  let arr;
  try {
    arr = raw ? (Array.isArray(raw) ? raw : JSON.parse(raw)) : null;
  } catch {
    arr = null;
  }

  const baseDefault = [...DEFAULT_FORM_FIELD_ORDER];
  const initial = Array.isArray(arr) ? arr.map(normalize) : baseDefault;
  const filtered = initial.filter(onlyValid);

  // Expand "custom" placeholder to concrete custom ids (in order)
  const expanded = [];
  filtered.forEach((k) => {
    if (k === "custom") {
      customIds.forEach((id) => expanded.push(`custom:${id}`));
    } else {
      const token = parseCustomOrderToken(k);
      expanded.push(token ? token.key : k);
    }
  });

  // Ensure all base keys exist (keep relative order of expanded)
  const presentBase = new Set(expanded.filter((k) => VALID_FORM_FIELD_BASE_KEYS.has(k)));
  const presentCustom = new Set(
    expanded.map((k) => parseCustomOrderToken(k)?.id).filter((id) => Number.isFinite(id))
  );
  const withMissingBase = [...expanded];
  baseDefault.forEach((k) => {
    if (k === "custom") return;
    if (!presentBase.has(k)) {
      withMissingBase.push(k);
      presentBase.add(k);
    }
  });

  // Ensure all custom fields exist
  customIds.forEach((id) => {
    if (!presentCustom.has(id)) {
      withMissingBase.push(`custom:${id}`);
      presentCustom.add(id);
    }
  });

  // Drop custom ids that no longer exist, and keep at most one token per field.
  // @2 means the field sits in the right column of the previous custom field.
  const seenCustom = new Set();
  const normalized = [];
  let openHalf = false;
  withMissingBase.forEach((k) => {
    if (VALID_FORM_FIELD_BASE_KEYS.has(k)) {
      normalized.push(k);
      openHalf = false;
      return;
    }
    const token = parseCustomOrderToken(k);
    if (!token || !customIdSet.has(token.id) || seenCustom.has(token.id)) return;
    seenCustom.add(token.id);
    if (token.beside && openHalf) {
      normalized.push(`custom:${token.id}@2`);
      openHalf = false;
      return;
    }
    normalized.push(`custom:${token.id}`);
    openHalf = true;
  });
  return normalized;
}

const normalizeCustomFieldType = (value) => {
  const type = String(value || "").trim().toLowerCase();
  if (type === "checkbox") return "checkbox";
  if (type === "checkbox_multi" || type === "checkbox-flerval" || type === "flerval") return "checkbox_multi";
  if (type === "radio" || type === "radioknappar" || type === "radiobutton" || type === "radioknapp") return "radio";
  if (type === "select" || type === "dropdown" || type === "rullgardin" || type === "rullgardinsmeny") return "select";
  if (type === "textarea") return "textarea";
  if (type === "paragraph" || type === "brödtext" || type === "brodtext") return "paragraph";
  if (type === "linebreak" || type === "radbrytning") return "linebreak";
  return "text";
};

const CUSTOM_FIELD_COLUMNS = "id, label, field_type, is_required, is_visible, choice_options, max_choices, min_choices, include_in_confirmation";

const CONFIRMATION_CHOICE_TYPES = new Set([
  "checkbox",
  "checkbox_multi",
  "radio",
  "select",
  "text",
  "textarea"
]);

const customFieldTextLimit = (type) => (type === "textarea" ? 1000 : type === "text" ? 200 : 0);

const buildConfirmationChoiceLines = (fields, customFields) => {
  const values = new Map(
    (Array.isArray(customFields) ? customFields : []).map((entry) => [String(entry?.id), entry?.value])
  );
  const lines = [];
  for (const field of Array.isArray(fields) ? fields : []) {
    if (field?.include_in_confirmation !== true) continue;
    if (!CONFIRMATION_CHOICE_TYPES.has(field.field_type)) continue;
    const label = String(field.label || "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const value = values.get(String(field.id));
    if (field.field_type === "checkbox") {
      if (value === true) lines.push(label);
      continue;
    }
    if (field.field_type === "checkbox_multi") {
      const picked = Array.isArray(value)
        ? value.map((item) => String(item || "").replace(/\s+/g, " ").trim()).filter(Boolean)
        : [];
      if (picked.length) lines.push(`${label}: ${picked.join(", ")}`);
      continue;
    }
    const rawText = String(value ?? "").replace(/\s+/g, " ").trim();
    const limit = customFieldTextLimit(field.field_type);
    const text = limit ? rawText.slice(0, limit) : rawText;
    if (text) lines.push(`${label}: ${text}`);
  }
  return lines;
};

const parseChoiceOptions = (value, optionLimit = 20) => {
  let list = value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return [];
    try {
      list = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  const maxOptions = Math.max(1, Number(optionLimit) || 20);
  const seen = new Set();
  const options = [];
  for (const item of list) {
    const text = String(item ?? "").trim().slice(0, 200);
    if (!text) continue;
    const key = text.toLocaleLowerCase("sv");
    if (seen.has(key)) continue;
    seen.add(key);
    options.push(text);
    if (options.length >= maxOptions) break;
  }
  return options;
};

const parseMaxChoices = (value, optionCount) => {
  const parsed = Number(value);
  const limit = Math.max(1, Number(optionCount) || 1);
  if (!Number.isInteger(parsed) || parsed < 1) return null;
  return Math.min(parsed, limit);
};

const parseMinChoices = (value, optionCount) => {
  const parsed = Number(value);
  const limit = Math.max(0, Number(optionCount) || 0);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return Math.min(parsed, limit);
};

const formatCustomField = (row) => {
  if (!row) return row;
  const optionLimit = row.field_type === "select" ? 50 : 20;
  const options = parseChoiceOptions(row.choice_options, optionLimit);
  const maxChoices =
    row.field_type === "checkbox_multi"
      ? parseMaxChoices(row.max_choices, options.length) || Math.max(options.length, 1)
      : null;
  const minChoices =
    row.field_type === "checkbox_multi"
      ? Math.min(parseMinChoices(row.min_choices ?? 0, options.length) ?? 0, maxChoices)
      : null;
  return {
    id: row.id,
    label: row.label,
    field_type: row.field_type,
    is_required: row.is_required,
    is_visible: row.is_visible,
    options,
    max_choices: maxChoices,
    min_choices: minChoices,
    include_in_confirmation:
      CONFIRMATION_CHOICE_TYPES.has(row.field_type) && row.include_in_confirmation === true
  };
};

const readChoiceFieldConfig = (body, { required, limits = true, optionLimit = 20 }) => {
  const requested = Array.isArray(body?.options)
    ? body.options.map((item) => String(item ?? "").trim().slice(0, 200))
    : [];
  const options = parseChoiceOptions(requested, optionLimit);
  if (required && requested.length > optionLimit) {
    return { ok: false, error: `Högst ${optionLimit} alternativ.` };
  }
  if (required && (requested.length < 2 || requested.some((item) => !item))) {
    return { ok: false, error: "Ange minst två alternativ och fyll i en beskrivning för varje." };
  }
  if (required && options.length !== requested.filter(Boolean).length) {
    return { ok: false, error: "Alternativen måste vara olika." };
  }
  if (!limits) {
    return { ok: true, options, maxChoices: null, minChoices: null };
  }
  const maxChoices = parseMaxChoices(body?.maxChoices, options.length || 1);
  if (required && maxChoices == null) {
    return { ok: false, error: "Ange högst antal som får kryssas i." };
  }
  const minChoices = parseMinChoices(body?.minChoices ?? 0, options.length || 0);
  if (required && minChoices == null) {
    return { ok: false, error: "Ange lägst antal som får kryssas i." };
  }
  if (required && minChoices > maxChoices) {
    return { ok: false, error: "Högst antal måste vara minst lika stort som lägst antal." };
  }
  return { ok: true, options, maxChoices, minChoices };
};

const isCustomFieldVisibleOnForm = (field) => {
  if (!field) return false;
  return field.is_visible !== false;
};

const formatProfileAddress = (profile) => {
  if (!profile) return "";
  const parts = [profile.address, profile.postal_code, profile.city]
    .map((part) => (part != null ? String(part).trim() : ""))
    .filter(Boolean);
  return parts.join(", ");
};

const getSellerInfoForEvent = async (eventId) => {
  if (!eventId) {
    return { name: "", orgNumber: "", address: "" };
  }
  try {
    const result = await pool.query(
      `
        SELECT p.organization, p.org_number, p.address, p.postal_code, p.city
        FROM events e
        JOIN admin_user_profiles p ON p.user_id = e.user_id
        WHERE e.id = $1
      `,
      [eventId]
    );
    const row = result.rows[0];
    if (!row) {
      return { name: "", orgNumber: "", address: "" };
    }
    return {
      name: row.organization && String(row.organization).trim() ? String(row.organization).trim() : "",
      orgNumber: row.org_number && String(row.org_number).trim() ? String(row.org_number).trim() : "",
      address: formatProfileAddress(row)
    };
  } catch {
    return { name: "", orgNumber: "", address: "" };
  }
};

const getSellerNameForEvent = async (eventId) => {
  const info = await getSellerInfoForEvent(eventId);
  return info.name;
};

const getVatExemptForEvent = async (eventId) => {
  const ctx = await getEventVatContext(eventId);
  return ctx.vatExempt;
};

const getEventVatContext = async (eventId) => {
  if (!eventId) {
    return { vatExempt: false, vatRatePercent: 25 };
  }
  try {
    const result = await pool.query(
      `
        SELECT COALESCE(p.vat_exempt, false) AS vat_exempt,
               COALESCE(e.vat_rate_percent, 25) AS vat_rate_percent
        FROM events e
        JOIN admin_user_profiles p ON p.user_id = e.user_id
        WHERE e.id = $1
      `,
      [eventId]
    );
    const row = result.rows[0];
    if (!row) {
      return { vatExempt: false, vatRatePercent: 25 };
    }
    return {
      vatExempt: row.vat_exempt === true,
      vatRatePercent: normalizeEventVatRatePercent(row.vat_rate_percent)
    };
  } catch {
    return { vatExempt: false, vatRatePercent: 25 };
  }
};

const buildReceiptEmail = ({
  name,
  email,
  eventName,
  priceName,
  priceAmount,
  discountedAmount,
  discountPercent,
  serviceFee: serviceFeePayload,
  createdAt,
  sellerName: sellerNamePayload,
  sellerOrgNumber: sellerOrgNumberPayload,
  sellerAddress: sellerAddressPayload,
  orderNumber: orderNumberPayload,
  eventHasPrices: eventHasPricesPayload,
  eventConfirmationNote,
  confirmationChoices,
  vatExempt: vatExemptPayload,
  vatRatePercent: vatRatePercentPayload,
  manualConfirmation
}) => {
  const vatExempt = vatExemptPayload === true;
  const vatRatePercent = normalizeEventVatRatePercent(vatRatePercentPayload);
  const organizerName =
    sellerNamePayload && String(sellerNamePayload).trim()
      ? String(sellerNamePayload).trim()
      : "";
  const sellerName = organizerName || RECEIPT_SELLER;
  const sellerOrgNumber =
    sellerOrgNumberPayload && String(sellerOrgNumberPayload).trim()
      ? String(sellerOrgNumberPayload).trim()
      : "";
  const sellerAddress =
    sellerAddressPayload && String(sellerAddressPayload).trim()
      ? String(sellerAddressPayload).trim()
      : "";
  const createdDate = createdAt instanceof Date ? createdAt : new Date();
  const orderNumber =
    orderNumberPayload && String(orderNumberPayload).trim()
      ? String(orderNumberPayload).trim()
      : formatOrderNumber(createdDate);

  const confirmationNote = confirmationNoteToPlainText(eventConfirmationNote);
  const confirmationNoteHtml = confirmationNoteToEmailHtml(eventConfirmationNote);

  const confirmationChoiceLines = Array.isArray(confirmationChoices)
    ? confirmationChoices.map((line) => String(line || "").trim()).filter(Boolean)
    : [];
  const confirmationChoicesText = confirmationChoiceLines.length
    ? ["Dina val i anmälan:", ...confirmationChoiceLines.map((line) => `• ${line}`), ""]
    : [];
  const confirmationChoicesHtml = confirmationChoiceLines.length
    ? `<p style="margin:0 0 4px;"><strong>Dina val i anmälan:</strong></p><ul style="margin:0 0 16px;padding-left:20px;">${confirmationChoiceLines
        .map((line) => `<li>${escapeHtml(line)}</li>`)
        .join("")}</ul>`
    : "";

  const eventHasPrices = eventHasPricesPayload !== false;
  const hasPrice =
    eventHasPrices &&
    typeof priceAmount === "number" &&
    Number.isFinite(priceAmount);

  if (manualConfirmation === true) {
    const ticketPrice =
      typeof priceAmount === "number" && Number.isFinite(priceAmount) ? formatSek(priceAmount) : "";
    const lines = [
      `Hej ${name || ""}!`,
      "",
      ...(confirmationNote ? [confirmationNote, ""] : []),
      ...confirmationChoicesText,
      eventName ? `Tack för din anmälan till ${eventName}.` : "Tack för din anmälan.",
      "Det här är en bekräftelse. Kvitto ges separat av arrangören.",
      "",
      `Ordernummer: ${orderNumber}`,
      `Datum & tid: ${createdDate.toLocaleString("sv-SE")}`,
      name ? `Namn: ${name}` : null,
      ...(eventName ? [`Event: ${eventName}`] : []),
      ...(organizerName ? [`Arrangör: ${organizerName}`] : []),
      ...(sellerOrgNumber ? [`Organisationsnummer: ${sellerOrgNumber}`] : []),
      ...(sellerAddress ? [`Adress: ${sellerAddress}`] : []),
      ...(priceName ? [`Biljett: ${priceName}`] : []),
      ...(ticketPrice ? [`Pris: ${ticketPrice}`] : []),
      "",
      ...(organizerName ? ["Vänliga hälsningar,", organizerName] : ["Vänliga hälsningar"])
    ].filter((line) => line !== null);
    const detailRows = [
      ["Ordernummer", orderNumber],
      ["Datum & tid", createdDate.toLocaleString("sv-SE")],
      ...(name ? [["Namn", name]] : []),
      ...(eventName ? [["Event", eventName]] : []),
      ...(organizerName ? [["Arrangör", organizerName]] : []),
      ...(sellerOrgNumber ? [["Organisationsnummer", sellerOrgNumber]] : []),
      ...(sellerAddress ? [["Adress", sellerAddress]] : []),
      ...(priceName ? [["Biljett", priceName]] : []),
      ...(ticketPrice ? [["Pris", ticketPrice]] : [])
    ];
    const html = `
    <div style="font-family: Arial, sans-serif; color:#111827;">
      <p>Hej ${name || ""}!</p>
      ${confirmationNoteHtml ? `<div style="margin:0 0 16px;">${confirmationNoteHtml}</div>` : ""}
      ${confirmationChoicesHtml}
      <p>${eventName ? `Tack för din anmälan till <strong>${eventName}</strong>.` : "Tack för din anmälan."}</p>
      <p>Det här är en bekräftelse. Kvitto ges separat av arrangören.</p>
      <table style="border-collapse: collapse; width: 100%; max-width: 520px;">
        <tbody>
          ${detailRows
            .map(
              ([label, value]) => `
            <tr>
              <td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">${label}</td>
              <td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">${value}</td>
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
      <p style="margin-top:16px;">
        Vänliga hälsningar${organizerName ? `<br/>${organizerName}` : ""}
      </p>
    </div>
  `;
    return {
      subject: "Bokningsbekräftelse",
      text: lines.join("\n"),
      html
    };
  }

  if (!hasPrice) {
    const lines = [
      `Hej ${name || ""}!`,
      "",
      ...(confirmationNote ? [confirmationNote, ""] : []),
      ...confirmationChoicesText,
      eventName ? `Tack för din anmälan till ${eventName}.` : "Tack för din anmälan.",
      "",
      `Ordernummer: ${orderNumber}`,
      `Datum & tid: ${createdDate.toLocaleString("sv-SE")}`,
      name ? `Namn: ${name}` : null,
      ...(eventName ? [`Event: ${eventName}`] : []),
      ...(organizerName ? [`Arrangör: ${organizerName}`, ""] : []),
      ...(confirmationNote ? [confirmationNote, ""] : []),
      ...(organizerName
        ? ["Vänliga hälsningar,", organizerName]
        : ["Vänliga hälsningar"])
    ];
    const html = `
    <div style="font-family: Arial, sans-serif; color:#111827;">
      <p>Hej ${name || ""}!</p>
      ${confirmationNoteHtml ? `<div style="margin:0 0 16px;">${confirmationNoteHtml}</div>` : ""}
      ${confirmationChoicesHtml}
      <p>${eventName ? `Tack för din anmälan till <strong>${eventName}</strong>.` : "Tack för din anmälan."}</p>
      <table style="border-collapse: collapse; width: 100%; max-width: 520px;">
        <tbody>
          <tr><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">Ordernummer</td><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">${orderNumber}</td></tr>
          <tr><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">Datum &amp; tid</td><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">${createdDate.toLocaleString("sv-SE")}</td></tr>
          ${
            name
              ? `<tr><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">Namn</td><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">${name}</td></tr>`
              : ""
          }
          ${eventName ? `<tr><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">Event</td><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">${eventName}</td></tr>` : ""}
          ${
            organizerName
              ? `<tr><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">Arrangör</td><td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">${organizerName}</td></tr>`
              : ""
          }
        </tbody>
      </table>
      <p style="margin-top:16px;">
        Vänliga hälsningar${organizerName ? `<br/>${organizerName}` : ""}
      </p>
    </div>
  `;
    return {
      subject: "Bokningsbekräftelse",
      text: lines.join("\n"),
      html
    };
  }

  const ticketAmount = typeof discountedAmount === "number" ? discountedAmount : priceAmount;
  const serviceFee = typeof serviceFeePayload === "number" && serviceFeePayload > 0 ? serviceFeePayload : 0;
  const totalAmount = typeof ticketAmount === "number" ? ticketAmount + serviceFee : null;
  const unitPrice = typeof priceAmount === "number" ? priceAmount : ticketAmount;
  const discountAmount =
    typeof unitPrice === "number" && typeof ticketAmount === "number"
      ? Math.max(0, unitPrice - ticketAmount)
      : null;
  const priceTable = buildReceiptPriceTable({ ticketAmount, serviceFee, vatExempt, vatRatePercent });
  const discountLabel =
    typeof discountPercent === "number" && discountPercent > 0 ? ` (${discountPercent}%)` : "";
  const issuerOrgNumberDisplay = formatOrgNumberDisplay(RECEIPT_SELLER_ORG_NUMBER);

  const lines = [
    `Hej ${name || ""}!`,
    "",
    ...(confirmationNote ? [confirmationNote, ""] : []),
    ...confirmationChoicesText,
    eventName ? `Tack för din bokning till ${eventName}. Här är ditt kvitto:` : "Tack för din bokning. Här är ditt kvitto:",
    "",
    `Ordernummer: ${orderNumber}`,
    `Datum & tid: ${createdDate.toLocaleString("sv-SE")}`,
    ...(eventName ? [`Event: ${eventName}`] : []),
    `Betalning: ${RECEIPT_PAYMENT_METHOD}`,
    `Säljare/Arrangör: ${sellerName}`,
    ...(sellerOrgNumber ? [`Organisationsnummer: ${sellerOrgNumber}`] : []),
    ...(priceName ? [`Biljett: ${priceName}`] : []),
    ...(discountAmount ? [`Rabatt${discountLabel}: -${formatSek(discountAmount)}`, ""] : [""]),
    ...renderReceiptPriceTableText(priceTable),
    "",
    "Biljett såld genom:",
    RECEIPT_ISSUER,
    ...(issuerOrgNumberDisplay && issuerOrgNumberDisplay !== "–"
      ? [`Organisationsnummer: ${issuerOrgNumberDisplay}`]
      : []),
    "",
    ...(organizerName ? ["Vänliga hälsningar,", organizerName] : ["Vänliga hälsningar"])
  ].filter(Boolean);

  const metaHtmlRows = [
    ["Ordernummer", orderNumber],
    ["Datum & tid", createdDate.toLocaleString("sv-SE")],
    ...(eventName ? [["Event", eventName]] : []),
    ["Betalning", RECEIPT_PAYMENT_METHOD],
    ["Säljare/Arrangör", sellerName],
    ...(sellerOrgNumber ? [["Organisationsnummer", sellerOrgNumber]] : []),
    ...(priceName ? [["Biljett", priceName]] : []),
    ...(discountAmount
      ? [[`Rabatt${discountLabel}`, `-${formatSek(discountAmount)}`]]
      : [])
  ];

  const issuerNoteRows = [
    ["Biljett såld genom", RECEIPT_ISSUER],
    ...(issuerOrgNumberDisplay && issuerOrgNumberDisplay !== "–"
      ? [["Organisationsnummer", issuerOrgNumberDisplay]]
      : [])
  ];

  const html = `
    <div style="font-family: Arial, sans-serif; color:#111827;">
      <p>Hej ${name || ""}!</p>
      ${confirmationNoteHtml ? `<div style="margin:0 0 16px;">${confirmationNoteHtml}</div>` : ""}
      ${confirmationChoicesHtml}
      <p>Tack för din bokning. Här är ditt kvitto för hela bokningen (har du flera biljetter, är de inkluderade i kvittot nedan):</p>
      <table style="border-collapse: collapse; width: 100%; max-width: 520px;">
        <tbody>
          ${metaHtmlRows
            .map(
              ([label, value]) => `
            <tr>
              <td style="padding:6px 8px; border-bottom:1px solid #e5e7eb;">${label}</td>
              <td style="padding:6px 8px; border-bottom:1px solid #e5e7eb; text-align:right; font-weight:600;">
                ${value}
              </td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
      <div style="border-top:2px solid #e5e7eb; margin:14px 0 10px; max-width:520px;"></div>
      ${renderReceiptPriceTableHtml(priceTable)}
      <div style="border-top:2px solid #e5e7eb; margin:14px 0 10px; max-width:520px;"></div>
      <table style="border-collapse: collapse; width: 100%; max-width: 520px; margin-top: 12px; font-size: 12px; color: #64748b;">
        <tbody>
          ${issuerNoteRows
            .map(
              ([label, value]) => `
            <tr>
              <td style="padding:3px 8px;">${label}</td>
              <td style="padding:3px 8px; text-align:right; font-style: italic; font-weight: 400;">
                ${value}
              </td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
      <p style="margin-top:16px;">
        Vänliga hälsningar${organizerName ? `<br/>${organizerName}` : ""}
      </p>
    </div>
  `;

  return {
    subject: "Bokningsbekräftelse & kvitto",
    text: lines.join("\n"),
    html
  };
};

const escapeIcsText = (value) =>
  String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");

const dateOnlyToIcs = (dateStr) => String(dateStr || "").replace(/-/g, "");

const addDaysToDateOnly = (dateStr, days) => {
  const match = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return toDateOnlyString(dt);
};

const buildEventIcs = ({
  uid,
  eventName,
  startDate,
  endDate,
  location,
  description
}) => {
  const dtStart = dateOnlyToIcs(startDate);
  const dtEndExclusive = addDaysToDateOnly(endDate || startDate, 1);
  if (!dtStart || !dtEndExclusive) {
    return null;
  }
  const dtStamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Kyrkevent//Bokning//SV",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(uid)}`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;VALUE=DATE:${dtStart}`,
    `DTEND;VALUE=DATE:${dateOnlyToIcs(dtEndExclusive)}`,
    `SUMMARY:${escapeIcsText(eventName || "Event")}`
  ];
  if (location) {
    lines.push(`LOCATION:${escapeIcsText(location)}`);
  }
  if (description) {
    lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
};

const getEventCalendarData = async (eventId) => {
  if (!eventId) {
    return null;
  }
  try {
    const result = await pool.query(
      `
        SELECT e.name, e.event_start_date, e.event_end_date, e.confirmation_note,
               p.address AS place_address, p.description AS place_description
        FROM events e
        LEFT JOIN place_settings p ON p.event_id = e.id
        WHERE e.id = $1
      `,
      [eventId]
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    const startDate = toDateOnlyString(row.event_start_date);
    if (!startDate) {
      return null;
    }
    const endDate = toDateOnlyString(row.event_end_date) || startDate;
    const placeDescription =
      row.place_description && String(row.place_description).trim()
        ? String(row.place_description).trim()
        : "";
    return {
      eventName: row.name || "Event",
      startDate,
      endDate,
      location: String(row.place_address || "").trim(),
      placeDescription
    };
  } catch {
    return null;
  }
};

const sendReceiptEmail = async (payload) => {
  if (!resend || !RESEND_FROM || !payload?.email) {
    return {
      ok: false,
      error: !payload?.email ? "Saknar e-postadress." : "E-post är inte konfigurerat."
    };
  }
  try {
    const createdAtFallback =
      payload.createdAt instanceof Date
        ? payload.createdAt
        : payload.createdAt
          ? new Date(payload.createdAt)
          : new Date();
    const resolvedOrderNumber =
      payload.orderNumber && String(payload.orderNumber).trim()
        ? String(payload.orderNumber).trim()
        : formatOrderNumber(createdAtFallback);

    /** @type {Array<{filename: string; content: string; contentType?: string; contentId?: string}>} */
    const attachments = [];

    let orderQrBuffer = null;
    try {
      orderQrBuffer = await QRCode.toBuffer(String(resolvedOrderNumber), {
        type: "png",
        width: 220,
        margin: 2,
        errorCorrectionLevel: "M"
      });
    } catch (qrErr) {
      orderQrBuffer = null;
      // eslint-disable-next-line no-console
      console.error("Failed to generate order QR code", qrErr);
    }

    let vatExempt = payload.vatExempt === true;
    let vatRatePercent = normalizeEventVatRatePercent(payload.vatRatePercent);
    let sellerName = payload.sellerName;
    let sellerOrgNumber = payload.sellerOrgNumber;
    let sellerAddress = payload.sellerAddress;
    if (payload.eventId) {
      const vatCtx = await getEventVatContext(payload.eventId);
      vatExempt = vatCtx.vatExempt;
      vatRatePercent = vatCtx.vatRatePercent;
      const sellerInfo = await getSellerInfoForEvent(payload.eventId);
      if (!sellerName && sellerInfo.name) sellerName = sellerInfo.name;
      if (!sellerOrgNumber && sellerInfo.orgNumber) sellerOrgNumber = sellerInfo.orgNumber;
      if (!sellerAddress && sellerInfo.address) sellerAddress = sellerInfo.address;
    }

    let confirmationChoices = Array.isArray(payload.confirmationChoices)
      ? payload.confirmationChoices.map((line) => String(line || "").trim()).filter(Boolean)
      : [];
    if (payload.eventId && payload.customFields != null) {
      try {
        let storedFields = payload.customFields;
        if (typeof storedFields === "string") {
          try {
            storedFields = JSON.parse(storedFields);
          } catch {
            storedFields = [];
          }
        }
        const confirmationFields = await loadCustomFieldsForEvent(payload.eventId);
        confirmationChoices = buildConfirmationChoiceLines(confirmationFields, storedFields);
      } catch (choiceError) {
        // eslint-disable-next-line no-console
        console.error("Failed to build confirmation field lines", choiceError);
      }
    }

    const message = buildReceiptEmail({
      ...payload,
      sellerName,
      sellerOrgNumber,
      sellerAddress,
      orderNumber: resolvedOrderNumber,
      vatExempt,
      vatRatePercent,
      confirmationChoices
    });

    if (orderQrBuffer) {
      attachments.push({
        filename: "order-qr.png",
        content: orderQrBuffer.toString("base64"),
        contentType: "image/png",
        contentId: ORDER_NUMBER_QR_CONTENT_ID
      });
    }

    const calendarData = payload.exampleCalendar?.startDate
      ? payload.exampleCalendar
      : await getEventCalendarData(payload.eventId);
    if (calendarData) {
      const descriptionParts = [
        payload.priceName ? `Biljett: ${payload.priceName}` : null,
        `Ordernummer: ${resolvedOrderNumber}`,
        calendarData.placeDescription || null
      ].filter(Boolean);
      const icsContent = buildEventIcs({
        uid: `kyrkevent-event-${payload.eventId}-${resolvedOrderNumber}`,
        eventName: payload.eventName || calendarData.eventName,
        startDate: calendarData.startDate,
        endDate: calendarData.endDate,
        location: calendarData.location,
        description: descriptionParts.join("\n")
      });
      if (icsContent) {
        attachments.push({
          filename: "event.ics",
          content: Buffer.from(icsContent, "utf-8").toString("base64"),
          contentType: "text/calendar; charset=UTF-8"
        });
        message.text +=
          "\n\nEn kalenderfil (event.ics) är bifogad så att du enkelt kan lägga till eventet i din kalender.";
        message.html += `<p style="margin-top:16px;">En kalenderfil (<strong>event.ics</strong>) är bifogad så att du enkelt kan lägga till eventet i din kalender.</p>`;
      }
    }

    const ticketNoteText = orderQrBuffer
      ? "Detta e-postmeddelande och den bifogade QR-koden gäller som biljett och ska visas vid eventuell incheckning."
      : "Detta e-postmeddelande gäller som biljett och ska visas vid eventuell incheckning.";

    message.text += `\n\n${ticketNoteText}`;

    const ticketBlockHtml = orderQrBuffer
      ? `<div style="margin-top:28px;padding-top:20px;border-top:1px solid #e5e7eb;text-align:left;">
      <p style="margin:0 0 12px;font-size:14px;color:#374151;line-height:1.5;">Detta e-postmeddelande och QR-koden nedan gäller som biljett och ska visas vid eventuell incheckning.</p>
      <img src="cid:${ORDER_NUMBER_QR_CONTENT_ID}" width="200" height="200" alt="" role="presentation" style="display:block;max-width:100%;height:auto;border:0;outline:none;" />
    </div>`
      : `<div style="margin-top:28px;padding-top:20px;border-top:1px solid #e5e7eb;text-align:left;">
      <p style="margin:0;font-size:14px;color:#374151;line-height:1.5;">Detta e-postmeddelande gäller som biljett och ska visas vid eventuell incheckning.</p>
    </div>`;

    message.html += ticketBlockHtml;

    const footerLine = "Använd kyrkevent.se för att skapa anmälningar till dina evenemang.";
    const footerBase = String(primaryFrontendUrl || "https://www.kyrkevent.se").replace(/\/+$/, "");
    const footerEventId = Number(payload.eventId);
    const footerClickUrl = `${footerBase}/go/site${
      Number.isInteger(footerEventId) && footerEventId > 0 ? `?e=${footerEventId}` : ""
    }`;
    message.text += `\n\n${footerLine}\n${footerClickUrl}`;
    message.html += `<p style="margin-top:28px;font-size:12px;line-height:1.5;color:#9ca3af;">Använd <a href="${footerClickUrl}" style="color:#9ca3af;text-decoration:underline;">kyrkevent.se</a> för att skapa anmälningar till dina evenemang.</p>`;

    if (payload.exampleOnly === true) {
      const banner = applyTestEmailBanner(message);
      message.subject = banner.subject;
      message.text = banner.text;
      message.html = banner.html;
    }

    const sent = await resend.emails.send({
      from: RESEND_FROM,
      to: payload.email,
      subject: message.subject,
      text: message.text,
      html: message.html,
      ...(attachments.length > 0 ? { attachments } : {})
    });
    if (payload.exampleOnly === true && sent?.error) {
      console.error("Failed to send receipt email", sent.error?.name || "");
      return { ok: false, error: "Kunde inte skicka testmail." };
    }
    if (payload.eventId && payload.exampleOnly !== true) {
      await logEventActivity(payload.eventId, "email_sent", {
        orderNumber: resolvedOrderNumber,
        payload: {
          email: payload.email,
          eventName: payload.eventName || "",
          ticket: payload.priceName || "",
          amount: payload.discountedAmount ?? payload.priceAmount ?? null,
          serviceFee: payload.serviceFee ?? 0
        }
      });
    }
    return { ok: true };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("Failed to send receipt email", error);
    return { ok: false, error: "Kunde inte skicka kvitto." };
  }
};

const DEMO_REQUEST_EMAIL = process.env.DEMO_REQUEST_EMAIL || "jacob@ceder.se";
const DEMO_TOKEN_MAX_MS = 2 * 60 * 60 * 1000;
const DEMO_EMAIL_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DEMO_GLOBAL_MAX = 30;
const DEMO_GLOBAL_WINDOW_MS = 60 * 60 * 1000;
const demoTokens = new Map();
const demoRecentEmails = new Map();
const demoSentAt = [];

const pruneDemoGuards = (now) => {
  for (const [token, entry] of demoTokens) {
    if (now - entry.issuedAt > DEMO_TOKEN_MAX_MS) demoTokens.delete(token);
  }
  for (const [email, sentAt] of demoRecentEmails) {
    if (now - sentAt > DEMO_EMAIL_COOLDOWN_MS) demoRecentEmails.delete(email);
  }
  while (demoSentAt.length && now - demoSentAt[0] > DEMO_GLOBAL_WINDOW_MS) {
    demoSentAt.shift();
  }
  if (demoTokens.size > 2000) {
    const oldest = [...demoTokens.entries()]
      .sort((a, b) => a[1].issuedAt - b[1].issuedAt)
      .slice(0, demoTokens.size - 2000);
    for (const [token] of oldest) demoTokens.delete(token);
  }
};

const escapeHtml = (value) =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

app.get("/demo-request-token", demoTokenLimiter, (req, res) => {
  const now = Date.now();
  pruneDemoGuards(now);
  const token = crypto.randomBytes(24).toString("hex");
  demoTokens.set(token, { issuedAt: now, code: createDemoCaptchaCode(), attempts: 0 });
  res.json({ ok: true, token });
});

app.get("/demo-request-captcha/:token", demoTokenLimiter, (req, res) => {
  const token = String(req.params.token || "");
  const entry = demoTokens.get(token);
  if (!entry) {
    res.status(404).end();
    return;
  }
  res.set("Content-Type", "image/png");
  res.set("Cache-Control", "no-store");
  res.send(createDemoCaptchaPng(entry.code));
});

app.post("/demo-request", demoRequestLimiter, demoRequestDailyLimiter, async (req, res) => {
  const body = req.body || {};
  const honeypot = String(body.website || "").trim();
  if (honeypot) {
    res.json({ ok: true });
    return;
  }
  const name = String(body.name || "").trim();
  const email = String(body.email || "").trim();
  const phone = String(body.phone || "").trim();
  const about = String(body.about || "").trim();
  const token = String(body.token || "").trim();
  const now = Date.now();
  pruneDemoGuards(now);
  const entry = demoTokens.get(token);
  if (!entry) {
    res.status(400).json({ ok: false, error: "Ladda om sidan och försök igen." });
    return;
  }
  const age = now - entry.issuedAt;
  if (age > DEMO_TOKEN_MAX_MS) {
    demoTokens.delete(token);
    res.status(400).json({ ok: false, error: "Ladda om sidan och försök igen." });
    return;
  }
  if (!captchaMatches(entry.code, body.captcha)) {
    entry.attempts += 1;
    if (entry.attempts >= 5) {
      demoTokens.delete(token);
      res.status(400).json({ ok: false, error: "Koden stämmer inte. Hämta en ny kod.", refresh: true });
      return;
    }
    res.status(400).json({ ok: false, error: "Koden stämmer inte. Försök igen." });
    return;
  }
  const emailKey = email.toLowerCase();
  if (demoRecentEmails.has(emailKey)) {
    res.status(429).json({
      ok: false,
      error: "Vi har redan tagit emot en förfrågan från den här e-postadressen."
    });
    return;
  }
  if (demoSentAt.length >= DEMO_GLOBAL_MAX) {
    res.status(429).json({ ok: false, error: "För många förfrågningar just nu. Försök igen senare." });
    return;
  }
  if (!name || name.length > 120) {
    res.status(400).json({ ok: false, error: "Ange ditt namn." });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    res.status(400).json({ ok: false, error: "Ange en giltig e-postadress." });
    return;
  }
  if (!phone || phone.length > 40) {
    res.status(400).json({ ok: false, error: "Ange ett telefonnummer." });
    return;
  }
  if (about.length > 1000) {
    res.status(400).json({ ok: false, error: "Texten får vara högst 1000 tecken." });
    return;
  }
  if (!resend || !RESEND_FROM) {
    res.status(500).json({ ok: false, error: "E-post är inte konfigurerat." });
    return;
  }
  try {
    const sent = await resend.emails.send({
      from: RESEND_FROM,
      to: DEMO_REQUEST_EMAIL,
      replyTo: email,
      subject: "Önskemål om live-demo – Kyrkevent",
      text: [
        "Någon vill ha en live-demo om hur systemet fungerar för att komma igång.",
        "",
        `Namn: ${name}`,
        `E-post: ${email}`,
        `Telefon: ${phone}`,
        `Organisation eller annan information: ${about || "–"}`
      ].join("\n"),
      html: `
        <p>Någon vill ha en live-demo om hur systemet fungerar för att komma igång.</p>
        <p><strong>Namn:</strong> ${escapeHtml(name)}<br/>
        <strong>E-post:</strong> ${escapeHtml(email)}<br/>
        <strong>Telefon:</strong> ${escapeHtml(phone)}<br/>
        <strong>Organisation eller annan information:</strong> ${escapeHtml(about || "–")}</p>
      `
    });
    if (sent?.error) {
      const message = sent.error.message || "Kunde inte skicka förfrågan.";
      // eslint-disable-next-line no-console
      console.error("Failed to send demo request", sent.error);
      res.status(500).json({ ok: false, error: message });
      return;
    }
    demoTokens.delete(token);
    demoRecentEmails.set(emailKey, Date.now());
    demoSentAt.push(Date.now());
    res.json({ ok: true });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("Failed to send demo request", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka förfrågan. Försök igen." });
  }
});

app.get("/", (req, res) => {
  res.json({
    ok: true,
    message: "Backend is running.",
    endpoints: ["/health", "/db"]
  });
});

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});

app.get("/db", async (req, res) => {
  try {
    const result = await pool.query("SELECT NOW() AS now");
    res.json({ ok: true, now: result.rows[0].now });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Database connection failed" });
  }
});

app.get("/events", async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT id, slug, name, theme, created_at FROM events ORDER BY created_at DESC, id DESC"
    );
    res.json({ ok: true, events: result.rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load events" });
  }
});

function toDateOnlyString(v) {
  if (v == null) return null;
  if (typeof v === "string") {
    const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[0] : null;
  }
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    const y = v.getUTCFullYear();
    const m = String(v.getUTCMonth() + 1).padStart(2, "0");
    const d = String(v.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return null;
}

function formatEventDates(row) {
  if (!row) return row;
  const out = { ...row };
  if (Object.prototype.hasOwnProperty.call(out, "event_start_date")) out.event_start_date = toDateOnlyString(out.event_start_date);
  if (Object.prototype.hasOwnProperty.call(out, "event_end_date")) out.event_end_date = toDateOnlyString(out.event_end_date);
  if (Object.prototype.hasOwnProperty.call(out, "registration_deadline")) out.registration_deadline = toDateOnlyString(out.registration_deadline);
  return out;
}

const getParticipantCountForEvent = async (eventId) => {
  const resolvedEventId = normalizeEventId(eventId);
  if (!resolvedEventId) return 0;
  const result = await pool.query(
    `
      SELECT COUNT(*)::int AS count
      FROM bookings
      WHERE event_id = $1
        AND payment_status IN ('manual', 'paid', 'external')
    `,
    [resolvedEventId]
  );
  return result.rows[0]?.count ?? 0;
};

const parseMaxQuantity = (value) => {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return { ok: false, error: "Ogiltigt antal biljetter." };
  }
  const qty = Math.floor(parsed);
  if (qty <= 0) {
    return { ok: true, value: null };
  }
  return { ok: true, value: qty };
};

const loadPricesWithAvailability = async (eventId) => {
  const [pricesResult, soldResult] = await Promise.all([
    pool.query(
      "SELECT id, name, amount, description, position, max_quantity, is_active, sales_start_date::text AS sales_start_date, sales_end_date::text AS sales_end_date, show_sales_end_on_card, price_steps FROM prices WHERE event_id = $1 ORDER BY position ASC, id ASC",
      [eventId]
    ),
    pool.query(
      `
        SELECT ticket, COUNT(*)::int AS count
        FROM bookings
        WHERE event_id = $1
          AND payment_status IN ('manual', 'paid', 'external')
          AND voided_at IS NULL
        GROUP BY ticket
      `,
      [eventId]
    )
  ]);
  const soldByTicket = new Map(soldResult.rows.map((row) => [row.ticket, row.count]));
  return pricesResult.rows.map((price) => {
    const maxQuantity =
      price.max_quantity == null || Number(price.max_quantity) <= 0
        ? null
        : Number(price.max_quantity);
    const soldCount = soldByTicket.get(price.name) || 0;
    const salesStartDate = toDateOnlyString(price.sales_start_date);
    const salesEndDate = toDateOnlyString(price.sales_end_date);
    const priceSteps = normalizeStoredPriceSteps(price.price_steps);
    return {
      id: price.id,
      name: price.name,
      amount: price.amount,
      description: price.description,
      position: price.position,
      max_quantity: maxQuantity,
      sold_count: soldCount,
      remaining: maxQuantity == null ? null : Math.max(0, maxQuantity - soldCount),
      is_active: price.is_active !== false,
      sales_start_date: salesStartDate,
      on_sale: isTicketOnSale(salesStartDate),
      sales_end_date: salesEndDate,
      sales_open: isTicketSalesOpen(salesEndDate),
      show_sales_end_on_card: price.show_sales_end_on_card === true,
      price_steps: priceSteps,
      current_amount: effectiveTicketAmount(price.amount, priceSteps)
    };
  });
};

const normalizeStoredPriceSteps = (value) => {
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch (error) {
      list = [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((step) => ({
      date: toDateOnlyString(step?.date),
      amount: Math.round(Number(step?.amount))
    }))
    .filter((step) => step.date && Number.isFinite(step.amount))
    .sort((a, b) => a.date.localeCompare(b.date));
};

const effectiveTicketAmount = (baseAmount, steps) => {
  let current = Math.round(Number(baseAmount));
  const today = todayDateStr();
  for (const step of steps || []) {
    if (step.date <= today) current = step.amount;
  }
  return current;
};

const parsePriceSteps = (value, baseAmount, windowStart, windowEnd) => {
  if (value == null || value === "") {
    return { ok: true, value: [] };
  }
  let list = value;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch (error) {
      return { ok: false, error: "Ogiltig prisstege." };
    }
  }
  if (!Array.isArray(list)) {
    return { ok: false, error: "Ogiltig prisstege." };
  }
  if (list.length > 4) {
    return { ok: false, error: "Prisstegen kan ha högst fyra höjningar." };
  }
  const steps = [];
  let previousAmount = Math.round(Number(baseAmount));
  let previousDate = "";
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i] || {};
    const date = parseDate(String(item.date || ""));
    if (!date) {
      return { ok: false, error: `Ange datum för höjning ${i + 1}.` };
    }
    if (date < todayDateStr()) {
      return { ok: false, error: "Datumet i prisstegen kan inte ha passerat." };
    }
    if (windowStart && date < windowStart) {
      return { ok: false, error: "Prishöjningen måste ligga på eller efter aktiveringsdagen." };
    }
    if (windowEnd && date > windowEnd) {
      return { ok: false, error: "Prishöjningen måste ligga på eller före sista köpdag." };
    }
    if (previousDate && date <= previousDate) {
      return {
        ok: false,
        error: "Datumen i prisstegen måste komma efter varandra. Samma dag kan inte användas två gånger."
      };
    }
    const amount = Number(item.amount);
    if (!Number.isFinite(amount)) {
      return { ok: false, error: `Ange pris för höjning ${i + 1}.` };
    }
    const rounded = Math.round(amount);
    if (rounded <= previousAmount) {
      return { ok: false, error: "Varje pris i prisstegen måste vara högre än priset före." };
    }
    steps.push({ date, amount: rounded });
    previousAmount = rounded;
    previousDate = date;
  }
  return { ok: true, value: steps };
};

const priceStepCapViolation = async (steps, { eventId, priceId } = {}) => {
  const cap = getTicketPriceCap();
  if (cap == null || !steps || steps.length === 0) return null;
  const exempt = new Set();
  if (priceId != null && eventId != null) {
    const existing = await pool.query(
      "SELECT amount, price_steps FROM prices WHERE id = $1 AND event_id = $2",
      [priceId, eventId]
    );
    if (existing.rowCount > 0) {
      exempt.add(Math.round(Number(existing.rows[0].amount)));
      for (const step of normalizeStoredPriceSteps(existing.rows[0].price_steps)) {
        exempt.add(step.amount);
      }
    }
  }
  for (const step of steps) {
    if (step.amount > cap && !exempt.has(step.amount)) {
      return {
        ok: false,
        code: "ticket_price_cap",
        maxAmount: cap,
        error: `Biljettpriset får högst vara ${cap} kr.`
      };
    }
  }
  return null;
};

const parseSalesEndDate = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") {
    return { ok: true, value: null };
  }
  const parsed = parseDate(String(value));
  if (!parsed) {
    return { ok: false, error: "Ogiltigt sista köpdatum." };
  }
  return { ok: true, value: parsed };
};

const parseSalesStartDate = (value, unchangedDate) => {
  const parsed = parseSalesEndDate(value);
  if (!parsed.ok) return { ok: false, error: "Ogiltig aktiveringsdag." };
  if (!parsed.value) return parsed;
  const kept = toDateOnlyString(unchangedDate);
  if (kept && parsed.value === kept) return parsed;
  if (parsed.value < todayDateStr()) {
    return { ok: false, error: "Aktiveringsdag kan inte ha passerat." };
  }
  return parsed;
};

const isTicketSalesOpen = (salesEndDate) => {
  const end = toDateOnlyString(salesEndDate);
  if (!end) return true;
  return todayDateStr() <= end;
};

const isTicketOnSale = (salesStartDate) => {
  const start = toDateOnlyString(salesStartDate);
  if (!start) return true;
  return todayDateStr() >= start;
};

const ticketSalesClosedError = (ticketName) =>
  `Biljetten "${ticketName}" går inte längre att köpa.`;

const parseIsActive = (value) => {
  if (value === false || value === "false" || value === 0 || value === "0") {
    return false;
  }
  return true;
};

const applyCatalogTicket = async (payload) => {
  const prices = await loadPricesWithAvailability(payload.eventId);
  if (prices.length === 0) {
    return {
      ok: true,
      payload: {
        ...payload,
        priceName: payload.priceName || "Anmälan",
        priceAmount: 0,
        priceId: ""
      }
    };
  }
  const active = prices.filter(
    (price) => price.is_active && price.sales_open !== false && price.on_sale !== false
  );
  const requestedId = payload.priceId != null ? String(payload.priceId).trim() : "";
  const requestedName = String(payload.priceName || "").trim();
  let match = null;
  if (requestedId) {
    match = active.find((price) => String(price.id) === requestedId) || null;
  }
  if (!match && requestedName) {
    const named = active.filter((price) => price.name === requestedName);
    match = named.find((price) => price.remaining == null || price.remaining > 0) || named[0] || null;
  }
  if (!match) {
    const inactiveOrSold = prices.find(
      (price) =>
        (requestedId && String(price.id) === requestedId) ||
        (requestedName && price.name === requestedName)
    );
    if (inactiveOrSold && inactiveOrSold.on_sale === false) {
      return { ok: false, error: `Biljetten "${inactiveOrSold.name}" är inte tillgänglig.` };
    }
    if (inactiveOrSold && inactiveOrSold.sales_open === false) {
      return { ok: false, error: ticketSalesClosedError(inactiveOrSold.name) };
    }
    if (inactiveOrSold && inactiveOrSold.is_active === false) {
      return { ok: false, error: `Biljetten "${inactiveOrSold.name}" är inte tillgänglig.` };
    }
    return { ok: false, error: "Välj ett giltigt biljettalternativ." };
  }
  return {
    ok: true,
    payload: {
      ...payload,
      priceId: String(match.id),
      priceName: match.name,
      priceAmount: Number(match.current_amount ?? match.amount)
    }
  };
};

const applyCatalogTickets = async (items) => {
  const resolved = [];
  for (const item of items || []) {
    const catalog = await applyCatalogTicket(item);
    if (!catalog.ok) {
      return catalog;
    }
    resolved.push(catalog.payload);
  }
  return { ok: true, items: resolved };
};

const checkTicketCapacities = async (eventId, requestedItems) => {
  const requestedByName = {};
  for (const item of requestedItems || []) {
    const name = String(item?.priceName || item?.ticket || "").trim();
    if (!name) continue;
    requestedByName[name] = (requestedByName[name] || 0) + 1;
  }
  if (Object.keys(requestedByName).length === 0) {
    return { ok: true };
  }
  const prices = await loadPricesWithAvailability(eventId);
  if (prices.length === 0) {
    return { ok: true };
  }
  const byName = new Map();
  for (const price of prices) {
    const existing = byName.get(price.name);
    if (!existing || (price.is_active && !existing.is_active)) {
      byName.set(price.name, price);
    }
  }
  for (const [ticketName, requested] of Object.entries(requestedByName)) {
    const price = byName.get(ticketName);
    if (!price || price.is_active === false || price.sales_open === false || price.on_sale === false) {
      return {
        ok: false,
        ticketName,
        error:
          price && price.sales_open === false
            ? ticketSalesClosedError(ticketName)
            : `Biljetten "${ticketName}" är inte tillgänglig.`
      };
    }
    if (price.max_quantity == null) continue;
    if (requested > price.remaining) {
      const remaining = price.remaining;
      return {
        ok: false,
        ticketName,
        remaining,
        error:
          remaining === 0
            ? `Biljetten "${ticketName}" är slutsåld.`
            : `Det finns bara ${remaining} biljetter kvar av "${ticketName}".`
      };
    }
  }
  return { ok: true };
};

app.get("/events/:slug", async (req, res) => {
  const { slug } = req.params;
  if (!slug) {
    res.status(400).json({ ok: false, error: "Missing slug" });
    return;
  }
  try {
    const result = await pool.query(
      "SELECT id, slug, name, theme, event_start_date, event_end_date, registration_deadline, max_participants, confirmation_note, created_at FROM events WHERE slug = $1",
      [String(slug).trim()]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    const event = formatEventDates(result.rows[0]);
    res.json({ ok: true, event: { ...event, ended: isPublicEventEnded(result.rows[0]) } });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load event" });
  }
});

const SHARE_PREVIEW_MONTHS = [
  "januari",
  "februari",
  "mars",
  "april",
  "maj",
  "juni",
  "juli",
  "augusti",
  "september",
  "oktober",
  "november",
  "december"
];

function formatSharePreviewDate(startRaw, endRaw) {
  const start = toDateOnlyString(startRaw);
  const end = toDateOnlyString(endRaw);
  const parse = (iso) => {
    if (!iso) return null;
    const [year, month, day] = iso.split("-").map(Number);
    if (!year || !month || !day) return null;
    return { year, month, day };
  };
  const label = (part) => `${part.day} ${SHARE_PREVIEW_MONTHS[part.month - 1]} ${part.year}`;
  const startPart = parse(start);
  const endPart = parse(end);
  if (startPart && endPart && start !== end) {
    if (startPart.year === endPart.year && startPart.month === endPart.month) {
      return `${startPart.day}–${endPart.day} ${SHARE_PREVIEW_MONTHS[startPart.month - 1]} ${startPart.year}`;
    }
    if (startPart.year === endPart.year) {
      return `${startPart.day} ${SHARE_PREVIEW_MONTHS[startPart.month - 1]} – ${endPart.day} ${SHARE_PREVIEW_MONTHS[endPart.month - 1]} ${startPart.year}`;
    }
    return `${label(startPart)} – ${label(endPart)}`;
  }
  const single = startPart || endPart;
  return single ? label(single) : "";
}

function formatSharePreviewDescription(row) {
  const dateLabel = formatSharePreviewDate(row.event_start_date, row.event_end_date);
  const place = String(row.address || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  const placeLabel = place ? place.replace(/\s+/g, " ").slice(0, 160) : "";
  const parts = [dateLabel, placeLabel].filter(Boolean);
  return parts.join(" · ") || "Anmäl dig och boka din plats.";
}

app.get("/events/:slug/preview", async (req, res) => {
  const slug = String(req.params.slug || "").trim();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    res.status(400).json({ ok: false, error: "Invalid slug" });
    return;
  }
  try {
    const result = await pool.query(
      `
        SELECT e.name, e.event_start_date, e.event_end_date,
               COALESCE(h.image_url, '') AS image_url,
               COALESCE(p.address, '') AS address
        FROM events e
        LEFT JOIN LATERAL (
          SELECT image_url FROM hero_section WHERE event_id = e.id LIMIT 1
        ) h ON true
        LEFT JOIN LATERAL (
          SELECT address FROM place_settings WHERE event_id = e.id LIMIT 1
        ) p ON true
        WHERE e.slug = $1
      `,
      [slug]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    const row = result.rows[0];
    const name = String(row.name || "").replace(/\s+/g, " ").trim();
    if (!name) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    res.set("Cache-Control", "public, max-age=60");
    res.json({
      ok: true,
      preview: {
        name: name.slice(0, 150),
        description: formatSharePreviewDescription(row).slice(0, 200),
        imageUrl: String(row.image_url || "").trim()
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load preview" });
  }
});

app.post("/site/view", siteViewLimiter, async (req, res) => {
  const pageKey = String(req.body?.page || "home").trim().toLowerCase();
  if (pageKey !== "home") {
    res.status(400).json({ ok: false, error: "Unknown page" });
    return;
  }
  if (parseDeviceType(req.headers["user-agent"] || "") === "bot") {
    res.json({ ok: true });
    return;
  }
  const userAgent = req.headers["user-agent"] || "";
  const referrerHeader = req.headers.referer || req.headers.referrer || "";
  const referrerBody = typeof req.body?.referrer === "string" ? req.body.referrer : "";
  const referrerInfo = parseReferrer(referrerBody || referrerHeader);
  const deviceType = parseDeviceType(userAgent);
  const geo = resolveGeoFromRequest(req);
  try {
    await pool.query(
      `
        INSERT INTO site_page_view_hits (
          page_key, visitor_id, device_type, referrer_type, referrer_host, country_code, latitude, longitude
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [
        pageKey,
        parseVisitorId(req.body?.visitorId),
        deviceType,
        referrerInfo.type,
        referrerInfo.host || "",
        geo.countryCode || "",
        geo.latitude,
        geo.longitude
      ]
    );
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to track view" });
  }
});

app.post("/events/:slug/view", eventViewLimiter, async (req, res) => {
  const { slug } = req.params;
  const referrerBody = typeof req.body?.referrer === "string" ? req.body.referrer : "";
  if (!slug) {
    res.status(400).json({ ok: false, error: "Missing slug" });
    return;
  }
  try {
    const eventResult = await pool.query("SELECT id FROM events WHERE slug = $1", [String(slug).trim()]);
    if (eventResult.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    const eventId = eventResult.rows[0].id;
    const userAgent = req.headers["user-agent"] || "";
    const referrerHeader = req.headers.referer || req.headers.referrer || "";
    const referrer = referrerBody || referrerHeader;
    const deviceType = parseDeviceType(userAgent);
    const referrerInfo = parseReferrer(referrer);
    const geo = resolveGeoFromRequest(req);
    const visitorId = parseVisitorId(req.body?.visitorId);

    const result = await pool.query(
      `
        INSERT INTO event_page_views (event_id, view_count, updated_at)
        VALUES ($1, 1, NOW())
        ON CONFLICT (event_id) DO UPDATE SET
          view_count = event_page_views.view_count + 1,
          updated_at = NOW()
        RETURNING view_count
      `,
      [eventId]
    );
    await pool.query(
      `
        INSERT INTO event_page_view_hits (
          event_id, visitor_id, device_type, referrer_type, referrer_host, country_code, latitude, longitude
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [
        eventId,
        visitorId,
        deviceType,
        referrerInfo.type,
        referrerInfo.host || "",
        geo.countryCode || "",
        geo.latitude,
        geo.longitude
      ]
    );
    res.json({ ok: true, viewCount: result.rows[0]?.view_count ?? null });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to track view" });
  }
});

const EVENT_SECTION_VIEW_KEYS = new Set([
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

app.post("/events/:slug/section-views", sectionViewLimiter, async (req, res) => {
  const slug = String(req.params.slug || "").trim();
  if (!slug) {
    res.status(400).json({ ok: false, error: "Missing slug" });
    return;
  }
  if (parseDeviceType(req.headers["user-agent"] || "") === "bot") {
    res.json({ ok: true });
    return;
  }
  const incoming = Array.isArray(req.body?.sections) ? req.body.sections.slice(0, 12) : [];
  const sections = [];
  for (const row of incoming) {
    const key = String(row?.key || "").trim();
    const ms = Math.round(Number(row?.ms));
    if (!EVENT_SECTION_VIEW_KEYS.has(key) || !Number.isFinite(ms) || ms < 1000) continue;
    sections.push({ key, ms: Math.min(ms, 60000) });
  }
  if (sections.length === 0) {
    res.json({ ok: true });
    return;
  }
  try {
    const eventResult = await pool.query("SELECT id FROM events WHERE slug = $1", [slug]);
    if (eventResult.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    const eventId = eventResult.rows[0].id;
    for (const section of sections) {
      await pool.query(
        `
          INSERT INTO event_section_view_days (event_id, section_key, view_date, visible_ms)
          VALUES ($1, $2, (NOW() AT TIME ZONE '${ANALYTICS_TZ}')::date, $3)
          ON CONFLICT (event_id, section_key, view_date)
          DO UPDATE SET visible_ms = event_section_view_days.visible_ms + EXCLUDED.visible_ms
        `,
        [eventId, section.key, section.ms]
      );
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("POST section views error:", error);
    res.status(500).json({ ok: false, error: "Failed to track sections" });
  }
});

app.post("/events/:slug/partner-click", partnerClickLimiter, async (req, res) => {
  const slug = String(req.params.slug || "").trim();
  const partnerId = Number.parseInt(req.body?.partnerId, 10);
  if (!slug || !Number.isInteger(partnerId) || partnerId <= 0) {
    res.status(400).json({ ok: false, error: "Missing partner" });
    return;
  }
  if (parseDeviceType(req.headers["user-agent"] || "") === "bot") {
    res.json({ ok: true });
    return;
  }
  try {
    const result = await pool.query(
      `
        INSERT INTO partner_link_clicks (event_id, partner_id)
        SELECT p.event_id, p.id
        FROM partners p
        JOIN events e ON e.id = p.event_id
        WHERE e.slug = $1
          AND p.id = $2
          AND TRIM(COALESCE(p.url, '')) <> ''
        RETURNING id
      `,
      [slug, partnerId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Partner not found" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to track partner click" });
  }
});

const SOCIAL_CLICK_PLATFORMS = {
  instagram: { url: "social_instagram_url", show: "social_show_instagram" },
  facebook: { url: "social_facebook_url", show: "social_show_facebook" },
  linkedin: { url: "social_linkedin_url", show: "social_show_linkedin" }
};

app.post("/events/:slug/social-click", partnerClickLimiter, async (req, res) => {
  const slug = String(req.params.slug || "").trim();
  const platform = String(req.body?.platform || "").trim().toLowerCase();
  const columns = SOCIAL_CLICK_PLATFORMS[platform];
  if (!slug || !columns) {
    res.status(400).json({ ok: false, error: "Missing platform" });
    return;
  }
  if (parseDeviceType(req.headers["user-agent"] || "") === "bot") {
    res.json({ ok: true });
    return;
  }
  try {
    const result = await pool.query(
      `
        INSERT INTO social_link_clicks (event_id, platform)
        SELECT e.id, $2
        FROM events e
        JOIN event_sections s ON s.event_id = e.id
        WHERE e.slug = $1
          AND s.show_social = TRUE
          AND s.${columns.show} = TRUE
          AND TRIM(COALESCE(s.${columns.url}, '')) <> ''
        RETURNING id
      `,
      [slug, platform]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Social link not found" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to track social click" });
  }
});

app.get("/go/site", emailFooterClickLimiter, async (req, res) => {
  const destination = "https://www.kyrkevent.se";
  const purpose = String(req.get("purpose") || req.get("sec-purpose") || "").toLowerCase();
  const isPrefetch = purpose.includes("prefetch") || purpose.includes("preview");
  const isBot = parseDeviceType(req.headers["user-agent"] || "") === "bot";
  if (req.method === "GET" && !isPrefetch && !isBot) {
    const eventId = Number(req.query.e);
    const storedEventId = Number.isInteger(eventId) && eventId > 0 ? eventId : null;
    try {
      await pool.query("INSERT INTO email_footer_clicks (event_id) VALUES ($1)", [storedEventId]);
    } catch (error) {
      console.error("Failed to track email footer click", error);
    }
  }
  res.redirect(302, destination);
});

app.get("/program", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      "SELECT id, time_text, description, position, created_at FROM program_items WHERE event_id = $1 ORDER BY position NULLS LAST, time_text ASC, id ASC",
      [eventId]
    );
    res.json({ ok: true, items: result.rows.map(sanitizeProgramItem) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load program" });
  }
});

app.get("/prices", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const prices = (await loadPricesWithAvailability(eventId)).filter(
      (price) => price.is_active && price.on_sale !== false
    );
    res.json({ ok: true, prices });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load prices" });
  }
});

app.get("/place", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      "SELECT address, description FROM place_settings WHERE event_id = $1",
      [eventId]
    );
    const row = result.rows[0] || { address: "", description: "" };
    res.json({ ok: true, address: row.address || "", description: row.description || "" });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load place" });
  }
});

app.get("/sections", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const customIdsResult = await pool.query(
      "SELECT id FROM event_custom_fields WHERE event_id = $1 ORDER BY position ASC, id ASC",
      [eventId]
    );
    const customIds = (customIdsResult.rows || [])
      .map((r) => Number(r.id))
      .filter(Number.isFinite);
    const result = await pool.query(
      `SELECT ${EVENT_SECTIONS_SELECT} FROM event_sections WHERE event_id = $1`,
      [eventId]
    );
    if (result.rowCount === 0) {
      res.json({
        ok: true,
        sections: {
          ...defaultSectionVisibility,
          sectionOrder: DEFAULT_SECTION_ORDER,
          formFieldOrder: parseFormFieldOrder(null, customIds),
          speakersLayout: "grid",
          translateDefaultLanguage: "sv"
        }
      });
      return;
    }
    res.json({
      ok: true,
      sections: formatSectionsResponse(result.rows[0], customIds)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load sections" });
  }
});

app.get("/gallery", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      "SELECT id, image_url, position, created_at FROM event_gallery_images WHERE event_id = $1 ORDER BY position ASC NULLS LAST, id ASC",
      [eventId]
    );
    res.json({ ok: true, images: result.rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load gallery" });
  }
});

app.get("/hero", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      "SELECT title, body_html, image_url, video_url, background_kind, show_event_name, show_cta_button, show_date_place, cta_button_width, show_event_time, event_time_text FROM hero_section WHERE event_id = $1",
      [eventId]
    );
    const row = result.rows[0] || { title: "", body_html: "", image_url: "", video_url: "", background_kind: "image" };
    res.json({
      ok: true,
      title: row.title,
      bodyHtml: sanitizeEventHtml(row.body_html),
      imageUrl: row.image_url || "",
      videoUrl: row.video_url || "",
      backgroundKind: parseHeroBackgroundKind(row.background_kind),
      showEventName: row.show_event_name !== false,
      showCtaButton: row.show_cta_button !== false,
      showDatePlace: row.show_date_place !== false,
      ctaButtonWidth: parseHeroCtaWidth(row.cta_button_width),
      showEventTime: row.show_event_time === true,
      eventTime: sanitizeHeroEventTime(row.event_time_text)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load hero" });
  }
});

app.get("/speakers", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      "SELECT id, name, bio, image_url, position, created_at FROM speakers WHERE event_id = $1 ORDER BY position ASC NULLS LAST, id ASC",
      [eventId]
    );
    res.json({ ok: true, speakers: result.rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load speakers" });
  }
});

app.get("/partners", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      "SELECT id, name, image_url, url, position, created_at FROM partners WHERE event_id = $1 ORDER BY position ASC NULLS LAST, id ASC",
      [eventId]
    );
    res.json({ ok: true, partners: result.rows.map(sanitizePartner) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load partners" });
  }
});

app.get("/custom-fields", async (req, res) => {
  try {
    const eventId = resolveEventId(req.query.eventId);
    if (!eventId) {
      res.status(400).json({ ok: false, error: "Missing event" });
      return;
    }
    const result = await pool.query(
      `
        SELECT ${CUSTOM_FIELD_COLUMNS}
        FROM event_custom_fields
        WHERE event_id = $1
        ORDER BY position ASC, id ASC
      `,
      [eventId]
    );
    res.json({ ok: true, fields: result.rows.map(formatCustomField) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load fields" });
  }
});

const resolveEventId = (value) => {
  const parsed = normalizeEventId(value);
  return parsed ?? defaultEventId;
};

const parseBookingPayload = (body) => {
  const {
    name,
    firstName,
    lastName,
    email,
    city,
    phone,
    organization,
    otherInfo,
    terms,
    priceName,
    priceAmount,
    priceId,
    discountCode,
    eventId,
    customFields
  } = body || {};
  const parsedEventId = normalizeEventId(eventId);
  if (!parsedEventId) {
    return { ok: false, error: "Missing event" };
  }
  if (terms !== true) {
    return { ok: false, error: "Terms must be accepted" };
  }
  const noPrice =
    priceName === undefined &&
    (priceAmount === undefined || priceAmount === null || priceAmount === "");
  const defaultPriceName = "Anmälan";
  const defaultPriceAmount = 0;
  if (!noPrice) {
    if (!priceName || priceAmount === undefined || priceAmount === null || priceAmount === "") {
      return { ok: false, error: "Missing price" };
    }
    const parsedAmount = Number(priceAmount);
    if (!Number.isFinite(parsedAmount)) {
      return { ok: false, error: "Invalid price amount" };
    }
  }
  const finalPriceName = noPrice ? defaultPriceName : String(priceName || "").trim();
  const finalPriceAmount = noPrice ? defaultPriceAmount : Number(priceAmount);

  const rawFirstName = String(firstName || "").trim();
  const rawLastName = String(lastName || "").trim();
  let finalFirstName = rawFirstName;
  let finalLastName = rawLastName;
  if (!finalFirstName && typeof name === "string" && name.trim()) {
    const parts = name.trim().split(/\s+/);
    finalFirstName = parts[0] || "";
    if (!finalLastName && parts.length > 1) {
      finalLastName = parts.slice(1).join(" ");
    }
  }
  const fullName =
    String(name || "").trim() ||
    [finalFirstName, finalLastName].filter(Boolean).join(" ");

  return {
    ok: true,
    payload: {
      eventId: parsedEventId,
      name: fullName,
      firstName: finalFirstName,
      lastName: finalLastName,
      email: String(email || "").trim(),
      city: String(city || "").trim(),
      phone: String(phone || "").trim(),
      organization: String(organization || "").trim(),
      otherInfo: otherInfo ? String(otherInfo).trim() : "",
      terms: true,
      priceName: finalPriceName,
      priceAmount: finalPriceAmount,
      priceId: priceId != null && String(priceId).trim() !== "" ? String(priceId).trim() : "",
      discountCode: discountCode ? String(discountCode).trim().toUpperCase() : "",
      customFields: Array.isArray(customFields) ? customFields : []
    }
  };
};

const loadCustomFieldsForEvent = async (eventId) => {
  const resolvedEventId = normalizeEventId(eventId);
  if (!resolvedEventId) {
    return [];
  }
  const result = await pool.query(
    `
      SELECT ${CUSTOM_FIELD_COLUMNS}
      FROM event_custom_fields
      WHERE event_id = $1
      ORDER BY position ASC, id ASC
    `,
    [resolvedEventId]
  );
  return result.rows;
};

const sanitizeCustomFields = (customFields, allowedFields) => {
  if (!Array.isArray(customFields) || allowedFields.length === 0) {
    return [];
  }
  const allowedMap = new Map(allowedFields.map((field) => [String(field.id), field]));
  return customFields
    .map((entry) => {
      const id = String(entry?.id || "");
      const allowed = allowedMap.get(id);
      if (!allowed) {
        return null;
      }
      if (allowed.field_type === "paragraph" || allowed.field_type === "linebreak") {
        return null;
      }
      if (allowed.field_type === "checkbox") {
        if (!isCustomFieldVisibleOnForm(allowed)) {
          return { id, value: false };
        }
        return { id, value: Boolean(entry?.value) };
      }
      if (allowed.field_type === "checkbox_multi") {
        const options = parseChoiceOptions(allowed.choice_options);
        const maxChoices = parseMaxChoices(allowed.max_choices, options.length) || Math.max(options.length, 1);
        if (!isCustomFieldVisibleOnForm(allowed)) {
          return { id, value: [] };
        }
        const incoming = Array.isArray(entry?.value) ? entry.value : [];
        const picked = [];
        for (const raw of incoming) {
          const text = String(raw ?? "").trim();
          if (!options.includes(text) || picked.includes(text)) continue;
          picked.push(text);
          if (picked.length >= maxChoices) break;
        }
        return { id, value: picked };
      }
      if (allowed.field_type === "select" || allowed.field_type === "radio") {
        const options = parseChoiceOptions(allowed.choice_options, allowed.field_type === "select" ? 50 : 20);
        if (!isCustomFieldVisibleOnForm(allowed)) {
          return { id, value: "" };
        }
        const text = String(entry?.value ?? "").trim();
        return { id, value: options.includes(text) ? text : "" };
      }
      const raw = String(entry?.value ?? "").trim();
      const limit = customFieldTextLimit(allowed.field_type);
      return { id, value: limit ? raw.slice(0, limit) : raw };
    })
    .filter(Boolean);
};

const validateCustomFields = (customFields, allowedFields) => {
  const values = new Map(customFields.map((entry) => [String(entry.id), entry.value]));
  for (const field of allowedFields) {
    if (field.field_type === "paragraph" || field.field_type === "linebreak") continue;
    if (!isCustomFieldVisibleOnForm(field)) continue;
    const value = values.get(String(field.id));
    if (field.field_type === "checkbox_multi") {
      const picked = Array.isArray(value) ? value : [];
      const options = parseChoiceOptions(field.choice_options);
      const maxChoices = parseMaxChoices(field.max_choices, options.length) || Math.max(options.length, 1);
      const minChoices = parseMinChoices(field.min_choices ?? 0, options.length) ?? 0;
      const minimum = field.is_required ? Math.max(minChoices, 1) : minChoices;
      if (picked.length > maxChoices) {
        return { ok: false, error: `I "${field.label}" får högst ${maxChoices} alternativ kryssas i.` };
      }
      if (picked.length < minimum) {
        return {
          ok: false,
          error:
            minimum === 1
              ? `Välj minst ett alternativ under "${field.label}".`
              : `Välj minst ${minimum} alternativ under "${field.label}".`
        };
      }
      continue;
    }
    if (field.field_type === "select" || field.field_type === "radio") {
      if (field.is_required && !String(value || "").trim()) {
        return { ok: false, error: `Välj ett alternativ under "${field.label}".` };
      }
      continue;
    }
    if (!field.is_required) continue;
    if (field.field_type === "checkbox") {
      if (value !== true) {
        return { ok: false, error: `Fältet "${field.label}" måste vara markerat.` };
      }
    } else if (!String(value || "").trim()) {
      return { ok: false, error: `Fältet "${field.label}" måste fyllas i.` };
    }
  }
  return { ok: true };
};

const validateBaseFields = (payload, sections) => {
  const errors = [];
  if (sections.showName && !payload.name) errors.push("name");
  if (sections.showEmail && !payload.email) errors.push("email");
  if (sections.showPhone && !payload.phone) errors.push("phone");
  if (sections.showOrganization && !payload.organization) errors.push("organization");
  if (sections.showCity && !payload.city) errors.push("city");
  if (errors.length > 0) {
    return { ok: false, error: "Missing required fields" };
  }
  return { ok: true };
};

const normalizeStoredDiscountCode = (code) => String(code || "").trim().toUpperCase();

const getDiscountForCode = async (code, eventId) => {
  if (!code) {
    return { ok: true, discount: null };
  }
  const resolvedEventId = normalizeEventId(eventId);
  if (!resolvedEventId) {
    return { ok: false, error: "Missing event" };
  }
  const result = await pool.query(
    "SELECT id, code, percent, max_uses, used_count, expires_at FROM discount_codes WHERE code = $1 AND event_id = $2",
    [code, resolvedEventId]
  );
  if (result.rowCount === 0) {
    return { ok: false, error: "Ogiltig rabattkod." };
  }
  const discount = result.rows[0];
  if (discount.expires_at && new Date(discount.expires_at).getTime() < Date.now()) {
    return { ok: false, error: "Rabattkod fungerar ej." };
  }
  if (discount.max_uses && discount.used_count >= discount.max_uses) {
    return { ok: false, error: "Rabattkoden är förbrukad." };
  }
  return { ok: true, discount };
};

app.post("/bookings", bookingLimiter, async (req, res) => {
  const parsed = parseBookingPayload(req.body);
  if (!parsed.ok) {
    res.status(400).json({ ok: false, error: parsed.error });
    return;
  }

  try {
    const eventResult = await pool.query(
      "SELECT event_start_date, event_end_date, registration_deadline FROM events WHERE id = $1",
      [parsed.payload.eventId]
    );
    const eventRow = eventResult.rows[0];
    if (isPublicEventEnded(eventRow)) {
      res.status(400).json({ ok: false, error: "Detta event är avslutat." });
      return;
    }
    if (isRegistrationClosed(eventRow)) {
      res.status(400).json({ ok: false, error: "Det går inte att registrera anmälningar efter eventdatum eller efter senaste anmälningsdag." });
      return;
    }
    const catalog = await applyCatalogTicket(parsed.payload);
    if (!catalog.ok) {
      res.status(400).json({ ok: false, error: catalog.error });
      return;
    }
    parsed.payload = catalog.payload;
    const priceAmount = Number(parsed.payload.priceAmount);
    if (!Number.isFinite(priceAmount) || priceAmount > 0) {
      res.status(400).json({
        ok: false,
        error: "Betalda biljetter måste betalas i kassan."
      });
      return;
    }
    const ticketCapacity = await checkTicketCapacities(parsed.payload.eventId, [parsed.payload]);
    if (!ticketCapacity.ok) {
      res.status(400).json({ ok: false, error: ticketCapacity.error });
      return;
    }
    const sectionsResult = await pool.query(
      `
        SELECT show_name, show_email, show_phone, show_organization
        FROM event_sections
        WHERE event_id = $1
      `,
      [parsed.payload.eventId]
    );
    const sections = sectionsResult.rowCount === 0
      ? defaultSectionVisibility
      : {
          ...defaultSectionVisibility,
          showName: sectionsResult.rows[0].show_name,
          showEmail: sectionsResult.rows[0].show_email,
          showPhone: sectionsResult.rows[0].show_phone,
          showCity: sectionsResult.rows[0].show_city,
          showOrganization: sectionsResult.rows[0].show_organization
        };
    const baseValidation = validateBaseFields(parsed.payload, sections);
    if (!baseValidation.ok) {
      res.status(400).json({ ok: false, error: baseValidation.error });
      return;
    }
    const allowedFields = await loadCustomFieldsForEvent(parsed.payload.eventId);
    const sanitizedFields = sanitizeCustomFields(parsed.payload.customFields, allowedFields);
    const validation = validateCustomFields(sanitizedFields, allowedFields);
    if (!validation.ok) {
      res.status(400).json({ ok: false, error: validation.error });
      return;
    }
    const result = await pool.query(
      "INSERT INTO bookings (event_id, name, last_name, email, city, phone, organization, ticket, other_info, terms, payment_status, pris, custom_fields) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id, event_id, name, email, city, phone, organization, ticket, other_info, terms, payment_status, pris, custom_fields, created_at",
      [
        parsed.payload.eventId,
        parsed.payload.name,
        parsed.payload.lastName || "",
        parsed.payload.email,
        parsed.payload.city,
        parsed.payload.phone,
        parsed.payload.organization,
        parsed.payload.priceName,
        parsed.payload.otherInfo,
        parsed.payload.terms,
        "manual",
        String(parsed.payload.priceAmount),
        JSON.stringify(sanitizedFields)
      ]
    );
    const booking = result.rows[0];
    const orderNumber = formatOrderNumber(booking.created_at);
    await pool.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNumber, booking.id]);
    const sellerName = await getSellerNameForEvent(parsed.payload.eventId);
    const eventRowRes = await pool.query("SELECT name, confirmation_note FROM events WHERE id = $1", [
      parsed.payload.eventId
    ]);
    const eventRowForEmail = eventRowRes.rows[0] || {};
    const eventName = eventRowForEmail.name || "";
    const eventConfirmationNote =
      eventRowForEmail.confirmation_note && String(eventRowForEmail.confirmation_note).trim()
        ? String(eventRowForEmail.confirmation_note).trim()
        : "";
    await sendReceiptEmail({
      name: booking.name,
      email: booking.email,
      eventId: parsed.payload.eventId,
      eventName,
      priceName: parsed.payload.priceName,
      priceAmount: parsed.payload.priceAmount,
      discountedAmount: parsed.payload.priceAmount,
      discountPercent: null,
      serviceFee: 0,
      createdAt: booking.created_at,
      sellerName,
      orderNumber,
      eventConfirmationNote,
      customFields: sanitizedFields
    });
    res.status(201).json({ ok: true, booking });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to save booking" });
  }
});

const discountedTicketAmount = (priceAmount, percentOff) => {
  const price = Number(priceAmount);
  const percent = Number(percentOff) || 0;
  if (!Number.isFinite(price) || price <= 0 || percent >= 100) return 0;
  const raw = Math.round(price * (1 - percent / 100) * 100) / 100;
  if (raw <= 0) return 0;
  return Math.max(0.01, raw);
};

app.post("/payments/start", paymentLimiter, async (req, res) => {
  const parsed = parseBookingPayload(req.body);
  if (!parsed.ok) {
    res.status(400).json({ ok: false, error: parsed.error });
    return;
  }

  const eventDateResult = await pool.query(
    "SELECT event_start_date, event_end_date, registration_deadline FROM events WHERE id = $1",
    [parsed.payload.eventId]
  );
  const eventRow = eventDateResult.rows[0];
  if (isPublicEventEnded(eventRow)) {
    res.status(400).json({ ok: false, error: "Detta event är avslutat." });
    return;
  }
  if (isRegistrationClosed(eventRow)) {
    res.status(400).json({ ok: false, error: "Det går inte att registrera anmälningar efter eventdatum eller efter senaste anmälningsdag." });
    return;
  }

  const catalog = await applyCatalogTicket(parsed.payload);
  if (!catalog.ok) {
    res.status(400).json({ ok: false, error: catalog.error });
    return;
  }
  parsed.payload = catalog.payload;
  const ticketCapacity = await checkTicketCapacities(parsed.payload.eventId, [parsed.payload]);
  if (!ticketCapacity.ok) {
    res.status(400).json({ ok: false, error: ticketCapacity.error });
    return;
  }

  const pricesCountResult = await pool.query(
    "SELECT COUNT(*)::int AS count FROM prices WHERE event_id = $1",
    [parsed.payload.eventId]
  );
  const pricesCount = Number(pricesCountResult.rows[0]?.count ?? 0);

  if (pricesCount === 0) {
    try {
      const sectionsResult = await pool.query(
        `
          SELECT show_name, show_email, show_phone, show_organization
          FROM event_sections
          WHERE event_id = $1
        `,
        [parsed.payload.eventId]
      );
    const sections = sectionsResult.rowCount === 0
      ? defaultSectionVisibility
      : {
          ...defaultSectionVisibility,
          showName: sectionsResult.rows[0].show_name,
          showEmail: sectionsResult.rows[0].show_email,
          showPhone: sectionsResult.rows[0].show_phone,
          showCity: sectionsResult.rows[0].show_city,
          showOrganization: sectionsResult.rows[0].show_organization
        };
      const baseValidation = validateBaseFields(parsed.payload, sections);
      if (!baseValidation.ok) {
        res.status(400).json({ ok: false, error: baseValidation.error });
        return;
      }
      const allowedFields = await loadCustomFieldsForEvent(parsed.payload.eventId);
      const sanitizedFields = sanitizeCustomFields(parsed.payload.customFields, allowedFields);
      const validation = validateCustomFields(sanitizedFields, allowedFields);
      if (!validation.ok) {
        res.status(400).json({ ok: false, error: validation.error });
        return;
      }
      const insertResult = await pool.query(
        "INSERT INTO bookings (event_id, name, last_name, email, city, phone, organization, ticket, terms, payment_status, pris, custom_fields) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id, event_id, name, email, city, phone, organization, ticket, terms, payment_status, pris, custom_fields, created_at",
        [
          parsed.payload.eventId,
          parsed.payload.name,
          parsed.payload.lastName || "",
          parsed.payload.email,
          parsed.payload.city,
          parsed.payload.phone,
          parsed.payload.organization,
          parsed.payload.priceName,
          parsed.payload.terms,
          "paid",
          String(parsed.payload.priceAmount),
          JSON.stringify(sanitizedFields)
        ]
      );
      const booking = insertResult.rows[0];
      const orderNumber = formatOrderNumber(booking.created_at);
      await pool.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNumber, booking.id]);
      const eventNameRow = await pool.query(
        "SELECT name, confirmation_note FROM events WHERE id = $1",
        [parsed.payload.eventId]
      );
      const eventRowForEmail = eventNameRow.rows[0] || {};
      const eventName = eventRowForEmail.name || "Event";
      const eventConfirmationNote =
        eventRowForEmail.confirmation_note && String(eventRowForEmail.confirmation_note).trim()
          ? String(eventRowForEmail.confirmation_note).trim()
          : "";
      const sellerInfo = await getSellerInfoForEvent(parsed.payload.eventId);
      await sendReceiptEmail({
        name: booking.name,
        email: booking.email,
        eventId: parsed.payload.eventId,
        eventName,
        priceName: parsed.payload.priceName,
        priceAmount: parsed.payload.priceAmount,
        discountedAmount: parsed.payload.priceAmount,
        discountPercent: null,
        serviceFee: 0,
        createdAt: booking.created_at,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        orderNumber,
        eventHasPrices: false,
        eventConfirmationNote,
        customFields: sanitizedFields
      });
      return res.json({
        ok: true,
        direct: true,
        booking: {
          id: booking.id,
          name: booking.name,
          email: booking.email,
          ticket: booking.ticket,
          pris: booking.pris,
          created_at: booking.created_at
        },
        eventName,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        issuerName: RECEIPT_ISSUER,
        issuerOrgNumber: RECEIPT_SELLER_ORG_NUMBER,
        issuerAddress: RECEIPT_SELLER_ADDRESS,
        orderNumber
      });
    } catch (error) {
      return res.status(500).json({ ok: false, error: "Failed to save booking" });
    }
  }

  try {
    const sectionsResult = await pool.query(
      `
        SELECT show_name, show_email, show_phone, show_organization
        FROM event_sections
        WHERE event_id = $1
      `,
      [parsed.payload.eventId]
    );
    const sections = sectionsResult.rowCount === 0
      ? defaultSectionVisibility
      : {
          ...defaultSectionVisibility,
          showName: sectionsResult.rows[0].show_name,
          showEmail: sectionsResult.rows[0].show_email,
          showPhone: sectionsResult.rows[0].show_phone,
          showCity: sectionsResult.rows[0].show_city,
          showOrganization: sectionsResult.rows[0].show_organization
        };
    const baseValidation = validateBaseFields(parsed.payload, sections);
    if (!baseValidation.ok) {
      res.status(400).json({ ok: false, error: baseValidation.error });
      return;
    }
    const allowedFields = await loadCustomFieldsForEvent(parsed.payload.eventId);
    const sanitizedFields = sanitizeCustomFields(parsed.payload.customFields, allowedFields);
    const validation = validateCustomFields(sanitizedFields, allowedFields);
    if (!validation.ok) {
      res.status(400).json({ ok: false, error: validation.error });
      return;
    }
    const discountResult = await getDiscountForCode(
      parsed.payload.discountCode,
      parsed.payload.eventId
    );
    if (!discountResult.ok) {
      res.status(400).json({ ok: false, error: discountResult.error });
      return;
    }
    const discount = discountResult.discount;
    const percentOff = discount ? Number(discount.percent) : 0;
    const discountedAmount = discountedTicketAmount(parsed.payload.priceAmount, percentOff);
    const serviceFee = discountedAmount <= 0 ? 0 : calcServiceFeeAmount(discountedAmount, getServiceFeeTiers());
    const chargeAmount = discountedAmount + serviceFee;
    const discountLabel = discount ? ` (${discount.code})` : "";
    const eventRow = await pool.query(
      "SELECT name AS event_name, user_id FROM events WHERE id = $1",
      [parsed.payload.eventId]
    );
    const eventName = eventRow.rows[0]?.event_name || parsed.payload.priceName || "Event";
    let profileId = "NoIDGen";
    if (eventRow.rows[0]?.user_id) {
      const profileRow = await pool.query(
        "SELECT profile_id FROM admin_user_profiles WHERE user_id = $1",
        [eventRow.rows[0].user_id]
      );
      if (profileRow.rows[0]?.profile_id) {
        profileId = profileRow.rows[0].profile_id;
      }
    }
    const orderNumber = formatOrderNumber(new Date());

    // 0 kr, eller rabatt som gör summan 0: samma väg som anmälan utan biljett.
    if (chargeAmount < 0.01) {
      const insertResult = await pool.query(
        "INSERT INTO bookings (event_id, name, last_name, email, city, phone, organization, ticket, other_info, terms, payment_status, pris, custom_fields, discount_code) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id, event_id, name, email, city, phone, organization, ticket, pris, created_at",
        [
          parsed.payload.eventId,
          parsed.payload.name,
          parsed.payload.lastName || "",
          parsed.payload.email,
          parsed.payload.city,
          parsed.payload.phone,
          parsed.payload.organization,
          parsed.payload.priceName,
          parsed.payload.otherInfo || "",
          parsed.payload.terms,
          "paid",
          String(discountedAmount),
          JSON.stringify(sanitizedFields),
          normalizeStoredDiscountCode(discount?.code || parsed.payload.discountCode)
        ]
      );
      const booking = insertResult.rows[0];
      await pool.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNumber, booking.id]);

      if (parsed.payload.discountCode) {
        await pool.query(
          "UPDATE discount_codes SET used_count = used_count + 1 WHERE code = $1 AND event_id = $2 AND (max_uses IS NULL OR used_count < max_uses)",
          [parsed.payload.discountCode, parsed.payload.eventId]
        );
      }

      const sellerInfo = await getSellerInfoForEvent(parsed.payload.eventId);
      const eventMetaRow = await pool.query("SELECT name, confirmation_note FROM events WHERE id = $1", [
        parsed.payload.eventId
      ]);
      const eventMeta = eventMetaRow.rows[0] || {};
      const eventConfirmationNote =
        eventMeta.confirmation_note && String(eventMeta.confirmation_note).trim()
          ? String(eventMeta.confirmation_note).trim()
          : "";

      await sendReceiptEmail({
        name: booking.name,
        email: booking.email,
        eventId: parsed.payload.eventId,
        eventName: eventMeta.name || eventName,
        priceName: parsed.payload.priceName,
        priceAmount: parsed.payload.priceAmount,
        discountedAmount,
        discountPercent: percentOff,
        serviceFee: 0,
        createdAt: booking.created_at,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        orderNumber,
        eventConfirmationNote,
        customFields: sanitizedFields
      });

      return res.json({
        ok: true,
        direct: true,
        booking: {
          id: booking.id,
          name: booking.name,
          email: booking.email,
          ticket: booking.ticket,
          pris: booking.pris,
          created_at: booking.created_at
        },
        eventName: eventMeta.name || eventName,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        issuerName: RECEIPT_ISSUER,
        issuerOrgNumber: RECEIPT_SELLER_ORG_NUMBER,
        issuerAddress: RECEIPT_SELLER_ADDRESS,
        orderNumber
      });
    }

    if (!mollie) {
      res.status(500).json({ ok: false, error: "MOLLIE_API_KEY is not set" });
      return;
    }
    const redirectUrl = getPaymentStatusRedirectUrl(req, res);
    if (!redirectUrl) {
      return;
    }
    const payment = await mollie.payments.create(
      molliePaymentCreatePayload({
        amountValue: chargeAmount.toFixed(2),
        description: `${profileId} ${eventName} ${orderNumber}`,
        redirectUrl
      })
    );

    const checkoutUrl = payment.getCheckoutUrl
      ? payment.getCheckoutUrl()
      : payment?._links?.checkout?.href;

    if (!checkoutUrl) {
      res.status(500).json({ ok: false, error: "Missing checkout URL" });
      return;
    }

    const verifyToken = crypto.randomBytes(32).toString("hex");
    await pool.query(
      `
        INSERT INTO payment_orders (payment_id, payload, status, verify_token)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (payment_id) DO UPDATE SET
          payload = EXCLUDED.payload,
          status = EXCLUDED.status,
          verify_token = COALESCE(payment_orders.verify_token, EXCLUDED.verify_token)
      `,
      [
        payment.id,
        {
          ...parsed.payload,
          customFields: sanitizedFields,
          discountPercent: percentOff,
          discountedAmount,
          serviceFee,
          chargeAmount,
          orderNumber
        },
        payment.status,
        verifyToken
      ]
    );

    res.json({ ok: true, checkoutUrl, verifyToken });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to start payment" });
  }
});

app.post("/discounts/preview", async (req, res) => {
  const body = req.body || {};
  const eventId = body.eventId;
  const code = (body.code || "").toString().trim().toUpperCase();
  if (!eventId || !code) {
    res.status(400).json({ ok: false, error: "Saknar event eller kod." });
    return;
  }
  try {
    const result = await getDiscountForCode(code, eventId);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    const discount = result.discount;
    res.json({
      ok: true,
      discount: {
        code: discount.code,
        percent: Number(discount.percent)
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte kontrollera rabattkod." });
  }
});

app.post("/payments/start-cart", paymentLimiter, async (req, res) => {
  const raw = req.body || {};
  const items = Array.isArray(raw.items) ? raw.items : [];
  const visitorId = normalizeVisitorId(raw.visitorId);
  if (items.length === 0) {
    res.status(400).json({ ok: false, error: "Cart is empty" });
    return;
  }

  const parsedItems = [];
  for (let i = 0; i < items.length; i++) {
    const parsed = parseBookingPayload(items[i]);
    if (!parsed.ok) {
      res.status(400).json({ ok: false, error: `${parsed.error} (rad ${i + 1})` });
      return;
    }
    parsedItems.push(parsed.payload);
  }

  const eventId = parsedItems[0].eventId;
  await logEventActivity(eventId, "checkout_started", {
    visitorId,
    payload: buildActivityCheckoutSummary(parsedItems)
  });
  const eventDateResult = await pool.query(
    "SELECT event_start_date, event_end_date, registration_deadline FROM events WHERE id = $1",
    [eventId]
  );
  const eventRow = eventDateResult.rows[0];
  if (isPublicEventEnded(eventRow)) {
    res.status(400).json({ ok: false, error: "Detta event är avslutat." });
    return;
  }
  if (isRegistrationClosed(eventRow)) {
    res.status(400).json({ ok: false, error: "Det går inte att registrera anmälningar efter eventdatum eller efter senaste anmälningsdag." });
    return;
  }
  const catalogItems = await applyCatalogTickets(parsedItems);
  if (!catalogItems.ok) {
    res.status(400).json({ ok: false, error: catalogItems.error });
    return;
  }
  parsedItems.length = 0;
  parsedItems.push(...catalogItems.items);
  const ticketCapacity = await checkTicketCapacities(eventId, parsedItems);
  if (!ticketCapacity.ok) {
    res.status(400).json({ ok: false, error: ticketCapacity.error });
    return;
  }
  const pricesCountResult = await pool.query(
    "SELECT COUNT(*)::int AS count FROM prices WHERE event_id = $1",
    [eventId]
  );
  const pricesCount = Number(pricesCountResult.rows[0]?.count ?? 0);

  if (pricesCount === 0) {
    try {
      const sectionsResult = await pool.query(
      "SELECT show_name, show_email, show_phone, show_city, show_organization FROM event_sections WHERE event_id = $1",
        [eventId]
      );
      const sections = sectionsResult.rowCount === 0 ? defaultSectionVisibility : {
        showName: sectionsResult.rows[0].show_name,
        showEmail: sectionsResult.rows[0].show_email,
        showPhone: sectionsResult.rows[0].show_phone,
        showCity: sectionsResult.rows[0].show_city,
        showOrganization: sectionsResult.rows[0].show_organization
      };
      const allowedFields = await loadCustomFieldsForEvent(eventId);
      const bookings = [];
      const eventMetaRow = await pool.query("SELECT name, confirmation_note FROM events WHERE id = $1", [eventId]);
      const eventMeta = eventMetaRow.rows[0] || {};
      const eventName = eventMeta.name || "Event";
      const eventConfirmationNote =
        eventMeta.confirmation_note && String(eventMeta.confirmation_note).trim()
          ? String(eventMeta.confirmation_note).trim()
          : "";
      const orderNumber = formatOrderNumber(new Date());
      for (const payload of parsedItems) {
        const baseValidation = validateBaseFields(payload, sections);
        if (!baseValidation.ok) {
          res.status(400).json({ ok: false, error: baseValidation.error });
          return;
        }
        const sanitizedFields = sanitizeCustomFields(payload.customFields, allowedFields);
        const validation = validateCustomFields(sanitizedFields, allowedFields);
        if (!validation.ok) {
          res.status(400).json({ ok: false, error: validation.error });
          return;
        }
        const insertResult = await pool.query(
          "INSERT INTO bookings (event_id, name, last_name, email, city, phone, organization, ticket, terms, payment_status, pris, custom_fields) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id, name, email, ticket, pris, created_at",
          [
            payload.eventId,
            payload.name,
            payload.lastName || "",
            payload.email,
            payload.city,
            payload.phone,
            payload.organization,
            payload.priceName,
            payload.terms,
            "paid",
            String(payload.priceAmount),
            JSON.stringify(sanitizedFields)
          ]
        );
        const booking = insertResult.rows[0];
        await pool.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNumber, booking.id]);
        bookings.push(booking);
        const itemSellerName = await getSellerNameForEvent(payload.eventId);
        await sendReceiptEmail({
          name: booking.name,
          email: booking.email,
          eventId: payload.eventId,
          eventName,
          priceName: payload.priceName,
          priceAmount: payload.priceAmount,
          discountedAmount: payload.priceAmount,
          discountPercent: null,
          serviceFee: 0,
          createdAt: booking.created_at,
          sellerName: itemSellerName,
          orderNumber,
          eventHasPrices: false,
          eventConfirmationNote,
          customFields: sanitizedFields
        });
      }
      const sellerInfo = await getSellerInfoForEvent(eventId);
      await logEventActivity(eventId, "direct_registration", {
        visitorId,
        orderNumber,
        payload: buildActivityCheckoutSummary(parsedItems, {
          eventName,
          bookingCount: bookings.length,
          freeEvent: true
        })
      });
      return res.json({
        ok: true,
        direct: true,
        cart: true,
        bookings,
        eventName,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        issuerName: RECEIPT_ISSUER,
        issuerOrgNumber: RECEIPT_SELLER_ORG_NUMBER,
        issuerAddress: RECEIPT_SELLER_ADDRESS,
        orderNumber
      });
    } catch (error) {
      return res.status(500).json({ ok: false, error: "Failed to save bookings" });
    }
  }

  try {
    const sectionsResult = await pool.query(
      "SELECT show_name, show_email, show_phone, show_city, show_organization FROM event_sections WHERE event_id = $1",
      [eventId]
    );
    const sections = sectionsResult.rowCount === 0 ? defaultSectionVisibility : {
      showName: sectionsResult.rows[0].show_name,
      showEmail: sectionsResult.rows[0].show_email,
      showPhone: sectionsResult.rows[0].show_phone,
      showCity: sectionsResult.rows[0].show_city,
      showOrganization: sectionsResult.rows[0].show_organization
    };
    const allowedFields = await loadCustomFieldsForEvent(eventId);
    const processedItems = [];
    let totalAmount = 0;
    for (const payload of parsedItems) {
      const baseValidation = validateBaseFields(payload, sections);
      if (!baseValidation.ok) {
        res.status(400).json({ ok: false, error: baseValidation.error });
        return;
      }
      const sanitizedFields = sanitizeCustomFields(payload.customFields, allowedFields);
      const validation = validateCustomFields(sanitizedFields, allowedFields);
      if (!validation.ok) {
        res.status(400).json({ ok: false, error: validation.error });
        return;
      }
      const discountResult = await getDiscountForCode(payload.discountCode, payload.eventId);
      if (!discountResult.ok) {
        res.status(400).json({ ok: false, error: discountResult.error });
        return;
      }
      const percentOff = discountResult.discount ? Number(discountResult.discount.percent) : 0;
      const discountedAmount = discountedTicketAmount(payload.priceAmount, percentOff);
      totalAmount += discountedAmount;
      processedItems.push({
        ...payload,
        customFields: sanitizedFields,
        discountPercent: percentOff,
        discountedAmount
      });
    }

    totalAmount = Math.round(totalAmount * 100) / 100;
    const allFullDiscount = processedItems.length > 0 && processedItems.every((p) => p.discountPercent === 100);
    const serviceFee = totalAmount <= 0 ? 0 : calcServiceFeeAmount(totalAmount, getServiceFeeTiers());
    const chargeAmount = totalAmount + serviceFee;

    const eventRow = await pool.query(
      "SELECT name AS event_name, user_id FROM events WHERE id = $1",
      [eventId]
    );
    const eventName = eventRow.rows[0]?.event_name || "Event";
    let profileId = "NoIDGen";
    if (eventRow.rows[0]?.user_id) {
      const profileRow = await pool.query(
        "SELECT profile_id FROM admin_user_profiles WHERE user_id = $1",
        [eventRow.rows[0].user_id]
      );
      if (profileRow.rows[0]?.profile_id) {
        profileId = profileRow.rows[0].profile_id;
      }
    }
    const orderNumber = formatOrderNumber(new Date());
    const description = `${profileId} ${eventName} ${orderNumber}`;

    // Bara 0 kr, eller rabatt som gör hela summan 0: ingen serviceavgift och ingen Mollie-betalning.
    if (totalAmount <= 0) {
      const bookings = [];
      const eventMetaRow = await pool.query("SELECT name, confirmation_note FROM events WHERE id = $1", [eventId]);
      const eventMeta = eventMetaRow.rows[0] || {};
      const resolvedEventName = eventMeta.name || eventName;
      const eventConfirmationNote =
        eventMeta.confirmation_note && String(eventMeta.confirmation_note).trim()
          ? String(eventMeta.confirmation_note).trim()
          : "";

      for (const item of processedItems) {
        const insertResult = await pool.query(
          "INSERT INTO bookings (event_id, name, last_name, email, city, phone, organization, ticket, other_info, terms, payment_status, pris, custom_fields, discount_code) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id, name, email, ticket, pris, created_at",
          [
            item.eventId,
            item.name,
            item.lastName || "",
            item.email,
            item.city,
            item.phone,
            item.organization,
            item.priceName,
            item.otherInfo || "",
            item.terms,
            "paid",
            String(item.discountedAmount ?? 0),
            JSON.stringify(item.customFields || []),
            normalizeStoredDiscountCode(item.discountCode)
          ]
        );
        const booking = insertResult.rows[0];
        await pool.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNumber, booking.id]);
        bookings.push(booking);

        if (item.discountCode) {
          await pool.query(
            "UPDATE discount_codes SET used_count = used_count + 1 WHERE code = $1 AND event_id = $2 AND (max_uses IS NULL OR used_count < max_uses)",
            [item.discountCode, item.eventId]
          );
        }

        const itemSellerName = await getSellerNameForEvent(item.eventId);
        await sendReceiptEmail({
          name: booking.name,
          email: booking.email,
          eventId: item.eventId,
          eventName: resolvedEventName,
          priceName: item.priceName,
          priceAmount: item.priceAmount,
          discountedAmount: item.discountedAmount ?? 0,
          discountPercent: item.discountPercent,
          serviceFee: 0,
          createdAt: booking.created_at,
          sellerName: itemSellerName,
          orderNumber,
          eventConfirmationNote,
          customFields: item.customFields
        });
      }

      const sellerInfo = await getSellerInfoForEvent(eventId);
      await logEventActivity(eventId, "direct_registration", {
        visitorId,
        orderNumber,
        payload: buildActivityCheckoutSummary(processedItems, {
          eventName: resolvedEventName,
          bookingCount: bookings.length,
          ...(allFullDiscount ? { discount: "100%" } : {})
        })
      });
      return res.json({
        ok: true,
        direct: true,
        cart: true,
        bookings,
        eventName: resolvedEventName,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        issuerName: RECEIPT_ISSUER,
        issuerOrgNumber: RECEIPT_SELLER_ORG_NUMBER,
        issuerAddress: RECEIPT_SELLER_ADDRESS,
        orderNumber
      });
    }

    if (totalAmount < 0.01) {
      res.status(400).json({ ok: false, error: "Total amount must be at least 0.01" });
      return;
    }

    if (!mollie) {
      res.status(500).json({ ok: false, error: "MOLLIE_API_KEY is not set" });
      return;
    }
    const redirectUrl = getPaymentStatusRedirectUrl(req, res);
    if (!redirectUrl) {
      return;
    }

    const payment = await mollie.payments.create(
      molliePaymentCreatePayload({
        amountValue: chargeAmount.toFixed(2),
        description,
        redirectUrl
      })
    );

    const checkoutUrl = payment.getCheckoutUrl
      ? payment.getCheckoutUrl()
      : payment?._links?.checkout?.href;
    if (!checkoutUrl) {
      res.status(500).json({ ok: false, error: "Missing checkout URL" });
      return;
    }

    const verifyToken = crypto.randomBytes(32).toString("hex");
    await pool.query(
      `
        INSERT INTO payment_orders (payment_id, payload, status, verify_token)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (payment_id) DO UPDATE SET
          payload = EXCLUDED.payload,
          status = EXCLUDED.status,
          verify_token = COALESCE(payment_orders.verify_token, EXCLUDED.verify_token)
      `,
      [
        payment.id,
        { items: processedItems, serviceFee, chargeAmount, orderNumber, visitorId },
        payment.status,
        verifyToken
      ]
    );

    await logEventActivity(eventId, "mollie_created", {
      visitorId,
      orderNumber,
      paymentId: payment.id,
      payload: buildActivityCheckoutSummary(processedItems, {
        eventName,
        amount: chargeAmount,
        serviceFee,
        currency: MOLLIE_CURRENCY
      })
    });

    res.json({ ok: true, checkoutUrl, verifyToken });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to start cart payment" });
  }
});

const orderIsFulfilled = (order) =>
  Boolean(order?.booking_id) || (Array.isArray(order?.booking_ids) && order.booking_ids.length > 0);

async function logPaymentSyncActivity({
  payload,
  paymentId,
  status,
  previousPaymentStatus,
  fulfilledNow
}) {
  const activityEventId = eventIdFromPaymentPayload(payload);
  if (!activityEventId) return;
  const activityVisitorId = normalizeVisitorId(payload?.visitorId);
  if (fulfilledNow) {
    await logEventActivity(activityEventId, "payment_paid", {
      visitorId: activityVisitorId,
      orderNumber: payload?.orderNumber || null,
      paymentId,
      payload: {
        ticket: payload?.priceName || "",
        total: payload?.chargeAmount ?? payload?.amountSek ?? null,
        email: payload?.email || payload?.items?.[0]?.email || ""
      }
    });
    if (payload?.type !== "premium" && payload?.type !== "bas") {
      await logEventActivity(activityEventId, "booking_created", {
        visitorId: activityVisitorId,
        orderNumber: payload?.orderNumber || null,
        paymentId,
        payload: {
          attendeeCount: Array.isArray(payload?.items) ? payload.items.length : 1
        }
      });
    }
    return;
  }
  const currentStatus = String(status || "unknown").toLowerCase();
  if (previousPaymentStatus !== currentStatus && currentStatus !== "paid") {
    const paymentActivityType =
      currentStatus === "canceled" || currentStatus === "cancelled"
        ? "payment_canceled"
        : currentStatus === "expired"
          ? "payment_expired"
          : currentStatus === "failed"
            ? "payment_failed"
            : currentStatus === "open"
              ? "payment_open"
              : "payment_status";
    await logEventActivity(activityEventId, paymentActivityType, {
      visitorId: activityVisitorId,
      orderNumber: payload?.orderNumber || null,
      paymentId,
      payload: {
        ticket: payload?.priceName || "",
        total: payload?.chargeAmount ?? payload?.amountSek ?? null,
        email: payload?.email || payload?.items?.[0]?.email || ""
      }
    });
  }
}

async function syncPaymentOrder(paymentId) {
  const orderResult = await pool.query(
    "SELECT payment_id, payload, status, booking_id, booking_ids FROM payment_orders WHERE payment_id = $1",
    [paymentId]
  );
  if (orderResult.rowCount === 0) {
    return { found: false };
  }

  const order = orderResult.rows[0];
  const payment = await mollie.payments.get(paymentId);
  const status = payment.status || "unknown";
  const payload = order.payload || {};
  const previousPaymentStatus = String(order.status || "unknown").toLowerCase();
  const alreadyFulfilled = orderIsFulfilled(order);
  let fulfilledNow = false;
  let amountMismatch = false;

  if (status === "paid" && !alreadyFulfilled) {
    const amountCheck = paymentAmountMatches(payment, payload, {
      currency: MOLLIE_CURRENCY,
      basPricePerEvent: BAS_PRICE_PER_EVENT
    });
    if (!amountCheck.ok) {
      amountMismatch = true;
      await pool.query("UPDATE payment_orders SET status = $1 WHERE payment_id = $2", [
        "amount_mismatch",
        paymentId
      ]);
      // eslint-disable-next-line no-console
      console.error("Payment amount mismatch", {
        paymentId,
        expectedOre: amountCheck.expectedOre,
        paidOre: amountCheck.paidOre,
        paidCurrency: amountCheck.paidCurrency,
        expectedCurrency: amountCheck.expectedCurrency
      });
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const refreshed = await client.query(
          "SELECT payment_id, payload, status, booking_id, booking_ids FROM payment_orders WHERE payment_id = $1 FOR UPDATE",
          [paymentId]
        );
        const current = refreshed.rows[0];
        const stillUnfulfilled = current && !orderIsFulfilled(current);
        if (stillUnfulfilled) {
          const pay = current.payload;
          if (pay && pay.type === "premium" && pay.profile_id) {
            await client.query(
              `UPDATE admin_user_profiles
               SET subscription_plan = 'premium',
                   premium_activated_at = NOW(),
                   premium_ends_at = NOW() + interval '1 year',
                   premium_avslut_requested_at = NULL
               WHERE profile_id = $1`,
              [pay.profile_id]
            );
            await client.query(
              "UPDATE payment_orders SET status = $1, booking_id = -1 WHERE payment_id = $2",
              [status, paymentId]
            );
            fulfilledNow = true;

            try {
              const profileRow = await client.query(
                `
                  SELECT first_name, last_name, email, organization, org_number
                  FROM admin_user_profiles
                  WHERE profile_id = $1
                `,
                [pay.profile_id]
              );
              const profile = profileRow.rows[0];
              if (profile && profile.email && resend && RESEND_FROM) {
                const createdDate = new Date();
                const orderNumber = formatOrderNumber(createdDate);
                await sendSubscriptionPurchaseReceiptEmail({
                  profile,
                  purchaseType: "premium",
                  amountSek: premiumAmountFromPayload(pay),
                  orderNumber,
                  createdDate
                });
              }
            } catch (err) {
              // eslint-disable-next-line no-console
              console.error("Failed to send Premium receipt email", err);
            }
          } else if (Array.isArray(pay.items) && pay.items.length > 0) {
            const bookingIds = [];
            for (const item of pay.items) {
              const finalAmount = item.discountedAmount ?? item.priceAmount;
              const booking = await client.query(
                "INSERT INTO bookings (event_id, name, email, city, phone, organization, ticket, other_info, terms, payment_status, pris, custom_fields, discount_code) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id, created_at",
                [
                  item.eventId,
                  item.name,
                  item.email,
                  item.city,
                  item.phone,
                  item.organization,
                  item.priceName,
                  item.otherInfo || "",
                  item.terms,
                  "paid",
                  String(finalAmount),
                  JSON.stringify(item.customFields || []),
                  normalizeStoredDiscountCode(item.discountCode)
                ]
              );
              const bid = booking.rows[0].id;
              const bCreatedAt = booking.rows[0].created_at;
              const orderNum = pay.orderNumber && String(pay.orderNumber).trim() ? String(pay.orderNumber).trim() : formatOrderNumber(bCreatedAt);
              await client.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNum, bid]);
              bookingIds.push(bid);
              if (item.discountCode) {
                await client.query(
                  "UPDATE discount_codes SET used_count = used_count + 1 WHERE code = $1 AND event_id = $2 AND (max_uses IS NULL OR used_count < max_uses)",
                  [item.discountCode, item.eventId]
                );
              }
              const sellerName = await getSellerNameForEvent(item.eventId);
              const itemEventNameRes = await client.query("SELECT name, confirmation_note FROM events WHERE id = $1", [
                item.eventId
              ]);
              const itemEventRow = itemEventNameRes.rows[0] || {};
              const itemEventName = itemEventRow.name || "";
              const itemEventConfirmationNote =
                itemEventRow.confirmation_note && String(itemEventRow.confirmation_note).trim()
                  ? String(itemEventRow.confirmation_note).trim()
                  : "";
              const ticketTotal = pay.items.reduce((s, p) => s + (p.discountedAmount ?? p.priceAmount ?? 0), 0);
              await sendReceiptEmail({
                name: item.name,
                email: item.email,
                eventId: item.eventId,
                eventName: itemEventName,
                priceName: pay.items.length > 1 ? `${pay.items.length} st` : (item.priceName || ""),
                priceAmount: item.priceAmount,
                discountedAmount: ticketTotal,
                discountPercent: item.discountPercent,
                serviceFee: typeof pay.serviceFee === "number" ? pay.serviceFee : 0,
                createdAt: booking.rows[0]?.created_at,
                sellerName,
                orderNumber: pay.orderNumber || null,
                eventConfirmationNote: itemEventConfirmationNote,
                customFields: item.customFields
              });
            }
            await client.query(
              "UPDATE payment_orders SET status = $1, booking_ids = $2 WHERE payment_id = $3",
              [status, bookingIds, paymentId]
            );
            fulfilledNow = true;
          } else {
            const finalAmount = pay.discountedAmount ?? pay.priceAmount;
            const booking = await client.query(
              "INSERT INTO bookings (event_id, name, last_name, email, city, phone, organization, ticket, other_info, terms, payment_status, pris, custom_fields, discount_code) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id, created_at",
              [
                pay.eventId,
                pay.name,
                pay.lastName || "",
                pay.email,
                pay.city,
                pay.phone,
                pay.organization,
                pay.priceName,
                pay.otherInfo || "",
                pay.terms,
                "paid",
                String(finalAmount),
                JSON.stringify(pay.customFields || []),
                normalizeStoredDiscountCode(pay.discountCode)
              ]
            );
            const bid = booking.rows[0].id;
            const bCreatedAt = booking.rows[0].created_at;
            const orderNum = pay.orderNumber && String(pay.orderNumber).trim() ? String(pay.orderNumber).trim() : formatOrderNumber(bCreatedAt);
            await client.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNum, bid]);
            if (pay.discountCode) {
              await client.query(
                "UPDATE discount_codes SET used_count = used_count + 1 WHERE code = $1 AND event_id = $2 AND (max_uses IS NULL OR used_count < max_uses)",
                [pay.discountCode, pay.eventId]
              );
            }
            await client.query(
              "UPDATE payment_orders SET status = $1, booking_id = $2 WHERE payment_id = $3",
              [status, bid, paymentId]
            );
            fulfilledNow = true;
            const sellerName = await getSellerNameForEvent(pay.eventId);
            const payEventNameRes = await client.query("SELECT name, confirmation_note FROM events WHERE id = $1", [
              pay.eventId
            ]);
            const payEventRow = payEventNameRes.rows[0] || {};
            const payEventName = payEventRow.name || "";
            const payEventConfirmationNote =
              payEventRow.confirmation_note && String(payEventRow.confirmation_note).trim()
                ? String(payEventRow.confirmation_note).trim()
                : "";
            await sendReceiptEmail({
              name: pay.name,
              email: pay.email,
              eventId: pay.eventId,
              eventName: payEventName,
              priceName: pay.priceName,
              priceAmount: pay.priceAmount,
              discountedAmount: finalAmount,
              discountPercent: pay.discountPercent,
              serviceFee: typeof pay.serviceFee === "number" ? pay.serviceFee : 0,
              createdAt: bCreatedAt,
              sellerName,
              orderNumber: pay.orderNumber || null,
              eventConfirmationNote: payEventConfirmationNote,
              customFields: pay.customFields
            });
          }
        }
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
  } else if (!amountMismatch) {
    await pool.query(
      "UPDATE payment_orders SET status = $1 WHERE payment_id = $2",
      [status, paymentId]
    );
  }

  if (!amountMismatch) {
    try {
      await logPaymentSyncActivity({
        payload,
        paymentId,
        status,
        previousPaymentStatus,
        fulfilledNow
      });
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error("Failed to log payment sync activity", error);
    }
  }

  return {
    found: true,
    payment,
    status,
    payload,
    previousPaymentStatus,
    fulfilledNow,
    amountMismatch
  };
}

let paymentReconcileRunning = false;

async function reconcileOpenPayments() {
  if (!mollie || paymentReconcileRunning) return;
  paymentReconcileRunning = true;
  try {
    const pending = await pool.query(
      `
        SELECT payment_id
        FROM payment_orders
        WHERE created_at > NOW() - interval '48 hours'
          AND payment_id LIKE 'tr_%'
          AND booking_id IS NULL
          AND (booking_ids IS NULL OR cardinality(booking_ids) = 0)
          AND COALESCE(status, '') NOT IN ('expired', 'canceled', 'cancelled', 'failed', 'amount_mismatch')
        ORDER BY created_at ASC
        LIMIT 25
      `
    );
    for (const row of pending.rows) {
      try {
        await syncPaymentOrder(row.payment_id);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error("Payment reconcile failed", row.payment_id, error);
      }
    }
  } finally {
    paymentReconcileRunning = false;
  }
}

const startPaymentReconcile = () => {
  if (!mollie) return;
  reconcileOpenPayments().catch((error) => {
    // eslint-disable-next-line no-console
    console.error("Payment reconcile failed", error);
  });
  setInterval(() => {
    reconcileOpenPayments().catch((error) => {
      // eslint-disable-next-line no-console
      console.error("Payment reconcile failed", error);
    });
  }, PAYMENT_RECONCILE_INTERVAL_MS);
};

app.get("/payments/verify", async (req, res) => {
  if (!mollie) {
    res.status(500).json({ ok: false, error: "MOLLIE_API_KEY is not set" });
    return;
  }
  const token = String(req.query.token || "").trim();
  if (!token) {
    res.status(400).json({ ok: false, error: "Missing token" });
    return;
  }

  try {
    const orderResult = await pool.query(
      "SELECT payment_id, payload, status, booking_id, booking_ids FROM payment_orders WHERE verify_token = $1",
      [token]
    );
    if (orderResult.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Payment not found" });
      return;
    }

    const order = orderResult.rows[0];
    const paymentId = order.payment_id;
    const sync = await syncPaymentOrder(paymentId);
    if (!sync.found) {
      res.status(404).json({ ok: false, error: "Payment not found" });
      return;
    }
    if (sync.amountMismatch) {
      res.status(409).json({ ok: false, error: "Betalt belopp matchar inte ordern." });
      return;
    }
    const status = sync.status;
    const payload = order.payload || {};
    const isCart = Array.isArray(payload.items) && payload.items.length > 0;
    const firstItem = isCart ? payload.items[0] : payload;
    const sellerInfo = await getSellerInfoForEvent(firstItem?.eventId);

    let ticketTotal = isCart
      ? payload.items.reduce((s, p) => s + (p.discountedAmount ?? p.priceAmount ?? 0), 0)
      : (firstItem?.discountedAmount ?? firstItem?.priceAmount ?? null);
    let serviceFee = typeof payload.serviceFee === "number" ? payload.serviceFee : 0;
    let totalPaid =
      typeof ticketTotal === "number"
        ? ticketTotal + serviceFee
        : null;

    const nameFromPayloadItem = (p) => {
      const full = String(p?.name || "").trim();
      if (full) return full;
      return [p?.firstName, p?.lastName].filter(Boolean).join(" ").trim();
    };
    let names = isCart
      ? (payload.items || []).map(nameFromPayloadItem).filter((n) => !!n)
      : [nameFromPayloadItem(firstItem)].filter((n) => !!n);

    // Särskild hantering för köp av Bas-eventkrediter där payload.type === "bas"
    if (payload.type === "bas" && payload.quantity) {
      const qty = Math.floor(Number(payload.quantity)) || 1;
      const basTotal = qty * BAS_PRICE_PER_EVENT;
      ticketTotal = basTotal;
      serviceFee = 0;
      totalPaid = basTotal;
    } else if (payload.type === "premium") {
      ticketTotal = premiumAmountFromPayload(payload);
      serviceFee = 0;
      totalPaid = ticketTotal;
    }

    let eventNameForSummary = "";
    let vatExempt = false;
    let vatRatePercent = 25;
    if (payload.type !== "bas" && payload.type !== "premium") {
      const eventId = firstItem?.eventId || (isCart && payload.items?.[0]?.eventId);
      if (eventId) {
        const eventRow = await pool.query("SELECT name FROM events WHERE id = $1", [eventId]);
        eventNameForSummary = eventRow.rows[0]?.name || "";
        const vatCtx = await getEventVatContext(eventId);
        vatExempt = vatCtx.vatExempt;
        vatRatePercent = vatCtx.vatRatePercent;
      }
    }

    const summary = {
      name: firstItem?.name || "",
      names,
      email: firstItem?.email || "",
      eventName: eventNameForSummary,
      ticket:
        payload.type === "premium"
          ? "Premium-abonnemang (1 år)"
          : payload.type === "bas"
          ? `Bas-eventkrediter (${payload.quantity || 1} st)`
          : isCart
            ? `${payload.items.length} st`
            : (firstItem?.priceName || ""),
      amount: ticketTotal,
      discountPercent: firstItem?.discountPercent ?? 0,
      total: totalPaid,
      serviceFee,
      sellerName: sellerInfo.name,
      sellerOrgNumber: sellerInfo.orgNumber,
      sellerAddress: sellerInfo.address,
      issuerName: RECEIPT_ISSUER,
      issuerOrgNumber: RECEIPT_SELLER_ORG_NUMBER,
      issuerAddress: RECEIPT_SELLER_ADDRESS,
      orderNumber: payload.orderNumber || null,
      vatExempt,
      vatRatePercent
    };
    if (payload.type !== "bas" && payload.type !== "premium") {
      const vatBreakdown = calcReceiptVatBreakdown({
        ticketAmount: ticketTotal,
        serviceFee,
        vatExempt,
        vatRatePercent
      });
      summary.ticketVat = vatBreakdown.ticketVat;
      summary.serviceFeeVat = vatBreakdown.serviceFeeVat;
      summary.netAmount = vatBreakdown.netAmount;
      summary.vatAmount = vatBreakdown.vatAmount;
    }
    if (payload.type === "bas") {
      summary.orderType = "bas";
      summary.quantity = payload.quantity;
      summary.unitPrice = BAS_PRICE_PER_EVENT;
      if (payload.profile_id) {
        const profileRow = await pool.query(
          "SELECT first_name, last_name, organization FROM admin_user_profiles WHERE profile_id = $1",
          [payload.profile_id]
        );
        const p = profileRow.rows[0];
        if (p) {
          summary.organization = String(p.organization ?? "").trim();
          summary.firstName = String(p.first_name ?? "").trim();
          summary.lastName = String(p.last_name ?? "").trim();
        }
      }
    } else if (payload.type === "premium") {
      summary.orderType = "premium";
      summary.unitPrice = premiumAmountFromPayload(payload);
      if (payload.profile_id) {
        const profileRow = await pool.query(
          "SELECT first_name, last_name, organization FROM admin_user_profiles WHERE profile_id = $1",
          [payload.profile_id]
        );
        const p = profileRow.rows[0];
        if (p) {
          summary.organization = String(p.organization ?? "").trim();
          summary.firstName = String(p.first_name ?? "").trim();
          summary.lastName = String(p.last_name ?? "").trim();
        }
      }
    }

    const linkedOrder = await pool.query(
      "SELECT booking_id, booking_ids FROM payment_orders WHERE payment_id = $1",
      [paymentId]
    );
    const linked = linkedOrder.rows[0];
    const linkedIds = Array.isArray(linked?.booking_ids)
      ? linked.booking_ids.map((id) => Number(id)).filter((id) => id > 0)
      : linked?.booking_id && Number(linked.booking_id) > 0
        ? [Number(linked.booking_id)]
        : [];
    if (linkedIds.length > 0) {
      const bookingNamesResult = await pool.query(
        `
          SELECT id, name, last_name
          FROM bookings
          WHERE id = ANY($1::int[])
          ORDER BY array_position($1::int[], id)
        `,
        [linkedIds]
      );
      const fromBookings = (bookingNamesResult.rows || [])
        .map((row) => {
          const name = String(row.name || "").trim();
          const lastName = String(row.last_name || "").trim();
          if (lastName && name && !name.toLowerCase().includes(lastName.toLowerCase())) {
            return `${name} ${lastName}`.trim();
          }
          return name || lastName;
        })
        .filter(Boolean);
      if (fromBookings.length > 0) {
        names = fromBookings;
        summary.names = names;
        summary.name = names[0] || summary.name;
      }
    }

    res.json({ ok: true, status, summary });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to verify payment" });
  }
});

app.post("/payments/webhook", paymentWebhookLimiter, async (req, res) => {
  const paymentId = parseMollieWebhookPaymentId(req.body);
  if (!paymentId) {
    res.status(400).send("Missing id");
    return;
  }
  if (!mollie) {
    res.status(500).send("Mollie is not configured");
    return;
  }
  try {
    await syncPaymentOrder(paymentId);
    res.status(200).send("OK");
  } catch (error) {
    const statusCode = Number(error?.statusCode || error?.status || 0);
    if (statusCode === 404) {
      res.status(200).send("OK");
      return;
    }
    // eslint-disable-next-line no-console
    console.error("Payment webhook failed", paymentId, error);
    res.status(500).send("Webhook failed");
  }
});

const PASSWORD_STRENGTH_ERROR =
  "Lösenordet måste vara minst 8 tecken och innehålla minst en siffra samt både stora och små bokstäver.";

const getPasswordStrengthError = (password) => {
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
};

const DEVICE_TOKEN_TTL_DAYS = 90;
const LOGIN_CODE_TTL_MS = 10 * 60 * 1000;
const LOGIN_CODE_MAX_ATTEMPTS = 5;

const hashOpaqueToken = (value) =>
  crypto.createHash("sha256").update(String(value || "")).digest("hex");

const STORED_TOKEN_PREFIX = "h1.";

const storedOpaqueToken = (value) => `${STORED_TOKEN_PREFIX}${hashOpaqueToken(value)}`;

const hashLegacyAccountTokens = async () => {
  const result = await pool.query(
    `SELECT id, verification_token, reset_password_token
     FROM admin_users
     WHERE (verification_token IS NOT NULL AND verification_token NOT LIKE 'h1.%')
        OR (reset_password_token IS NOT NULL AND reset_password_token NOT LIKE 'h1.%')`
  );
  for (const row of result.rows) {
    const verificationToken =
      row.verification_token && !String(row.verification_token).startsWith(STORED_TOKEN_PREFIX)
        ? storedOpaqueToken(row.verification_token)
        : row.verification_token;
    const resetToken =
      row.reset_password_token && !String(row.reset_password_token).startsWith(STORED_TOKEN_PREFIX)
        ? storedOpaqueToken(row.reset_password_token)
        : row.reset_password_token;
    await pool.query(
      `UPDATE admin_users
       SET verification_token = $2,
           reset_password_token = $3
       WHERE id = $1`,
      [row.id, verificationToken, resetToken]
    );
  }
};

const RESET_EMAIL_WINDOW_MS = 60 * 60 * 1000;
const RESET_EMAIL_MAX = 3;
const resetRequestEmailHits = new Map();

const resetEmailIsLimited = (email) => {
  const key = String(email || "").trim().toLowerCase();
  if (!key) return false;
  const now = Date.now();
  if (resetRequestEmailHits.size > 5000) {
    for (const [entryKey, stamps] of resetRequestEmailHits) {
      const fresh = stamps.filter((stamp) => now - stamp < RESET_EMAIL_WINDOW_MS);
      if (fresh.length === 0) resetRequestEmailHits.delete(entryKey);
      else resetRequestEmailHits.set(entryKey, fresh);
    }
  }
  const recent = (resetRequestEmailHits.get(key) || []).filter(
    (stamp) => now - stamp < RESET_EMAIL_WINDOW_MS
  );
  if (recent.length >= RESET_EMAIL_MAX) {
    resetRequestEmailHits.set(key, recent);
    return true;
  }
  recent.push(now);
  resetRequestEmailHits.set(key, recent);
  return false;
};

const normalizeDeviceToken = (value) => {
  const token = String(value || "").trim().toLowerCase();
  return /^[a-f0-9]{64}$/.test(token) ? token : "";
};

const maskEmailAddress = (email) => {
  const raw = String(email || "").trim();
  const at = raw.indexOf("@");
  if (at < 1) return "";
  return `${raw.slice(0, 1)}***@${raw.slice(at + 1)}`;
};

const issueAdminJwt = (user) =>
  jwt.sign({ role: "admin", userId: user.id, username: user.username }, JWT_SECRET, {
    expiresIn: "1h"
  });

const recordAdminLogin = async (userId) => {
  await pool.query(
    `
      UPDATE admin_users
      SET previous_login_at = COALESCE(last_login_at, NOW()),
          last_login_at = NOW()
      WHERE id = $1
    `,
    [userId]
  );
};

const loadProfileEmail = async (userId) => {
  const result = await pool.query(
    "SELECT email FROM admin_user_profiles WHERE user_id = $1",
    [userId]
  );
  return String(result.rows[0]?.email || "").trim();
};

const rememberTrustedDevice = async (userId, deviceToken, userAgent) => {
  const expiresAt = new Date(Date.now() + DEVICE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  await pool.query(
    `
      INSERT INTO admin_trusted_devices (user_id, token_hash, user_agent, expires_at)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (user_id, token_hash) DO UPDATE SET
        last_used_at = NOW(),
        expires_at = EXCLUDED.expires_at,
        user_agent = EXCLUDED.user_agent
    `,
    [userId, hashOpaqueToken(deviceToken), String(userAgent || "").slice(0, 240), expiresAt]
  );
};

const clearTrustedDevicesForUser = async (userId) => {
  await pool.query("DELETE FROM admin_trusted_devices WHERE user_id = $1", [userId]);
  await pool.query("DELETE FROM admin_login_challenges WHERE user_id = $1", [userId]);
};

const sendDeviceLoginCodeEmail = async (email, username, code) => {
  const subject = "Inloggningskod – Kyrkevent";
  const html = `
    <p>Hej!</p>
    <p>Någon försöker logga in på kontot <strong>${username}</strong> från en ny enhet.</p>
    <p>Din kod är:</p>
    <p style="font-size:28px;letter-spacing:0.18em;font-weight:700;">${code}</p>
    <p>Koden gäller i 10 minuter. Om det inte var du kan du ignorera mailet.</p>
  `;
  await resend.emails.send({
    from: RESEND_FROM,
    to: email,
    subject,
    html
  });
};

const createDeviceLoginChallenge = async (user, deviceToken, userAgent) => {
  const email = await loadProfileEmail(user.id);
  if (!email || !resend || !RESEND_FROM) {
    return { skipped: true };
  }
  const code = String(crypto.randomInt(100000, 1000000));
  const challengeId = crypto.randomBytes(24).toString("hex");
  await pool.query(
    "DELETE FROM admin_login_challenges WHERE user_id = $1 OR expires_at <= NOW()",
    [user.id]
  );
  await pool.query(
    `
      INSERT INTO admin_login_challenges (id, user_id, code_hash, device_token_hash, user_agent, expires_at)
      VALUES ($1, $2, $3, $4, $5, $6)
    `,
    [
      challengeId,
      user.id,
      hashOpaqueToken(code),
      hashOpaqueToken(deviceToken),
      String(userAgent || "").slice(0, 240),
      new Date(Date.now() + LOGIN_CODE_TTL_MS)
    ]
  );
  try {
    await sendDeviceLoginCodeEmail(email, user.username, code);
  } catch (error) {
    await pool.query("DELETE FROM admin_login_challenges WHERE id = $1", [challengeId]);
    throw error;
  }
  return { skipped: false, challengeId, emailHint: maskEmailAddress(email) };
};

const requireAdmin = (req, res, next) => {
  if (!JWT_SECRET) {
    res.status(500).json({ ok: false, error: "JWT_SECRET is not set" });
    return;
  }
  const authHeader = req.headers.authorization || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : null;
  if (!token) {
    res.status(401).json({ ok: false, error: "Missing token" });
    return;
  }
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.userId = payload?.userId || null;
    req.username = payload?.username || null;
    if (!req.userId) {
      console.error("[requireAdmin] Token verified but userId missing in payload");
      res.status(401).json({ ok: false, error: "Invalid token" });
      return;
    }
    next();
  } catch (error) {
    const isExpired = error?.name === "TokenExpiredError";
    console.error(`[requireAdmin] JWT verification failed: ${error?.name} – ${error?.message}`);
    res
      .status(401)
      .json({ ok: false, error: isExpired ? "Token expired" : "Invalid token" });
  }
};

app.get("/admin/users/exists", async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT EXISTS (SELECT 1 FROM admin_users) AS has_users"
    );
    res.json({ ok: true, exists: result.rows[0]?.has_users === true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to check users" });
  }
});

app.post("/admin/users", signupLimiter, async (req, res) => {
  if (!JWT_SECRET) {
    res.status(500).json({ ok: false, error: "JWT_SECRET is not set" });
    return;
  }
  const { username, password, email } = req.body || {};
  const normalizedUsername = normalizeUsername(username);
  const normalizedEmail = String(email ?? "").trim();
  if (!normalizedUsername || !password) {
    res.status(400).json({ ok: false, error: "Missing username or password" });
    return;
  }
  const passwordError = getPasswordStrengthError(password);
  if (passwordError) {
    res.status(400).json({ ok: false, error: passwordError });
    return;
  }
  if (!normalizedEmail) {
    res.status(400).json({ ok: false, error: "E-post krävs för att skicka verifieringslänk." });
    return;
  }

  const passwordHash = await bcrypt.hash(String(password), 10);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const verificationToken = crypto.randomBytes(32).toString("hex");
  const client = await pool.connect();
  let committed = false;
  let createdUser = null;
  try {
    await client.query("BEGIN");
    await client.query("LOCK TABLE admin_users IN EXCLUSIVE MODE");

    const existingEmail = await client.query(
      "SELECT 1 FROM admin_user_profiles WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1",
      [normalizedEmail]
    );
    if (existingEmail.rowCount > 0) {
      await client.query("ROLLBACK");
      res.status(400).json({ ok: false, error: "Den här e-postadressen är redan registrerad." });
      return;
    }

    const result = await client.query(
      `INSERT INTO admin_users (username, password_hash, email_verified, verification_token, verification_token_expires_at)
       VALUES ($1, $2, FALSE, $3, $4)
       RETURNING id, username, created_at`,
      [normalizedUsername, passwordHash, storedOpaqueToken(verificationToken), expiresAt]
    );
    const newUserId = result.rows[0]?.id;
    if (!newUserId) {
      throw new Error("Failed to create user");
    }

    let profileCreated = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const profileId = generateShortProfileId();
      try {
        await client.query(
          `INSERT INTO admin_user_profiles (user_id, profile_id, email, subscription_plan)
           VALUES ($1, $2, $3, 'bas')`,
          [newUserId, profileId, normalizedEmail]
        );
        profileCreated = true;
        break;
      } catch (e) {
        if (e.code === "23505" && attempt < 9) continue;
        throw e;
      }
    }
    if (!profileCreated) {
      throw new Error("Failed to create profile");
    }

    await client.query("COMMIT");
    committed = true;
    createdUser = result.rows[0];
  } catch (error) {
    if (!committed) {
      try {
        await client.query("ROLLBACK");
      } catch (_) {
        /* transaktionen är redan avslutad */
      }
    }
    // eslint-disable-next-line no-console
    console.error("POST /admin/users error:", error);
    let message = "Failed to create user";
    if (error?.code === "23505") {
      message =
        error?.constraint === "admin_user_profiles_email_lower_unique"
          ? "Den här e-postadressen är redan registrerad."
          : "Användarnamnet används redan.";
    }
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: message });
    }
  } finally {
    client.release();
  }

  if (!committed || !createdUser) return;

  if (resend && RESEND_FROM && primaryFrontendUrl) {
    const verifyUrl = `${primaryFrontendUrl.replace(/\/+$/, "")}/verify-email?token=${encodeURIComponent(verificationToken)}`;
    const subject = "Aktivera ditt konto – Kyrkevent";
    const html = `
        <p>Hej!</p>
        <p>Du har skapat ett konto. Klicka på knappen nedan för att aktivera kontot och logga in.</p>
        <p><a href="${verifyUrl}" style="display:inline-block;padding:12px 24px;background:#c95a1a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Aktivera konto</a></p>
        <p>Om knappen inte fungerar, kopiera denna länk till webbläsaren:</p>
        <p><a href="${verifyUrl}">${verifyUrl}</a></p>
        <p>Länken gäller i 24 timmar.</p>
      `;
    try {
      await resend.emails.send({
        from: RESEND_FROM,
        to: normalizedEmail,
        subject,
        html
      });
    } catch (err) {
      console.error("Failed to send verification email", err);
    }
  }

  res.status(201).json({
    ok: true,
    user: createdUser,
    requiresVerification: true
  });
});

app.get("/admin/verify-email", verifyEmailLimiter, async (req, res) => {
  const token = (req.query.token || "").toString().trim();
  if (!token) {
    return res.status(400).json({ ok: false, error: "Token saknas." });
  }
  try {
    const result = await pool.query(
      `SELECT id FROM admin_users
       WHERE verification_token = $1
         AND (verification_token_expires_at IS NULL OR verification_token_expires_at > NOW())`,
      [storedOpaqueToken(token)]
    );
    if (result.rowCount === 0) {
      return res.json({
        ok: true,
        message:
          "Länken är redan använd eller har gått ut. Om du redan aktiverat kontot kan du logga in."
      });
    }
    const userId = result.rows[0].id;
    await pool.query(
      `UPDATE admin_users
       SET email_verified = TRUE, verification_token = NULL, verification_token_expires_at = NULL
       WHERE id = $1`,
      [userId]
    );
    res.json({ ok: true, message: "E-post verifierad. Du kan nu logga in." });
  } catch (err) {
    res.status(500).json({ ok: false, error: "Verifiering misslyckades." });
  }
});

app.post("/admin/password-reset-request", passwordResetRequestLimiter, async (req, res) => {
  const rawEmail = (req.body?.email || "").toString().trim();
  if (!rawEmail) {
    return res.status(400).json({ ok: false, error: "E-postadress saknas." });
  }
  if (resetEmailIsLimited(rawEmail)) {
    return res.status(429).json({
      ok: false,
      error: "För många återställningsförsök. Försök igen om en stund."
    });
  }
  try {
    const email = rawEmail.toLowerCase();
    const result = await pool.query(
      `SELECT u.id, u.username, p.email
       FROM admin_user_profiles p
       JOIN admin_users u ON u.id = p.user_id
       WHERE LOWER(p.email) = $1
       LIMIT 1`,
      [email]
    );

    if (result.rowCount === 0) {
      return res.json({
        ok: true,
        message:
          "Om adressen finns registrerad har vi skickat ett mail med en länk för att återställa lösenordet."
      });
    }

    const user = result.rows[0];
    const resetToken = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);

    await pool.query(
      `UPDATE admin_users
       SET reset_password_token = $1,
           reset_password_expires_at = $2
       WHERE id = $3`,
      [storedOpaqueToken(resetToken), expiresAt, user.id]
    );

    if (resend && RESEND_FROM && primaryFrontendUrl) {
      const resetUrl = `${primaryFrontendUrl.replace(/\/+$/, "")}/reset-password?token=${encodeURIComponent(
        resetToken
      )}`;
      const subject = "Återställ lösenord – Kyrkevent";
      const html = `
        <p>Hej!</p>
        <p>Du (eller någon annan) har begärt att återställa lösenordet för användaren <strong>${user.username}</strong>.</p>
        <p>Klicka på knappen nedan för att välja ett nytt lösenord.</p>
        <p><a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background:#c95a1a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Återställ lösenord</a></p>
        <p>Om knappen inte fungerar, kopiera denna länk till webbläsaren:</p>
        <p><a href="${resetUrl}">${resetUrl}</a></p>
        <p>Länken är giltig i 1 timme.</p>
      `;
      try {
        await resend.emails.send({
          from: RESEND_FROM,
          to: user.email,
          subject,
          html
        });
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error("Failed to send password reset email", err);
      }
    }

    res.json({
      ok: true,
      message:
        "Om adressen finns registrerad har vi skickat ett mail med en länk för att återställa lösenordet."
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("POST /admin/password-reset-request error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka återställningslänk." });
  }
});

app.post("/admin/password-reset", passwordResetSubmitLimiter, async (req, res) => {
  const token = (req.body?.token || "").toString().trim();
  const newPassword = (req.body?.password || "").toString();

  if (!token || !newPassword) {
    return res.status(400).json({ ok: false, error: "Token och nytt lösenord krävs." });
  }

  const resetPasswordError = getPasswordStrengthError(newPassword);
  if (resetPasswordError) {
    return res.status(400).json({ ok: false, error: resetPasswordError });
  }

  try {
    const result = await pool.query(
      `SELECT id FROM admin_users
       WHERE reset_password_token = $1
         AND reset_password_expires_at > NOW()`,
      [storedOpaqueToken(token)]
    );

    if (result.rowCount === 0) {
      return res
        .status(400)
        .json({ ok: false, error: "Ogiltig eller utgången länk. Begär en ny återställning." });
    }

    const userId = result.rows[0].id;
    const passwordHash = await bcrypt.hash(String(newPassword), 10);

    await pool.query(
      `UPDATE admin_users
       SET password_hash = $1,
           reset_password_token = NULL,
           reset_password_expires_at = NULL
       WHERE id = $2`,
      [passwordHash, userId]
    );
    await clearTrustedDevicesForUser(userId);

    res.json({ ok: true, message: "Lösenordet är uppdaterat. Du kan nu logga in." });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error("POST /admin/password-reset error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte uppdatera lösenordet." });
  }
});

app.post("/admin/users/reset", async (req, res) => {
  const secret = process.env.RESET_ADMIN_SECRET;
  if (!secret) {
    res.status(404).json({ ok: false, error: "Reset not configured" });
    return;
  }
  const provided = req.headers["x-reset-secret"] || req.body?.resetSecret || "";
  if (provided !== secret) {
    res.status(403).json({ ok: false, error: "Invalid secret" });
    return;
  }
  try {
    await pool.query("DELETE FROM admin_user_profiles");
    await pool.query("DELETE FROM admin_users");
    res.json({ ok: true, message: "All admin users removed" });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Reset failed" });
  }
});

app.post("/admin/login", loginLimiter, async (req, res) => {
  if (!JWT_SECRET) {
    res.status(500).json({ ok: false, error: "JWT_SECRET is not set" });
    return;
  }
  const { username, password, deviceToken } = req.body || {};
  const normalizedUsername = normalizeUsername(username);
  if (!normalizedUsername || !password) {
    res.status(400).json({ ok: false, error: "Missing username or password" });
    return;
  }
  try {
    const result = await pool.query(
      "SELECT id, username, password_hash, email_verified FROM admin_users WHERE username = $1",
      [normalizedUsername]
    );
    if (result.rowCount === 0) {
      res.status(401).json({ ok: false, error: "Invalid credentials" });
      return;
    }
    const user = result.rows[0];
    const matches = await bcrypt.compare(String(password), user.password_hash);
    if (!matches) {
      res.status(401).json({ ok: false, error: "Invalid credentials" });
      return;
    }
    if (user.email_verified === false) {
      res.status(403).json({
        ok: false,
        error: "Kontot är inte aktiverat. Klicka på länken i det e-postmeddelande vi skickade till dig."
      });
      return;
    }

    const normalizedDeviceToken = normalizeDeviceToken(deviceToken);
    const userAgent = req.get("user-agent") || "";
    if (normalizedDeviceToken) {
      const trusted = await pool.query(
        `
          SELECT id FROM admin_trusted_devices
          WHERE user_id = $1 AND token_hash = $2 AND expires_at > NOW()
        `,
        [user.id, hashOpaqueToken(normalizedDeviceToken)]
      );
      if (trusted.rowCount > 0) {
        const expiresAt = new Date(Date.now() + DEVICE_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
        await pool.query(
          `
            UPDATE admin_trusted_devices
            SET last_used_at = NOW(), expires_at = $2, user_agent = $3
            WHERE id = $1
          `,
          [trusted.rows[0].id, expiresAt, userAgent.slice(0, 240)]
        );
        await recordAdminLogin(user.id);
        res.json({ ok: true, token: issueAdminJwt(user) });
        return;
      }
    }

    const tokenToTrust = normalizedDeviceToken || crypto.randomBytes(32).toString("hex");
    const challenge = await createDeviceLoginChallenge(user, tokenToTrust, userAgent);
    if (challenge.skipped) {
      await rememberTrustedDevice(user.id, tokenToTrust, userAgent);
      await recordAdminLogin(user.id);
      res.json({ ok: true, token: issueAdminJwt(user), deviceToken: tokenToTrust });
      return;
    }
    res.json({
      ok: true,
      needsDeviceVerification: true,
      challengeId: challenge.challengeId,
      emailHint: challenge.emailHint,
      deviceToken: tokenToTrust
    });
  } catch (error) {
    console.error("POST /admin/login error:", error);
    res.status(500).json({ ok: false, error: "Login failed" });
  }
});

app.post("/admin/login/verify-device", loginLimiter, async (req, res) => {
  if (!JWT_SECRET) {
    res.status(500).json({ ok: false, error: "JWT_SECRET is not set" });
    return;
  }
  const challengeId = String(req.body?.challengeId || "").trim();
  const code = String(req.body?.code || "").replace(/\s+/g, "");
  const normalizedDeviceToken = normalizeDeviceToken(req.body?.deviceToken);
  if (!challengeId || !/^\d{6}$/.test(code) || !normalizedDeviceToken) {
    res.status(400).json({ ok: false, error: "Ange den sexsiffriga koden från e-posten." });
    return;
  }
  try {
    const result = await pool.query(
      `
        SELECT c.id, c.user_id, c.code_hash, c.device_token_hash, c.attempts, u.username
        FROM admin_login_challenges c
        JOIN admin_users u ON u.id = c.user_id
        WHERE c.id = $1 AND c.expires_at > NOW()
      `,
      [challengeId]
    );
    if (result.rowCount === 0) {
      res.status(400).json({ ok: false, error: "Koden har gått ut. Logga in igen för en ny kod." });
      return;
    }
    const challenge = result.rows[0];
    if (challenge.attempts >= LOGIN_CODE_MAX_ATTEMPTS) {
      await pool.query("DELETE FROM admin_login_challenges WHERE id = $1", [challengeId]);
      res.status(400).json({ ok: false, error: "För många felaktiga försök. Logga in igen." });
      return;
    }
    if (challenge.device_token_hash !== hashOpaqueToken(normalizedDeviceToken)) {
      res.status(400).json({ ok: false, error: "Den här enheten matchar inte inloggningen. Börja om." });
      return;
    }
    if (challenge.code_hash !== hashOpaqueToken(code)) {
      await pool.query(
        "UPDATE admin_login_challenges SET attempts = attempts + 1 WHERE id = $1",
        [challengeId]
      );
      res.status(401).json({ ok: false, error: "Fel kod. Kontrollera e-posten och försök igen." });
      return;
    }
    await pool.query("DELETE FROM admin_login_challenges WHERE id = $1", [challengeId]);
    await rememberTrustedDevice(challenge.user_id, normalizedDeviceToken, req.get("user-agent") || "");
    await recordAdminLogin(challenge.user_id);
    res.json({
      ok: true,
      token: issueAdminJwt({ id: challenge.user_id, username: challenge.username })
    });
  } catch (error) {
    console.error("POST /admin/login/verify-device error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte verifiera koden." });
  }
});

app.post("/admin/login/resend-device-code", loginLimiter, async (req, res) => {
  const challengeId = String(req.body?.challengeId || "").trim();
  const normalizedDeviceToken = normalizeDeviceToken(req.body?.deviceToken);
  if (!challengeId || !normalizedDeviceToken) {
    res.status(400).json({ ok: false, error: "Logga in igen för en ny kod." });
    return;
  }
  try {
    const result = await pool.query(
      `
        SELECT c.user_id, c.device_token_hash, u.username
        FROM admin_login_challenges c
        JOIN admin_users u ON u.id = c.user_id
        WHERE c.id = $1 AND c.expires_at > NOW()
      `,
      [challengeId]
    );
    if (result.rowCount === 0) {
      res.status(400).json({ ok: false, error: "Koden har gått ut. Logga in igen för en ny kod." });
      return;
    }
    const row = result.rows[0];
    if (row.device_token_hash !== hashOpaqueToken(normalizedDeviceToken)) {
      res.status(400).json({ ok: false, error: "Den här enheten matchar inte inloggningen. Börja om." });
      return;
    }
    const challenge = await createDeviceLoginChallenge(
      { id: row.user_id, username: row.username },
      normalizedDeviceToken,
      req.get("user-agent") || ""
    );
    if (challenge.skipped) {
      res.status(500).json({ ok: false, error: "Kunde inte skicka en ny kod." });
      return;
    }
    res.json({
      ok: true,
      challengeId: challenge.challengeId,
      emailHint: challenge.emailHint
    });
  } catch (error) {
    console.error("POST /admin/login/resend-device-code error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka en ny kod." });
  }
});

app.get("/admin/company-lookup", requireAdmin, async (req, res) => {
  const raw = (req.query.orgNumber || "").toString().trim();
  const orgNumber = raw.replace(/\D/g, "");
  if (!orgNumber || orgNumber.length !== 10) {
    return res.status(400).json({ ok: false, error: "Ogiltigt organisationsnummer (10 siffror)." });
  }
  if (!BOLAGSAPI_KEY) {
    return res.status(503).json({
      ok: false,
      error: "Företagsuppslag är inte konfigurerat. Lägg till BOLAGSAPI_KEY i .env (gratis nyckel på bolagsapi.se)."
    });
  }
  try {
    const apiRes = await fetch(`https://api.bolagsapi.se/v1/company/${orgNumber}`, {
      headers: { Authorization: `Bearer ${BOLAGSAPI_KEY}` }
    });
    if (!apiRes.ok) {
      if (apiRes.status === 404) {
        return res.json({ ok: false, error: "Företaget hittades inte." });
      }
      const errText = await apiRes.text();
      return res.status(apiRes.status).json({
        ok: false,
        error: "Kunde inte hämta företagsuppgifter.",
        details: errText.slice(0, 200)
      });
    }
    const company = await apiRes.json();
    const name = company.name || company.companyName || "";
    if (!name) {
      return res.json({ ok: false, error: "Inget företagsnamn i svar." });
    }
    res.json({ ok: true, name });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || "Företagsuppslag misslyckades." });
  }
});

app.get("/admin/profile", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT profile_id, first_name, last_name, organization, org_number, address, postal_code, city, email, phone, bg_number, subscription_plan, bas_event_credits, premium_activated_at, premium_ends_at, premium_avslut_requested_at, COALESCE(vat_exempt, false) AS vat_exempt
        FROM admin_user_profiles
        WHERE user_id = $1
      `,
      [req.userId]
    );
    let profile = result.rows[0] || null;
    if (profile && profile.subscription_plan === "premium" && profile.premium_avslut_requested_at && profile.premium_ends_at) {
      const expired = await pool.query(
        "SELECT (premium_ends_at::date < CURRENT_DATE AND premium_avslut_requested_at IS NOT NULL) AS expired FROM admin_user_profiles WHERE user_id = $1",
        [req.userId]
      );
      if (expired.rows[0]?.expired === true) {
        await pool.query(
          "UPDATE admin_user_profiles SET subscription_plan = 'bas' WHERE user_id = $1",
          [req.userId]
        );
        profile = { ...profile, subscription_plan: "bas" };
      }
    }
    if (profile && !profile.profile_id) {
      for (let attempt = 0; attempt < 10; attempt++) {
        const newId = generateShortProfileId();
        try {
          await pool.query(
            "UPDATE admin_user_profiles SET profile_id = $1 WHERE user_id = $2",
            [newId, req.userId]
          );
          profile = { ...profile, profile_id: newId };
          break;
        } catch (e) {
          if (e.code === "23505" && attempt < 9) continue;
          throw e;
        }
      }
    }
    const out = profile || {
      profile_id: null,
      first_name: "",
      last_name: "",
      organization: "",
      org_number: "",
      address: "",
      postal_code: "",
      city: "",
      email: "",
      phone: "",
      bg_number: "",
      subscription_plan: "bas",
      bas_event_credits: 0,
      premium_activated_at: null,
      premium_ends_at: null,
      premium_avslut_requested_at: null,
      vat_exempt: false
    };
    if (!out.subscription_plan) out.subscription_plan = "bas";
    out.subscription_plan = normalizeSubscriptionPlan(out.subscription_plan);
    if (out.vat_exempt == null) out.vat_exempt = false;
    if (out.bas_event_credits == null) out.bas_event_credits = 0;
    res.json({ ok: true, profile: out, isSuperAdmin: await userIsSuperAdmin(req.userId) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load profile" });
  }
});

app.post("/admin/payments/start-bas", requireAdmin, paymentLimiter, async (_req, res) => {
  res.status(410).json({
    ok: false,
    error: "Köp av eventkrediter är borttaget. Bas-abonnemang ingår vid registrering och biljettpriser aktiveras utan krediter."
  });
});

app.post("/admin/payments/preview-premium", requireAdmin, async (req, res) => {
  const listPriceSek = getPremiumPriceYear();
  const priced = premiumAmountAfterDiscount(listPriceSek, req.body?.discountCode);
  if (!priced.ok) {
    res.status(400).json({ ok: false, error: priced.error });
    return;
  }
  if (!priced.code) {
    res.status(400).json({ ok: false, error: "Ange en rabattkod." });
    return;
  }
  res.json({
    ok: true,
    code: priced.code,
    percent: priced.percent,
    amountSek: priced.amountSek,
    listPriceSek
  });
});

app.post("/admin/payments/start-premium", requireAdmin, paymentLimiter, async (req, res) => {
  try {
    const profileRow = await pool.query(
      "SELECT profile_id, first_name, last_name, organization, subscription_plan, premium_ends_at, premium_avslut_requested_at FROM admin_user_profiles WHERE user_id = $1",
      [req.userId]
    );
    const row = profileRow.rows[0];
    const profileId = row?.profile_id || "";
    if (!profileId) {
      res.status(400).json({ ok: false, error: "Profil saknas. Spara profilen först." });
      return;
    }
    const firstName = String(row?.first_name ?? "").trim();
    const lastName = String(row?.last_name ?? "").trim();
    const organization = String(row?.organization ?? "").trim();
    if (!firstName || !lastName || !organization) {
      res.status(400).json({
        ok: false,
        error: "Fyll i förnamn, efternamn och organisation under Profil och spara innan du aktiverar Premium."
      });
      return;
    }
    const todayStr = new Date().toISOString().slice(0, 10);
    const endsAtStr = row?.premium_ends_at ? new Date(row.premium_ends_at).toISOString().slice(0, 10) : "";
    const premiumCancelled = Boolean(row?.premium_avslut_requested_at);
    const hasActivePremium =
      (row?.subscription_plan || "").toLowerCase() === "premium" &&
      (!premiumCancelled || !endsAtStr || endsAtStr >= todayStr);
    if (hasActivePremium) {
      res.status(400).json({ ok: false, error: "Du har redan ett aktivt Premium-abonnemang." });
      return;
    }
    const listPriceSek = getPremiumPriceYear();
    const priced = premiumAmountAfterDiscount(listPriceSek, req.body?.discountCode);
    if (!priced.ok) {
      res.status(400).json({ ok: false, error: priced.error });
      return;
    }
    const amountSek = priced.amountSek;
    const premiumPayload = {
      type: "premium",
      profile_id: profileId,
      amountSek,
      listPriceSek,
      discountCode: priced.code || undefined,
      discountPercent: priced.percent || undefined
    };
    if (amountSek <= 0) {
      await pool.query(
        `
          UPDATE admin_user_profiles
          SET subscription_plan = 'premium',
              premium_activated_at = NOW(),
              premium_ends_at = NOW() + interval '1 year',
              premium_avslut_requested_at = NULL
          WHERE user_id = $1
        `,
        [req.userId]
      );
      const paymentId = `free-premium-${req.userId}-${Date.now()}`;
      await pool.query(
        `
          INSERT INTO payment_orders (payment_id, payload, status, booking_id)
          VALUES ($1, $2, 'paid', -1)
        `,
        [paymentId, { ...premiumPayload, amountSek: 0 }]
      );
      res.json({ ok: true, activated: true, amountSek: 0 });
      return;
    }
    if (!mollie) {
      res.status(500).json({ ok: false, error: "MOLLIE_API_KEY is not set" });
      return;
    }
    const redirectUrl = getPaymentStatusRedirectUrl(req, res);
    if (!redirectUrl) {
      return;
    }
    const payment = await mollie.payments.create(
      molliePaymentCreatePayload({
        amountValue: amountSek.toFixed(2),
        description: `${profileId} Premium`,
        redirectUrl
      })
    );
    const checkoutUrl = payment.getCheckoutUrl ? payment.getCheckoutUrl() : payment?._links?.checkout?.href;
    if (!checkoutUrl) {
      res.status(500).json({ ok: false, error: "Missing checkout URL" });
      return;
    }
    const verifyToken = crypto.randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO payment_orders (payment_id, payload, status, verify_token) VALUES ($1, $2, $3, $4)
       ON CONFLICT (payment_id) DO UPDATE SET
         payload = EXCLUDED.payload,
         status = EXCLUDED.status,
         verify_token = COALESCE(payment_orders.verify_token, EXCLUDED.verify_token)`,
      [payment.id, premiumPayload, payment.status, verifyToken]
    );
    res.json({ ok: true, checkoutUrl, verifyToken });
  } catch (error) {
    res.status(500).json({ ok: false, error: error?.message || "Kunde inte starta betalning." });
  }
});

app.put("/admin/profile", requireAdmin, async (req, res) => {
  const {
    firstName,
    lastName,
    organization,
    orgNumber,
    address,
    postalCode,
    city,
    email,
    phone,
    bgNumber,
    subscriptionPlan,
    vatExempt
  } = req.body || {};
  const vatExemptBool = vatExempt === true || vatExempt === "true" || vatExempt === 1 || vatExempt === "1";
  const plan = ["bas", "premium"].includes(String(subscriptionPlan || "").toLowerCase())
    ? String(subscriptionPlan).toLowerCase()
    : normalizeSubscriptionPlan(subscriptionPlan);
  try {
    const existing = await pool.query(
      "SELECT profile_id, subscription_plan, premium_activated_at, premium_ends_at, premium_avslut_requested_at FROM admin_user_profiles WHERE user_id = $1",
      [req.userId]
    );
    const wasPremium = (existing.rows[0]?.subscription_plan || "").toLowerCase() === "premium";
    const premiumEndsAt = existing.rows[0]?.premium_ends_at;
    const todayStr = new Date().toISOString().slice(0, 10);
    const endsAtStr = premiumEndsAt ? new Date(premiumEndsAt).toISOString().slice(0, 10) : "";
    const premiumCancelled = Boolean(existing.rows[0]?.premium_avslut_requested_at);
    const premiumStillActive = wasPremium && (!premiumCancelled || !endsAtStr || endsAtStr >= todayStr);
    let effectivePlan = premiumStillActive && plan === "bas" ? "premium" : plan;
    if (plan === "premium" && !premiumStillActive) {
      effectivePlan = normalizeSubscriptionPlan(existing.rows[0]?.subscription_plan);
    }
    let profileId = existing.rows[0]?.profile_id;
    for (let attempt = 0; attempt < 10; attempt++) {
      if (!profileId) profileId = generateShortProfileId();
      try {
        const result = await pool.query(
          `
        INSERT INTO admin_user_profiles
          (user_id, profile_id, first_name, last_name, organization, org_number, address, postal_code, city, email, phone, bg_number, subscription_plan, vat_exempt)
        VALUES
          ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        ON CONFLICT (user_id) DO UPDATE SET
          profile_id = COALESCE(admin_user_profiles.profile_id, EXCLUDED.profile_id),
          first_name = EXCLUDED.first_name,
          last_name = EXCLUDED.last_name,
          organization = EXCLUDED.organization,
          org_number = EXCLUDED.org_number,
          address = EXCLUDED.address,
          postal_code = EXCLUDED.postal_code,
          city = EXCLUDED.city,
          email = admin_user_profiles.email,
          phone = EXCLUDED.phone,
          bg_number = EXCLUDED.bg_number,
          subscription_plan = EXCLUDED.subscription_plan,
          vat_exempt = EXCLUDED.vat_exempt,
          updated_at = NOW()
        RETURNING profile_id, first_name, last_name, organization, org_number, address, postal_code, city, email, phone, bg_number, subscription_plan, vat_exempt
      `,
          [
            req.userId,
            profileId,
            String(firstName || "").trim(),
            String(lastName || "").trim(),
            String(organization || "").trim(),
            String(orgNumber || "").trim(),
            String(address || "").trim(),
            String(postalCode || "").trim(),
            String(city || "").trim(),
            String(email || "").trim(),
            String(phone || "").trim(),
            String(bgNumber || "").trim(),
            effectivePlan,
            vatExemptBool
          ]
        );
        const profileRow = await pool.query(
          "SELECT profile_id, first_name, last_name, organization, org_number, address, postal_code, city, email, phone, bg_number, subscription_plan, premium_activated_at, premium_ends_at, COALESCE(vat_exempt, false) AS vat_exempt FROM admin_user_profiles WHERE user_id = $1",
          [req.userId]
        );
        res.json({ ok: true, profile: profileRow.rows[0] || result.rows[0] });
        return;
      } catch (err) {
        if (err.code === "23505" && !existing.rows[0]?.profile_id) {
          profileId = null;
          continue;
        }
        throw err;
      }
    }
    res.status(500).json({ ok: false, error: "Failed to generate unique profile ID" });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update profile" });
  }
});

app.post("/admin/profile/premium-avslut", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE admin_user_profiles
       SET premium_avslut_requested_at = NOW()
       WHERE user_id = $1 AND subscription_plan = 'premium' AND premium_ends_at IS NOT NULL AND premium_ends_at::date >= CURRENT_DATE
       RETURNING user_id, premium_avslut_requested_at`,
      [req.userId]
    );
    if (result.rowCount === 0) {
      return res.status(400).json({ ok: false, error: "Inget aktivt Premium-abonnemang att avsluta." });
    }
    res.json({ ok: true, premium_avslut_requested_at: result.rows[0].premium_avslut_requested_at });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte registrera avslut." });
  }
});

app.post("/admin/profile/premium-ateraktivera", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `UPDATE admin_user_profiles
       SET premium_avslut_requested_at = NULL
       WHERE user_id = $1
         AND subscription_plan = 'premium'
         AND premium_ends_at IS NOT NULL
         AND premium_ends_at::date >= CURRENT_DATE
         AND premium_avslut_requested_at IS NOT NULL
       RETURNING user_id`,
      [req.userId]
    );
    if (result.rowCount === 0) {
      return res.status(400).json({ ok: false, error: "Inget avslutat Premium-abonnemang att aktivera igen." });
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte aktivera Premium igen." });
  }
});

app.put("/admin/profile/password", requireAdmin, async (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) {
    res.status(400).json({ ok: false, error: "Missing passwords" });
    return;
  }
  const passwordError = getPasswordStrengthError(newPassword);
  if (passwordError) {
    res.status(400).json({ ok: false, error: passwordError });
    return;
  }
  try {
    const result = await pool.query(
      "SELECT password_hash FROM admin_users WHERE id = $1",
      [req.userId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "User not found" });
      return;
    }
    const matches = await bcrypt.compare(String(currentPassword), result.rows[0].password_hash);
    if (!matches) {
      res.status(401).json({ ok: false, error: "Invalid password" });
      return;
    }
    const nextHash = await bcrypt.hash(String(newPassword), 10);
    await pool.query("UPDATE admin_users SET password_hash = $1 WHERE id = $2", [
      nextHash,
      req.userId
    ]);
    await clearTrustedDevicesForUser(req.userId);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update password" });
  }
});

app.get("/admin/events", requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT e.id, e.slug, e.name, e.theme, e.event_start_date, e.event_end_date, e.registration_deadline,
               e.max_participants, e.confirmation_note, COALESCE(e.vat_rate_percent, 25) AS vat_rate_percent, e.created_at,
               (
                 SELECT COUNT(*)::int
                 FROM bookings b
                 WHERE b.event_id = e.id
                   AND b.voided_at IS NULL
                   AND u.previous_login_at IS NOT NULL
                   AND b.created_at > u.previous_login_at
                   AND (s.seen_login_at IS NULL OR b.created_at > s.seen_login_at)
               ) AS new_booking_count
        FROM events e
        JOIN admin_users u ON u.id = e.user_id
        LEFT JOIN admin_event_booking_seen s ON s.user_id = e.user_id AND s.event_id = e.id
        WHERE e.user_id = $1
        ORDER BY e.created_at DESC, e.id DESC
      `,
      [_req.userId]
    );
    res.json({
      ok: true,
      events: (result.rows || []).map((row) => {
        const event = formatEventDates(row);
        const count = Number(event.new_booking_count) || 0;
        delete event.new_booking_count;
        return { ...event, newBookingCount: count };
      })
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load events" });
  }
});

app.post("/admin/events/:id/seen-bookings", requireAdmin, async (req, res) => {
  const eventId = normalizeEventId(req.params.id);
  if (!eventId) {
    res.status(400).json({ ok: false, error: "Missing event" });
    return;
  }
  try {
    const owned = await pool.query(
      `
        SELECT e.id
        FROM events e
        WHERE e.id = $1
          AND (
            e.user_id = $2
            OR ${eventSharedWithUserCondition("e", "$2")}
          )
      `,
      [eventId, req.userId]
    );
    if (owned.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    await pool.query(
      `
        INSERT INTO admin_event_booking_seen (user_id, event_id, seen_login_at)
        VALUES ($1, $2, NOW())
        ON CONFLICT (user_id, event_id)
        DO UPDATE SET seen_login_at = NOW()
      `,
      [req.userId, eventId]
    );
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte markera anmälningarna som sedda" });
  }
});

const parsePrisToNumber = (v) => {
  if (v == null || v === "") return 0;
  const s = String(v).trim().replace(",", ".");
  const match = s.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : 0;
};

/** Kvarvarande biljettintäkt efter delåterbetalning (serviceavgift ingår inte). */
function getBookingNetTicketRevenue(booking) {
  const status = String(booking?.payment_status || "").toLowerCase();
  if (booking?.added_manually === true || status === "external") return 0;
  if (status !== "paid" && status !== "refunded") return 0;
  const ticket = Math.round(parsePrisToNumber(booking?.pris) * 100) / 100;
  if (ticket < 0.01) return 0;
  const refunded = Math.round(parsePrisToNumber(booking?.refund_amount) * 100) / 100;
  return Math.max(0, Math.round((ticket - refunded) * 100) / 100);
}

function getBookingRemainingTicketRefund(booking) {
  const ticket = Math.round(parsePrisToNumber(booking?.pris) * 100) / 100;
  const refunded = Math.round(parsePrisToNumber(booking?.refund_amount) * 100) / 100;
  return Math.max(0, Math.round((ticket - refunded) * 100) / 100);
}

function bookingHasPriorRefund(booking) {
  return Math.round(parsePrisToNumber(booking?.refund_amount) * 100) / 100 > 0.001;
}

const formatMollieAmount = (amountSek) => {
  const n = Math.round(Number(amountSek) * 100) / 100;
  if (!Number.isFinite(n) || n <= 0) return null;
  return n.toFixed(2);
};

const mapEventShareRow = (row) => ({
  id: row.id,
  email: String(row.email || "").trim(),
  createdAt: row.created_at ? new Date(row.created_at).toISOString() : null
});

app.get("/admin/shared-events", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT e.id, e.slug, e.name, e.theme, e.event_start_date, e.event_end_date, e.registration_deadline,
               e.max_participants, e.confirmation_note, COALESCE(e.vat_rate_percent, 25) AS vat_rate_percent, e.created_at,
               COALESCE(NULLIF(TRIM(owner_profile.organization), ''), '') AS shared_by_organization,
               COALESCE(NULLIF(TRIM(owner_profile.first_name), ''), '') AS shared_by_first_name,
               COALESCE(NULLIF(TRIM(owner_profile.last_name), ''), '') AS shared_by_last_name,
               COALESCE(owner_profile.vat_exempt, false) AS owner_vat_exempt,
               (
                 SELECT COUNT(*)::int
                 FROM bookings b
                 WHERE b.event_id = e.id
                   AND b.voided_at IS NULL
                   AND viewer.previous_login_at IS NOT NULL
                   AND b.created_at > viewer.previous_login_at
                   AND (seen.seen_login_at IS NULL OR b.created_at > seen.seen_login_at)
               ) AS new_booking_count
        FROM event_shares s
        JOIN events e ON e.id = s.event_id AND e.user_id = s.owner_user_id
        JOIN admin_users viewer ON viewer.id = s.shared_with_user_id
        LEFT JOIN admin_user_profiles owner_profile ON owner_profile.user_id = e.user_id
        LEFT JOIN admin_event_booking_seen seen ON seen.user_id = viewer.id AND seen.event_id = e.id
        WHERE s.shared_with_user_id = $1
          AND e.user_id IS NOT NULL
          AND e.user_id <> $1
        ORDER BY e.created_at DESC, e.id DESC
      `,
      [req.userId]
    );
    res.json({
      ok: true,
      events: (result.rows || []).map((row) => {
        const event = formatEventDates(row);
        const count = Number(event.new_booking_count) || 0;
        const sharedByName = [event.shared_by_first_name, event.shared_by_last_name]
          .map((part) => String(part || "").trim())
          .filter(Boolean)
          .join(" ");
        const sharedByOrganization = String(event.shared_by_organization || "").trim();
        const ownerVatExempt = event.owner_vat_exempt === true;
        delete event.new_booking_count;
        delete event.shared_by_organization;
        delete event.shared_by_first_name;
        delete event.shared_by_last_name;
        delete event.owner_vat_exempt;
        return { ...event, newBookingCount: count, sharedByName, sharedByOrganization, ownerVatExempt };
      })
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda delade event." });
  }
});

app.get("/admin/events/:id/shares", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwner(req.params.id, req.userId, res);
  if (!eventId) return;
  try {
    const result = await pool.query(
      `
        SELECT s.id,
               COALESCE(NULLIF(TRIM(p.email), ''), s.shared_with_email) AS email,
               s.created_at
        FROM event_shares s
        JOIN events e ON e.id = s.event_id AND e.user_id = s.owner_user_id
        LEFT JOIN admin_user_profiles p ON p.user_id = s.shared_with_user_id
        WHERE s.event_id = $1 AND e.user_id = $2
        ORDER BY s.created_at ASC, s.id ASC
      `,
      [eventId, req.userId]
    );
    res.json({ ok: true, shares: (result.rows || []).map(mapEventShareRow) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte hämta delningar." });
  }
});

app.post("/admin/events/:id/shares", eventShareLimiter, requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwner(req.params.id, req.userId, res);
  if (!eventId) return;
  const email = normalizeShareEmail(req.body?.email);
  if (!isPlausibleShareEmail(email)) {
    res.status(400).json({ ok: false, error: "Ange en giltig e-postadress." });
    return;
  }
  try {
    const countResult = await pool.query(
      "SELECT COUNT(*)::int AS count FROM event_shares WHERE event_id = $1 AND owner_user_id = $2",
      [eventId, req.userId]
    );
    if ((countResult.rows[0]?.count || 0) >= MAX_EVENT_SHARES) {
      res.status(400).json({ ok: false, error: `Du kan dela eventet med högst ${MAX_EVENT_SHARES} konton.` });
      return;
    }
    const matches = await pool.query(
      `
        SELECT u.id, u.email_verified, TRIM(p.email) AS email
        FROM admin_user_profiles p
        JOIN admin_users u ON u.id = p.user_id
        WHERE LOWER(TRIM(p.email)) = $1
        ORDER BY u.email_verified DESC, u.id ASC
        LIMIT 5
      `,
      [email]
    );
    const others = (matches.rows || []).filter((row) => Number(row.id) !== Number(req.userId));
    if ((matches.rowCount || 0) > 0 && others.length === 0) {
      res.status(400).json({ ok: false, error: "Du kan inte dela eventet med ditt eget konto." });
      return;
    }
    const target = others[0];
    if (!target || target.email_verified !== true) {
      res.status(400).json({
        ok: false,
        error: "Det gick inte att dela eventbehörigheten med den e-postadressen."
      });
      return;
    }
    const inserted = await pool.query(
      `
        INSERT INTO event_shares (event_id, owner_user_id, shared_with_user_id, shared_with_email)
        VALUES ($1, $2, $3, $4)
        RETURNING id, created_at
      `,
      [eventId, req.userId, target.id, email]
    );
    res.status(201).json({
      ok: true,
      share: mapEventShareRow({
        id: inserted.rows[0].id,
        email: String(target.email || email).trim(),
        created_at: inserted.rows[0].created_at
      })
    });
  } catch (error) {
    if (error?.code === "23505") {
      res.status(400).json({ ok: false, error: "Eventet delas redan med den e-postadressen." });
      return;
    }
    res.status(500).json({ ok: false, error: "Kunde inte dela eventet." });
  }
});

app.delete("/admin/events/:id/shares/:shareId", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwner(req.params.id, req.userId, res);
  if (!eventId) return;
  const shareId = Number.parseInt(req.params.shareId, 10);
  if (!Number.isInteger(shareId) || shareId < 1) {
    res.status(400).json({ ok: false, error: "Ogiltig delning." });
    return;
  }
  try {
    const result = await pool.query(
      `
        DELETE FROM event_shares
        WHERE id = $1 AND event_id = $2 AND owner_user_id = $3
        RETURNING id
      `,
      [shareId, eventId, req.userId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Delningen hittades inte." });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ta bort delningen." });
  }
});

const isNonTicketMolliePaymentPayload = (payload) => {
  if (!payload || typeof payload !== "object") return true;
  if (payload.type === "bas" || payload.type === "premium") return true;
  if (payload.quantity != null && payload.profile_id && !payload.eventId && !payload.items) return true;
  return false;
};

const payloadMatchesEventTicketBooking = (payload, booking) => {
  if (isNonTicketMolliePaymentPayload(payload)) return false;
  const eventId = Number(booking.event_id);
  if (!Number.isFinite(eventId)) return false;
  if (Array.isArray(payload.items) && payload.items.length > 0) {
    return payload.items.some((item) => Number(item.eventId) === eventId);
  }
  return Number(payload.eventId) === eventId;
};

async function findPaymentOrderForBooking(bookingId) {
  const result = await pool.query(
    `
      SELECT payment_id, payload, status, booking_id, booking_ids, created_at
      FROM payment_orders
      WHERE booking_id = $1 OR $1 = ANY(COALESCE(booking_ids, ARRAY[]::integer[]))
      ORDER BY created_at DESC
      LIMIT 1
    `,
    [bookingId]
  );
  return result.rows[0] || null;
}

async function getMolliePaymentRefundBalance(paymentId) {
  const payment = await mollie.payments.get(paymentId);
  const status = String(payment.status || "").toLowerCase();
  if (status !== "paid") {
    return { ok: false, error: "Betalningen är inte slutförd hos Mollie och kan inte återbetalas." };
  }
  const paid = Number(payment.amount?.value || 0);
  const refunded = Number(payment.amountRefunded?.value || 0);
  const remaining = Math.round((paid - refunded) * 100) / 100;
  if (remaining < 0.01) {
    return { ok: false, error: "Hela betalningen är redan återbetalad hos Mollie." };
  }
  return {
    ok: true,
    paid,
    refunded,
    remaining,
    currency: payment.amount?.currency || MOLLIE_CURRENCY
  };
}

async function createMollieRefund(paymentId, amountSek, description, metadata) {
  const value = formatMollieAmount(amountSek);
  if (!value) {
    throw new Error("Ogiltigt belopp för återbetalning.");
  }
  const amount = { currency: MOLLIE_CURRENCY, value };
  if (mollie.paymentRefunds?.create) {
    return mollie.paymentRefunds.create({
      paymentId,
      amount,
      description,
      metadata: metadata || {}
    });
  }
  const res = await fetch(`https://api.mollie.com/v2/payments/${encodeURIComponent(paymentId)}/refunds`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${MOLLIE_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ amount, description, metadata: metadata || {} })
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data?.detail || data?.title || data?.message || "Mollie återbetalning misslyckades.";
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  return data;
}

const PAYOUT_REFUND_LOCK_STATUSES = ["pågår", "betald"];

async function getEventPayoutRefundLockStatus(eventId, queryable = pool) {
  const result = await queryable.query(
    `
      SELECT status FROM payout_requests
      WHERE $1 = ANY(event_ids) AND status = ANY($2::text[])
      ORDER BY requested_at DESC
      LIMIT 1
    `,
    [eventId, PAYOUT_REFUND_LOCK_STATUSES]
  );
  return result.rowCount > 0 ? result.rows[0].status : null;
}

function payoutRefundLockErrorMessage(payoutStatus) {
  if (payoutStatus === "betald") {
    return "Återbetalning är stängd eftersom utbetalning för detta event redan är genomförd.";
  }
  return "Återbetalning är stängd eftersom utbetalning redan har begärts för detta event.";
}

async function buildBookingRefundContext(bookingId, userId) {
  const bookingResult = await pool.query(
    `
      SELECT b.id, b.event_id, b.name, b.email, b.pris, b.payment_status, b.refunded_at, b.refund_amount, b.added_manually
      FROM bookings b
      INNER JOIN events e ON e.id = b.event_id AND ${eventVisibleToUserCondition("e", "$2")}
      WHERE b.id = $1
    `,
    [bookingId, userId]
  );
  if (bookingResult.rowCount === 0) {
    return { ok: false, status: 404, error: "Bokning hittades inte." };
  }
  const booking = bookingResult.rows[0];
  const paymentStatus = String(booking.payment_status || "").toLowerCase();
  if (paymentStatus === "external" || booking.added_manually === true) {
    return {
      ok: false,
      status: 400,
      error:
        paymentStatus === "external"
          ? "Den här posten är betald via ett annat system och kan inte återbetalas här."
          : "Manuellt tillagda poster kan inte återbetalas här."
    };
  }
  if (paymentStatus !== "paid") {
    return { ok: false, status: 400, error: "Endast betalda biljetter kan återbetalas." };
  }
  if (bookingHasPriorRefund(booking)) {
    return {
      ok: false,
      status: 400,
      error: "Återbetalning har redan gjorts för denna biljett. Endast en återbetalning per biljett är tillåten."
    };
  }
  const priorRefundRow = await pool.query(
    "SELECT 1 FROM payment_refunds WHERE booking_id = $1 LIMIT 1",
    [bookingId]
  );
  if (priorRefundRow.rowCount > 0) {
    return {
      ok: false,
      status: 400,
      error: "Återbetalning har redan gjorts för denna biljett. Endast en återbetalning per biljett är tillåten."
    };
  }
  const payoutLockStatus = await getEventPayoutRefundLockStatus(booking.event_id);
  if (payoutLockStatus) {
    return {
      ok: false,
      status: 403,
      error: payoutRefundLockErrorMessage(payoutLockStatus),
      payoutLocked: true,
      payoutStatus: payoutLockStatus
    };
  }
  const ticketPrice = Math.round(parsePrisToNumber(booking.pris) * 100) / 100;
  if (ticketPrice < 0.01) {
    return { ok: false, status: 400, error: "Biljettpris saknas eller är ogiltigt." };
  }
  const paymentOrder = await findPaymentOrderForBooking(bookingId);
  if (!paymentOrder?.payment_id) {
    return {
      ok: false,
      status: 400,
      error: "Ingen Mollie-betalning kopplad till denna biljett (t.ex. gratis anmälan)."
    };
  }
  if (Number(paymentOrder.booking_id) === -1) {
    return { ok: false, status: 400, error: "Denna betalning gäller inte en eventbiljett." };
  }
  const payload = paymentOrder.payload || {};
  if (!payloadMatchesEventTicketBooking(payload, booking)) {
    return {
      ok: false,
      status: 403,
      error:
        "Återbetalning är endast tillåten för eventbiljetter. Abonnemang (Bas/Premium) och andra betalningstyper kan inte återbetalas här."
    };
  }
  if (!mollie) {
    return { ok: false, status: 500, error: "MOLLIE_API_KEY is not set" };
  }
  const balance = await getMolliePaymentRefundBalance(paymentOrder.payment_id);
  if (!balance.ok) {
    return { ok: false, status: 400, error: balance.error };
  }
  const maxRefundAmount = Math.min(ticketPrice, balance.remaining);
  const cartBookingCount = Array.isArray(paymentOrder.booking_ids)
    ? paymentOrder.booking_ids.filter((id) => Number(id) > 0).length
    : paymentOrder.booking_id && Number(paymentOrder.booking_id) > 0
      ? 1
      : 0;
  return {
    ok: true,
    booking,
    paymentId: paymentOrder.payment_id,
    ticketPrice,
    maxRefundAmount,
    paymentPaidTotal: balance.paid,
    paymentRefundedTotal: balance.refunded,
    paymentRemaining: balance.remaining,
    sharedCartPayment: cartBookingCount > 1,
    cartBookingCount
  };
}

function addDaysToDateStr(dateStr, days) {
  if (!dateStr || typeof dateStr !== "string") return null;
  const m = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function todayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const mo = String(d.getMonth() + 1).padStart(2, "0");
  const da = String(d.getDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

function isPublicEventEnded(eventRow) {
  const days = getEventInactiveAfterDays();
  if (days == null) return false;
  const endDate = toDateOnlyString(eventRow?.event_end_date ?? eventRow?.event_start_date);
  if (!endDate) return false;
  const cutoff = addDaysToDateStr(endDate, days);
  if (!cutoff) return false;
  return todayDateStr() >= cutoff;
}

function isRegistrationClosed(eventRow) {
  const today = todayDateStr();
  const endDate = toDateOnlyString(eventRow?.event_end_date ?? eventRow?.event_start_date);
  if (!endDate || endDate < today) return true;
  const deadline = toDateOnlyString(eventRow?.registration_deadline);
  if (deadline && today > deadline) return true;
  return false;
}

app.get("/admin/payout-summary", requireAdmin, async (req, res) => {
  try {
    const eventsResult = await pool.query(
      "SELECT id, name, slug, event_start_date, event_end_date FROM events WHERE user_id = $1 ORDER BY name ASC",
      [req.userId]
    );
    const events = eventsResult.rows || [];
    const eventIds = events.map((e) => e.id);
    if (eventIds.length === 0) {
      return res.json({ ok: true, events: [], grandTotal: 0, payoutDaysAfterEvent: PAYOUT_DAYS_AFTER_EVENT });
    }
    const bookingsResult = await pool.query(
      "SELECT event_id, pris, refund_amount, payment_status FROM bookings WHERE payment_status IN ('paid', 'refunded') AND event_id = ANY($1::int[])",
      [eventIds]
    );
    const byEvent = {};
    events.forEach((e) => {
      const endDate = toDateOnlyString(e.event_end_date ?? e.event_start_date);
      byEvent[e.id] = {
        id: e.id,
        name: e.name,
        slug: e.slug,
        endDate,
        totalRevenue: 0,
        paidCount: 0
      };
    });
    (bookingsResult.rows || []).forEach((row) => {
      const rev = getBookingNetTicketRevenue(row);
      if (rev > 0 && byEvent[row.event_id]) {
        byEvent[row.event_id].totalRevenue += rev;
        byEvent[row.event_id].paidCount += 1;
      }
    });
    const [disbursedByEvent, paidPayoutEventIds] = await Promise.all([
      getDisbursedByEvent(pool, eventIds),
      getPaidPayoutEventIds(pool, eventIds)
    ]);
    const eventsWithRevenue = events.map((e) => {
      const totalRevenue = roundMoney(byEvent[e.id].totalRevenue);
      const disbursed = disbursedByEvent[e.id] || { gross: 0, net: 0, count: 0 };
      const remainingRevenue = roundMoney(Math.max(0, totalRevenue - disbursed.gross));
      const hasPaidPayoutRequest = paidPayoutEventIds.has(e.id);
      return {
        id: e.id,
        name: e.name,
        slug: e.slug,
        endDate: byEvent[e.id].endDate,
        totalRevenue,
        remainingRevenue,
        disbursedGross: disbursed.gross,
        disbursedNet: disbursed.net,
        partialPayoutCount: disbursed.count,
        hasPartialPayout: disbursed.count > 0,
        hasPaidPayoutRequest,
        isPartiallyPaid: disbursed.count > 0 && !hasPaidPayoutRequest && remainingRevenue > 0.009,
        isFullyPaidOut: hasPaidPayoutRequest,
        isFullyDisbursed: hasPaidPayoutRequest || (totalRevenue > 0 && remainingRevenue <= 0.009),
        paidCount: byEvent[e.id].paidCount
      };
    });
    const grandTotal = roundMoney(
      eventsWithRevenue.reduce((s, e) => s + (e.remainingRevenue > 0 ? e.remainingRevenue : 0), 0)
    );
    res.json({
      ok: true,
      events: eventsWithRevenue,
      grandTotal,
      payoutDaysAfterEvent: PAYOUT_DAYS_AFTER_EVENT,
      payoutFeeAmount: getPayoutFeeAmount(),
      payoutFeeVatRatePercent: PAYOUT_FEE_VAT_RATE_PERCENT,
      payoutFeeAmountInclVat: getStandardPayoutFeeBreakdown().feeInclVat
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load payout summary" });
  }
});

function getStandardPayoutFeeBreakdown() {
  const feeExclVat = roundMoney(getPayoutFeeAmount());
  const feeVat = roundMoney((feeExclVat * PAYOUT_FEE_VAT_RATE_PERCENT) / 100);
  const feeInclVat = roundMoney(feeExclVat + feeVat);
  return { feeExclVat, feeVat, feeInclVat };
}

function breakdownPayoutFeeDeduction(deductionInclVat) {
  const total = roundMoney(deductionInclVat);
  if (total <= 0) {
    return { feeExclVat: 0, feeVat: 0, feeInclVat: 0 };
  }
  const standard = getStandardPayoutFeeBreakdown();
  if (total >= standard.feeInclVat - 0.009) {
    return standard;
  }
  const feeExclVat = roundMoney(total / (1 + PAYOUT_FEE_VAT_RATE_PERCENT / 100));
  const feeVat = roundMoney(total - feeExclVat);
  return { feeExclVat, feeVat, feeInclVat: total };
}

function computeFinalPayoutFee(grossAmount) {
  const gross = roundMoney(grossAmount);
  if (gross <= 0.009) {
    return { fee: 0, feeExclVat: 0, feeVat: 0, net: 0 };
  }
  const standard = getStandardPayoutFeeBreakdown();
  const fee = roundMoney(Math.min(standard.feeInclVat, gross));
  const { feeExclVat, feeVat } = breakdownPayoutFeeDeduction(fee);
  const net = roundMoney(gross - fee);
  return { fee, feeExclVat, feeVat, net };
}

function computePartialPayoutAmount(grossAmount) {
  const gross = roundMoney(grossAmount);
  return { fee: 0, net: gross };
}

function computePartialPayoutMaxGross(totalRevenue) {
  const total = roundMoney(totalRevenue);
  if (total <= 0) return 0;
  return roundMoney(total * (PARTIAL_PAYOUT_MAX_PERCENT / 100));
}

async function getPaidPayoutEventIds(queryable, eventIds) {
  const ids = [...new Set((eventIds || []).map((id) => Number(id)).filter(Number.isFinite))];
  if (ids.length === 0) {
    return new Set();
  }
  const result = await queryable.query(
    `
      SELECT DISTINCT event_id
      FROM payout_requests, UNNEST(event_ids) AS event_id
      WHERE status = 'betald' AND event_ids && $1::int[]
    `,
    [ids]
  );
  return new Set((result.rows || []).map((row) => Number(row.event_id)).filter(Number.isFinite));
}

async function getActivePayoutRequestEventIds(queryable, eventIds) {
  const ids = [...new Set((eventIds || []).map((id) => Number(id)).filter(Number.isFinite))];
  if (ids.length === 0) {
    return new Set();
  }
  const result = await queryable.query(
    `
      SELECT DISTINCT event_id
      FROM payout_requests, UNNEST(event_ids) AS event_id
      WHERE status = ANY($2::text[]) AND event_ids && $1::int[]
    `,
    [ids, ["pågår", "betald"]]
  );
  return new Set((result.rows || []).map((row) => Number(row.event_id)).filter(Number.isFinite));
}

async function assertCanCreatePartialPayout(client, eventId) {
  const paidOrPending = await client.query(
    `
      SELECT status FROM payout_requests
      WHERE $1 = ANY(event_ids) AND status = ANY($2::text[])
      LIMIT 1
    `,
    [eventId, ["pågår", "betald"]]
  );
  if (paidOrPending.rowCount > 0) {
    const status = paidOrPending.rows[0]?.status;
    if (status === "betald") {
      return "Eventet är redan fullt utbetalt och kan inte delutbetalas.";
    }
    return "Det finns en pågående utbetalningsbegäran för eventet.";
  }
  const partial = await client.query(
    "SELECT 1 FROM event_payout_disbursements WHERE event_id = $1 LIMIT 1",
    [eventId]
  );
  if (partial.rowCount > 0) {
    return "Delutbetalning kan endast göras en gång per event.";
  }
  return null;
}

async function getDisbursedByEvent(queryable, eventIds) {
  const ids = [...new Set((eventIds || []).map((id) => Number(id)).filter(Number.isFinite))];
  const map = {};
  ids.forEach((id) => {
    map[id] = { gross: 0, net: 0, count: 0 };
  });
  if (ids.length === 0) {
    return map;
  }
  const result = await queryable.query(
    `
      SELECT
        event_id,
        COALESCE(SUM(amount), 0)::float AS gross,
        COALESCE(SUM(net_amount), 0)::float AS net,
        COUNT(*)::int AS count
      FROM event_payout_disbursements
      WHERE event_id = ANY($1::int[])
      GROUP BY event_id
    `,
    [ids]
  );
  (result.rows || []).forEach((row) => {
    map[row.event_id] = {
      gross: Math.round((Number(row.gross) || 0) * 100) / 100,
      net: Math.round((Number(row.net) || 0) * 100) / 100,
      count: Number(row.count) || 0
    };
  });
  return map;
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function computeVatFromInclusiveAmount(inclusiveAmount, vatRatePercent) {
  const inclusive = roundMoney(inclusiveAmount);
  if (inclusive <= 0) {
    return { exclVat: 0, vatAmount: 0, inclusiveAmount: 0 };
  }
  const rate = Number(vatRatePercent);
  if (!Number.isFinite(rate) || rate <= 0) {
    return { exclVat: inclusive, vatAmount: 0, inclusiveAmount: inclusive };
  }
  const vatRate = rate / 100;
  const vatAmount = roundMoney((inclusive * vatRate) / (1 + vatRate));
  const exclVat = roundMoney(inclusive - vatAmount);
  return { exclVat, vatAmount, inclusiveAmount: inclusive };
}

async function computePayoutReceiptVat(eventIds, inclusiveAmount) {
  const amount = roundMoney(inclusiveAmount);
  const ids = [...new Set((eventIds || []).map((id) => Number(id)).filter(Number.isFinite))];
  if (amount <= 0 || ids.length === 0) {
    return { vatExempt: false, vatRatePercent: 25, exclVat: 0, vatAmount: 0, inclusiveAmount: amount };
  }
  if (ids.length === 1) {
    const ctx = await getEventVatContext(ids[0]);
    if (ctx.vatExempt) {
      return {
        vatExempt: true,
        vatRatePercent: ctx.vatRatePercent,
        exclVat: amount,
        vatAmount: 0,
        inclusiveAmount: amount
      };
    }
    const vat = computeVatFromInclusiveAmount(amount, ctx.vatRatePercent);
    return { vatExempt: false, vatRatePercent: ctx.vatRatePercent, ...vat };
  }
  const contexts = await Promise.all(ids.map((id) => getEventVatContext(id)));
  if (contexts.every((ctx) => ctx.vatExempt)) {
    return {
      vatExempt: true,
      vatRatePercent: contexts[0]?.vatRatePercent ?? 25,
      exclVat: amount,
      vatAmount: 0,
      inclusiveAmount: amount
    };
  }
  const nonExemptRates = [...new Set(contexts.filter((ctx) => !ctx.vatExempt).map((ctx) => ctx.vatRatePercent))];
  if (nonExemptRates.length === 1) {
    const vat = computeVatFromInclusiveAmount(amount, nonExemptRates[0]);
    return { vatExempt: false, vatRatePercent: nonExemptRates[0], ...vat };
  }
  let totalVat = 0;
  let totalExcl = 0;
  const share = roundMoney(amount / ids.length);
  let allocated = 0;
  for (let i = 0; i < ids.length; i += 1) {
    const slice = i === ids.length - 1 ? roundMoney(amount - allocated) : share;
    allocated = roundMoney(allocated + slice);
    const ctx = contexts[i];
    if (ctx.vatExempt) {
      totalExcl = roundMoney(totalExcl + slice);
      continue;
    }
    const vat = computeVatFromInclusiveAmount(slice, ctx.vatRatePercent);
    totalExcl = roundMoney(totalExcl + vat.exclVat);
    totalVat = roundMoney(totalVat + vat.vatAmount);
  }
  return {
    vatExempt: false,
    vatRatePercent: null,
    exclVat: totalExcl,
    vatAmount: totalVat,
    inclusiveAmount: amount
  };
}

/** Serialiserar utbetalning/återbetalning per event respektive per bokning. */
const ADVISORY_LOCK_NAMESPACE_REFUND_BOOKING = 71001;
const ADVISORY_LOCK_NAMESPACE_PAYOUT_EVENT = 71002;

async function acquirePayoutEventAdvisoryLocks(client, eventIds) {
  const sorted = [...new Set(eventIds.map((id) => Number(id)).filter(Number.isFinite))].sort((a, b) => a - b);
  for (const eventId of sorted) {
    await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
      ADVISORY_LOCK_NAMESPACE_PAYOUT_EVENT,
      eventId
    ]);
  }
}

async function computePayoutRevenueSnapshot(client, eventIds, eventsList) {
  const bookingsResult = await client.query(
    `
      SELECT event_id, pris, refund_amount, payment_status FROM bookings
      WHERE payment_status IN ('paid', 'refunded') AND event_id = ANY($1::int[])
      FOR UPDATE
    `,
    [eventIds]
  );
  const disbursedByEvent = await getDisbursedByEvent(client, eventIds);
  const byEvent = {};
  eventsList.filter((e) => eventIds.includes(e.id)).forEach((e) => {
    byEvent[e.id] = { name: e.name, totalRevenue: 0, paidCount: 0 };
  });
  (bookingsResult.rows || []).forEach((row) => {
    const rev = getBookingNetTicketRevenue(row);
    if (rev > 0 && byEvent[row.event_id]) {
      byEvent[row.event_id].totalRevenue += rev;
      byEvent[row.event_id].paidCount += 1;
    }
  });
  const eventsWithRevenue = eventIds
    .map((id) => {
      const e = byEvent[id];
      if (!e) return null;
      const totalRevenue = roundMoney(e.totalRevenue);
      const disbursed = disbursedByEvent[id] || { gross: 0, net: 0, count: 0 };
      const remainingRevenue = roundMoney(Math.max(0, totalRevenue - disbursed.gross));
      return {
        name: e.name,
        totalRevenue,
        remainingRevenue,
        disbursedGross: disbursed.gross,
        disbursedNet: disbursed.net,
        partialPayoutCount: disbursed.count,
        paidCount: e.paidCount
      };
    })
    .filter(Boolean);
  const grandTotal = roundMoney(eventsWithRevenue.reduce((s, e) => s + e.remainingRevenue, 0));
  return { eventsWithRevenue, grandTotal };
}

app.post("/admin/payout-request", requireAdmin, async (req, res) => {
  const { acceptedTerms, eventIds: rawEventIds } = req.body || {};
  if (!acceptedTerms) {
    res.status(400).json({ ok: false, error: "Du måste godkänna villkoren för utbetalning." });
    return;
  }
  const requestedEventIds = Array.isArray(rawEventIds)
    ? rawEventIds.map((id) => Number(id)).filter(Number.isFinite)
    : [];
  if (requestedEventIds.length === 0) {
    res.status(400).json({ ok: false, error: "Välj minst ett event för utbetalning." });
    return;
  }
  if (!PAYOUT_EMAIL || !resend || !RESEND_FROM) {
    res.status(503).json({ ok: false, error: "Utbetalningsbegäran är inte konfigurerad." });
    return;
  }
  try {
    const [summaryResult, profileResult] = await Promise.all([
      pool.query(
        "SELECT id, name, slug FROM events WHERE user_id = $1 ORDER BY name ASC",
        [req.userId]
      ),
      pool.query(
        "SELECT profile_id, first_name, last_name, organization, org_number, email, phone, bg_number, address, postal_code, city FROM admin_user_profiles WHERE user_id = $1",
        [req.userId]
      )
    ]);
    const events = summaryResult.rows || [];
    const allowedIds = new Set(events.map((e) => e.id));
    const eventIds = requestedEventIds.filter((id) => allowedIds.has(id));
    if (eventIds.length === 0) {
      res.status(400).json({ ok: false, error: "Inga giltiga event valda." });
      return;
    }
    const overlapResult = await pool.query(
      "SELECT 1 FROM payout_requests WHERE user_id = $1 AND status = $2 AND event_ids && $3::int[] LIMIT 1",
      [req.userId, "pågår", eventIds]
    );
    if (overlapResult.rowCount > 0) {
      res.status(400).json({
        ok: false,
        error: "En eller flera av de valda eventen har redan en pågående utbetalningsbegäran."
      });
      return;
    }
    const eventsWithDatesResult = await pool.query(
      "SELECT id, event_start_date, event_end_date FROM events WHERE id = ANY($1::int[])",
      [eventIds]
    );
    const today = todayDateStr();
    for (const row of eventsWithDatesResult.rows || []) {
      const endDate = toDateOnlyString(row.event_end_date ?? row.event_start_date);
      if (!endDate) {
        res.status(400).json({
          ok: false,
          error: "Ett eller flera event saknar slutdatum. Utbetalning kan endast begäras efter att eventet har slutat."
        });
        return;
      }
      const firstDayAllowed = addDaysToDateStr(endDate, PAYOUT_DAYS_AFTER_EVENT);
      if (!firstDayAllowed || firstDayAllowed > today) {
        const message =
          PAYOUT_DAYS_AFTER_EVENT === 0
            ? "Utbetalning kan begäras från och med eventets slutdatum. Kontrollera att eventet har ett slutdatum som är idag eller tidigare."
            : `Utbetalning kan endast begäras minst ${PAYOUT_DAYS_AFTER_EVENT} dagar efter att eventet har slutat.`;
        res.status(400).json({ ok: false, error: message });
        return;
      }
    }
    const profile = profileResult.rows[0] || {};
    const client = await pool.connect();
    let eventsWithRevenue = [];
    let grandTotal = 0;
    let payoutFee = 0;
    let netAmount = 0;
    let eventNamesStr = "";
    try {
      await client.query("BEGIN");
      await acquirePayoutEventAdvisoryLocks(client, eventIds);
      const overlapInTxn = await client.query(
        `
          SELECT 1 FROM payout_requests
          WHERE user_id = $1 AND status = $2 AND event_ids && $3::int[]
          LIMIT 1
        `,
        [req.userId, "pågår", eventIds]
      );
      if (overlapInTxn.rowCount > 0) {
        await client.query("ROLLBACK");
        res.status(400).json({
          ok: false,
          error: "En eller flera av de valda eventen har redan en pågående utbetalningsbegäran."
        });
        return;
      }
      const revenue = await computePayoutRevenueSnapshot(client, eventIds, events);
      eventsWithRevenue = revenue.eventsWithRevenue;
      grandTotal = revenue.grandTotal;
      if (grandTotal <= 0) {
        await client.query("ROLLBACK");
        res.status(400).json({
          ok: false,
          error: "Beloppet är 0 SEK. Utbetalning kan inte begäras när det inte finns några intäkter att utbetala."
        });
        return;
      }
      ({ fee: payoutFee, net: netAmount } = computeFinalPayoutFee(grandTotal));
      eventNamesStr = eventsWithRevenue.map((e) => e.name).join(", ");
      await client.query(
        "INSERT INTO payout_requests (user_id, profile_id, organization, org_number, status, event_ids, event_names, amount, payout_fee, net_amount) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        [
          req.userId,
          profile.profile_id || "",
          profile.organization || "",
          profile.org_number || "",
          "pågår",
          eventIds,
          eventNamesStr,
          grandTotal,
          payoutFee,
          netAmount
        ]
      );
      await client.query("COMMIT");
    } catch (txnError) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("POST payout-request transaction error:", txnError);
      res.status(500).json({ ok: false, error: "Kunde inte skicka begäran." });
      return;
    } finally {
      client.release();
    }

    const lines = eventsWithRevenue.map(
      (e) =>
        `  ${e.name}: ${e.totalRevenue.toFixed(2)} SEK (${e.paidCount} betalda anmälningar)`
    );
    const feeLine =
      payoutFee > 0
        ? (() => {
            const { feeExclVat, feeVat, feeInclVat } = breakdownPayoutFeeDeduction(payoutFee);
            return [
              `  Utbetalningsavgift exkl. moms: ${feeExclVat.toFixed(2)} SEK`,
              `  Moms på utbetalningsavgift (${PAYOUT_FEE_VAT_RATE_PERCENT}%): ${feeVat.toFixed(2)} SEK`,
              `  Utbetalningsavgift inkl. moms: ${feeInclVat.toFixed(2)} SEK`
            ];
          })()
        : null;
    const body = [
      "En användare har begärt utbetalning av intäkter. Efter att vi har godkänt utbetalningen så genomförs överföringen. Det tar normalt upp till 10 dagar.",
      "",
      "Profil:",
      `  Namn: ${[profile.first_name, profile.last_name].filter(Boolean).join(" ") || "–"}`,
      `  Organisation: ${profile.organization || "–"}`,
      `  Org.nr: ${profile.org_number || "–"}`,
      `  E-post: ${profile.email || "–"}`,
      `  Telefon: ${profile.phone || "–"}`,
      `  BG-nummer: ${profile.bg_number || "–"}`,
      `  Adress: ${[profile.address, profile.postal_code, profile.city].filter(Boolean).join(", ") || "–"}`,
      "",
      "Intäkter per event:",
      ...lines,
      "",
      `Summa intäkter: ${grandTotal.toFixed(2)} SEK`,
      ...(feeLine ? [...feeLine, `Utbetalning (netto): ${netAmount.toFixed(2)} SEK`] : [])
    ].join("\n");
    try {
      await resend.emails.send({
        from: RESEND_FROM,
        to: PAYOUT_EMAIL,
        subject: "Begäran om utbetalning – Kyrkevent.se",
        text: body,
        html: body.replace(/\n/g, "<br>")
      });
    } catch (emailError) {
      console.error("Payout request saved but email failed:", emailError);
      res.json({
        ok: true,
        message:
          "Begäran är registrerad men e-post till ekonomi kunde inte skickas. Kontakta support om du inte får bekräftelse."
      });
      return;
    }
    res.json({ ok: true, message: "Begäran skickad. Ekonomiavdelningen kommer att återkomma." });
  } catch (error) {
    console.error("POST payout-request error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka begäran." });
  }
});

const userIsSuperAdmin = async (userId) => {
  if (!userId) return false;
  const result = await pool.query("SELECT is_superadmin FROM admin_users WHERE id = $1", [userId]);
  return result.rows[0]?.is_superadmin === true;
};

const requireSuperAdmin = async (req, res, next) => {
  try {
    if (!(await userIsSuperAdmin(req.userId))) {
      res.status(403).json({ ok: false, error: "Access denied" });
      return;
    }
    next();
  } catch (err) {
    res.status(500).json({ ok: false, error: "Failed to check admin" });
  }
};

const MESSAGE_BADGE_MS = 24 * 60 * 60 * 1000;
const MESSAGE_BODY_MAX = 2000;

const normalizeMessageAudience = (value) => {
  const key = String(value || "").trim().toLowerCase();
  if (key === "bas" || key === "premium" || key === "all" || key === "upcoming" || key === "inactive_4m") return key;
  return null;
};

const cleanMessageBody = (value) =>
  String(value ?? "")
    .replace(/\r\n/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")
    .trim()
    .slice(0, MESSAGE_BODY_MAX);

const messageShowsBadge = (openedAt, now = Date.now()) => {
  if (!openedAt) return true;
  const opened = new Date(openedAt).getTime();
  if (!Number.isFinite(opened)) return true;
  return now - opened < MESSAGE_BADGE_MS;
};

const userMessageAudienceSql = `
  CASE
    WHEN p.subscription_plan = 'premium'
      AND (
        p.premium_avslut_requested_at IS NULL
        OR p.premium_ends_at IS NULL
        OR p.premium_ends_at::date >= CURRENT_DATE
      )
    THEN 'premium'
    ELSE 'bas'
  END
`;

const userCanSeeMessageSql = (userIdParam) => `
  (
    m.audience = 'all'
    OR m.audience = ${userMessageAudienceSql}
    OR (
      m.audience = 'upcoming'
      AND EXISTS (
        SELECT 1
        FROM events e
        WHERE e.user_id = ${userIdParam}
          AND COALESCE(e.event_end_date, e.event_start_date) >= CURRENT_DATE
      )
    )
    OR (
      m.audience = 'inactive_4m'
      AND EXISTS (
        SELECT 1
        FROM admin_users u
        WHERE u.id = ${userIdParam}
          AND (u.last_login_at IS NULL OR u.last_login_at < NOW() - INTERVAL '4 months')
      )
    )
  )
`;

app.get("/admin/messages", requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT m.id, m.body, m.created_at, r.opened_at
        FROM admin_messages m
        LEFT JOIN admin_message_reads r
          ON r.message_id = m.id AND r.user_id = $1
        LEFT JOIN admin_user_profiles p ON p.user_id = $1
        WHERE m.active = TRUE
          AND r.dismissed_at IS NULL
          AND ${userCanSeeMessageSql("$1")}
        ORDER BY m.created_at DESC
      `,
      [req.userId]
    );
    res.json({
      ok: true,
      messages: result.rows.map((row) => ({
        id: row.id,
        body: row.body,
        createdAt: row.created_at,
        openedAt: row.opened_at,
        showBadge: messageShowsBadge(row.opened_at)
      }))
    });
  } catch (error) {
    console.error("GET admin messages error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte hämta meddelanden." });
  }
});

app.post("/admin/messages/open", requireAdmin, async (req, res) => {
  try {
    const ids = [
      ...new Set(
        (Array.isArray(req.body?.ids) ? req.body.ids : [])
          .map((id) => parseInt(id, 10))
          .filter((id) => Number.isInteger(id) && id > 0)
      )
    ].slice(0, 50);
    if (ids.length === 0) {
      return res.json({ ok: true, messages: [] });
    }
    await pool.query(
      `
        INSERT INTO admin_message_reads (message_id, user_id, opened_at)
        SELECT m.id, $2, NOW()
        FROM admin_messages m
        LEFT JOIN admin_user_profiles p ON p.user_id = $2
        WHERE m.id = ANY($1::int[])
          AND m.active = TRUE
          AND ${userCanSeeMessageSql("$2")}
        ON CONFLICT (message_id, user_id) DO NOTHING
      `,
      [ids, req.userId]
    );
    const result = await pool.query(
      `
        SELECT message_id, opened_at
        FROM admin_message_reads
        WHERE user_id = $2 AND message_id = ANY($1::int[])
      `,
      [ids, req.userId]
    );
    res.json({
      ok: true,
      messages: result.rows.map((row) => ({
        id: row.message_id,
        openedAt: row.opened_at,
        showBadge: messageShowsBadge(row.opened_at)
      }))
    });
  } catch (error) {
    console.error("POST admin messages open error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte markera meddelandet som öppnat." });
  }
});

app.post("/admin/messages/:id/dismiss", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const result = await pool.query(
      `
        INSERT INTO admin_message_reads (message_id, user_id, opened_at, dismissed_at)
        SELECT m.id, $2, NOW(), NOW()
        FROM admin_messages m
        LEFT JOIN admin_user_profiles p ON p.user_id = $2
        WHERE m.id = $1
          AND m.active = TRUE
          AND ${userCanSeeMessageSql("$2")}
        ON CONFLICT (message_id, user_id)
        DO UPDATE SET dismissed_at = COALESCE(admin_message_reads.dismissed_at, NOW())
        RETURNING message_id
      `,
      [id, req.userId]
    );
    if (!result.rows[0]) {
      return res.status(404).json({ ok: false, error: "Meddelandet hittades inte." });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("POST admin message dismiss error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte ta bort meddelandet." });
  }
});

app.get("/admin/communication/messages", requireAdmin, requireSuperAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT m.id, m.body, m.audience, m.active, m.created_at, m.removed_at,
               (SELECT COUNT(*)::int FROM admin_message_reads r WHERE r.message_id = m.id) AS opened_count
        FROM admin_messages m
        ORDER BY m.created_at DESC
      `
    );
    res.json({
      ok: true,
      messages: result.rows.map((row) => ({
        id: row.id,
        body: row.body,
        audience: row.audience,
        active: row.active === true,
        createdAt: row.created_at,
        removedAt: row.removed_at,
        openedCount: row.opened_count
      }))
    });
  } catch (error) {
    console.error("GET communication messages error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte hämta meddelanden." });
  }
});

app.get("/admin/communication/messages/:id/reads", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const message = await pool.query("SELECT id FROM admin_messages WHERE id = $1", [id]);
    if (!message.rows[0]) {
      return res.status(404).json({ ok: false, error: "Meddelandet hittades inte." });
    }
    const result = await pool.query(
      `
        SELECT r.user_id, r.opened_at, u.username,
               p.first_name, p.last_name, p.organization, p.email
        FROM admin_message_reads r
        JOIN admin_users u ON u.id = r.user_id
        LEFT JOIN admin_user_profiles p ON p.user_id = r.user_id
        WHERE r.message_id = $1
        ORDER BY r.opened_at DESC, r.user_id ASC
      `,
      [id]
    );
    res.json({
      ok: true,
      readers: result.rows.map((row) => {
        const name = [row.first_name, row.last_name].filter(Boolean).join(" ").trim();
        return {
          userId: row.user_id,
          name: name || String(row.organization || "").trim() || row.username,
          organization: String(row.organization || "").trim(),
          email: String(row.email || "").trim(),
          username: row.username,
          openedAt: row.opened_at
        };
      })
    });
  } catch (error) {
    console.error("GET communication message reads error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte hämta vilka som öppnat meddelandet." });
  }
});

const listMessageAudienceEmails = async (audience) => {
  const result = await pool.query(
    `
      SELECT DISTINCT LOWER(TRIM(p.email)) AS email
      FROM admin_users u
      JOIN admin_user_profiles p ON p.user_id = u.id
      WHERE NULLIF(TRIM(p.email), '') IS NOT NULL
        AND (
          $1 = 'all'
          OR (
            $1 = 'premium'
            AND p.subscription_plan = 'premium'
            AND (
              p.premium_avslut_requested_at IS NULL
              OR p.premium_ends_at IS NULL
              OR p.premium_ends_at::date >= CURRENT_DATE
            )
          )
          OR (
            $1 = 'bas'
            AND NOT (
              p.subscription_plan = 'premium'
              AND (
                p.premium_avslut_requested_at IS NULL
                OR p.premium_ends_at IS NULL
                OR p.premium_ends_at::date >= CURRENT_DATE
              )
            )
          )
          OR (
            $1 = 'upcoming'
            AND EXISTS (
              SELECT 1
              FROM events e
              WHERE e.user_id = u.id
                AND COALESCE(e.event_end_date, e.event_start_date) >= CURRENT_DATE
            )
          )
          OR (
            $1 = 'inactive_4m'
            AND (u.last_login_at IS NULL OR u.last_login_at < NOW() - INTERVAL '4 months')
          )
        )
    `,
    [audience]
  );
  return result.rows
    .map((row) => String(row.email || "").trim())
    .filter((email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email));
};

const MESSAGE_EMAIL_LOGO_CANDIDATES = [
  path.resolve(__dirname, "..", "assets", "kyrkevent2.png"),
  path.resolve(__dirname, "..", "..", "frontend", "public", "kyrkevent2.png"),
  path.resolve(__dirname, "..", "..", "frontend", "dist", "kyrkevent2.png")
];
const MESSAGE_EMAIL_LOGO_CID = "kyrkevent2";
const MESSAGE_EMAIL_LOGO_URL = "https://kyrkevent.se/kyrkevent2.png";

const readMessageEmailLogo = () => {
  for (const logoPath of MESSAGE_EMAIL_LOGO_CANDIDATES) {
    try {
      if (fs.existsSync(logoPath)) return fs.readFileSync(logoPath).toString("base64");
    } catch (error) {
      console.error("Message email logo error:", logoPath, error);
    }
  }
  return "";
};

const buildUnreadMessageEmail = (loginUrl, logoUrl) => {
  const safeLoginUrl = String(loginUrl || "https://kyrkevent.se/admin?view=login");
  const subject = "Du har ett nytt meddelande hos Kyrkevent";
  const text = [
    "Du har ett nytt meddelande hos kyrkevent.se.",
    "",
    "Logga in för att läsa:",
    safeLoginUrl
  ].join("\n");
  const html = `
    <div style="margin:0;padding:32px 16px;background:#f1f5f9;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;">
        <tr>
          <td style="padding:28px 32px 8px;text-align:center;">
            <img src="${logoUrl}" alt="Kyrkevent" width="72" style="display:block;margin:0 auto 14px;width:72px;height:auto;border:0;" />
            <div style="font-family:Georgia,'Times New Roman',serif;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;color:#64748b;">Kyrkevent.se</div>
          </td>
        </tr>
        <tr>
          <td style="padding:12px 32px 32px;text-align:center;font-family:Arial,Helvetica,sans-serif;color:#334155;">
            <h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;font-weight:700;color:#1e293b;">Du har ett nytt meddelande</h1>
            <p style="margin:0 0 22px;font-size:16px;line-height:1.5;">Logga in för att läsa det hos kyrkevent.se.</p>
            <a href="${safeLoginUrl}" style="display:inline-block;background:#66788d;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:12px 22px;border-radius:999px;">Logga in</a>
            <p style="margin:18px 0 0;font-size:13px;line-height:1.5;color:#64748b;">
              Eller öppna länken:<br />
              <a href="${safeLoginUrl}" style="color:#556678;word-break:break-all;">${safeLoginUrl}</a>
            </p>
          </td>
        </tr>
      </table>
    </div>
  `;
  return { subject, text, html };
};

const sendUnreadMessageNoticeEmails = async (audience) => {
  if (!resend || !RESEND_FROM) {
    return { sent: 0, failed: 0, error: "E-post är inte konfigurerat." };
  }
  const emails = await listMessageAudienceEmails(audience);
  if (emails.length === 0) return { sent: 0, failed: 0 };
  const siteUrl = String(primaryFrontendUrl || "https://kyrkevent.se").replace(/\/+$/, "");
  const logoContent = readMessageEmailLogo();
  const { subject, text, html } = buildUnreadMessageEmail(
    `${siteUrl}/admin?view=login`,
    logoContent ? `cid:${MESSAGE_EMAIL_LOGO_CID}` : MESSAGE_EMAIL_LOGO_URL
  );
  const attachments = logoContent
    ? [
        {
          filename: "kyrkevent2.png",
          content: logoContent,
          contentType: "image/png",
          contentId: MESSAGE_EMAIL_LOGO_CID
        }
      ]
    : undefined;
  let sent = 0;
  let failed = 0;
  for (let index = 0; index < emails.length; index += 5) {
    const chunk = emails.slice(index, index + 5);
    const results = await Promise.allSettled(
      chunk.map((to) => resend.emails.send({ from: RESEND_FROM, to, subject, text, html, attachments }))
    );
    for (const item of results) {
      if (item.status === "fulfilled" && !item.value?.error) sent += 1;
      else failed += 1;
    }
  }
  if (sent === 0) {
    return { sent: 0, failed, error: "E-posten kunde inte skickas." };
  }
  return { sent, failed };
};

app.post("/admin/communication/messages", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const body = cleanMessageBody(req.body?.body);
    const audience = normalizeMessageAudience(req.body?.audience);
    if (!body) {
      return res.status(400).json({ ok: false, error: "Skriv ett meddelande." });
    }
    if (!audience) {
      return res.status(400).json({ ok: false, error: "Välj vilka som ska få meddelandet." });
    }
    const result = await pool.query(
      `
        INSERT INTO admin_messages (body, audience, created_by)
        VALUES ($1, $2, $3)
        RETURNING id, body, audience, active, created_at
      `,
      [body, audience, req.userId]
    );
    const row = result.rows[0];
    let emailSent = 0;
    let emailFailed = 0;
    let emailError = "";
    if (req.body?.notifyEmail === true) {
      try {
        const emailResult = await sendUnreadMessageNoticeEmails(audience);
        emailSent = emailResult.sent || 0;
        emailFailed = emailResult.failed || 0;
        emailError = emailResult.error || "";
      } catch (error) {
        console.error("Communication notice email error:", error);
        emailError = "E-posten kunde inte skickas.";
      }
    }
    res.json({
      ok: true,
      emailSent,
      emailFailed,
      emailError,
      message: {
        id: row.id,
        body: row.body,
        audience: row.audience,
        active: true,
        createdAt: row.created_at,
        removedAt: null,
        openedCount: 0
      }
    });
  } catch (error) {
    console.error("POST communication message error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka meddelandet." });
  }
});

app.put("/admin/communication/messages/:id", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const body = cleanMessageBody(req.body?.body);
    const audience = normalizeMessageAudience(req.body?.audience);
    if (!body) {
      return res.status(400).json({ ok: false, error: "Skriv ett meddelande." });
    }
    if (!audience) {
      return res.status(400).json({ ok: false, error: "Välj vilka som ska få meddelandet." });
    }
    const result = await pool.query(
      `
        UPDATE admin_messages
        SET body = $2, audience = $3
        WHERE id = $1 AND active = TRUE
        RETURNING id, body, audience, active, created_at, removed_at
      `,
      [id, body, audience]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({ ok: false, error: "Aktivt meddelande hittades inte." });
    }
    res.json({
      ok: true,
      message: {
        id: row.id,
        body: row.body,
        audience: row.audience,
        active: true,
        createdAt: row.created_at,
        removedAt: row.removed_at
      }
    });
  } catch (error) {
    console.error("PUT communication message error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte spara meddelandet." });
  }
});

app.post("/admin/communication/messages/:id/remove", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const result = await pool.query(
      `
        UPDATE admin_messages
        SET active = FALSE, removed_at = COALESCE(removed_at, NOW())
        WHERE id = $1 AND active = TRUE
        RETURNING id
      `,
      [id]
    );
    if (!result.rows[0]) {
      return res.status(404).json({ ok: false, error: "Meddelandet hittades inte eller är redan borttaget." });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("POST remove communication message error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte ta bort meddelandet." });
  }
});

app.delete("/admin/communication/messages/:id", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const result = await pool.query(
      `
        DELETE FROM admin_messages
        WHERE id = $1 AND active = FALSE
        RETURNING id
      `,
      [id]
    );
    if (!result.rows[0]) {
      return res.status(404).json({ ok: false, error: "Historiskt meddelande hittades inte." });
    }
    res.json({ ok: true });
  } catch (error) {
    console.error("DELETE communication message error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte radera meddelandet." });
  }
});

app.get("/service-fee/tiers", async (_req, res) => {
  try {
    res.json({ ok: true, tiers: getServiceFeeTiers() });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load service fee tiers" });
  }
});

app.get("/payout-fee", (_req, res) => {
  const breakdown = getStandardPayoutFeeBreakdown();
  res.json({
    ok: true,
    amountExclVat: breakdown.feeExclVat,
    vatRatePercent: PAYOUT_FEE_VAT_RATE_PERCENT,
    amountInclVat: breakdown.feeInclVat
  });
});

app.get("/ticket-price-cap", (_req, res) => {
  res.json({ ok: true, maxAmount: getTicketPriceCap() });
});

app.get("/admin/platform-settings/service-fee-tiers", requireAdmin, requireSuperAdmin, async (_req, res) => {
  try {
    res.json({ ok: true, tiers: getServiceFeeTiers() });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load service fee tiers" });
  }
});

app.put("/admin/platform-settings/service-fee-tiers", requireAdmin, requireSuperAdmin, async (req, res) => {
  const body = req.body || {};
  const validation = validateServiceFeeTiers(body.tiers);
  if (!validation.ok) {
    res.status(400).json({ ok: false, error: validation.error });
    return;
  }
  try {
    const tiers = await saveServiceFeeTiersToDb(validation.tiers);
    res.json({ ok: true, tiers });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to save service fee tiers" });
  }
});

app.get("/premium-price", async (_req, res) => {
  res.json({
    ok: true,
    priceYear: getPremiumPriceYear(),
    hasDiscountCode: getPremiumDiscountCodes().length > 0
  });
});

app.get("/admin/platform-settings/premium-price", requireAdmin, requireSuperAdmin, async (_req, res) => {
  res.json({ ok: true, priceYear: getPremiumPriceYear() });
});

app.get("/admin/platform-settings/premium-discount-codes", requireAdmin, requireSuperAdmin, async (_req, res) => {
  res.json({ ok: true, codes: getPremiumDiscountCodes() });
});

app.put("/admin/platform-settings/premium-discount-codes", requireAdmin, requireSuperAdmin, async (req, res) => {
  const incoming = Array.isArray(req.body?.codes) ? req.body.codes : null;
  if (!incoming) {
    res.status(400).json({ ok: false, error: "Ange rabattkoderna som en lista." });
    return;
  }
  if (incoming.length > 50) {
    res.status(400).json({ ok: false, error: "Högst 50 rabattkoder." });
    return;
  }
  for (const row of incoming) {
    const code = normalizePremiumDiscountCode(row?.code);
    const percent = parsePremiumDiscountPercent(row?.percent);
    if (!code || code.length > 32 || !/^[A-Z0-9-]+$/.test(code) || percent == null) {
      res.status(400).json({ ok: false, error: "Varje kod behöver ett namn och en rabatt mellan 1 och 100 procent." });
      return;
    }
  }
  try {
    const codes = await savePremiumDiscountCodesToDb(incoming);
    res.json({ ok: true, codes });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte spara rabattkoderna." });
  }
});

app.put("/admin/platform-settings/premium-price", requireAdmin, requireSuperAdmin, async (req, res) => {
  const priceYear = parsePremiumPriceYear(req.body?.priceYear, null);
  if (priceYear == null) {
    res.status(400).json({ ok: false, error: "Ange ett pris i kronor, 0 eller högre." });
    return;
  }
  try {
    const saved = await savePremiumPriceToDb(priceYear);
    res.json({ ok: true, priceYear: saved });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte spara Premium-priset." });
  }
});

app.get("/admin/platform-settings/payout-fee", requireAdmin, requireSuperAdmin, async (_req, res) => {
  res.json({
    ok: true,
    amountExclVat: getPayoutFeeAmount(),
    vatRatePercent: PAYOUT_FEE_VAT_RATE_PERCENT
  });
});

app.put("/admin/platform-settings/payout-fee", requireAdmin, requireSuperAdmin, async (req, res) => {
  const amountExclVat = parsePayoutFeeAmount(req.body?.amountExclVat, null);
  if (amountExclVat == null) {
    res.status(400).json({ ok: false, error: "Ange en utbetalningsavgift i kronor, 0 eller högre." });
    return;
  }
  try {
    const saved = await savePayoutFeeToDb(amountExclVat);
    res.json({
      ok: true,
      amountExclVat: saved,
      vatRatePercent: PAYOUT_FEE_VAT_RATE_PERCENT
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte spara utbetalningsavgiften." });
  }
});

app.get("/admin/ticket-price-cap", requireAdmin, async (_req, res) => {
  res.json({ ok: true, maxAmount: getTicketPriceCap() });
});

app.get("/admin/platform-settings/event-inactive-after-days", requireAdmin, requireSuperAdmin, async (_req, res) => {
  res.json({ ok: true, days: getEventInactiveAfterDays() });
});

app.put("/admin/platform-settings/event-inactive-after-days", requireAdmin, requireSuperAdmin, async (req, res) => {
  const raw = req.body?.days;
  const clearing = raw === null || raw === undefined || String(raw).trim() === "";
  const days = clearing ? null : parseEventInactiveAfterDays(raw);
  if (!clearing && days == null) {
    res.status(400).json({ ok: false, error: "Ange antal dagar som ett heltal, 0 eller högre." });
    return;
  }
  try {
    const saved = await saveEventInactiveAfterDaysToDb(days);
    res.json({ ok: true, days: saved });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte spara inställningen." });
  }
});

app.put("/admin/platform-settings/ticket-price-cap", requireAdmin, requireSuperAdmin, async (req, res) => {
  const raw = req.body?.maxAmount;
  const clearing = raw === null || raw === undefined || String(raw).trim() === "";
  const maxAmount = clearing ? null : parseTicketPriceCap(raw);
  if (!clearing && maxAmount == null) {
    res.status(400).json({ ok: false, error: "Ange ett pristak i kronor, 0 eller högre." });
    return;
  }
  try {
    const saved = await saveTicketPriceCapToDb(maxAmount);
    res.json({ ok: true, maxAmount: saved });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte spara biljettpristaket." });
  }
});

app.get("/admin/admin-payments", requireAdmin, requireSuperAdmin, async (req, res) => {
  const fromDate = (req.query.fromDate || "").toString().trim() || null;
  const toDate = (req.query.toDate || "").toString().trim() || null;
  try {
    let query =
      "SELECT b.id, b.created_at, b.pris, b.refund_amount, b.payment_status, b.event_id, e.name AS event_name, p.profile_id, p.organization AS profile_organization FROM bookings b LEFT JOIN events e ON e.id = b.event_id LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id WHERE b.payment_status IN ('paid', 'refunded')";
    const params = [];
    if (fromDate) {
      params.push(fromDate);
      query += ` AND b.created_at::date >= $${params.length}`;
    }
    if (toDate) {
      params.push(toDate);
      query += ` AND b.created_at::date <= $${params.length}`;
    }
    query += " ORDER BY b.created_at ASC";
    const result = await pool.query(query, params);
    const byDate = {};
    let grandTotal = 0;
    const rows = (result.rows || [])
      .map((row) => {
        const amount = getBookingNetTicketRevenue(row);
        if (amount < 0.01) return null;
        const d = row.created_at ? row.created_at.toISOString().slice(0, 10) : "";
        if (!byDate[d]) byDate[d] = { date: d, total: 0, count: 0 };
        byDate[d].total += amount;
        byDate[d].count += 1;
        grandTotal += amount;
        return {
          id: row.id,
          profileId: row.profile_id || "",
          organization: row.profile_organization || "",
          eventName: row.event_name || "",
          amount: Math.round(amount * 100) / 100,
          serviceFee: 0,
          created_at: row.created_at
        };
      })
      .filter(Boolean);

    // Serviceavgiften tas ut per order (inte per biljett). Hämta avgiften från
    // payment_orders och fördela den till en representativ bokning per order så
    // att den inte dubbelräknas men ändå följer med vid filtrering på org/event.
    const rowIds = rows.map((r) => r.id);
    if (rowIds.length > 0) {
      const rowsById = new Map(rows.map((r) => [r.id, r]));
      const ordersResult = await pool.query(
        `SELECT payload, booking_id, booking_ids FROM payment_orders
         WHERE status = 'paid' AND (booking_id = ANY($1::int[]) OR booking_ids && $1::int[])`,
        [rowIds]
      );
      for (const order of ordersResult.rows || []) {
        const serviceFee = Number(order.payload?.serviceFee);
        if (!Number.isFinite(serviceFee) || serviceFee <= 0) continue;
        const orderBookingIds = Array.isArray(order.booking_ids) && order.booking_ids.length > 0
          ? order.booking_ids
          : order.booking_id != null
            ? [order.booking_id]
            : [];
        const presentIds = orderBookingIds
          .map(Number)
          .filter((id) => rowsById.has(id))
          .sort((a, b) => a - b);
        if (presentIds.length === 0) continue;
        const target = rowsById.get(presentIds[0]);
        target.serviceFee = Math.round((target.serviceFee + serviceFee) * 100) / 100;
      }
    }
    const series = Object.keys(byDate)
      .sort()
      .map((d) => ({
        date: d,
        total: Math.round(byDate[d].total * 100) / 100,
        count: byDate[d].count
      }));
    res.json({
      ok: true,
      series,
      grandTotal: Math.round(grandTotal * 100) / 100,
      rows
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load payments" });
  }
});

app.get("/admin/subscription-payments", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT po.payment_id, po.payload, po.created_at,
              p.profile_id, p.organization, p.org_number, p.first_name, p.last_name
       FROM payment_orders po
       LEFT JOIN admin_user_profiles p ON p.profile_id = (po.payload->>'profile_id')
       WHERE po.status = 'paid'
         AND po.booking_id = -1
         AND po.payload->>'type' IN ('bas', 'premium')
       ORDER BY po.created_at DESC`
    );
    const rows = (result.rows || [])
      .map((row) => {
        const payload = row.payload || {};
        const details = getSubscriptionPaymentDetails(payload);
        if (!details) {
          return null;
        }
        return {
          paymentId: row.payment_id,
          profileId: row.profile_id || payload.profile_id || "",
          organization: row.organization || "",
          purchaseType: details.purchaseType,
          productDescription:
            details.purchaseType === "bas"
              ? `Bas-eventkrediter (${details.quantity} st)`
              : "Premium-abonnemang (1 år)",
          quantity: details.quantity,
          amount: Math.round(details.amountSek * 100) / 100,
          paidAt: row.created_at ? row.created_at.toISOString() : null,
          buyerName: `${row.first_name || ""} ${row.last_name || ""}`.trim()
        };
      })
      .filter(Boolean);
    res.json({ ok: true, rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda abonnemangsinbetalningar." });
  }
});

app.get("/admin/subscription-payments/:paymentId/receipt.pdf", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const paymentId = String(req.params.paymentId || "").trim();
    if (!paymentId) {
      return res.status(400).json({ ok: false, error: "Ogiltigt betalnings-id." });
    }
    const orderResult = await pool.query(
      `SELECT po.payment_id, po.payload, po.status, po.created_at
       FROM payment_orders po
       WHERE po.payment_id = $1
         AND po.status = 'paid'
         AND po.booking_id = -1
         AND po.payload->>'type' IN ('bas', 'premium')`,
      [paymentId]
    );
    const order = orderResult.rows[0];
    if (!order) {
      return res.status(404).json({ ok: false, error: "Abonnemangsbetalning hittades inte." });
    }
    const profileId = order.payload?.profile_id;
    const profileResult = await pool.query(
      `SELECT first_name, last_name, email, organization, org_number
       FROM admin_user_profiles
       WHERE profile_id = $1`,
      [profileId]
    );
    const profile = profileResult.rows[0];
    if (!profile) {
      return res.status(404).json({ ok: false, error: "Profil hittades inte." });
    }
    const createdDate = order.created_at ? new Date(order.created_at) : new Date();
    const orderNumber = formatOrderNumber(createdDate);
    const pdfData = buildSubscriptionReceiptPdfPayload({
      profile,
      payload: order.payload,
      createdDate,
      orderNumber
    });
    if (!pdfData) {
      return res.status(400).json({ ok: false, error: "Ogiltig abonnemangsbetalning." });
    }
    const purchaseType = String(order.payload?.type || "").toLowerCase();
    const filename =
      purchaseType === "bas" ? `kvitto-bas-${orderNumber}.pdf` : `kvitto-premium-${orderNumber}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    const doc = new PDFDocument({ margin: 50, size: "A4" });
    doc.pipe(res);
    writeSubscriptionPurchaseReceiptPdf(doc, pdfData);
    doc.end();
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Kunde inte skapa kvitto." });
    }
  }
});

app.get("/admin/payout-requests", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT pr.id, pr.profile_id, pr.user_id, pr.organization, pr.status, pr.event_ids, pr.event_names, pr.amount, pr.payout_fee, pr.net_amount, pr.requested_at, pr.bookings_anonymized_at, p.bg_number
       FROM payout_requests pr
       LEFT JOIN admin_user_profiles p ON p.user_id = pr.user_id
       ORDER BY pr.requested_at DESC`
    );
    const rawRows = result.rows || [];
    const allEventIds = [...new Set(rawRows.flatMap((r) => (Array.isArray(r.event_ids) ? r.event_ids : [])))];
    let eventDatesMap = {};
    let eventEndDateMap = {};
    if (allEventIds.length > 0) {
      const eventsResult = await pool.query(
        "SELECT id, event_start_date, event_end_date FROM events WHERE id = ANY($1::int[])",
        [allEventIds]
      );
      for (const e of eventsResult.rows || []) {
        const start = e.event_start_date ? toDateOnlyString(e.event_start_date) : null;
        const end = e.event_end_date ? toDateOnlyString(e.event_end_date) : null;
        const startFmt = start ? new Date(start + "T12:00:00").toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" }) : "–";
        const endFmt = end && end !== start ? new Date(end + "T12:00:00").toLocaleDateString("sv-SE", { day: "numeric", month: "short", year: "numeric" }) : null;
        eventDatesMap[e.id] = endFmt ? `${startFmt} – ${endFmt}` : startFmt;
        const endDateOnly = end || start;
        if (endDateOnly) {
          eventEndDateMap[e.id] = endDateOnly;
        }
      }
    }
    const disbursedByEvent = await getDisbursedByEvent(pool, allEventIds);
    const today = todayDateStr();
    const rows = rawRows.map((row) => {
      const eventIds = Array.isArray(row.event_ids) ? row.event_ids.map(Number) : [];
      const dateParts = eventIds.map((id) => eventDatesMap[id]).filter(Boolean);
      const eventDatesStr = dateParts.length > 0 ? dateParts.join("; ") : "–";
      let anonymizeAvailableFrom = null;
      for (const id of eventIds) {
        const endDate = eventEndDateMap[id];
        if (!endDate) continue;
        const candidate = addDaysToDateStr(endDate, GDPR_ANONYMIZE_DAYS_AFTER_EVENT);
        if (!candidate) continue;
        if (!anonymizeAvailableFrom || candidate > anonymizeAvailableFrom) {
          anonymizeAvailableFrom = candidate;
        }
      }
      const isAnonymized = !!row.bookings_anonymized_at;
      const canAnonymize = !isAnonymized && anonymizeAvailableFrom && anonymizeAvailableFrom <= today;
      const amount = Number(row.amount) || 0;
      const payoutFee = Number(row.payout_fee) || 0;
      const netAmount = row.net_amount != null ? Number(row.net_amount) : amount - payoutFee;
      const partialDisbursements = eventIds
        .map((eventId) => {
          const disbursed = disbursedByEvent[eventId];
          if (!disbursed || disbursed.count === 0) return null;
          return {
            eventId,
            grossAmount: disbursed.gross,
            netAmount: disbursed.net
          };
        })
        .filter(Boolean);
      const partialGrossTotal = roundMoney(
        partialDisbursements.reduce((sum, item) => sum + (Number(item.grossAmount) || 0), 0)
      );
      const partialNetTotal = roundMoney(
        partialDisbursements.reduce((sum, item) => sum + (Number(item.netAmount) || 0), 0)
      );
      const hasPartialPayout = partialDisbursements.length > 0;
      const status = row.status || "pågår";
      return {
        kind: "request",
        id: row.id,
        profileId: row.profile_id || "",
        organization: row.organization || "",
        bgNumber: row.bg_number != null ? String(row.bg_number).trim() : "",
        status,
        eventNames: row.event_names || "",
        eventDates: eventDatesStr,
        eventIds,
        anonymizeAvailableFrom,
        canAnonymize: !!canAnonymize,
        isAnonymized,
        amount,
        payoutFee,
        netAmount,
        requestedAt: row.requested_at,
        hasPartialPayout,
        partialDisbursements,
        partialGrossTotal,
        partialNetTotal,
        isFinalPayout: status === "betald" && hasPartialPayout,
        combinedNetAmount: roundMoney(partialNetTotal + netAmount)
      };
    });
    const coveredEventIds = new Set();
    rawRows.forEach((row) => {
      if (row.status === "pågår" || row.status === "betald") {
        (Array.isArray(row.event_ids) ? row.event_ids : []).forEach((id) => coveredEventIds.add(Number(id)));
      }
    });
    const partialOnlyResult = await pool.query(
      `
        SELECT d.id, d.event_id, d.amount, d.payout_fee, d.net_amount, d.created_at,
               e.name AS event_name, e.event_start_date, e.event_end_date,
               p.profile_id, p.organization, p.bg_number
        FROM event_payout_disbursements d
        INNER JOIN events e ON e.id = d.event_id
        LEFT JOIN admin_user_profiles p ON p.user_id = d.user_id
        ORDER BY d.created_at DESC
      `
    );
    const partialOnlyRows = (partialOnlyResult.rows || [])
      .filter((row) => !coveredEventIds.has(Number(row.event_id)))
      .map((row) => {
        const eventId = Number(row.event_id);
        const start = row.event_start_date ? toDateOnlyString(row.event_start_date) : null;
        const end = row.event_end_date ? toDateOnlyString(row.event_end_date) : null;
        const startFmt = start
          ? new Date(start + "T12:00:00").toLocaleDateString("sv-SE", {
              day: "numeric",
              month: "short",
              year: "numeric"
            })
          : "–";
        const endFmt =
          end && end !== start
            ? new Date(end + "T12:00:00").toLocaleDateString("sv-SE", {
                day: "numeric",
                month: "short",
                year: "numeric"
              })
            : null;
        const amount = Number(row.amount) || 0;
        const payoutFee = Number(row.payout_fee) || 0;
        const netAmount = row.net_amount != null ? Number(row.net_amount) : amount - payoutFee;
        return {
          kind: "partial_only",
          id: `partial-${row.id}`,
          disbursementId: row.id,
          profileId: row.profile_id || "",
          organization: row.organization || "",
          bgNumber: row.bg_number != null ? String(row.bg_number).trim() : "",
          status: "delutbetald",
          eventNames: row.event_name || "",
          eventDates: endFmt ? `${startFmt} – ${endFmt}` : startFmt,
          eventIds: [eventId],
          anonymizeAvailableFrom: null,
          canAnonymize: false,
          isAnonymized: false,
          amount,
          payoutFee,
          netAmount,
          requestedAt: row.created_at,
          hasPartialPayout: true,
          partialDisbursements: [{ eventId, grossAmount: amount, netAmount }],
          partialGrossTotal: roundMoney(amount),
          partialNetTotal: roundMoney(netAmount),
          isFinalPayout: false,
          combinedNetAmount: roundMoney(netAmount)
        };
      });
    const allRows = [...rows, ...partialOnlyRows].sort((a, b) => {
      const aTime = a.requestedAt ? new Date(a.requestedAt).getTime() : 0;
      const bTime = b.requestedAt ? new Date(b.requestedAt).getTime() : 0;
      return bTime - aTime;
    });
    res.json({ ok: true, rows: allRows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load payout requests" });
  }
});

app.patch("/admin/payout-requests/:id", requireAdmin, requireSuperAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ ok: false, error: "Ogiltigt id" });
  }
  const { status } = req.body || {};
  if (status !== "betald") {
    return res.status(400).json({ ok: false, error: "Endast status 'betald' kan sättas" });
  }
  try {
    const payoutResult = await pool.query(
      `SELECT pr.id,
              pr.user_id,
              pr.organization,
              pr.event_ids,
              pr.event_names,
              pr.amount,
              pr.net_amount,
              p.first_name,
              p.last_name,
              p.organization AS profile_organization,
              p.email
       FROM payout_requests pr
       LEFT JOIN admin_user_profiles p ON p.user_id = pr.user_id
       WHERE pr.id = $1`,
      [id]
    );
    if (payoutResult.rowCount === 0) {
      return res.status(404).json({ ok: false, error: "Begäran hittades inte." });
    }

    const updateResult = await pool.query(
      "UPDATE payout_requests SET status = $1 WHERE id = $2 AND status = $3 RETURNING id",
      ["betald", id, "pågår"]
    );
    if (updateResult.rowCount === 0) {
      return res.status(404).json({ ok: false, error: "Begäran hittades inte eller är redan utbetald." });
    }

    const payoutRow = payoutResult.rows[0];
    const recipientEmail = (payoutRow.email || "").trim();
    const payoutEventIds = Array.isArray(payoutRow.event_ids) ? payoutRow.event_ids.map(Number) : [];
    const partialRowsResult =
      payoutEventIds.length > 0
        ? await pool.query(
            "SELECT net_amount FROM event_payout_disbursements WHERE event_id = ANY($1::int[])",
            [payoutEventIds]
          )
        : { rows: [] };
    const priorPartialNet = roundMoney(
      (partialRowsResult.rows || []).reduce((sum, item) => sum + (Number(item.net_amount) || 0), 0)
    );

    if (resend && RESEND_FROM && recipientEmail) {
      const fullName = [payoutRow.first_name, payoutRow.last_name].filter(Boolean).join(" ");
      const displayName =
        fullName || payoutRow.profile_organization || payoutRow.organization || "kund";
      const amount =
        (payoutRow.net_amount != null ? Number(payoutRow.net_amount) : Number(payoutRow.amount)) ||
        0;
      const eventsText = payoutRow.event_names || "";
      const isFinalPayout = priorPartialNet > 0;

      const lines = [
        `Hej ${displayName},`,
        "",
        isFinalPayout
          ? "Din slututbetalning har nu markerats som utbetald av administratör. Eventet är därmed fullt utbetalt."
          : "Din begäran om utbetalning har nu markerats som utbetald av administratör.",
        isFinalPayout && priorPartialNet > 0
          ? `Tidigare delutbetalning: ${priorPartialNet.toFixed(2)} SEK`
          : null,
        amount > 0
          ? `${isFinalPayout ? "Slututbetalning" : "Belopp"}: ${amount.toFixed(2)} SEK`
          : null,
        isFinalPayout ? `Totalt utbetalt: ${roundMoney(priorPartialNet + amount).toFixed(2)} SEK` : null,
        eventsText ? `Gäller följande event: ${eventsText}` : null,
        "",
        "Utbetalning är på väg och kvitton finns att ladda ner under menyn Utbetalningar i Kyrkevent.",
        "",
        "Vänliga hälsningar,",
        "Kyrkevent.se"
      ].filter(Boolean);

      const body = lines.join("\n");

      try {
        await resend.emails.send({
          from: RESEND_FROM,
          to: recipientEmail,
          subject: "Bekräftelse – utbetalning på väg",
          text: body,
          html: body.replace(/\n/g, "<br>")
        });
      } catch (emailError) {
        // eslint-disable-next-line no-console
        console.error("Failed to send payout confirmation email", emailError);
      }
    }

    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte uppdatera status" });
  }
});

app.delete("/admin/payout-requests/:id", requireAdmin, requireSuperAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id)) {
    return res.status(400).json({ ok: false, error: "Ogiltigt id" });
  }
  try {
    const result = await pool.query(
      "DELETE FROM payout_requests WHERE id = $1 AND status = $2 RETURNING id",
      [id, "pågår"]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ ok: false, error: "Begäran hittades inte eller är redan utbetald och kan inte avbrytas." });
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte avbryta begäran" });
  }
});

app.post("/admin/payout-requests/:id/anonymize-bookings", requireAdmin, requireSuperAdmin, async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id < 1) {
    return res.status(400).json({ ok: false, error: "Ogiltigt id" });
  }
  try {
    const payoutResult = await pool.query(
      "SELECT user_id, event_ids, status, bookings_anonymized_at FROM payout_requests WHERE id = $1",
      [id]
    );
    const payoutRow = payoutResult.rows[0];
    if (!payoutRow) {
      return res.status(404).json({ ok: false, error: "Utbetalningsbegäran hittades inte." });
    }
    if (payoutRow.status !== "betald") {
      return res.status(400).json({ ok: false, error: "Endast utbetalda begäran kan anonymiseras." });
    }
    if (payoutRow.bookings_anonymized_at) {
      return res.status(400).json({ ok: false, error: "Bokningar för denna utbetalning är redan anonymiserade." });
    }
    const eventIds = Array.isArray(payoutRow.event_ids) ? payoutRow.event_ids : [];
    if (eventIds.length === 0) {
      return res.status(400).json({ ok: false, error: "Begäran saknar kopplade event." });
    }
    const eventsResult = await pool.query(
      "SELECT id, event_start_date, event_end_date FROM events WHERE id = ANY($1::int[])",
      [eventIds]
    );
    const today = todayDateStr();
    const eligibleEventIds = [];
    let latestAllowedFrom = null;
    for (const ev of eventsResult.rows || []) {
      const endDate = toDateOnlyString(ev.event_end_date ?? ev.event_start_date);
      if (!endDate) continue;
      const anonymizeFrom = addDaysToDateStr(endDate, GDPR_ANONYMIZE_DAYS_AFTER_EVENT);
      if (!anonymizeFrom) continue;
      if (!latestAllowedFrom || anonymizeFrom > latestAllowedFrom) {
        latestAllowedFrom = anonymizeFrom;
      }
      if (anonymizeFrom <= today) {
        eligibleEventIds.push(ev.id);
      }
    }
    if (eligibleEventIds.length === 0) {
      if (latestAllowedFrom) {
        return res.status(400).json({
          ok: false,
          error: `Anonymisering tillåts först ${GDPR_ANONYMIZE_DAYS_AFTER_EVENT} dagar efter eventens slut (senast från ${latestAllowedFrom}).`
        });
      }
      return res.status(400).json({
        ok: false,
        error: "Inga event i denna utbetalningsbegäran har giltigt slutdatum för anonymisering."
      });
    }
    const updateResult = await pool.query(
      `UPDATE bookings
       SET name = $1, email = $2, phone = $3, organization = $4
       WHERE event_id = ANY($5::int[])`,
      ["GDPRNamn", "GDPREmail", "GDPRTelnr", "GDPROrganisation", eligibleEventIds]
    );
    await pool.query(
      "UPDATE payout_requests SET bookings_anonymized_at = NOW() WHERE id = $1",
      [id]
    );
    res.json({ ok: true, updated: updateResult.rowCount ?? 0, anonymizedEventIds: eligibleEventIds });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte anonymisera bokningar." });
  }
});

app.get("/admin/event-links", requireAdmin, requireSuperAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT e.id, e.slug, e.name, e.event_start_date, e.event_end_date, e.updated_at, e.created_at,
              COALESCE(NULLIF(TRIM(p.organization), ''), NULLIF(TRIM(u.username), ''), '–') AS customer_name,
              p.profile_id, p.organization
       FROM events e
       LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id
       LEFT JOIN admin_users u ON u.id = e.user_id
       WHERE e.slug IS NOT NULL AND TRIM(e.slug) <> ''
       ORDER BY customer_name ASC, e.name ASC, e.id DESC`
    );
    const rows = (result.rows || []).map((row) => ({
      id: row.id,
      slug: String(row.slug || "").trim(),
      eventName: row.name || "",
      eventStartDate: row.event_start_date ? String(row.event_start_date).slice(0, 10) : null,
      eventEndDate: row.event_end_date ? String(row.event_end_date).slice(0, 10) : null,
      updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
      customer: row.customer_name || "–",
      organization: row.organization || "",
      profileId: row.profile_id || ""
    }));
    res.json({ ok: true, rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda eventlänkar" });
  }
});

app.post("/admin/users/create", requireAdmin, requireSuperAdmin, async (req, res) => {
  const firstName = String(req.body?.firstName ?? "").trim().slice(0, 80);
  const lastName = String(req.body?.lastName ?? "").trim().slice(0, 80);
  const email = String(req.body?.email ?? "").trim().slice(0, 200);
  const password = String(req.body?.password ?? "");
  const username = email.toLowerCase();
  if (!firstName || !lastName) {
    res.status(400).json({ ok: false, error: "Ange förnamn och efternamn." });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    res.status(400).json({ ok: false, error: "Ange en giltig e-postadress." });
    return;
  }
  const passwordError = getPasswordStrengthError(password);
  if (passwordError) {
    res.status(400).json({ ok: false, error: passwordError });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const client = await pool.connect();
  let committed = false;
  try {
    await client.query("BEGIN");
    const existingEmail = await client.query(
      "SELECT 1 FROM admin_user_profiles WHERE LOWER(TRIM(email)) = LOWER(TRIM($1)) LIMIT 1",
      [email]
    );
    if (existingEmail.rowCount > 0) {
      await client.query("ROLLBACK");
      res.status(400).json({ ok: false, error: "Den här e-postadressen är redan registrerad." });
      return;
    }
    const existingUsername = await client.query(
      "SELECT 1 FROM admin_users WHERE username = $1 LIMIT 1",
      [username]
    );
    if (existingUsername.rowCount > 0) {
      await client.query("ROLLBACK");
      res.status(400).json({ ok: false, error: "Den här e-postadressen är redan registrerad." });
      return;
    }

    const created = await client.query(
      `INSERT INTO admin_users (username, password_hash, email_verified)
       VALUES ($1, $2, TRUE)
       RETURNING id`,
      [username, passwordHash]
    );
    const newUserId = created.rows[0]?.id;
    if (!newUserId) {
      throw new Error("Failed to create user");
    }

    let profileCreated = false;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const profileId = generateShortProfileId();
      try {
        await client.query(
          `INSERT INTO admin_user_profiles (user_id, profile_id, first_name, last_name, email, subscription_plan)
           VALUES ($1, $2, $3, $4, $5, 'bas')`,
          [newUserId, profileId, firstName, lastName, email]
        );
        profileCreated = true;
        break;
      } catch (error) {
        if (error.code === "23505" && attempt < 9) continue;
        throw error;
      }
    }
    if (!profileCreated) {
      throw new Error("Failed to create profile");
    }

    await client.query("COMMIT");
    committed = true;
    res.json({ ok: true, username });
  } catch (error) {
    if (!committed) {
      try {
        await client.query("ROLLBACK");
      } catch (_) {
        /* transaktionen är redan avslutad */
      }
    }
    console.error("POST /admin/users/create error:", error);
    const message =
      error?.code === "23505"
        ? "Den här e-postadressen är redan registrerad."
        : "Kunde inte skapa användaren.";
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: message });
    }
  } finally {
    client.release();
  }
});

app.get("/admin/organizations", requireAdmin, requireSuperAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT p.user_id, p.profile_id, p.organization, p.first_name, p.last_name, p.email, p.phone,
              p.address, p.postal_code, p.city, p.org_number, p.bg_number, p.subscription_plan,
              COALESCE(p.bas_event_credits, 0) AS bas_event_credits,
              p.premium_activated_at, p.premium_ends_at, p.premium_avslut_requested_at,
              u.username
       FROM admin_user_profiles p
       LEFT JOIN admin_users u ON u.id = p.user_id
       ORDER BY COALESCE(NULLIF(TRIM(p.organization), ''), u.username, p.profile_id) ASC, p.profile_id ASC`
    );
    const rows = (result.rows || []).map((row) => ({
      userId: row.user_id,
      profileId: row.profile_id || "",
      organization: row.organization || "",
      username: row.username || "",
      firstName: row.first_name || "",
      lastName: row.last_name || "",
      email: row.email || "",
      phone: row.phone || "",
      address: row.address || "",
      postalCode: row.postal_code || "",
      city: row.city || "",
      orgNumber: row.org_number || "",
      bgNumber: row.bg_number || "",
      subscriptionPlan: normalizeSubscriptionPlan(row.subscription_plan),
      premiumActivatedAt: row.premium_activated_at ? row.premium_activated_at.toISOString() : null,
      premiumEndsAt: row.premium_ends_at ? row.premium_ends_at.toISOString() : null,
      premiumAvslutRequestedAt: row.premium_avslut_requested_at ? row.premium_avslut_requested_at.toISOString() : null
    }));
    res.json({ ok: true, rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda organisationer" });
  }
});

app.get("/admin/organizations/:userId/events", requireAdmin, requireSuperAdmin, async (req, res) => {
  const userId = Number.parseInt(req.params.userId, 10);
  if (!Number.isInteger(userId) || userId < 1) {
    res.status(400).json({ ok: false, error: "Ogiltig organisation" });
    return;
  }
  try {
    const profile = await pool.query(
      `SELECT organization, COALESCE(vat_exempt, false) AS vat_exempt
       FROM admin_user_profiles
       WHERE user_id = $1`,
      [userId]
    );
    if (profile.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Organisationen hittades inte" });
      return;
    }
    const result = await pool.query(
      `SELECT id, slug, name, theme, event_start_date, event_end_date, registration_deadline, max_participants, confirmation_note, COALESCE(vat_rate_percent, 25) AS vat_rate_percent, created_at
       FROM events
       WHERE user_id = $1
       ORDER BY created_at DESC, id DESC`,
      [userId]
    );
    res.json({
      ok: true,
      organization: profile.rows[0].organization || "",
      vatExempt: profile.rows[0].vat_exempt === true,
      events: (result.rows || []).map(formatEventDates)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda organisationens event" });
  }
});

app.get("/admin/profiles/:profileId", requireAdmin, requireSuperAdmin, async (req, res) => {
  const profileId = (req.params.profileId || "").toString().trim();
  if (!profileId) {
    return res.status(400).json({ ok: false, error: "Profil-ID saknas" });
  }
  try {
    const result = await pool.query(
      `SELECT p.user_id, p.profile_id, p.first_name, p.last_name, p.organization, p.org_number,
              p.address, p.postal_code, p.city, p.email, p.phone, p.bg_number,
              p.subscription_plan, COALESCE(p.bas_event_credits, 0) AS bas_event_credits,
              p.premium_activated_at, p.premium_ends_at, p.premium_avslut_requested_at,
              COALESCE(p.vat_exempt, false) AS vat_exempt,
              u.username
       FROM admin_user_profiles p
       LEFT JOIN admin_users u ON u.id = p.user_id
       WHERE p.profile_id = $1`,
      [profileId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ ok: false, error: "Profil hittades inte" });
    }
    const row = result.rows[0];
    res.json({
      ok: true,
      profile: {
        userId: row.user_id,
        profileId: row.profile_id || "",
        username: row.username || "",
        firstName: row.first_name || "",
        lastName: row.last_name || "",
        organization: row.organization || "",
        orgNumber: row.org_number || "",
        address: row.address || "",
        postalCode: row.postal_code || "",
        city: row.city || "",
        email: row.email || "",
        phone: row.phone || "",
        bgNumber: row.bg_number || "",
        subscriptionPlan: normalizeSubscriptionPlan(row.subscription_plan),
        basEventCredits: Number(row.bas_event_credits) || 0,
        premiumActivatedAt: row.premium_activated_at ? row.premium_activated_at.toISOString() : null,
        premiumEndsAt: row.premium_ends_at ? row.premium_ends_at.toISOString() : null,
        premiumAvslutRequestedAt: row.premium_avslut_requested_at
          ? row.premium_avslut_requested_at.toISOString()
          : null,
        vatExempt: row.vat_exempt === true
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda profil" });
  }
});

app.patch("/admin/profiles/:profileId/bas-credits", requireAdmin, requireSuperAdmin, async (_req, res) => {
  res.status(410).json({ ok: false, error: "Eventkrediter används inte längre." });
});

app.patch("/admin/profiles/:profileId/subscription-plan", requireAdmin, requireSuperAdmin, async (req, res) => {
  const profileId = (req.params.profileId || "").toString().trim();
  if (!profileId) {
    return res.status(400).json({ ok: false, error: "Profil-ID saknas" });
  }
  const raw = (req.body?.subscription_plan ?? req.body?.subscriptionPlan ?? "").toString().trim().toLowerCase();
  const allowed = ["bas", "premium"];
  const plan = allowed.includes(raw) || raw === "gratis" ? (raw === "gratis" ? "bas" : raw) : null;
  if (!plan) {
    return res.status(400).json({ ok: false, error: "Ogiltig abonnemangsform. Använd bas eller premium." });
  }
  try {
    let result;
    if (plan === "premium") {
      // När admin väljer Premium på nytt ska ett nytt abonnemang startas
      // med nya start- och slutdatum, och eventuell tidigare avslutsanmälan tas bort.
      result = await pool.query(
        `
          UPDATE admin_user_profiles
          SET subscription_plan = $1,
              premium_activated_at = NOW(),
              premium_ends_at = NOW() + interval '1 year',
              premium_avslut_requested_at = NULL
          WHERE profile_id = $2
          RETURNING profile_id, subscription_plan, premium_activated_at, premium_ends_at, premium_avslut_requested_at
        `,
        [plan, profileId]
      );
    } else {
      // För Gratis/Bas ändrar vi bara abonnemangsformen och låter ev. gamla premium-datum ligga kvar som historik.
      result = await pool.query(
        `
          UPDATE admin_user_profiles
          SET subscription_plan = $1
          WHERE profile_id = $2
          RETURNING profile_id, subscription_plan, premium_activated_at, premium_ends_at, premium_avslut_requested_at
        `,
        [plan, profileId]
      );
    }
    if (result.rowCount === 0) {
      return res.status(404).json({ ok: false, error: "Profil hittades inte" });
    }
    const row = result.rows[0];
    res.json({
      ok: true,
      profileId,
      subscriptionPlan: row.subscription_plan,
      premiumActivatedAt: row.premium_activated_at || null,
      premiumEndsAt: row.premium_ends_at || null,
      premiumAvslutRequestedAt: row.premium_avslut_requested_at || null
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte uppdatera abonnemangsform" });
  }
});

app.patch("/admin/profiles/:profileId/password", requireAdmin, requireSuperAdmin, async (req, res) => {
  const profileId = (req.params.profileId || "").toString().trim();
  const newPassword = (req.body?.newPassword || req.body?.password || "").toString();
  if (!profileId) {
    return res.status(400).json({ ok: false, error: "Profil-ID saknas" });
  }
  if (!newPassword) {
    return res.status(400).json({ ok: false, error: "Nytt lösenord krävs." });
  }
  const passwordError = getPasswordStrengthError(newPassword);
  if (passwordError) {
    return res.status(400).json({ ok: false, error: passwordError });
  }
  try {
    const profileRow = await pool.query(
      "SELECT user_id FROM admin_user_profiles WHERE profile_id = $1",
      [profileId]
    );
    if (profileRow.rowCount === 0) {
      return res.status(404).json({ ok: false, error: "Profil hittades inte" });
    }
    const targetUserId = profileRow.rows[0].user_id;
    if (targetUserId === req.userId) {
      return res.status(400).json({ ok: false, error: "Byt ditt eget lösenord under Profil." });
    }
    const passwordHash = await bcrypt.hash(String(newPassword), 10);
    await pool.query(
      `UPDATE admin_users
       SET password_hash = $1,
           reset_password_token = NULL,
           reset_password_expires_at = NULL
       WHERE id = $2`,
      [passwordHash, targetUserId]
    );
    await clearTrustedDevicesForUser(targetUserId);
    res.json({ ok: true, message: "Lösenordet är uppdaterat." });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte uppdatera lösenordet." });
  }
});

app.delete("/admin/profiles/:profileId", requireAdmin, requireSuperAdmin, async (req, res) => {
  const profileId = (req.params.profileId || "").toString().trim();
  if (!profileId) {
    return res.status(400).json({ ok: false, error: "Profil-ID saknas" });
  }
  try {
    const profileRow = await pool.query(
      "SELECT user_id FROM admin_user_profiles WHERE profile_id = $1",
      [profileId]
    );
    if (!profileRow.rows || profileRow.rows.length === 0) {
      return res.status(404).json({ ok: false, error: "Profil hittades inte" });
    }
    const targetUserId = profileRow.rows[0].user_id;
    if (targetUserId === req.userId) {
      return res.status(400).json({ ok: false, error: "Du kan inte ta bort ditt eget konto här" });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("UPDATE events SET user_id = NULL WHERE user_id = $1", [targetUserId]);
      await client.query(
        "DELETE FROM event_shares WHERE owner_user_id = $1 OR shared_with_user_id = $1",
        [targetUserId]
      );
      await client.query("DELETE FROM payout_requests WHERE user_id = $1", [targetUserId]);
      await client.query("DELETE FROM admin_user_profiles WHERE user_id = $1", [targetUserId]);
      await client.query("DELETE FROM admin_users WHERE id = $1", [targetUserId]);
      await client.query("COMMIT");
      res.json({ ok: true, message: "Konto borttaget" });
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("DELETE /admin/profiles/:profileId error:", error);
    res.status(500).json({ ok: false, error: error.message || "Kunde inte ta bort kontot" });
  }
});

app.get("/admin/my-payout-requests", requireAdmin, async (req, res) => {
  try {
    const [requestsResult, disbursementsResult] = await Promise.all([
      pool.query(
        "SELECT id, status, event_ids, event_names, amount, payout_fee, net_amount, requested_at FROM payout_requests WHERE user_id = $1 ORDER BY requested_at DESC",
        [req.userId]
      ),
      pool.query(
        `
          SELECT d.id, d.event_id, d.amount, d.payout_fee, d.net_amount, d.created_at, e.name AS event_name
          FROM event_payout_disbursements d
          INNER JOIN events e ON e.id = d.event_id
          WHERE d.user_id = $1
          ORDER BY d.created_at DESC
        `,
        [req.userId]
      )
    ]);
    const paidEventIds = new Set(
      (requestsResult.rows || [])
        .filter((row) => row.status === "betald")
        .flatMap((row) => (Array.isArray(row.event_ids) ? row.event_ids : []))
        .map((id) => Number(id))
        .filter(Number.isFinite)
    );
    const disbursements = (disbursementsResult.rows || []).map((row) => ({
      id: row.id,
      kind: "partial",
      status: paidEventIds.has(Number(row.event_id)) ? "ingar_i_utbetalning" : "delutbetald",
      eventId: row.event_id,
      eventNames: row.event_name || "",
      amount: Number(row.amount) || 0,
      payoutFee: Number(row.payout_fee) || 0,
      netAmount: Number(row.net_amount) || 0,
      requestedAt: row.created_at,
      eventFullyPaid: paidEventIds.has(Number(row.event_id))
    }));
    const disbursementsByEventId = new Map(
      disbursements.map((row) => [Number(row.eventId), row])
    );
    const rows = (requestsResult.rows || []).map((row) => {
      const amount = Number(row.amount) || 0;
      const payoutFee = Number(row.payout_fee) || 0;
      const netAmount = row.net_amount != null ? Number(row.net_amount) : amount - payoutFee;
      const eventIds = Array.isArray(row.event_ids) ? row.event_ids : [];
      const partialDisbursements = eventIds
        .map((eventId) => disbursementsByEventId.get(Number(eventId)))
        .filter(Boolean);
      const partialNetTotal = roundMoney(
        partialDisbursements.reduce((sum, item) => sum + (Number(item.netAmount) || 0), 0)
      );
      return {
        id: row.id,
        kind: "request",
        status: row.status || "pågår",
        eventIds,
        eventNames: row.event_names || "",
        amount,
        payoutFee,
        netAmount,
        requestedAt: row.requested_at,
        partialDisbursements,
        isFinalPayout: row.status === "betald" && partialDisbursements.length > 0,
        combinedNetAmount: roundMoney(partialNetTotal + netAmount)
      };
    });
    res.json({ ok: true, rows, disbursements });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load payout requests" });
  }
});

const GDPR_ANONYMIZE_DAYS_AFTER_EVENT = 60;

app.get("/admin/payout-anonymize-eligible", requireAdmin, async (req, res) => {
  try {
    const paidResult = await pool.query(
      "SELECT event_ids FROM payout_requests WHERE user_id = $1 AND status = $2",
      [req.userId, "betald"]
    );
    const allPaidEventIds = [...new Set((paidResult.rows || []).flatMap((r) => (Array.isArray(r.event_ids) ? r.event_ids : [])))];
    if (allPaidEventIds.length === 0) {
      return res.json({ ok: true, events: [] });
    }
    const eventsResult = await pool.query(
      "SELECT id, name, event_start_date, event_end_date FROM events WHERE user_id = $1 AND id = ANY($2::int[])",
      [req.userId, allPaidEventIds]
    );
    const today = todayDateStr();
    const events = (eventsResult.rows || []).map((row) => {
      const endDate = toDateOnlyString(row.event_end_date ?? row.event_start_date);
      const anonymizeAvailableFrom = endDate ? addDaysToDateStr(endDate, GDPR_ANONYMIZE_DAYS_AFTER_EVENT) : null;
      const canAnonymize = anonymizeAvailableFrom && anonymizeAvailableFrom <= today;
      return {
        id: row.id,
        name: row.name,
        endDate: endDate || null,
        anonymizeAvailableFrom,
        canAnonymize: !!canAnonymize
      };
    });
    res.json({ ok: true, events });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte ladda listan." });
  }
});

app.post("/admin/events/:eventId/anonymize-bookings", requireAdmin, async (req, res) => {
  const eventId = parseInt(req.params.eventId, 10);
  if (!Number.isInteger(eventId) || eventId < 1) {
    return res.status(400).json({ ok: false, error: "Ogiltigt event-id." });
  }
  const ownership = await ensureEventOwnership(eventId, req.userId, res);
  if (!ownership) return;
  try {
    const eventRow = await pool.query(
      "SELECT event_end_date, event_start_date, user_id FROM events WHERE id = $1",
      [eventId]
    );
    if (!eventRow.rows[0]) {
      return res.status(404).json({ ok: false, error: "Eventet hittades inte." });
    }
    const endDate = toDateOnlyString(eventRow.rows[0].event_end_date ?? eventRow.rows[0].event_start_date);
    if (!endDate) {
      return res.status(400).json({ ok: false, error: "Eventet saknar slutdatum." });
    }
    const anonymizeFrom = addDaysToDateStr(endDate, GDPR_ANONYMIZE_DAYS_AFTER_EVENT);
    if (!anonymizeFrom || anonymizeFrom > todayDateStr()) {
      return res.status(400).json({
        ok: false,
        error: `Anonymisering tillåts först ${GDPR_ANONYMIZE_DAYS_AFTER_EVENT} dagar efter eventets slut (från ${anonymizeFrom}).`
      });
    }
    const paidContaining = await pool.query(
      "SELECT 1 FROM payout_requests WHERE user_id = $2 AND status = $3 AND $1 = ANY(event_ids) LIMIT 1",
      [eventId, eventRow.rows[0].user_id, "betald"]
    );
    if (paidContaining.rowCount === 0) {
      return res.status(400).json({ ok: false, error: "Eventet måste ha utbetald status för att anonymisera bokningar." });
    }
    const updateResult = await pool.query(
      `UPDATE bookings
       SET name = $1, email = $2, phone = $3, organization = $4
       WHERE event_id = $5`,
      ["GDPRNamn", "GDPREmail", "GDPRTelnr", "GDPROrganisation", eventId]
    );
    res.json({ ok: true, updated: updateResult.rowCount });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte anonymisera bokningar." });
  }
});

app.get("/admin/partial-payout-candidates", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const eventsResult = await pool.query(
      `
        SELECT e.id, e.name, e.user_id, e.event_start_date, e.event_end_date,
               p.organization, p.profile_id, p.bg_number
        FROM events e
        LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id
        ORDER BY e.name ASC
      `
    );
    const events = eventsResult.rows || [];
    const eventIds = events.map((e) => e.id);
    if (eventIds.length === 0) {
      return res.json({ ok: true, rows: [] });
    }
    const [bookingsResult, disbursedByEvent, paidPayoutEventIds, activePayoutEventIds] = await Promise.all([
      pool.query(
        "SELECT event_id, pris, refund_amount, payment_status FROM bookings WHERE payment_status IN ('paid', 'refunded') AND event_id = ANY($1::int[])",
        [eventIds]
      ),
      getDisbursedByEvent(pool, eventIds),
      getPaidPayoutEventIds(pool, eventIds),
      getActivePayoutRequestEventIds(pool, eventIds)
    ]);
    const revenueByEvent = {};
    eventIds.forEach((id) => {
      revenueByEvent[id] = 0;
    });
    (bookingsResult.rows || []).forEach((row) => {
      const rev = getBookingNetTicketRevenue(row);
      if (rev > 0 && revenueByEvent[row.event_id] != null) {
        revenueByEvent[row.event_id] += rev;
      }
    });
    const today = todayDateStr();
    const rows = events
      .map((e) => {
        const totalRevenue = roundMoney(revenueByEvent[e.id] || 0);
        const disbursed = disbursedByEvent[e.id] || { gross: 0, net: 0, count: 0 };
        const remainingRevenue = roundMoney(Math.max(0, totalRevenue - disbursed.gross));
        const endDate = toDateOnlyString(e.event_end_date ?? e.event_start_date);
        const eventCompleted = endDate ? endDate <= today : false;
        const maxPartialGross = computePartialPayoutMaxGross(totalRevenue);
        return {
          eventId: e.id,
          eventName: e.name,
          organization: e.organization || "",
          profileId: e.profile_id || "",
          bgNumber: e.bg_number || "",
          totalRevenue,
          disbursedGross: disbursed.gross,
          remainingRevenue,
          maxPartialGross,
          partialPayoutMaxPercent: PARTIAL_PAYOUT_MAX_PERCENT,
          partialPayoutCount: disbursed.count,
          eventCompleted,
          endDate
        };
      })
      .filter(
        (row) =>
          !row.eventCompleted &&
          row.remainingRevenue > 0.009 &&
          row.partialPayoutCount === 0 &&
          !paidPayoutEventIds.has(row.eventId) &&
          !activePayoutEventIds.has(row.eventId)
      );
    res.json({ ok: true, rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load partial payout candidates" });
  }
});

app.post("/admin/events/:eventId/partial-payout", requireAdmin, requireSuperAdmin, async (req, res) => {
  const eventId = parseInt(req.params.eventId, 10);
  if (!Number.isInteger(eventId) || eventId < 1) {
    return res.status(400).json({ ok: false, error: "Ogiltigt event-id." });
  }
  const grossAmount = roundMoney(req.body?.amount);
  const note = String(req.body?.note || "").trim().slice(0, 500);
  if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
    return res.status(400).json({ ok: false, error: "Ange ett giltigt belopp större än 0." });
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await acquirePayoutEventAdvisoryLocks(client, [eventId]);
    const eventResult = await client.query(
      `
        SELECT e.id, e.name, e.user_id, e.event_start_date, e.event_end_date,
               p.organization, p.email, p.first_name, p.last_name
        FROM events e
        LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id
        WHERE e.id = $1
      `,
      [eventId]
    );
    if (eventResult.rowCount === 0) {
      await client.query("ROLLBACK");
      return res.status(404).json({ ok: false, error: "Eventet hittades inte." });
    }
    const event = eventResult.rows[0];
    const eventEndDate = toDateOnlyString(event.event_end_date ?? event.event_start_date);
    if (eventEndDate && eventEndDate <= todayDateStr()) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        ok: false,
        error: "Delutbetalning kan endast göras för pågående event. Avslutade event utbetalas i sin helhet."
      });
    }
    const partialBlockReason = await assertCanCreatePartialPayout(client, eventId);
    if (partialBlockReason) {
      await client.query("ROLLBACK");
      return res.status(400).json({ ok: false, error: partialBlockReason });
    }
    const revenue = await computePayoutRevenueSnapshot(client, [eventId], [{ id: eventId, name: event.name }]);
    const snapshot = revenue.eventsWithRevenue[0];
    const totalRevenue = snapshot?.totalRevenue ?? 0;
    const remaining = snapshot?.remainingRevenue ?? 0;
    const maxPartialGross = computePartialPayoutMaxGross(totalRevenue);
    if (remaining <= 0.009) {
      await client.query("ROLLBACK");
      return res.status(400).json({ ok: false, error: "Det finns inget kvar att delutbetala för detta event." });
    }
    if (maxPartialGross <= 0.009) {
      await client.query("ROLLBACK");
      return res.status(400).json({ ok: false, error: "Eventet har inga intäkter att delutbetala." });
    }
    if (grossAmount > maxPartialGross + 0.009) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        ok: false,
        error: `Delutbetalning får högst vara ${PARTIAL_PAYOUT_MAX_PERCENT}% av intäkterna (max ${maxPartialGross.toFixed(2)} SEK).`
      });
    }
    if (grossAmount > remaining + 0.009) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        ok: false,
        error: `Beloppet överstiger kvarvarande intäkter (${remaining.toFixed(2)} SEK).`
      });
    }
    const { fee: payoutFee, net: netAmount } = computePartialPayoutAmount(grossAmount);
    const insertResult = await client.query(
      `
        INSERT INTO event_payout_disbursements (
          event_id, user_id, is_partial, amount, payout_fee, net_amount, note, created_by_admin_id
        )
        VALUES ($1, $2, TRUE, $3, $4, $5, $6, $7)
        RETURNING id, created_at
      `,
      [eventId, event.user_id, grossAmount, payoutFee, netAmount, note, req.userId]
    );
    await client.query("COMMIT");
    const disbursement = insertResult.rows[0];
    const recipientEmail = (event.email || "").trim();
    if (resend && RESEND_FROM && recipientEmail) {
      const displayName = [event.first_name, event.last_name].filter(Boolean).join(" ") || event.organization || "kund";
      const lines = [
        `Hej ${displayName},`,
        "",
        `En delutbetalning på ${netAmount.toFixed(2)} SEK har registrerats för eventet "${event.name}".`,
        `Bruttobelopp: ${grossAmount.toFixed(2)} SEK`,
        payoutFee > 0 ? `Avgift: ${payoutFee.toFixed(2)} SEK` : null,
        `Kvar att utbetala: ${roundMoney(remaining - grossAmount).toFixed(2)} SEK`,
        "",
        "Logga in på Kyrkevent och gå till Utbetalning för att ladda ner delutbetalningskvitto.",
        "",
        "Med vänlig hälsning,",
        "Lonetec AB / Kyrkevent"
      ].filter(Boolean);
      try {
        await resend.emails.send({
          from: RESEND_FROM,
          to: recipientEmail,
          subject: `Delutbetalning registrerad – ${event.name}`,
          text: lines.join("\n"),
          html: lines.join("<br>")
        });
      } catch (emailError) {
        console.error("Partial payout saved but email failed:", emailError);
      }
    }
    res.json({
      ok: true,
      disbursement: {
        id: disbursement.id,
        eventId,
        eventName: event.name,
        amount: grossAmount,
        payoutFee,
        netAmount,
        remainingRevenue: roundMoney(remaining - grossAmount),
        createdAt: disbursement.created_at
      }
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST partial-payout error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte registrera delutbetalning." });
  } finally {
    client.release();
  }
});

function writePayoutReceiptPdf(doc, {
  title,
  receiptId,
  receiptLabel,
  organization,
  orgNumber,
  recipientAddress,
  recipientReference,
  eventNames,
  bookingCount,
  eventDates,
  paidAt,
  netAmount,
  grossAmount,
  payoutFee,
  isPartial,
  isFinalPayout,
  remainingRevenue,
  priorPartialNet,
  priorPartialGross,
  combinedNetAmount,
  vatExempt,
  vatRatePercent,
  vatExclAmount,
  vatAmount,
  vatInclusiveAmount
}) {
  const { left, right, width } = payoutPdfPageMetrics(doc);
  const paidAtLabel = paidAt
    ? new Date(paidAt).toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" })
    : "–";
  const payoutTypeLabel = isPartial
    ? "Delutbetalning"
    : isFinalPayout
      ? "Slututbetalning"
      : "Utbetalning";
  const feeBreakdown = payoutFee > 0 ? breakdownPayoutFeeDeduction(payoutFee) : null;

  const logoPath = path.resolve(__dirname, "..", "..", "frontend", "public", "kyrkevent2.png");
  const headerTop = 42;
  const titleColumnLeft = left + Math.max(width * 0.34, 170);
  const titleColumnWidth = left + width - titleColumnLeft;
  let headerBottom = headerTop + 12;

  if (fs.existsSync(logoPath)) {
    doc.image(logoPath, left, headerTop, { width: 105 });
    headerBottom = Math.max(headerBottom, headerTop + 58);
  }

  const titleText = isPartial ? "Delutbetalningskvitto" : "Utbetalningskvitto";
  doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(20);
  doc.text(titleText, titleColumnLeft, headerTop + 6, {
    width: titleColumnWidth,
    align: "right"
  });
  doc.fillColor("#64748b").font("Helvetica").fontSize(10);
  doc.text("Specifikation via Kyrkevent.se", titleColumnLeft, doc.y + 6, {
    width: titleColumnWidth,
    align: "right"
  });
  headerBottom = Math.max(headerBottom, doc.y + 10);

  let y = headerBottom + 8;
  y = drawPayoutPdfHorizontalRule(doc, y);

  doc.fillColor("#334155").font("Helvetica").fontSize(10);
  doc.text(`${receiptLabel}: ${receiptId}`, left, y, { width: width * 0.5 });
  doc.text(`Utbetalningsdatum: ${paidAtLabel}`, left + width * 0.5, y, {
    width: width * 0.5,
    align: "right"
  });
  y = doc.y + 14;

  const partyStartY = y;
  const colGap = 24;
  const colWidth = (width - colGap) / 2;
  doc.y = partyStartY;
  const leftBottom = drawPayoutPdfPartyColumn(doc, {
    x: left,
    width: colWidth,
    heading: "Utbetalande",
    lines: [
      RECEIPT_SELLER,
      `Org.nr: ${formatOrgNumberDisplay(RECEIPT_SELLER_ORG_NUMBER)}`,
      `Momsreg.nr: ${RECEIPT_SELLER_VAT_NUMBER}`,
      RECEIPT_SELLER_ADDRESS,
      "kontakt@lonetec.se"
    ]
  });
  doc.y = partyStartY;
  const rightBottom = drawPayoutPdfPartyColumn(doc, {
    x: left + colWidth + colGap,
    width: colWidth,
    heading: "Mottagare",
    lines: [
      organization || "–",
      orgNumber ? `Org.nr: ${formatOrgNumberDisplay(orgNumber)}` : null,
      recipientAddress ? `Adress: ${recipientAddress}` : null,
      recipientReference ? `Referens: ${recipientReference}` : null
    ]
  });
  y = Math.max(leftBottom, rightBottom) + 12;
  y = drawPayoutPdfHorizontalRule(doc, y);

  y = drawPayoutPdfSectionTitle(doc, "Event och utbetalning", y);
  doc.fillColor("#334155").font("Helvetica").fontSize(10);
  const eventInfo = [
    ["Event", eventNames || "–"],
    ["Eventdatum", eventDates.length > 0 ? eventDates.join("; ") : "–"],
    ["Antal betalda bokningar", String(bookingCount ?? "–")],
    ["Betalmetod", "Online (Swish/kort)"],
    ["Utbetalningstyp", payoutTypeLabel]
  ];
  eventInfo.forEach(([label, value]) => {
    doc.fillColor("#64748b").font("Helvetica-Bold").fontSize(9).text(`${label}:`, left, y, { continued: true, width: 130 });
    doc.fillColor("#334155").font("Helvetica").fontSize(10).text(` ${value}`, { width: width - 130 });
    y = doc.y + 4;
  });
  y += 8;

  y = drawPayoutPdfSectionTitle(doc, "Ekonomisk sammanställning", y);
  const amountRows = [];
  if (!isPartial && priorPartialGross != null && Number(priorPartialGross) > 0) {
    amountRows.push({
      label: "Tidigare delutbetalning (netto)",
      amount: Number(priorPartialNet || 0)
    });
  }
  if (isPartial) {
    amountRows.push({ label: "Bruttobelopp (delutbetalning)", amount: Number(grossAmount || 0) });
    if (remainingRevenue != null) {
      amountRows.push({ label: "Kvar att utbetala efter delutbetalning", amount: Number(remainingRevenue) });
    }
  } else {
    amountRows.push({
      label: isFinalPayout ? "Bruttobelopp (slututbetalning)" : "Bruttobelopp",
      amount: Number(grossAmount || 0)
    });
    if (feeBreakdown) {
      amountRows.push({ divider: true });
      amountRows.push({
        label: "Utbetalningsavgift exkl. moms",
        amount: feeBreakdown.feeExclVat,
        deduction: true
      });
      amountRows.push({
        label: `Moms på utbetalningsavgift (${PAYOUT_FEE_VAT_RATE_PERCENT} %)`,
        amount: feeBreakdown.feeVat,
        deduction: true
      });
      amountRows.push({
        label: "Utbetalningsavgift inkl. moms",
        amount: feeBreakdown.feeInclVat,
        deduction: true
      });
    }
  }

  const tableTotal = isPartial
    ? { label: "Utbetalt belopp", amount: Number(netAmount || 0) }
    : isFinalPayout && combinedNetAmount != null
      ? { label: "Totalt utbetalt inkl. tidigare delutbetalning", amount: Number(combinedNetAmount) }
      : { label: "Utbetalt belopp", amount: Number(netAmount || 0) };

  y = drawPayoutPdfAmountTable(doc, y, amountRows, { totalRow: tableTotal });

  if (!isPartial && isFinalPayout && combinedNetAmount != null) {
    doc.fillColor("#64748b").font("Helvetica").fontSize(9);
    doc.text(
      `Varav denna slututbetalning: ${formatSekPdf(netAmount)}.`,
      left,
      y,
      { width }
    );
    y = doc.y + 10;
  }

  if (!isPartial) {
    y = drawPayoutPdfSectionTitle(doc, "Momsspecifikation – utbetald biljettintäkt", y);
    doc.fillColor("#334155").font("Helvetica").fontSize(10);
    if (vatExempt === true) {
      doc.text(
        "Ingen moms utgår på biljettintäkten (momsbefriad verksamhet enligt registrerad profil/event).",
        left,
        y,
        { width }
      );
      y = doc.y + 8;
    } else {
      const vatLabel = vatRatePercent != null ? `${vatRatePercent} %` : "blandade satser";
      doc.text(`Belopp exkl. moms: ${formatSekPdf(vatExclAmount)}`, left, y, { width });
      y = doc.y + 4;
      doc.text(`Arrangörens utgående moms (${vatLabel}): ${formatSekPdf(vatAmount)}`, left, y, { width });
      y = doc.y + 4;
      doc.font("Helvetica-Bold").text(`Belopp inkl. moms: ${formatSekPdf(vatInclusiveAmount)}`, left, y, { width });
      doc.font("Helvetica");
      y = doc.y + 8;
    }
  }

  y = drawPayoutPdfHorizontalRule(doc, y + 4, "#e2e8f0");
  doc.fillColor("#64748b").font("Helvetica").fontSize(8.5);
  doc.text(
    "Detta dokument utgör kvitto/specifikation för utbetalning av biljettintäkter som samlats in via Kyrkevent.se. Lonetec AB agerar som betalningsförmedlare. Utbetalning sker till angiven mottagare enligt registrerade uppgifter. Vid frågor, kontakta kontakt@lonetec.se.",
    left,
    y,
    { width, lineGap: 2 }
  );
  y = doc.y + 10;
  doc.text(`Lonetec AB · Org.nr ${formatOrgNumberDisplay(RECEIPT_SELLER_ORG_NUMBER)} · ${isPartial ? "Delutbetalningskvitto" : "Utbetalningskvitto"}`, left, y, {
    width,
    align: "center"
  });
  doc.fillColor("#334155");
}

function writeRevenueReportPdf(doc, {
  fromDate,
  toDate,
  filterOrg,
  filterEvent,
  includeServiceFee,
  mollieFee,
  transactions,
  totals
}) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const usableWidth = right - left;
  const formatSekValue = (n) =>
    `${(Math.round((Number(n) || 0) * 100) / 100).toLocaleString("sv-SE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })} SEK`;

  const logoPath = path.resolve(__dirname, "..", "..", "frontend", "public", "kyrkevent2.png");
  if (fs.existsSync(logoPath)) {
    doc.image(logoPath, left, 40, { width: 110 });
    doc.y = 40 + 50;
  }
  doc.fillColor("#000").font("Helvetica-Bold").fontSize(20).text("Intäktsrapport", left, doc.y);
  doc.moveDown(0.4);
  doc.font("Helvetica").fontSize(10).fillColor("#333");
  doc.text(`Period: ${fromDate || "–"} – ${toDate || "–"}`);
  doc.text(`Organisation: ${filterOrg || "Alla"}`);
  doc.text(`Event: ${filterEvent || "Alla"}`);
  doc.text(`Serviceavgift: ${includeServiceFee ? "Inkluderad i belopp" : "Ej inkluderad"}`);
  doc.text(
    `Genererad: ${new Date().toLocaleString("sv-SE", { dateStyle: "medium", timeStyle: "short" })}`
  );
  doc.text(`Antal transaktioner: ${transactions.length}`);
  doc.moveDown(0.8);

  const columns = includeServiceFee
    ? [
        { key: "orderNumber", label: "Ordernr", width: 0.13, align: "left" },
        { key: "date", label: "Datum", width: 0.15, align: "left" },
        { key: "organization", label: "Organisation", width: 0.17, align: "left" },
        { key: "eventName", label: "Event", width: 0.19, align: "left" },
        { key: "ticketCount", label: "Biljetter", width: 0.07, align: "right" },
        { key: "amount", label: "Biljettbelopp", width: 0.1, align: "right" },
        { key: "serviceFee", label: "Serviceavgift", width: 0.09, align: "right" },
        { key: "total", label: "Totalt", width: 0.1, align: "right" }
      ]
    : [
        { key: "orderNumber", label: "Ordernr", width: 0.14, align: "left" },
        { key: "date", label: "Datum", width: 0.16, align: "left" },
        { key: "organization", label: "Organisation", width: 0.23, align: "left" },
        { key: "eventName", label: "Event", width: 0.27, align: "left" },
        { key: "ticketCount", label: "Biljetter", width: 0.08, align: "right" },
        { key: "amount", label: "Belopp", width: 0.12, align: "right" }
      ];
  const colX = [];
  let acc = left;
  for (const c of columns) {
    c.px = c.width * usableWidth;
    colX.push(acc);
    acc += c.px;
  }
  const rowHeight = 16;
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 30;

  const drawHeaderRow = () => {
    const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#000");
    columns.forEach((c, i) => {
      doc.text(c.label, colX[i] + 2, y, {
        width: c.px - 4,
        align: c.align,
        lineBreak: false,
        ellipsis: true
      });
    });
    doc.y = y + rowHeight;
    doc
      .moveTo(left, doc.y - 3)
      .lineTo(right, doc.y - 3)
      .strokeColor("#999")
      .lineWidth(0.5)
      .stroke();
  };

  const drawRow = (values, opts = {}) => {
    if (doc.y + rowHeight > bottomLimit) {
      doc.addPage();
      doc.y = doc.page.margins.top;
      drawHeaderRow();
    }
    const y = doc.y;
    doc
      .font(opts.bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(9)
      .fillColor("#000");
    columns.forEach((c, i) => {
      const raw = values[c.key];
      const text = raw == null ? "" : String(raw);
      doc.text(text, colX[i] + 2, y, {
        width: c.px - 4,
        align: c.align,
        lineBreak: false,
        ellipsis: true
      });
    });
    doc.y = y + rowHeight;
  };

  drawHeaderRow();

  if (transactions.length === 0) {
    doc.moveDown(0.5);
    doc.font("Helvetica").fontSize(10).fillColor("#666");
    doc.text("Inga transaktioner i vald period och filtrering.", left, doc.y);
  } else {
    for (const t of transactions) {
      drawRow({
        orderNumber: t.orderNumber,
        date: t.date,
        organization: t.organization || "–",
        eventName: t.eventName || "–",
        ticketCount: t.ticketCount,
        amount: formatSekValue(t.amount),
        serviceFee: formatSekValue(t.serviceFee),
        total: formatSekValue(t.amount + t.serviceFee)
      });
    }
    doc
      .moveTo(left, doc.y + 1)
      .lineTo(right, doc.y + 1)
      .strokeColor("#999")
      .lineWidth(0.5)
      .stroke();
    doc.y += 4;
    drawRow(
      {
        orderNumber: "Totalt",
        date: "",
        organization: "",
        eventName: "",
        ticketCount: totals.ticketCount,
        amount: formatSekValue(totals.amount),
        serviceFee: formatSekValue(totals.serviceFee),
        total: formatSekValue(totals.amount + totals.serviceFee)
      },
      { bold: true }
    );
  }

  const grossTotal = includeServiceFee ? totals.amount + totals.serviceFee : totals.amount;
  const mollieFeeAmount = Number.isFinite(Number(mollieFee)) ? Math.max(0, Number(mollieFee)) : 0;
  const netTotal = Math.round((grossTotal - mollieFeeAmount) * 100) / 100;

  doc.moveDown(1.2);
  if (doc.y + 70 > doc.page.height - doc.page.margins.bottom) {
    doc.addPage();
    doc.y = doc.page.margins.top;
  }
  const summaryLabelX = right - 320;
  const summaryValueWidth = 160;
  const summaryValueX = right - summaryValueWidth;
  const drawSummaryLine = (label, value, opts = {}) => {
    const y = doc.y;
    doc
      .font(opts.bold ? "Helvetica-Bold" : "Helvetica")
      .fontSize(opts.bold ? 11 : 10)
      .fillColor("#000");
    doc.text(label, summaryLabelX, y, { width: 160, align: "left", lineBreak: false });
    doc.text(value, summaryValueX, y, { width: summaryValueWidth, align: "right", lineBreak: false });
    doc.y = y + (opts.bold ? 18 : 15);
  };
  drawSummaryLine(
    includeServiceFee ? "Bruttobelopp (inkl. serviceavgift)" : "Bruttobelopp",
    formatSekValue(grossTotal)
  );
  drawSummaryLine("Mollie-avgifter", `-${formatSekValue(mollieFeeAmount)}`);
  doc
    .moveTo(summaryLabelX, doc.y)
    .lineTo(right, doc.y)
    .strokeColor("#999")
    .lineWidth(0.5)
    .stroke();
  doc.y += 4;
  drawSummaryLine("Netto efter Mollie-avgifter", formatSekValue(netTotal), { bold: true });

  doc.moveDown(1.5);
  doc.font("Helvetica").fontSize(9).fillColor("#666");
  doc.text("Lonetec AB - bokning - intäktsrapport", left, doc.y);
}

app.get("/admin/admin-payments/report.pdf", requireAdmin, requireSuperAdmin, async (req, res) => {
  const fromDate = (req.query.fromDate || "").toString().trim() || null;
  const toDate = (req.query.toDate || "").toString().trim() || null;
  const filterOrg = (req.query.organization || "").toString().trim();
  const filterEvent = (req.query.eventName || "").toString().trim();
  const includeServiceFee =
    String(req.query.includeServiceFee || "").toLowerCase() === "true" ||
    String(req.query.includeServiceFee) === "1";
  const mollieFee = Math.max(
    0,
    Number(String(req.query.mollieFee || "").replace(",", ".")) || 0
  );
  try {
    let query =
      "SELECT b.id, b.created_at, b.pris, b.refund_amount, b.payment_status, b.event_id, b.order_number, e.name AS event_name, p.organization AS profile_organization FROM bookings b LEFT JOIN events e ON e.id = b.event_id LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id WHERE b.payment_status IN ('paid', 'refunded')";
    const params = [];
    if (fromDate) {
      params.push(fromDate);
      query += ` AND b.created_at::date >= $${params.length}`;
    }
    if (toDate) {
      params.push(toDate);
      query += ` AND b.created_at::date <= $${params.length}`;
    }
    query += " ORDER BY b.created_at ASC";
    const result = await pool.query(query, params);

    const rows = (result.rows || [])
      .map((row) => {
        const amount = getBookingNetTicketRevenue(row);
        if (amount < 0.01) return null;
        const organization = row.profile_organization || "";
        const eventName = row.event_name || "";
        if (filterOrg && String(organization || "–").trim() !== filterOrg) return null;
        if (filterEvent && String(eventName || "–").trim() !== filterEvent) return null;
        return {
          id: row.id,
          orderNumber: row.order_number || "",
          organization,
          eventName,
          amount: Math.round(amount * 100) / 100,
          serviceFee: 0,
          created_at: row.created_at
        };
      })
      .filter(Boolean);

    const rowIds = rows.map((r) => r.id);
    if (rowIds.length > 0) {
      const rowsById = new Map(rows.map((r) => [r.id, r]));
      const ordersResult = await pool.query(
        `SELECT payload, booking_id, booking_ids FROM payment_orders
         WHERE status = 'paid' AND (booking_id = ANY($1::int[]) OR booking_ids && $1::int[])`,
        [rowIds]
      );
      for (const order of ordersResult.rows || []) {
        const serviceFee = Number(order.payload?.serviceFee);
        if (!Number.isFinite(serviceFee) || serviceFee <= 0) continue;
        const orderBookingIds =
          Array.isArray(order.booking_ids) && order.booking_ids.length > 0
            ? order.booking_ids
            : order.booking_id != null
              ? [order.booking_id]
              : [];
        const presentIds = orderBookingIds
          .map(Number)
          .filter((id) => rowsById.has(id))
          .sort((a, b) => a - b);
        if (presentIds.length === 0) continue;
        const target = rowsById.get(presentIds[0]);
        target.serviceFee = Math.round((target.serviceFee + serviceFee) * 100) / 100;
      }
    }

    const byOrder = new Map();
    for (const r of rows) {
      const key = r.orderNumber ? `o:${r.orderNumber}` : `b:${r.id}`;
      let group = byOrder.get(key);
      if (!group) {
        group = {
          orderNumber: r.orderNumber || `#${r.id}`,
          organization: r.organization,
          eventName: r.eventName,
          ticketCount: 0,
          amount: 0,
          serviceFee: 0,
          created_at: r.created_at
        };
        byOrder.set(key, group);
      }
      group.ticketCount += 1;
      group.amount = Math.round((group.amount + r.amount) * 100) / 100;
      group.serviceFee = Math.round((group.serviceFee + r.serviceFee) * 100) / 100;
      if (r.created_at && (!group.created_at || r.created_at < group.created_at)) {
        group.created_at = r.created_at;
      }
    }

    const transactions = [...byOrder.values()]
      .sort((a, b) => {
        const da = a.created_at ? new Date(a.created_at).getTime() : 0;
        const db = b.created_at ? new Date(b.created_at).getTime() : 0;
        return da - db;
      })
      .map((g) => ({
        orderNumber: g.orderNumber,
        date: g.created_at
          ? new Date(g.created_at).toLocaleString("sv-SE", { dateStyle: "short", timeStyle: "short" })
          : "–",
        organization: g.organization,
        eventName: g.eventName,
        ticketCount: g.ticketCount,
        amount: g.amount,
        serviceFee: g.serviceFee
      }));

    const totals = transactions.reduce(
      (acc, t) => {
        acc.ticketCount += t.ticketCount;
        acc.amount = Math.round((acc.amount + t.amount) * 100) / 100;
        acc.serviceFee = Math.round((acc.serviceFee + t.serviceFee) * 100) / 100;
        return acc;
      },
      { ticketCount: 0, amount: 0, serviceFee: 0 }
    );

    const filename = `intaktsrapport-${fromDate || "start"}-${toDate || "slut"}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    const doc = new PDFDocument({ margin: 40, size: "A4", layout: "landscape" });
    doc.pipe(res);
    writeRevenueReportPdf(doc, {
      fromDate,
      toDate,
      filterOrg,
      filterEvent,
      includeServiceFee,
      mollieFee,
      transactions,
      totals
    });
    doc.end();
  } catch (error) {
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Kunde inte skapa intäktsrapport" });
    } else {
      res.end();
    }
  }
});

app.get("/admin/payout-disbursements/:id/receipt.pdf", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const result = await pool.query(
      `
        SELECT d.id, d.event_id, d.user_id, d.amount, d.payout_fee, d.net_amount, d.created_at,
               e.name AS event_name, e.event_start_date, e.event_end_date
        FROM event_payout_disbursements d
        INNER JOIN events e ON e.id = d.event_id
        WHERE d.id = $1
      `,
      [id]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({ ok: false, error: "Delutbetalningskvitto hittades inte." });
    }
    if (row.user_id !== req.userId && !(await userIsSuperAdmin(req.userId))) {
      return res.status(403).json({ ok: false, error: "Du har inte behörighet att hämta detta kvitto." });
    }
    const [profileResult, bookingCountResult, disbursedMap] = await Promise.all([
      pool.query(
        "SELECT organization, org_number, first_name, last_name, address, postal_code, city, COALESCE(vat_exempt, false) AS vat_exempt FROM admin_user_profiles WHERE user_id = $1",
        [row.user_id]
      ),
      pool.query(
        "SELECT id, pris, refund_amount, payment_status FROM bookings WHERE event_id = $1 AND payment_status IN ('paid', 'refunded')",
        [row.event_id]
      ),
      getDisbursedByEvent(pool, [row.event_id])
    ]);
    const profile = profileResult.rows[0] || {};
    const bookingCount = (bookingCountResult.rows || []).filter((r) => getBookingNetTicketRevenue(r) > 0).length;
    const totalRevenue = roundMoney(
      (bookingCountResult.rows || []).reduce((sum, r) => sum + Math.max(0, getBookingNetTicketRevenue(r)), 0)
    );
    const disbursedGross = disbursedMap[row.event_id]?.gross ?? 0;
    const remainingRevenue = roundMoney(Math.max(0, totalRevenue - disbursedGross));
    const start = row.event_start_date ? new Date(row.event_start_date).toLocaleDateString("sv-SE") : "–";
    const end = row.event_end_date ? new Date(row.event_end_date).toLocaleDateString("sv-SE") : null;
    const eventDates = [end && end !== start ? `${row.event_name}: ${start} – ${end}` : `${row.event_name}: ${start}`];
    const netAmount = Number(row.net_amount) || 0;
    const grossAmount = Number(row.amount) || 0;
    const vatInclusiveAmount = grossAmount > 0 ? grossAmount : netAmount;
    const payoutVat = await computePayoutReceiptVat([row.event_id], vatInclusiveAmount);
    const filename = `delutbetalningskvitto-${id}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    const doc = new PDFDocument({ margin: 50, size: "A4" });
    doc.pipe(res);
    writePayoutReceiptPdf(doc, {
      title: "Delutbetalningskvitto",
      receiptId: id,
      receiptLabel: "Kvittonummer",
      organization: profile.organization,
      orgNumber:
        profile.org_number != null && String(profile.org_number).trim() !== ""
          ? String(profile.org_number).trim()
          : "",
      recipientAddress: formatProfileAddress(profile),
      recipientReference: [profile.first_name, profile.last_name]
        .map((part) => (part != null ? String(part).trim() : ""))
        .filter(Boolean)
        .join(" "),
      eventNames: row.event_name,
      bookingCount,
      eventDates,
      paidAt: row.created_at,
      netAmount,
      grossAmount,
      payoutFee: Number(row.payout_fee) || 0,
      isPartial: true,
      remainingRevenue,
      vatExempt: payoutVat.vatExempt,
      vatRatePercent: payoutVat.vatRatePercent,
      vatExclAmount: payoutVat.exclVat,
      vatAmount: payoutVat.vatAmount,
      vatInclusiveAmount: payoutVat.inclusiveAmount
    });
    doc.end();
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte skapa delutbetalningskvitto." });
  }
});

async function sumServiceFeesForPayoutEvents(eventIds) {
  const ids = [
    ...new Set((eventIds || []).map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
  ];
  if (ids.length === 0) {
    return aggregateServiceFees([], SERVICE_FEE_VAT_RATE_PERCENT);
  }
  const result = await pool.query(
    `
      SELECT DISTINCT po.payment_id, po.payload
      FROM payment_orders po
      WHERE po.status = 'paid'
        AND COALESCE(po.booking_id, 0) <> -1
        AND EXISTS (
          SELECT 1
          FROM bookings b
          WHERE b.event_id = ANY($1::int[])
            AND b.payment_status IN ('paid', 'refunded')
            AND (
              b.id = po.booking_id
              OR b.id = ANY(COALESCE(po.booking_ids, ARRAY[]::integer[]))
            )
        )
    `,
    [ids]
  );
  const fees = (result.rows || []).map((row) => {
    const payload = row.payload && typeof row.payload === "object" ? row.payload : {};
    return Number(payload.serviceFee);
  });
  return aggregateServiceFees(fees, SERVICE_FEE_VAT_RATE_PERCENT);
}

app.get("/admin/payout-requests/:id/fortnox.sie", requireAdmin, requireSuperAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const result = await pool.query(
      `
        SELECT pr.id, pr.organization, pr.event_ids, pr.amount, pr.payout_fee, pr.status,
               p.organization AS profile_organization
        FROM payout_requests pr
        LEFT JOIN admin_user_profiles p ON p.user_id = pr.user_id
        WHERE pr.id = $1 AND pr.status = ANY($2::text[])
      `,
      [id, ["pågår", "betald"]]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({ ok: false, error: "Utbetalningen hittades inte." });
    }
    const step = String(req.query.step || "1");
    if (step !== "1" && step !== "2") {
      return res.status(400).json({ ok: false, error: "Ogiltig SIE-fil." });
    }
    const voucherDate = parseSieVoucherDate(req.query.date);
    if (voucherDate == null) {
      return res.status(400).json({ ok: false, error: "Ogiltigt verifikationsdatum." });
    }
    const eventIds = Array.isArray(row.event_ids) ? row.event_ids : [];
    const organizerCents = Math.round((Number(row.amount) || 0) * 100);
    const payoutFeeCents = Math.round((Number(row.payout_fee) || 0) * 100);
    const today = stockholmYmd();
    const orgName = String(row.profile_organization || row.organization || "").trim();
    const voucherText = orgName ? `Utbet event ${orgName}` : "Utbet event";
    const header = {
      companyName: RECEIPT_SELLER,
      orgNumber: RECEIPT_SELLER_ORG_NUMBER,
      voucherDate: voucherDate || today.ymd,
      voucherText,
      series: SIE_VOUCHER_SERIES,
      fiscalYearStartMonth: SIE_FISCAL_YEAR_START_MONTH,
      fiscalYearStartDay: SIE_FISCAL_YEAR_START_DAY,
      bankAccount: SIE_BANK_ACCOUNT,
      organizerAmountCents: organizerCents
    };
    const sieText =
      step === "2"
        ? buildPayoutClearingSie({ ...header, payoutFeeCents })
        : buildPayoutSie({
            ...header,
            payoutFeeCents,
            ...(await sumServiceFeesForPayoutEvents(eventIds))
          });
    const filename = `fortnox-utbetalning-${step}-${id}.se`;
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(encodeSiePc8(sieText));
  } catch (error) {
    console.error("GET payout fortnox.sie error:", error);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Kunde inte skapa SIE-fil." });
    }
  }
});

app.get("/admin/payout-requests/:id/receipt.pdf", requireAdmin, async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({ ok: false, error: "Ogiltigt id" });
    }
    const result = await pool.query(
      "SELECT id, user_id, organization, org_number, event_ids, event_names, amount, payout_fee, net_amount, requested_at FROM payout_requests WHERE id = $1 AND status = $2",
      [id, "betald"]
    );
    const row = result.rows[0];
    if (!row) {
      return res.status(404).json({ ok: false, error: "Kvitto hittades inte eller utbetalingen är inte betald." });
    }
    const ownerId = row.user_id;
    if (ownerId !== req.userId && !(await userIsSuperAdmin(req.userId))) {
      return res.status(403).json({ ok: false, error: "Du har inte behörighet att hämta detta kvitto." });
    }
    const eventIds = Array.isArray(row.event_ids) ? row.event_ids : [];
    const [profileResult, bookingCountResult, eventDatesResult, partialRowsResult] = await Promise.all([
      pool.query(
        "SELECT organization, org_number, first_name, last_name, address, postal_code, city, COALESCE(vat_exempt, false) AS vat_exempt FROM admin_user_profiles WHERE user_id = $1",
        [ownerId]
      ),
      eventIds.length > 0
        ? pool.query(
            "SELECT id, pris, refund_amount, payment_status FROM bookings WHERE event_id = ANY($1::int[]) AND payment_status IN ('paid', 'refunded')",
            [eventIds]
          )
        : { rows: [] },
      eventIds.length > 0
        ? pool.query(
            "SELECT name, event_start_date, event_end_date FROM events WHERE id = ANY($1::int[]) ORDER BY event_start_date",
            [eventIds]
          )
        : { rows: [] },
      eventIds.length > 0
        ? pool.query(
            "SELECT amount, net_amount FROM event_payout_disbursements WHERE event_id = ANY($1::int[])",
            [eventIds]
          )
        : { rows: [] }
    ]);
    const profile = profileResult.rows[0] || {};
    const bookingCount = (bookingCountResult.rows || []).filter((r) => getBookingNetTicketRevenue(r) > 0).length;
    const eventDates = (eventDatesResult.rows || []).map((e) => {
      const start = e.event_start_date ? new Date(e.event_start_date).toLocaleDateString("sv-SE") : "–";
      const end = e.event_end_date ? new Date(e.event_end_date).toLocaleDateString("sv-SE") : null;
      return end && end !== start ? `${e.name || "Event"}: ${start} – ${end}` : `${e.name || "Event"}: ${start}`;
    });
    const priorPartialGross = roundMoney(
      (partialRowsResult.rows || []).reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
    );
    const priorPartialNet = roundMoney(
      (partialRowsResult.rows || []).reduce((sum, item) => sum + (Number(item.net_amount) || 0), 0)
    );
    const totalAmount = row.net_amount != null ? Number(row.net_amount) : Number(row.amount || 0);
    const finalGrossAmount = Number(row.amount) || 0;
    const isFinalPayout = priorPartialNet > 0;
    const combinedNetAmount = roundMoney(priorPartialNet + totalAmount);
    const combinedGrossAmount = roundMoney(priorPartialGross + finalGrossAmount);
    const vatInclusiveAmount = isFinalPayout
      ? combinedGrossAmount
      : finalGrossAmount > 0
        ? finalGrossAmount
        : totalAmount;
    const payoutVat = await computePayoutReceiptVat(eventIds, vatInclusiveAmount);
    const orgNumberValue =
      (row.org_number != null && String(row.org_number).trim() !== "")
        ? String(row.org_number).trim()
        : (profile.org_number != null && String(profile.org_number).trim() !== "")
          ? String(profile.org_number).trim()
          : "";
    const filename = `utbetalningskvitto-${id}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    const doc = new PDFDocument({ margin: 50, size: "A4" });
    doc.pipe(res);
    writePayoutReceiptPdf(doc, {
      title: isFinalPayout ? "Utbetalningskvitto (slututbetalning)" : "Utbetalningskvitto",
      receiptId: id,
      receiptLabel: "Kvittonummer",
      organization: row.organization || profile.organization,
      orgNumber: orgNumberValue,
      recipientAddress: formatProfileAddress(profile),
      recipientReference: [profile.first_name, profile.last_name]
        .map((part) => (part != null ? String(part).trim() : ""))
        .filter(Boolean)
        .join(" "),
      eventNames: row.event_names,
      bookingCount,
      eventDates,
      paidAt: row.requested_at,
      netAmount: totalAmount,
      payoutFee: Number(row.payout_fee) || 0,
      grossAmount: finalGrossAmount,
      isPartial: false,
      isFinalPayout,
      remainingRevenue: null,
      priorPartialNet,
      priorPartialGross,
      combinedNetAmount: isFinalPayout ? combinedNetAmount : null,
      vatExempt: payoutVat.vatExempt,
      vatRatePercent: payoutVat.vatRatePercent,
      vatExclAmount: payoutVat.exclVat,
      vatAmount: payoutVat.vatAmount,
      vatInclusiveAmount: payoutVat.inclusiveAmount
    });
    doc.end();
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte skapa kvitto." });
  }
});

app.get("/admin/sections", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const customIdsResult = await pool.query(
      "SELECT id FROM event_custom_fields WHERE event_id = $1 ORDER BY position ASC, id ASC",
      [eventId]
    );
    const customIds = (customIdsResult.rows || [])
      .map((r) => Number(r.id))
      .filter(Number.isFinite);
    const result = await pool.query(
      `SELECT ${EVENT_SECTIONS_SELECT} FROM event_sections WHERE event_id = $1`,
      [eventId]
    );
    if (result.rowCount === 0) {
      res.json({
        ok: true,
        sections: {
          ...defaultSectionVisibility,
          sectionOrder: DEFAULT_SECTION_ORDER,
          formFieldOrder: parseFormFieldOrder(null, customIds),
          speakersLayout: "grid",
          translateDefaultLanguage: "sv"
        }
      });
      return;
    }
    res.json({
      ok: true,
      sections: formatSectionsResponse(result.rows[0], customIds)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load sections" });
  }
});

app.put("/admin/sections", requireAdmin, async (req, res) => {
  const {
    eventId,
    showProgram,
    showPlace,
    showText,
    showSpeakers,
    showPartners,
    showName,
    showEmail,
    showPhone,
    showCity,
    showOrganization,
    showTranslate,
    showDiscountCode,
    showFaq,
    showGallery,
    sectionOrder,
    formFieldOrder,
    sectionLabelProgram,
    sectionLabelSpeakers,
    sectionLabelPartners,
    sectionLabelFaq,
    sectionLabelGallery,
    faqText,
    speakersLayout,
    translateDefaultLanguage,
    galleryMode,
    showFormButton,
    sectionLabelFormButton,
    formButtonWidth,
    showSocial,
    sectionLabelSocial,
    socialInstagramUrl,
    socialFacebookUrl,
    socialLinkedinUrl,
    socialShowInstagram,
    socialShowFacebook,
    socialShowLinkedin,
    socialIconStyle,
    socialIconShape,
    socialCaption,
    faqCollapse,
    invertText,
    invertProgram,
    invertFaq,
    invertSpeakers,
    invertPartners,
    invertGallery,
    invertPlace,
    invertFormButton,
    invertSocial,
    showContact,
    sectionLabelContact,
    contactOrganization,
    contactStreet,
    contactPostalCode,
    contactCity,
    contactPhone,
    contactEmail,
    contactWebsite,
    contactNote,
    invertContact
  } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  const orderJson = JSON.stringify(parseSectionOrder(sectionOrder));
  const customIdsResult = await pool.query(
    "SELECT id FROM event_custom_fields WHERE event_id = $1 ORDER BY position ASC, id ASC",
    [parsedEventId]
  );
  const customIds = (customIdsResult.rows || [])
    .map((r) => Number(r.id))
    .filter(Number.isFinite);
  const formOrderJson = JSON.stringify(parseFormFieldOrder(formFieldOrder, customIds));
  const labelProgram = typeof sectionLabelProgram === "string" ? sectionLabelProgram.trim() : "";
  const labelSpeakers = typeof sectionLabelSpeakers === "string" ? sectionLabelSpeakers.trim() : "";
  const labelPartners = typeof sectionLabelPartners === "string" ? sectionLabelPartners.trim() : "";
  const labelFaq = typeof sectionLabelFaq === "string" ? sectionLabelFaq.trim() : "";
  const labelGallery = typeof sectionLabelGallery === "string" ? sectionLabelGallery.trim() : "";
  const labelFormButton = typeof sectionLabelFormButton === "string" ? sectionLabelFormButton.trim() : "";
  const faqTextNormalized = sanitizeEventHtml(typeof faqText === "string" ? faqText : "");
  const speakersLayoutNormalized = parseSpeakersLayout(speakersLayout);
  const translateDefaultLanguageNormalized = parseTranslateDefaultLanguage(translateDefaultLanguage);
  const galleryModeNormalized = parseGalleryMode(galleryMode);
  const formButtonWidthNormalized = parseFormButtonWidth(formButtonWidth);
  const labelSocial = typeof sectionLabelSocial === "string" ? sectionLabelSocial.trim() : "";
  const socialInstagramUrlNormalized = readHttpUrlOrReject(socialInstagramUrl, res);
  if (socialInstagramUrlNormalized == null) return;
  const socialFacebookUrlNormalized = readHttpUrlOrReject(socialFacebookUrl, res);
  if (socialFacebookUrlNormalized == null) return;
  const socialLinkedinUrlNormalized = readHttpUrlOrReject(socialLinkedinUrl, res);
  if (socialLinkedinUrlNormalized == null) return;
  const socialIconStyleNormalized = parseSocialIconStyle(socialIconStyle);
  const socialIconShapeNormalized = parseSocialIconShape(socialIconShape);
  const socialCaptionNormalized =
    typeof socialCaption === "string" ? socialCaption.trim().slice(0, 500) : "";
  const trimContact = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");
  const contactOrganizationNormalized = trimContact(contactOrganization, 200);
  const contactStreetNormalized = trimContact(contactStreet, 200);
  const contactPostalCodeNormalized = trimContact(contactPostalCode, 20).replace(/\D/g, "").slice(0, 5);
  const contactCityNormalized = trimContact(contactCity, 120);
  const contactPhoneNormalized = trimContact(contactPhone, 40);
  const contactEmailNormalized = trimContact(contactEmail, 200);
  const contactWebsiteNormalized = readHttpUrlOrReject(contactWebsite, res);
  if (contactWebsiteNormalized == null) return;
  const contactNoteNormalized = trimContact(contactNote, 2000);
  const labelContact = trimContact(sectionLabelContact, 120);
  try {
    const result = await pool.query(
      `
        INSERT INTO event_sections
          (event_id, show_program, show_place, show_text, show_speakers, show_partners,
           show_name, show_email, show_phone, show_city, show_organization, show_translate, show_discount_code, show_faq, show_gallery,
           section_order, form_field_order, section_label_program, section_label_speakers, section_label_partners, section_label_faq, section_label_gallery, faq_text, speakers_layout, translate_default_language, gallery_mode,
           show_form_button, section_label_form_button, form_button_width,
           show_social, section_label_social, social_instagram_url, social_facebook_url, social_linkedin_url,
           social_show_instagram, social_show_facebook, social_show_linkedin, social_icon_style, social_icon_shape, social_caption,
           faq_collapse,
           invert_text, invert_program, invert_faq, invert_speakers, invert_partners,
           invert_gallery, invert_place, invert_form_button, invert_social,
           show_contact, section_label_contact, contact_organization, contact_street, contact_postal_code,
           contact_city, contact_phone, contact_email, contact_website, contact_note, invert_contact)
        VALUES
          ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28,
           $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40, $41,
           $42, $43, $44, $45, $46, $47, $48, $49, $50,
           $51, $52, $53, $54, $55, $56, $57, $58, $59, $60, $61)
        ON CONFLICT (event_id) DO UPDATE SET
          show_program = EXCLUDED.show_program,
          show_place = EXCLUDED.show_place,
          show_text = EXCLUDED.show_text,
          show_speakers = EXCLUDED.show_speakers,
          show_partners = EXCLUDED.show_partners,
          show_name = EXCLUDED.show_name,
          show_email = EXCLUDED.show_email,
          show_phone = EXCLUDED.show_phone,
          show_city = EXCLUDED.show_city,
          show_organization = EXCLUDED.show_organization,
          show_translate = EXCLUDED.show_translate,
          show_discount_code = EXCLUDED.show_discount_code,
          show_faq = EXCLUDED.show_faq,
          show_gallery = EXCLUDED.show_gallery,
          section_order = EXCLUDED.section_order,
          form_field_order = EXCLUDED.form_field_order,
          section_label_program = EXCLUDED.section_label_program,
          section_label_speakers = EXCLUDED.section_label_speakers,
          section_label_partners = EXCLUDED.section_label_partners,
          section_label_faq = EXCLUDED.section_label_faq,
          section_label_gallery = EXCLUDED.section_label_gallery,
          faq_text = EXCLUDED.faq_text,
          speakers_layout = EXCLUDED.speakers_layout,
          translate_default_language = EXCLUDED.translate_default_language,
          gallery_mode = EXCLUDED.gallery_mode,
          show_form_button = EXCLUDED.show_form_button,
          section_label_form_button = EXCLUDED.section_label_form_button,
          form_button_width = EXCLUDED.form_button_width,
          show_social = EXCLUDED.show_social,
          section_label_social = EXCLUDED.section_label_social,
          social_instagram_url = EXCLUDED.social_instagram_url,
          social_facebook_url = EXCLUDED.social_facebook_url,
          social_linkedin_url = EXCLUDED.social_linkedin_url,
          social_show_instagram = EXCLUDED.social_show_instagram,
          social_show_facebook = EXCLUDED.social_show_facebook,
          social_show_linkedin = EXCLUDED.social_show_linkedin,
          social_icon_style = EXCLUDED.social_icon_style,
          social_icon_shape = EXCLUDED.social_icon_shape,
          social_caption = EXCLUDED.social_caption,
          faq_collapse = EXCLUDED.faq_collapse,
          invert_text = EXCLUDED.invert_text,
          invert_program = EXCLUDED.invert_program,
          invert_faq = EXCLUDED.invert_faq,
          invert_speakers = EXCLUDED.invert_speakers,
          invert_partners = EXCLUDED.invert_partners,
          invert_gallery = EXCLUDED.invert_gallery,
          invert_place = EXCLUDED.invert_place,
          invert_form_button = EXCLUDED.invert_form_button,
          invert_social = EXCLUDED.invert_social,
          show_contact = EXCLUDED.show_contact,
          section_label_contact = EXCLUDED.section_label_contact,
          contact_organization = EXCLUDED.contact_organization,
          contact_street = EXCLUDED.contact_street,
          contact_postal_code = EXCLUDED.contact_postal_code,
          contact_city = EXCLUDED.contact_city,
          contact_phone = EXCLUDED.contact_phone,
          contact_email = EXCLUDED.contact_email,
          contact_website = EXCLUDED.contact_website,
          contact_note = EXCLUDED.contact_note,
          invert_contact = EXCLUDED.invert_contact
        RETURNING ${EVENT_SECTIONS_SELECT}
      `,
      [
        parsedEventId,
        showProgram !== false,
        showPlace !== false,
        showText !== false,
        showSpeakers !== false,
        showPartners !== false,
        showName !== false,
        showEmail !== false,
        showPhone !== false,
        showCity !== false,
        showOrganization !== false,
        showTranslate !== false,
        showDiscountCode !== false,
        showFaq !== false,
        showGallery === true,
        orderJson,
        formOrderJson,
        labelProgram,
        labelSpeakers,
        labelPartners,
        labelFaq,
        labelGallery,
        faqTextNormalized,
        speakersLayoutNormalized,
        translateDefaultLanguageNormalized,
        galleryModeNormalized,
        showFormButton === true,
        labelFormButton,
        formButtonWidthNormalized,
        showSocial === true,
        labelSocial,
        socialInstagramUrlNormalized,
        socialFacebookUrlNormalized,
        socialLinkedinUrlNormalized,
        socialShowInstagram !== false,
        socialShowFacebook !== false,
        socialShowLinkedin !== false,
        socialIconStyleNormalized,
        socialIconShapeNormalized,
        socialCaptionNormalized,
        faqCollapse === true,
        invertText === true,
        invertProgram === true,
        invertFaq === true,
        invertSpeakers === true,
        invertPartners === true,
        invertGallery === true,
        invertPlace === true,
        invertFormButton === true,
        invertSocial === true,
        showContact === true,
        labelContact,
        contactOrganizationNormalized,
        contactStreetNormalized,
        contactPostalCodeNormalized,
        contactCityNormalized,
        contactPhoneNormalized,
        contactEmailNormalized,
        contactWebsiteNormalized,
        contactNoteNormalized,
        invertContact === true
      ]
    );
    res.json({
      ok: true,
      sections: formatSectionsResponse(result.rows[0], customIds)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update sections" });
  }
});

app.get("/admin/custom-fields", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const result = await pool.query(
      `
        SELECT ${CUSTOM_FIELD_COLUMNS}
        FROM event_custom_fields
        WHERE event_id = $1
        ORDER BY position ASC, id ASC
      `,
      [eventId]
    );
    res.json({ ok: true, fields: result.rows.map(formatCustomField) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load fields" });
  }
});

app.post("/admin/custom-fields", requireAdmin, async (req, res) => {
  const { eventId, label, fieldType, required, includeInConfirmation } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  const normalizedType = normalizeCustomFieldType(fieldType);
  const normalizedLabel =
    normalizedType === "linebreak"
      ? "Radbrytning"
      : label != null
        ? String(label).trim()
        : "";
  if (!normalizedLabel) {
    res.status(400).json({ ok: false, error: "Missing label" });
    return;
  }
  let choiceOptions = "[]";
  let maxChoices = null;
  let minChoices = null;
  if (normalizedType === "checkbox_multi" || normalizedType === "select" || normalizedType === "radio") {
    const config = readChoiceFieldConfig(req.body, {
      required: true,
      limits: normalizedType === "checkbox_multi",
      optionLimit: normalizedType === "select" ? 50 : 20
    });
    if (!config.ok) {
      res.status(400).json({ ok: false, error: config.error });
      return;
    }
    choiceOptions = JSON.stringify(config.options);
    maxChoices = normalizedType === "checkbox_multi" ? config.maxChoices : null;
    minChoices = normalizedType === "checkbox_multi" ? config.minChoices : 0;
  }
  try {
    const result = await pool.query(
      `
        WITH next_pos AS (
          SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM event_custom_fields WHERE event_id = $1
        )
        INSERT INTO event_custom_fields (event_id, label, field_type, is_required, position, choice_options, max_choices, min_choices, include_in_confirmation)
        SELECT $1, $2, $3, $4, pos, $5, $6, $7, $8 FROM next_pos
        RETURNING ${CUSTOM_FIELD_COLUMNS}
      `,
      [
        parsedEventId,
        normalizedLabel,
        normalizedType,
        normalizedType === "paragraph" || normalizedType === "linebreak" ? false : required === true,
        choiceOptions,
        maxChoices,
        minChoices ?? 0,
        CONFIRMATION_CHOICE_TYPES.has(normalizedType) && includeInConfirmation === true
      ]
    );
    res.status(201).json({ ok: true, field: formatCustomField(result.rows[0]) });
  } catch (error) {
    console.error("Failed to create custom field", error);
    res.status(500).json({ ok: false, error: "Failed to create field" });
  }
});

app.patch("/admin/custom-fields/reorder", requireAdmin, async (req, res) => {
  const { eventId, orderedIds } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  const ids = Array.isArray(orderedIds)
    ? orderedIds.map((id) => Number(id)).filter(Number.isFinite)
    : [];
  const uniqueIds = Array.from(new Set(ids));
  if (uniqueIds.length === 0) {
    return res.status(400).json({ ok: false, error: "Missing ids" });
  }

  try {
    const owned = await pool.query(
      "SELECT id FROM event_custom_fields WHERE event_id = $1 AND id = ANY($2::int[])",
      [parsedEventId, uniqueIds]
    );
    if (owned.rowCount !== uniqueIds.length) {
      return res.status(400).json({ ok: false, error: "Invalid ids for event" });
    }

    await pool.query(
      `
        WITH ordered AS (
          SELECT unnest($2::int[]) AS id,
                 generate_subscripts($2::int[], 1) AS pos
        )
        UPDATE event_custom_fields f
        SET position = ordered.pos
        FROM ordered
        WHERE f.event_id = $1 AND f.id = ordered.id
      `,
      [parsedEventId, uniqueIds]
    );

    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to reorder fields" });
  }
});

app.patch("/admin/form-fields/order", requireAdmin, async (req, res) => {
  const { eventId, order } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  const requested = Array.isArray(order) ? order : [];

  try {
    const idsResult = await pool.query(
      "SELECT id FROM event_custom_fields WHERE event_id = $1 ORDER BY position ASC, id ASC",
      [parsedEventId]
    );
    const customIds = (idsResult.rows || [])
      .map((r) => Number(r.id))
      .filter(Number.isFinite);
    const normalizedOrder = parseFormFieldOrder(requested, customIds);

    // Save order for full form rendering
    await pool.query(
      `
        INSERT INTO event_sections (event_id, form_field_order)
        VALUES ($1, $2)
        ON CONFLICT (event_id) DO UPDATE SET form_field_order = EXCLUDED.form_field_order
      `,
      [parsedEventId, JSON.stringify(normalizedOrder)]
    );

    // Also update custom field positions to match their relative order
    const orderedCustomIds = normalizedOrder
      .map((k) => parseCustomOrderToken(k)?.id)
      .filter(Number.isFinite);
    if (orderedCustomIds.length > 0) {
      await pool.query(
        `
          WITH ordered AS (
            SELECT unnest($2::int[]) AS id,
                   generate_subscripts($2::int[], 1) AS pos
          )
          UPDATE event_custom_fields f
          SET position = ordered.pos
          FROM ordered
          WHERE f.event_id = $1 AND f.id = ordered.id
        `,
        [parsedEventId, orderedCustomIds]
      );
    }

    res.json({ ok: true, formFieldOrder: normalizedOrder });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update form field order" });
  }
});

app.patch("/admin/custom-fields/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { visible, label, required, options, maxChoices, minChoices, includeInConfirmation } = req.body || {};
  const eventId = await ensureEventOwnership(req.body?.eventId ?? req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  const fieldId = Number(id);
  if (!Number.isFinite(fieldId)) {
    res.status(400).json({ ok: false, error: "Invalid field" });
    return;
  }
  try {
    const existing = await pool.query(
      `SELECT ${CUSTOM_FIELD_COLUMNS} FROM event_custom_fields WHERE id = $1 AND event_id = $2`,
      [fieldId, eventId]
    );
    if (existing.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Field not found" });
      return;
    }
    const current = existing.rows[0];
    const isLinebreak = current.field_type === "linebreak";
    const nextLabel = isLinebreak || label === undefined ? null : String(label).trim();
    if (!isLinebreak && label !== undefined && !nextLabel) {
      res.status(400).json({ ok: false, error: "Ange ett namn för fältet." });
      return;
    }
    const cannotRequire = current.field_type === "paragraph" || current.field_type === "linebreak";
    const nextRequired =
      required === undefined ? null : cannotRequire ? false : required === true;
    let nextOptions = null;
    let nextMax = null;
    let nextMin = null;
    if (
      current.field_type === "checkbox_multi" &&
      (options !== undefined || maxChoices !== undefined || minChoices !== undefined)
    ) {
      const config = readChoiceFieldConfig(
        {
          options: options === undefined ? parseChoiceOptions(current.choice_options) : options,
          maxChoices: maxChoices === undefined ? current.max_choices : maxChoices,
          minChoices: minChoices === undefined ? current.min_choices ?? 0 : minChoices
        },
        { required: true }
      );
      if (!config.ok) {
        res.status(400).json({ ok: false, error: config.error });
        return;
      }
      nextOptions = JSON.stringify(config.options);
      nextMax = config.maxChoices;
      nextMin = config.minChoices;
    }
    if ((current.field_type === "select" || current.field_type === "radio") && options !== undefined) {
      const config = readChoiceFieldConfig(
        { options },
        { required: true, limits: false, optionLimit: current.field_type === "select" ? 50 : 20 }
      );
      if (!config.ok) {
        res.status(400).json({ ok: false, error: config.error });
        return;
      }
      nextOptions = JSON.stringify(config.options);
    }
    const nextIncludeInConfirmation =
      includeInConfirmation === undefined
        ? null
        : CONFIRMATION_CHOICE_TYPES.has(current.field_type) && includeInConfirmation === true;
    if (
      nextLabel === null &&
      visible === undefined &&
      required === undefined &&
      nextOptions === null &&
      nextIncludeInConfirmation === null
    ) {
      res.status(400).json({ ok: false, error: "Nothing to update" });
      return;
    }
    const result = await pool.query(
      `
        UPDATE event_custom_fields
        SET label = COALESCE($3, label),
            is_visible = COALESCE($4, is_visible),
            is_required = COALESCE($5, is_required),
            choice_options = COALESCE($6, choice_options),
            max_choices = COALESCE($7, max_choices),
            min_choices = COALESCE($8, min_choices),
            include_in_confirmation = COALESCE($9, include_in_confirmation)
        WHERE id = $1 AND event_id = $2
        RETURNING ${CUSTOM_FIELD_COLUMNS}
      `,
      [
        fieldId,
        eventId,
        nextLabel,
        visible === undefined ? null : visible === true,
        nextRequired,
        nextOptions,
        nextMax,
        nextMin,
        nextIncludeInConfirmation
      ]
    );
    res.json({ ok: true, field: formatCustomField(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update field" });
  }
});

app.delete("/admin/custom-fields/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const result = await pool.query(
      "DELETE FROM event_custom_fields WHERE id = $1 AND event_id = $2",
      [id, eventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Field not found" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete field" });
  }
});

const parseDate = (v) => {
  if (!v || typeof v !== "string") return null;
  const trimmed = v.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  if (Number.isNaN(date.getTime()) || date.getFullYear() !== y || date.getMonth() + 1 !== m || date.getDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
};

app.post("/admin/events", requireAdmin, async (req, res) => {
  const { name, slug, sourceEventId, startDate, endDate, vatRatePercent: vatRatePercentBody } = req.body || {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ ok: false, error: "Missing name" });
    return;
  }
  const baseSlug = slugify(slug || name);
  if (!baseSlug) {
    res.status(400).json({ ok: false, error: "Invalid slug" });
    return;
  }
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (!start) {
    res.status(400).json({ ok: false, error: "Ange datum för eventet." });
    return;
  }
  const eventStartDate = start;
  const eventEndDate = end || start;
  if (eventEndDate < eventStartDate) {
    res.status(400).json({ ok: false, error: "Slutdatum får inte vara före startdatum." });
    return;
  }

  const planRow = await pool.query(
    "SELECT subscription_plan, COALESCE(vat_exempt, false) AS vat_exempt FROM admin_user_profiles WHERE user_id = $1",
    [req.userId]
  );
  const plan = normalizeSubscriptionPlan(planRow.rows[0]?.subscription_plan);
  const profileVatExempt = planRow.rows[0]?.vat_exempt === true;
  const vatRatePercent = profileVatExempt ? 25 : normalizeEventVatRatePercent(vatRatePercentBody);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    let finalSlug = "";
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const suffix = generateEventSuffix();
      const candidate = `${baseSlug}-${suffix}`;
      const candidateCheck = await client.query("SELECT 1 FROM events WHERE slug = $1", [
        candidate
      ]);
      if (candidateCheck.rowCount === 0) {
        finalSlug = candidate;
        break;
      }
    }
    if (!finalSlug) {
      finalSlug = `${baseSlug}-${generateEventSuffix()}`;
    }

    const eventResult = await client.query(
      "INSERT INTO events (slug, name, user_id, theme, event_start_date, event_end_date, vat_rate_percent) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, slug, name, theme, event_start_date, event_end_date, registration_deadline, max_participants, confirmation_note, vat_rate_percent, created_at",
      [finalSlug, String(name).trim(), req.userId, "zinc", eventStartDate, eventEndDate, vatRatePercent]
    );
    const newEvent = eventResult.rows[0];

    await client.query(
      `
        INSERT INTO event_sections
          (event_id, show_program, show_place, show_text, show_speakers, show_partners,
           show_name, show_email, show_phone, show_organization, show_translate, show_discount_code, show_faq)
        VALUES
          ($1, FALSE, FALSE, TRUE, FALSE, FALSE, TRUE, TRUE, TRUE, FALSE, FALSE, TRUE, FALSE)
        ON CONFLICT (event_id) DO NOTHING
      `,
      [newEvent.id]
    );

    await client.query("COMMIT");
    res.status(201).json({ ok: true, event: formatEventDates(newEvent) });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: "Failed to create event" });
  } finally {
    client.release();
  }
});

app.delete("/admin/events/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(id, req.userId, res);
  if (!eventId) {
    return;
  }
  const ownerRow = await pool.query("SELECT user_id FROM events WHERE id = $1", [eventId]);
  if (Number(ownerRow.rows[0]?.user_id) !== Number(req.userId)) {
    res.status(403).json({
      ok: false,
      error: "Endast organisationen som äger eventet kan ta bort det."
    });
    return;
  }
  const paidCount = await pool.query(
    "SELECT COUNT(*)::int AS count FROM bookings WHERE event_id = $1 AND payment_status = $2",
    [eventId, "paid"]
  );
  if ((paidCount.rows[0]?.count || 0) > 0) {
    res.status(400).json({
      ok: false,
      error: "Eventet kan inte tas bort eftersom det finns betalda anmälningar. Endast event utan betalda bokningar kan raderas."
    });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `
        DELETE FROM payment_orders
        WHERE booking_id IN (SELECT id FROM bookings WHERE event_id = $1)
      `,
      [eventId]
    );
    await client.query("DELETE FROM bookings WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM program_items WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM prices WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM speakers WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM partner_link_clicks WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM social_link_clicks WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM event_checkin_access WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM partners WHERE event_id = $1", [eventId]);
    const galleryFiles = await client.query(
      "SELECT image_url FROM event_gallery_images WHERE event_id = $1",
      [eventId]
    );
    for (const row of galleryFiles.rows) {
      if (row.image_url) {
        const filePath = path.join(UPLOAD_DIR, path.basename(row.image_url));
        fs.unlink(filePath, () => {});
      }
    }
    await client.query("DELETE FROM event_gallery_images WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM discount_codes WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM place_settings WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM hero_section WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM event_page_view_hits WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM event_page_views WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM event_section_view_days WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM event_shares WHERE event_id = $1", [eventId]);
    await client.query("DELETE FROM event_activity_log WHERE event_id = $1", [eventId]);
    const result = await client.query(
      "DELETE FROM events WHERE id = $1 AND user_id = $2",
      [eventId, req.userId]
    );
    if (result.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: "Failed to delete event" });
  } finally {
    client.release();
  }
});

app.put("/admin/events/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const {
    theme,
    startDate,
    endDate,
    registrationDeadline,
    confirmationNote,
    vatRatePercent: vatRatePercentBody
  } = req.body || {};
  const eventId = await ensureEventOwnership(id, req.userId, res);
  if (!eventId) {
    return;
  }
  const normalizedTheme =
    theme === undefined ? null : (String(theme || "default").trim() || "default");
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  let eventStartDate = null;
  let eventEndDate = null;
  if (start) {
    eventStartDate = start;
    eventEndDate = end || start;
    if (eventEndDate < eventStartDate) {
      res.status(400).json({ ok: false, error: "Slutdatum får inte vara före startdatum." });
      return;
    }
  }
  const deadlineValue = registrationDeadline === "" || registrationDeadline == null ? null : parseDate(registrationDeadline);
  if (registrationDeadline !== undefined && deadlineValue != null) {
    let maxDeadlineDate = eventEndDate;
    if (maxDeadlineDate == null) {
      const current = await pool.query(
        "SELECT event_start_date, event_end_date FROM events WHERE id = $1",
        [eventId]
      );
      const row = current.rows[0];
      const endStr = toDateOnlyString(row?.event_end_date ?? row?.event_start_date);
      if (!endStr) {
        res.status(400).json({ ok: false, error: "Ange eventdatum först innan du sätter senaste anmälningsdag." });
        return;
      }
      maxDeadlineDate = endStr;
    }
    if (deadlineValue > maxDeadlineDate) {
      res.status(400).json({ ok: false, error: "Senaste anmälningsdag får inte vara senare än eventdatumet." });
      return;
    }
  }
  const confirmationNoteValue =
    confirmationNote === undefined ? null : sanitizeConfirmationNoteHtml(confirmationNote);
  let vatRatePercentValue = null;
  if (vatRatePercentBody !== undefined) {
    const ownerForVat = await pool.query("SELECT user_id FROM events WHERE id = $1", [eventId]);
    const profileVat = await pool.query(
      "SELECT COALESCE(vat_exempt, false) AS vat_exempt FROM admin_user_profiles WHERE user_id = $1",
      [ownerForVat.rows[0]?.user_id || req.userId]
    );
    if (profileVat.rows[0]?.vat_exempt !== true) {
      vatRatePercentValue = normalizeEventVatRatePercent(vatRatePercentBody);
    }
  }
  try {
    let result;
    if (eventStartDate != null) {
      result = await pool.query(
        `
          UPDATE events
          SET theme = COALESCE($1, theme),
              event_start_date = $2,
              event_end_date = $3,
              confirmation_note = COALESCE($4, confirmation_note),
              vat_rate_percent = COALESCE($5, vat_rate_percent)
          WHERE id = $6
          RETURNING id, slug, name, theme, event_start_date, event_end_date, registration_deadline, max_participants, confirmation_note, vat_rate_percent, created_at
        `,
        [
          normalizedTheme,
          eventStartDate,
          eventEndDate,
          confirmationNoteValue,
          vatRatePercentValue,
          eventId
        ]
      );
    } else if (registrationDeadline !== undefined) {
      result = await pool.query(
        `
          UPDATE events
          SET theme = COALESCE($1, theme),
              registration_deadline = $2,
              confirmation_note = COALESCE($3, confirmation_note),
              vat_rate_percent = COALESCE($4, vat_rate_percent)
          WHERE id = $5
          RETURNING id, slug, name, theme, event_start_date, event_end_date, registration_deadline, max_participants, confirmation_note, vat_rate_percent, created_at
        `,
        [
          normalizedTheme,
          deadlineValue,
          confirmationNoteValue,
          vatRatePercentValue,
          eventId
        ]
      );
    } else {
      result = await pool.query(
        `
          UPDATE events
          SET theme = COALESCE($1, theme),
              confirmation_note = COALESCE($2, confirmation_note),
              vat_rate_percent = COALESCE($3, vat_rate_percent)
          WHERE id = $4
          RETURNING id, slug, name, theme, event_start_date, event_end_date, registration_deadline, max_participants, confirmation_note, vat_rate_percent, created_at
        `,
        [normalizedTheme, confirmationNoteValue, vatRatePercentValue, eventId]
      );
    }
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Event not found" });
      return;
    }
    res.json({ ok: true, event: formatEventDates(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update event" });
  }
});

const deliverAdminTestEmail = async (to, message) => {
  const banner = applyTestEmailBanner(message);
  const sent = await resend.emails.send({
    from: RESEND_FROM,
    to,
    subject: banner.subject,
    text: banner.text,
    html: banner.html,
    ...(Array.isArray(message.attachments) && message.attachments.length
      ? { attachments: message.attachments }
      : {})
  });
  if (sent?.error) {
    console.error("Test email failed", sent.error?.name || "");
    return { ok: false, error: "Kunde inte skicka testmail." };
  }
  return { ok: true };
};

const exampleReceiptPayload = (email, paid) => ({
  exampleOnly: true,
  name: "Anna Exempel",
  email,
  eventName: "Exempelkonferensen",
  sellerName: "Exempel Församling",
  sellerOrgNumber: "802000-0000",
  sellerAddress: "Exempelgatan 1, 111 22 Stockholm",
  eventConfirmationNote: "Välkommen! Ta med den här bekräftelsen till entrén.",
  confirmationChoices: ["Lunch: Vegetarisk", "Boende: Nej"],
  orderNumber: paid ? "TEST202606120001" : "TEST202606120002",
  createdAt: new Date("2026-06-01T10:15:00+02:00"),
  exampleCalendar: {
    eventName: "Exempelkonferensen",
    startDate: "2026-06-12",
    endDate: "2026-06-14",
    location: "Exempelgatan 1, Stockholm",
    placeDescription: "Stora salen"
  },
  ...(paid
    ? {
        priceName: "Heldag",
        priceAmount: 399,
        discountedAmount: 299,
        discountPercent: 25,
        serviceFee: 15
      }
    : {})
});

const exampleSubscriptionProfile = (email) => ({
  email,
  first_name: "Anna",
  last_name: "Exempel",
  organization: "Exempel Församling",
  org_number: "802000-0000"
});

const buildPayoutStatusExample = ({ finalPayout }) => {
  const amount = finalPayout ? 8400 : 12500;
  const priorPartial = 4100;
  const lines = [
    "Hej Anna Exempel,",
    "",
    finalPayout
      ? "Din slututbetalning har nu markerats som utbetald av administratör. Eventet är därmed fullt utbetalt."
      : "Din begäran om utbetalning har nu markerats som utbetald av administratör.",
    finalPayout ? `Tidigare delutbetalning: ${priorPartial.toFixed(2)} SEK` : null,
    `${finalPayout ? "Slututbetalning" : "Belopp"}: ${amount.toFixed(2)} SEK`,
    finalPayout ? `Totalt utbetalt: ${(priorPartial + amount).toFixed(2)} SEK` : null,
    "Gäller följande event: Exempelkonferensen",
    "",
    "Utbetalning är på väg och kvitton finns att ladda ner under menyn Utbetalningar i Kyrkevent.",
    "",
    "Vänliga hälsningar,",
    "Kyrkevent.se"
  ].filter(Boolean);
  const body = lines.join("\n");
  return {
    subject: "Bekräftelse – utbetalning på väg",
    text: body,
    html: body.replace(/\n/g, "<br>")
  };
};

app.post("/admin/email-test", adminEmailLimiter, requireAdmin, async (req, res) => {
  if (!resend || !RESEND_FROM) {
    res.status(500).json({ ok: false, error: "E-post är inte konfigurerat." });
    return;
  }
  const email = String(req.body?.email || "").trim();
  const type = String(req.body?.type || "booking_receipt").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    res.status(400).json({ ok: false, error: "Ange en giltig e-postadress." });
    return;
  }
  const origin = String(primaryFrontendUrl || "https://www.kyrkevent.se").replace(/\/+$/, "");
  try {
    let result = { ok: false, error: "Okänd mailtyp." };
    if (type === "booking_receipt") {
      result = await sendReceiptEmail(exampleReceiptPayload(email, true));
    } else if (type === "booking_free") {
      result = await sendReceiptEmail(exampleReceiptPayload(email, false));
    } else if (type === "subscription_bas") {
      result = await sendSubscriptionPurchaseReceiptEmail({
        profile: exampleSubscriptionProfile(email),
        purchaseType: "bas",
        quantity: 2,
        orderNumber: "TEST-BAS-202606120001",
        createdDate: new Date("2026-06-01T10:15:00+02:00"),
        exampleOnly: true
      });
    } else if (type === "subscription_premium") {
      result = await sendSubscriptionPurchaseReceiptEmail({
        profile: exampleSubscriptionProfile(email),
        purchaseType: "premium",
        amountSek: getPremiumPriceYear(),
        orderNumber: "TEST-PREMIUM-202606120001",
        createdDate: new Date("2026-06-01T10:15:00+02:00"),
        exampleOnly: true
      });
    } else if (type === "verify_account") {
      const verifyUrl = `${origin}/verify-email?token=test-exempel-ingen-giltig-lank`;
      result = await deliverAdminTestEmail(email, {
        subject: "Aktivera ditt konto – Kyrkevent",
        text: `Hej!\n\nDu har skapat ett konto. Öppna länken för att aktivera kontot:\n${verifyUrl}\n\nLänken gäller i 24 timmar.`,
        html: `
          <p>Hej!</p>
          <p>Du har skapat ett konto. Klicka på knappen nedan för att aktivera kontot och logga in.</p>
          <p><a href="${verifyUrl}" style="display:inline-block;padding:12px 24px;background:#c95a1a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Aktivera konto</a></p>
          <p>Om knappen inte fungerar, kopiera denna länk till webbläsaren:</p>
          <p><a href="${verifyUrl}">${verifyUrl}</a></p>
          <p>Länken gäller i 24 timmar.</p>
        `
      });
    } else if (type === "password_reset") {
      const resetUrl = `${origin}/reset-password?token=test-exempel-ingen-giltig-lank`;
      result = await deliverAdminTestEmail(email, {
        subject: "Återställ lösenord – Kyrkevent",
        text: `Hej!\n\nDu har begärt att återställa lösenordet för användaren anna.exempel.\n${resetUrl}\n\nLänken är giltig i 1 timme.`,
        html: `
          <p>Hej!</p>
          <p>Du (eller någon annan) har begärt att återställa lösenordet för användaren <strong>anna.exempel</strong>.</p>
          <p>Klicka på knappen nedan för att välja ett nytt lösenord.</p>
          <p><a href="${resetUrl}" style="display:inline-block;padding:12px 24px;background:#c95a1a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Återställ lösenord</a></p>
          <p>Om knappen inte fungerar, kopiera denna länk till webbläsaren:</p>
          <p><a href="${resetUrl}">${resetUrl}</a></p>
          <p>Länken är giltig i 1 timme.</p>
        `
      });
    } else if (type === "login_code") {
      result = await deliverAdminTestEmail(email, {
        subject: "Inloggningskod – Kyrkevent",
        text: "Hej!\n\nNågon försöker logga in på kontot anna.exempel från en ny enhet.\n\nDin kod är: 482916\n\nKoden gäller i 10 minuter. Om det inte var du kan du ignorera mailet.",
        html: `
          <p>Hej!</p>
          <p>Någon försöker logga in på kontot <strong>anna.exempel</strong> från en ny enhet.</p>
          <p>Din kod är:</p>
          <p style="font-size:28px;letter-spacing:0.18em;font-weight:700;">482916</p>
          <p>Koden gäller i 10 minuter. Om det inte var du kan du ignorera mailet.</p>
        `
      });
    } else if (type === "demo_request") {
      const text = [
        "Någon vill ha en live-demo om hur systemet fungerar för att komma igång.",
        "",
        "Namn: Anna Exempel",
        "E-post: anna.exempel@example.com",
        "Telefon: 070-000 00 00",
        "Organisation eller annan information: Exempel Församling"
      ].join("\n");
      result = await deliverAdminTestEmail(email, {
        subject: "Önskemål om live-demo – Kyrkevent",
        text,
        html: `
          <p>Någon vill ha en live-demo om hur systemet fungerar för att komma igång.</p>
          <p><strong>Namn:</strong> Anna Exempel<br/>
          <strong>E-post:</strong> anna.exempel@example.com<br/>
          <strong>Telefon:</strong> 070-000 00 00<br/>
          <strong>Organisation eller annan information:</strong> Exempel Församling</p>
        `
      });
    } else if (type === "payout_request") {
      const text = [
        "En användare har begärt utbetalning av intäkter. Efter att vi har godkänt utbetalningen så genomförs överföringen. Det tar normalt upp till 10 dagar.",
        "",
        "Profil:",
        "  Namn: Anna Exempel",
        "  Organisation: Exempel Församling",
        "  Org.nr: 802000-0000",
        "  E-post: anna.exempel@example.com",
        "  Telefon: 070-000 00 00",
        "  BG-nummer: 000-0000",
        "  Adress: Exempelgatan 1, 111 22 Stockholm",
        "",
        "Intäkter per event:",
        "  Exempelkonferensen: 12500.00 SEK (40 betalda anmälningar)",
        "",
        "Summa intäkter: 12500.00 SEK",
        "  Utbetalningsavgift exkl. moms: 80.00 SEK",
        "  Moms på utbetalningsavgift (25%): 20.00 SEK",
        "  Utbetalningsavgift inkl. moms: 100.00 SEK",
        "Utbetalning (netto): 12400.00 SEK"
      ].join("\n");
      result = await deliverAdminTestEmail(email, {
        subject: "Begäran om utbetalning – Kyrkevent.se",
        text,
        html: text.replace(/\n/g, "<br>")
      });
    } else if (type === "payout_paid") {
      result = await deliverAdminTestEmail(email, buildPayoutStatusExample({ finalPayout: false }));
    } else if (type === "payout_final") {
      result = await deliverAdminTestEmail(email, buildPayoutStatusExample({ finalPayout: true }));
    } else if (type === "payout_partial") {
      const lines = [
        "Hej Anna Exempel,",
        "",
        'En delutbetalning på 3500.00 SEK har registrerats för eventet "Exempelkonferensen".',
        "Bruttobelopp: 3600.00 SEK",
        "Avgift: 100.00 SEK",
        "Kvar att utbetala: 8900.00 SEK",
        "",
        "Logga in på Kyrkevent och gå till Utbetalning för att ladda ner delutbetalningskvitto.",
        "",
        "Med vänlig hälsning,",
        "Lonetec AB / Kyrkevent"
      ];
      result = await deliverAdminTestEmail(email, {
        subject: "Delutbetalning registrerad – Exempelkonferensen",
        text: lines.join("\n"),
        html: lines.join("<br>")
      });
    } else if (type === "unread_message") {
      const logoContent = readMessageEmailLogo();
      const message = buildUnreadMessageEmail(
        `${origin}/admin?view=login`,
        logoContent ? `cid:${MESSAGE_EMAIL_LOGO_CID}` : MESSAGE_EMAIL_LOGO_URL
      );
      result = await deliverAdminTestEmail(email, {
        ...message,
        attachments: logoContent
          ? [
              {
                filename: "kyrkevent2.png",
                content: logoContent,
                contentType: "image/png",
                contentId: MESSAGE_EMAIL_LOGO_CID
              }
            ]
          : undefined
      });
    } else if (type === "check_in") {
      const link = `${origin}/check-in/exempel-ingen-giltig-lank`;
      const text = [
        "Hej!",
        "",
        "Du kan checka in deltagare på Exempelkonferensen.",
        "",
        `Länk: ${link}`,
        "Pinkod: 000000",
        "",
        "Öppna länken och fyll i pinkoden. Därefter kan du skanna QR-koder i dörren.",
        "Länken ger bara incheckning för det här eventet.",
        "Länken fungerar från två dagar före eventet och till och med eventets sista dag. Dagen efter fungerar den inte.",
        "",
        "Vänliga hälsningar,",
        "Kyrkevent.se"
      ].join("\n");
      result = await deliverAdminTestEmail(email, {
        subject: "Incheckning – Exempelkonferensen",
        text,
        html: `
          <p>Hej!</p>
          <p>Du kan checka in deltagare på <strong>Exempelkonferensen</strong>.</p>
          <p><strong>Länk:</strong> <a href="${escapeHtml(link)}">${escapeHtml(link)}</a><br/>
          <strong>Pinkod:</strong> <span style="font-size:24px;letter-spacing:0.18em;font-weight:700;">000000</span></p>
          <p>Öppna länken och fyll i pinkoden. Därefter kan du skanna QR-koder i dörren.</p>
          <p>Länken ger bara incheckning för det här eventet.</p>
          <p>Länken fungerar från två dagar före eventet och till och med eventets sista dag. Dagen efter fungerar den inte.</p>
          <p>Vänliga hälsningar,<br/>Kyrkevent.se</p>
        `
      });
    } else {
      res.status(400).json({ ok: false, error: "Okänd mailtyp." });
      return;
    }
    if (!result?.ok) {
      res.status(500).json({ ok: false, error: result?.error || "Kunde inte skicka testmail." });
      return;
    }
    res.json({ ok: true, type });
  } catch (error) {
    console.error("POST /admin/email-test error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka testmail." });
  }
});

app.post("/admin/program", requireAdmin, async (req, res) => {
  const { time, description, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  try {
    const result = await pool.query(
      `
        WITH next_pos AS (
          SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM program_items WHERE event_id = $3
        )
        INSERT INTO program_items (event_id, time_text, description, position)
        SELECT $3, $1, $2, pos FROM next_pos
        RETURNING id, time_text, description, created_at
      `,
      [sanitizeProgramHtml(time), sanitizeProgramHtml(description), parsedEventId]
    );
    res.status(201).json({ ok: true, item: sanitizeProgramItem(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to save program item" });
  }
});

app.get("/admin/prices", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const prices = await loadPricesWithAvailability(eventId);
    res.json({ ok: true, prices });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load prices" });
  }
});

const requireSubscriptionForPrices = async (req, res, eventId) => {
  let userId = req.userId;
  if (eventId && (await userIsSuperAdmin(req.userId))) {
    const owner = await pool.query("SELECT user_id FROM events WHERE id = $1", [eventId]);
    if (owner.rows[0]?.user_id) userId = owner.rows[0].user_id;
  }
  const profileRow = await pool.query(
    "SELECT subscription_plan FROM admin_user_profiles WHERE user_id = $1",
    [userId]
  );
  const plan = normalizeSubscriptionPlan(profileRow.rows[0]?.subscription_plan);
  if (plan !== "bas" && plan !== "premium") {
    res.status(403).json({
      ok: false,
      error: "Priser är endast tillgängligt för abonnemang Bas eller Premium."
    });
    return false;
  }
  return true;
};

app.post("/admin/prices", requireAdmin, async (req, res) => {
  const { name, amount, description, maxQuantity, isActive, salesEndDate, showSalesEndOnCard, salesStartDate, priceSteps, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!(await requireSubscriptionForPrices(req, res, parsedEventId))) {
    return;
  }
  if (!name || amount === undefined || amount === null || amount === "") {
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  const parsedAmount = Number(amount);
  if (!Number.isFinite(parsedAmount)) {
    res.status(400).json({ ok: false, error: "Invalid amount" });
    return;
  }
  const capError = await ticketPriceCapViolation(parsedAmount);
  if (capError) {
    res.status(400).json(capError);
    return;
  }
  const parsedMaxQuantity = parseMaxQuantity(maxQuantity);
  if (!parsedMaxQuantity.ok) {
    res.status(400).json({ ok: false, error: parsedMaxQuantity.error });
    return;
  }
  const parsedIsActive = parseIsActive(isActive);
  const parsedSalesEndDate = parseSalesEndDate(salesEndDate);
  if (!parsedSalesEndDate.ok) {
    res.status(400).json({ ok: false, error: parsedSalesEndDate.error });
    return;
  }
  const parsedSalesStartDate = parseSalesStartDate(salesStartDate);
  if (!parsedSalesStartDate.ok) {
    res.status(400).json({ ok: false, error: parsedSalesStartDate.error });
    return;
  }
  if (
    parsedSalesStartDate.value &&
    parsedSalesEndDate.value &&
    parsedSalesStartDate.value > parsedSalesEndDate.value
  ) {
    res.status(400).json({ ok: false, error: "Aktiveringsdag kan inte ligga efter sista köpdag." });
    return;
  }
  const parsedPriceSteps = parsePriceSteps(
    priceSteps,
    parsedAmount,
    parsedSalesStartDate.value,
    parsedSalesEndDate.value
  );
  if (!parsedPriceSteps.ok) {
    res.status(400).json({ ok: false, error: parsedPriceSteps.error });
    return;
  }
  const stepCapError = await priceStepCapViolation(parsedPriceSteps.value);
  if (stepCapError) {
    res.status(400).json(stepCapError);
    return;
  }
  try {
    const result = await pool.query(
      `
        WITH next_pos AS (
          SELECT COALESCE(MAX(position), 0) + 1 AS pos FROM prices WHERE event_id = $10
        )
        INSERT INTO prices (event_id, name, amount, description, position, max_quantity, is_active, sales_end_date, show_sales_end_on_card, sales_start_date, price_steps)
        SELECT $10, $1, $2, $3, pos, $4, $5, $6, $7, $8, $9::jsonb FROM next_pos
        RETURNING id, name, amount, description, position, max_quantity, is_active, sales_start_date::text AS sales_start_date, sales_end_date::text AS sales_end_date, show_sales_end_on_card, price_steps
      `,
      [
        String(name).trim(),
        Math.round(parsedAmount),
        String(description || "").trim(),
        parsedMaxQuantity.value,
        parsedIsActive,
        parsedSalesEndDate.value,
        showSalesEndOnCard === true,
        parsedSalesStartDate.value,
        JSON.stringify(parsedPriceSteps.value),
        parsedEventId
      ]
    );
    res.status(201).json({ ok: true, price: result.rows[0] });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to save price" });
  }
});

app.put("/admin/prices/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { name, amount, description, maxQuantity, isActive, salesEndDate, showSalesEndOnCard, salesStartDate, priceSteps, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!(await requireSubscriptionForPrices(req, res, parsedEventId))) {
    return;
  }
  if (!name || amount === undefined || amount === null || amount === "") {
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  const parsedAmount = Number(amount);
  if (!Number.isFinite(parsedAmount)) {
    res.status(400).json({ ok: false, error: "Invalid amount" });
    return;
  }
  const capError = await ticketPriceCapViolation(parsedAmount, {
    eventId: parsedEventId,
    priceId: id
  });
  if (capError) {
    res.status(400).json(capError);
    return;
  }
  const parsedMaxQuantity = parseMaxQuantity(maxQuantity);
  if (!parsedMaxQuantity.ok) {
    res.status(400).json({ ok: false, error: parsedMaxQuantity.error });
    return;
  }
  const parsedIsActive = parseIsActive(isActive);
  const parsedSalesEndDate = parseSalesEndDate(salesEndDate);
  if (!parsedSalesEndDate.ok) {
    res.status(400).json({ ok: false, error: parsedSalesEndDate.error });
    return;
  }
  const existingStart = await pool.query(
    "SELECT sales_start_date::text AS sales_start_date FROM prices WHERE id = $1 AND event_id = $2",
    [id, parsedEventId]
  );
  const parsedSalesStartDate = parseSalesStartDate(
    salesStartDate,
    existingStart.rows[0]?.sales_start_date
  );
  if (!parsedSalesStartDate.ok) {
    res.status(400).json({ ok: false, error: parsedSalesStartDate.error });
    return;
  }
  if (
    parsedSalesStartDate.value &&
    parsedSalesEndDate.value &&
    parsedSalesStartDate.value > parsedSalesEndDate.value
  ) {
    res.status(400).json({ ok: false, error: "Aktiveringsdag kan inte ligga efter sista köpdag." });
    return;
  }
  const parsedPriceSteps = parsePriceSteps(
    priceSteps,
    parsedAmount,
    parsedSalesStartDate.value,
    parsedSalesEndDate.value
  );
  if (!parsedPriceSteps.ok) {
    res.status(400).json({ ok: false, error: parsedPriceSteps.error });
    return;
  }
  const stepCapError = await priceStepCapViolation(parsedPriceSteps.value, {
    eventId: parsedEventId,
    priceId: id
  });
  if (stepCapError) {
    res.status(400).json(stepCapError);
    return;
  }
  try {
    const result = await pool.query(
      "UPDATE prices SET name = $1, amount = $2, description = $3, max_quantity = $4, is_active = $5, sales_end_date = $6, show_sales_end_on_card = $7, sales_start_date = $8, price_steps = $9::jsonb WHERE id = $10 AND event_id = $11 RETURNING id, name, amount, description, position, max_quantity, is_active, sales_start_date::text AS sales_start_date, sales_end_date::text AS sales_end_date, show_sales_end_on_card, price_steps",
      [
        String(name).trim(),
        Math.round(parsedAmount),
        String(description || "").trim(),
        parsedMaxQuantity.value,
        parsedIsActive,
        parsedSalesEndDate.value,
        showSalesEndOnCard === true,
        parsedSalesStartDate.value,
        JSON.stringify(parsedPriceSteps.value),
        id,
        parsedEventId
      ]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Price not found" });
      return;
    }
    res.json({ ok: true, price: result.rows[0] });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update price" });
  }
});

app.delete("/admin/prices/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  if (!(await requireSubscriptionForPrices(req, res, eventId))) {
    return;
  }
  try {
    const result = await pool.query("DELETE FROM prices WHERE id = $1 AND event_id = $2", [
      id,
      eventId
    ]);
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Price not found" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete price" });
  }
});

app.get("/admin/discounts", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const result = await pool.query(
      "SELECT id, code, percent, max_uses, used_count, expires_at, created_at FROM discount_codes WHERE event_id = $1 ORDER BY created_at DESC",
      [eventId]
    );
    res.json({ ok: true, discounts: result.rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load discounts" });
  }
});

app.post("/admin/discounts", requireAdmin, async (req, res) => {
  const { code, percent, maxUses, expiresAt, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!code || percent === undefined || percent === null || percent === "") {
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  const parsedPercent = Number(percent);
  if (!Number.isFinite(parsedPercent) || parsedPercent <= 0 || parsedPercent > 100) {
    res.status(400).json({ ok: false, error: "Invalid percent" });
    return;
  }
  const trimmedCode = String(code).trim().toUpperCase();
  const parsedMaxUses =
    maxUses === undefined || maxUses === null || maxUses === ""
      ? null
      : Number(maxUses);
  if (parsedMaxUses !== null && (!Number.isFinite(parsedMaxUses) || parsedMaxUses < 1)) {
    res.status(400).json({ ok: false, error: "Invalid max uses" });
    return;
  }
  const expiresValue = expiresAt ? String(expiresAt).trim() : "";
  try {
    const result = await pool.query(
      `
        INSERT INTO discount_codes (event_id, code, percent, max_uses, expires_at)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id, code, percent, max_uses, used_count, expires_at, created_at
      `,
      [
        parsedEventId,
        trimmedCode,
        Math.round(parsedPercent),
        parsedMaxUses,
        expiresValue || null
      ]
    );
    res.status(201).json({ ok: true, discount: result.rows[0] });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to save discount" });
  }
});

app.put("/admin/discounts/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { code, percent, maxUses, expiresAt, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!code || percent === undefined || percent === null || percent === "") {
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  const parsedPercent = Number(percent);
  if (!Number.isFinite(parsedPercent) || parsedPercent <= 0 || parsedPercent > 100) {
    res.status(400).json({ ok: false, error: "Invalid percent" });
    return;
  }
  const trimmedCode = String(code).trim().toUpperCase();
  const parsedMaxUses =
    maxUses === undefined || maxUses === null || maxUses === ""
      ? null
      : Number(maxUses);
  if (parsedMaxUses !== null && (!Number.isFinite(parsedMaxUses) || parsedMaxUses < 1)) {
    res.status(400).json({ ok: false, error: "Invalid max uses" });
    return;
  }
  const expiresValue = expiresAt ? String(expiresAt).trim() : "";
  try {
    const result = await pool.query(
      `
        UPDATE discount_codes
        SET code = $1,
            percent = $2,
            max_uses = $3,
            expires_at = $4
        WHERE id = $5 AND event_id = $6
        RETURNING id, code, percent, max_uses, used_count, expires_at, created_at
      `,
      [
        trimmedCode,
        Math.round(parsedPercent),
        parsedMaxUses,
        expiresValue || null,
        id,
        parsedEventId
      ]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Discount not found" });
      return;
    }
    res.json({ ok: true, discount: result.rows[0] });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update discount" });
  }
});

app.delete("/admin/discounts/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const result = await pool.query(
      "DELETE FROM discount_codes WHERE id = $1 AND event_id = $2",
      [id, eventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Discount not found" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete discount" });
  }
});

app.put("/admin/place", requireAdmin, async (req, res) => {
  const { address, description, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!address) {
    res.status(400).json({ ok: false, error: "Missing address" });
    return;
  }
  try {
    const result = await pool.query(
      `
        INSERT INTO place_settings (id, event_id, address, description)
        VALUES ($1, $1, $2, $3)
        ON CONFLICT (id) DO UPDATE SET
          address = EXCLUDED.address,
          description = EXCLUDED.description,
          updated_at = NOW()
        RETURNING address, description, updated_at
      `,
      [parsedEventId, String(address).trim(), String(description || "").trim()]
    );
    res.json({ ok: true, place: result.rows[0] });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update place" });
  }
});

app.put("/admin/hero", requireAdmin, async (req, res) => {
  const { title, bodyHtml, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  const sanitizedBodyHtml = sanitizeEventHtml(bodyHtml);
  if (!title || !sanitizedBodyHtml) {
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  try {
    const result = await pool.query(
      `
        INSERT INTO hero_section (id, event_id, title, body_html, image_url)
        VALUES ($1, $1, $2, $3, '')
        ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, body_html = EXCLUDED.body_html
        RETURNING title, body_html, image_url
      `,
      [parsedEventId, String(title).trim(), sanitizedBodyHtml]
    );
    const hero = result.rows[0] || {};
    res.json({
      ok: true,
      hero: {
        ...hero,
        body_html: sanitizeEventHtml(hero.body_html)
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update hero" });
  }
});

app.put("/admin/hero/overlay", requireAdmin, async (req, res) => {
  const { eventId, showEventName, showCtaButton, showDatePlace, ctaButtonWidth, showEventTime, eventTime } =
    req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  try {
    const result = await pool.query(
      `
        INSERT INTO hero_section (
          id,
          event_id,
          title,
          body_html,
          image_url,
          show_event_name,
          show_cta_button,
          show_date_place,
          cta_button_width,
          show_event_time,
          event_time_text
        )
        VALUES ($1, $1, '', '', '', $2, $3, $4, $5, $6, $7)
        ON CONFLICT (id) DO UPDATE SET
          show_event_name = EXCLUDED.show_event_name,
          show_cta_button = EXCLUDED.show_cta_button,
          show_date_place = EXCLUDED.show_date_place,
          cta_button_width = EXCLUDED.cta_button_width,
          show_event_time = EXCLUDED.show_event_time,
          event_time_text = EXCLUDED.event_time_text
        RETURNING show_event_name, show_cta_button, show_date_place, cta_button_width, show_event_time, event_time_text
      `,
      [
        parsedEventId,
        showEventName !== false,
        showCtaButton !== false,
        showDatePlace !== false,
        parseHeroCtaWidth(ctaButtonWidth),
        showEventTime === true,
        sanitizeHeroEventTime(eventTime)
      ]
    );
    const row = result.rows[0] || {};
    res.json({
      ok: true,
      showEventName: row.show_event_name !== false,
      showCtaButton: row.show_cta_button !== false,
      showDatePlace: row.show_date_place !== false,
      ctaButtonWidth: parseHeroCtaWidth(row.cta_button_width),
      showEventTime: row.show_event_time === true,
      eventTime: sanitizeHeroEventTime(row.event_time_text)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update hero overlay" });
  }
});

app.put(
  "/admin/hero/image",
  requireAdmin,
  handleMulterUpload(upload.single("image")),
  async (req, res) => {
  const { eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    discardUploadedFile(req.file);
    return;
  }
  if (!req.file) {
    res.status(400).json({ ok: false, error: "Missing image" });
    return;
  }
  try {
    try {
      await assertHeroImageAspectRatio(req.file.path);
    } catch (aspectError) {
      discardUploadedFile(req.file);
      res.status(400).json({ ok: false, error: aspectError.message });
      return;
    }
    const filename = await finalizeUploadedImage(req.file, "hero");
    const imageUrl = `/uploads/${filename}`;
    const existing = await pool.query(
      "SELECT image_url FROM hero_section WHERE event_id = $1",
      [parsedEventId]
    );
    const previousImage = existing.rows[0]?.image_url || "";
    const result = await pool.query(
      `
        INSERT INTO hero_section (id, event_id, title, body_html, image_url, background_kind)
        VALUES ($1, $1, '', '', $2, 'image')
        ON CONFLICT (id) DO UPDATE SET
          image_url = EXCLUDED.image_url,
          background_kind = 'image'
        RETURNING image_url, video_url, background_kind
      `,
      [parsedEventId, imageUrl]
    );
    if (previousImage && previousImage !== imageUrl) {
      unlinkUploadFile(previousImage);
    }
    const row = result.rows[0] || {};
    res.json({
      ok: true,
      imageUrl: row.image_url || imageUrl,
      videoUrl: row.video_url || "",
      backgroundKind: parseHeroBackgroundKind(row.background_kind)
    });
  } catch (error) {
    discardUploadedFile(req.file);
    sendUploadFailure(res, error, "Failed to update hero image");
  }
});

app.delete("/admin/hero/image", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const existing = await pool.query(
      "SELECT image_url, video_url FROM hero_section WHERE event_id = $1",
      [eventId]
    );
    const previousImage = existing.rows[0]?.image_url || "";
    const videoUrl = existing.rows[0]?.video_url || "";
    await pool.query(
      `
        UPDATE hero_section
        SET image_url = '',
            background_kind = CASE WHEN COALESCE(video_url, '') <> '' THEN 'video' ELSE 'image' END
        WHERE event_id = $1
      `,
      [eventId]
    );
    if (previousImage) {
      unlinkUploadFile(previousImage);
    }
    res.json({
      ok: true,
      imageUrl: "",
      videoUrl,
      backgroundKind: videoUrl ? "video" : "image"
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to remove hero image" });
  }
});

app.put("/admin/hero/background-kind", requireAdmin, async (req, res) => {
  const { eventId, backgroundKind } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  const kind = parseHeroBackgroundKind(backgroundKind);
  try {
    const result = await pool.query(
      `
        INSERT INTO hero_section (id, event_id, title, body_html, image_url, background_kind)
        VALUES ($1, $1, '', '', '', $2)
        ON CONFLICT (id) DO UPDATE SET background_kind = EXCLUDED.background_kind
        RETURNING image_url, video_url, background_kind
      `,
      [parsedEventId, kind]
    );
    const row = result.rows[0] || {};
    res.json({
      ok: true,
      imageUrl: row.image_url || "",
      videoUrl: row.video_url || "",
      backgroundKind: parseHeroBackgroundKind(row.background_kind)
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update hero background" });
  }
});

app.put(
  "/admin/hero/video",
  requireAdmin,
  handleMulterUpload(heroVideoUpload.single("video"), "Videon är för stor (max 40 MB)."),
  async (req, res) => {
    const { eventId } = req.body || {};
    const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
    if (!parsedEventId) {
      if (req.file?.path) fs.unlink(req.file.path, () => {});
      return;
    }
    if (!req.file) {
      res.status(400).json({ ok: false, error: "Välj en videofil." });
      return;
    }
    try {
      const filename = await finalizeUploadedVideo(req.file);
      const videoUrl = `/uploads/${filename}`;
      const existing = await pool.query(
        "SELECT video_url FROM hero_section WHERE event_id = $1",
        [parsedEventId]
      );
      const previousVideo = existing.rows[0]?.video_url || "";
      const result = await pool.query(
        `
          INSERT INTO hero_section (id, event_id, title, body_html, image_url, video_url, background_kind)
          VALUES ($1, $1, '', '', '', $2, 'video')
          ON CONFLICT (id) DO UPDATE SET
            video_url = EXCLUDED.video_url,
            background_kind = 'video'
          RETURNING image_url, video_url, background_kind
        `,
        [parsedEventId, videoUrl]
      );
      if (previousVideo && previousVideo !== videoUrl) {
        unlinkUploadFile(previousVideo);
      }
      const row = result.rows[0] || {};
      res.json({
        ok: true,
        imageUrl: row.image_url || "",
        videoUrl: row.video_url || videoUrl,
        backgroundKind: parseHeroBackgroundKind(row.background_kind)
      });
    } catch (error) {
      discardUploadedFile(req.file);
      sendUploadFailure(res, error, "Failed to update hero video");
    }
  }
);

app.delete("/admin/hero/video", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const existing = await pool.query(
      "SELECT image_url, video_url FROM hero_section WHERE event_id = $1",
      [eventId]
    );
    const previousVideo = existing.rows[0]?.video_url || "";
    const imageUrl = existing.rows[0]?.image_url || "";
    await pool.query(
      `
        UPDATE hero_section
        SET video_url = '',
            background_kind = CASE WHEN COALESCE(image_url, '') <> '' THEN 'image' ELSE 'video' END
        WHERE event_id = $1
      `,
      [eventId]
    );
    if (previousVideo) {
      unlinkUploadFile(previousVideo);
    }
    res.json({
      ok: true,
      imageUrl,
      videoUrl: "",
      backgroundKind: imageUrl ? "image" : "image"
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to remove hero video" });
  }
});

app.post(
  "/admin/speakers",
  requireAdmin,
  handleMulterUpload(upload.single("image")),
  async (req, res) => {
  const { name, bio, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    discardUploadedFile(req.file);
    return;
  }
  if (!name || String(name).trim() === "") {
    discardUploadedFile(req.file);
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  if (!req.file) {
    res.status(400).json({ ok: false, error: "Missing image" });
    return;
  }
  try {
    const filename = await finalizeUploadedImage(req.file, "speaker");
    const imageUrl = `/uploads/${filename}`;
    const bioValue = String(bio ?? "").trim();
    const result = await pool.query(
      `
        INSERT INTO speakers (event_id, name, bio, image_url, position)
        SELECT $1, $2, $3, $4, COALESCE(MAX(position), 0) + 1
        FROM speakers
        WHERE event_id = $1
        RETURNING id, name, bio, image_url, position, created_at
      `,
      [parsedEventId, String(name).trim(), bioValue, imageUrl]
    );
    res.status(201).json({ ok: true, speaker: result.rows[0] });
  } catch (error) {
    discardUploadedFile(req.file);
    sendUploadFailure(res, error, "Failed to save speaker");
  }
});

app.post(
  "/admin/partners",
  requireAdmin,
  handleMulterUpload(upload.single("image")),
  async (req, res) => {
  const { name, url, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    discardUploadedFile(req.file);
    return;
  }
  if (!req.file) {
    res.status(400).json({ ok: false, error: "Missing image" });
    return;
  }
  const safeUrl = readHttpUrlOrReject(url, res);
  if (safeUrl == null) {
    discardUploadedFile(req.file);
    return;
  }
  try {
    const filename = await finalizeUploadedImage(req.file, "partner");
    const imageUrl = `/uploads/${filename}`;
    const result = await pool.query(
      `
        INSERT INTO partners (event_id, name, image_url, url, position)
        SELECT $1, $2, $3, $4, COALESCE(MAX(position), 0) + 1
        FROM partners
        WHERE event_id = $1
        RETURNING id, name, image_url, url, position, created_at
      `,
      [parsedEventId, String(name || "").trim(), imageUrl, safeUrl]
    );
    res.status(201).json({ ok: true, partner: sanitizePartner(result.rows[0]) });
  } catch (error) {
    discardUploadedFile(req.file);
    sendUploadFailure(res, error, "Failed to save partner");
  }
});

app.put(
  "/admin/speakers/:id",
  requireAdmin,
  handleMulterUpload(upload.single("image")),
  async (req, res) => {
  const { id } = req.params;
  const { name, bio, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    discardUploadedFile(req.file);
    return;
  }
  if (!name || String(name).trim() === "") {
    discardUploadedFile(req.file);
    res.status(400).json({ ok: false, error: "Missing required fields" });
    return;
  }
  try {
    const existing = await pool.query(
      "SELECT image_url FROM speakers WHERE id = $1 AND event_id = $2",
      [id, parsedEventId]
    );
    if (existing.rowCount === 0) {
      discardUploadedFile(req.file);
      res.status(404).json({ ok: false, error: "Speaker not found" });
      return;
    }
    const previousImage = existing.rows[0].image_url;
    let nextImage = previousImage;
    if (req.file) {
      const filename = await finalizeUploadedImage(req.file, "speaker");
      nextImage = `/uploads/${filename}`;
    }
    const bioValue = String(bio ?? "").trim();
    const result = await pool.query(
      "UPDATE speakers SET name = $1, bio = $2, image_url = $3 WHERE id = $4 AND event_id = $5 RETURNING id, name, bio, image_url, position, created_at",
      [String(name).trim(), bioValue, nextImage, id, parsedEventId]
    );
    if (req.file && previousImage && previousImage !== nextImage) {
      unlinkUploadFile(previousImage);
    }
    res.json({ ok: true, speaker: result.rows[0] });
  } catch (error) {
    discardUploadedFile(req.file);
    sendUploadFailure(res, error, "Failed to update speaker");
  }
});

app.put(
  "/admin/partners/:id",
  requireAdmin,
  handleMulterUpload(upload.single("image")),
  async (req, res) => {
  const { id } = req.params;
  const { name, url, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    discardUploadedFile(req.file);
    return;
  }
  const safeUrl = readHttpUrlOrReject(url, res);
  if (safeUrl == null) {
    discardUploadedFile(req.file);
    return;
  }
  try {
    const existing = await pool.query(
      "SELECT image_url FROM partners WHERE id = $1 AND event_id = $2",
      [id, parsedEventId]
    );
    if (existing.rowCount === 0) {
      discardUploadedFile(req.file);
      res.status(404).json({ ok: false, error: "Partner not found" });
      return;
    }
    const previousImage = existing.rows[0].image_url;
    let nextImage = previousImage;
    if (req.file) {
      const filename = await finalizeUploadedImage(req.file, "partner");
      nextImage = `/uploads/${filename}`;
    }
    const result = await pool.query(
      "UPDATE partners SET name = $1, image_url = $2, url = $3 WHERE id = $4 AND event_id = $5 RETURNING id, name, image_url, url, position, created_at",
      [String(name || "").trim(), nextImage, safeUrl, id, parsedEventId]
    );
    if (req.file && previousImage && previousImage !== nextImage) {
      unlinkUploadFile(previousImage);
    }
    res.json({ ok: true, partner: sanitizePartner(result.rows[0]) });
  } catch (error) {
    discardUploadedFile(req.file);
    sendUploadFailure(res, error, "Failed to update partner");
  }
});

app.post("/admin/partners/reorder", requireAdmin, async (req, res) => {
  const { ids, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!Array.isArray(ids) || ids.length === 0) {
    res.status(400).json({ ok: false, error: "Missing ids" });
    return;
  }
  const parsedIds = ids
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isFinite(id));
  if (parsedIds.length !== ids.length) {
    res.status(400).json({ ok: false, error: "Invalid ids" });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE partners AS p
        SET position = u.ord
        FROM UNNEST($1::int[]) WITH ORDINALITY AS u(id, ord)
        WHERE p.id = u.id AND p.event_id = $2
      `,
      [parsedIds, parsedEventId]
    );
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: "Failed to reorder partners" });
  } finally {
    client.release();
  }
});

app.post(
  "/admin/gallery",
  requireAdmin,
  handleMulterUpload(galleryUpload.single("image")),
  async (req, res) => {
  const { eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    discardUploadedFile(req.file);
    return;
  }
  if (!req.file) {
    res.status(400).json({ ok: false, error: "Missing image" });
    return;
  }
  try {
    const countResult = await pool.query(
      "SELECT COUNT(*)::int AS count FROM event_gallery_images WHERE event_id = $1",
      [parsedEventId]
    );
    const currentCount = countResult.rows[0]?.count ?? 0;
    if (currentCount >= MAX_GALLERY_IMAGES_PER_EVENT) {
      discardUploadedFile(req.file);
      res.status(400).json({
        ok: false,
        error: `Max ${MAX_GALLERY_IMAGES_PER_EVENT} bilder per event.`,
        maxGalleryImages: MAX_GALLERY_IMAGES_PER_EVENT,
        currentCount
      });
      return;
    }
    const filename = await finalizeUploadedImage(req.file, "gallery");
    const imageUrl = `/uploads/${filename}`;
    const result = await pool.query(
      `
        INSERT INTO event_gallery_images (event_id, image_url, position)
        VALUES (
          $1,
          $2,
          (SELECT COALESCE(MAX(position), 0) + 1 FROM event_gallery_images WHERE event_id = $1)
        )
        RETURNING id, image_url, position, created_at
      `,
      [parsedEventId, imageUrl]
    );
    res.status(201).json({
      ok: true,
      image: result.rows[0],
      galleryCount: currentCount + 1,
      maxGalleryImages: MAX_GALLERY_IMAGES_PER_EVENT
    });
  } catch (error) {
    discardUploadedFile(req.file);
    sendUploadFailure(res, error, "Failed to save gallery image");
  }
});

app.post("/admin/gallery/reorder", requireAdmin, async (req, res) => {
  const { ids, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!Array.isArray(ids) || ids.length === 0) {
    res.status(400).json({ ok: false, error: "Missing ids" });
    return;
  }
  const parsedIds = ids
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isFinite(id));
  if (parsedIds.length !== ids.length) {
    res.status(400).json({ ok: false, error: "Invalid ids" });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE event_gallery_images AS g
        SET position = u.ord
        FROM UNNEST($1::int[]) WITH ORDINALITY AS u(id, ord)
        WHERE g.id = u.id AND g.event_id = $2
      `,
      [parsedIds, parsedEventId]
    );
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: "Failed to reorder gallery" });
  } finally {
    client.release();
  }
});

app.delete("/admin/gallery/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const result = await pool.query(
      "DELETE FROM event_gallery_images WHERE id = $1 AND event_id = $2 RETURNING image_url",
      [id, eventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Gallery image not found" });
      return;
    }
    unlinkUploadFile(result.rows[0].image_url);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete gallery image" });
  }
});

const clampVisitorRange = (range, maxDays = 366) => {
  const minFrom = addDaysToDateStr(range.to, -(maxDays - 1));
  if (minFrom && range.from < minFrom) return { from: minFrom, to: range.to };
  return range;
};

const visitorRangeDayCount = (range) => {
  const [fy, fm, fd] = String(range.from || "").split("-").map(Number);
  const [ty, tm, td] = String(range.to || "").split("-").map(Number);
  if (!fy || !ty) return 0;
  const start = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  return Math.round((end - start) / 86400000) + 1;
};

const fillHomeHourlySeries = (fromStr, toStr, rows) => {
  const viewMap = new Map();
  const uniqueMap = new Map();
  for (const row of rows || []) {
    const key = String(row.bucket || "").trim();
    viewMap.set(key, Number(row.view_count) || 0);
    uniqueMap.set(key, Number(row.unique_count) || 0);
  }
  const [fy, fm, fd] = fromStr.split("-").map(Number);
  const [ty, tm, td] = toStr.split("-").map(Number);
  const cursor = new Date(fy, fm - 1, fd, 0, 0, 0, 0);
  const end = new Date(ty, tm - 1, td, 23, 0, 0, 0);
  const series = [];
  while (cursor <= end) {
    const key = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")} ${String(cursor.getHours()).padStart(2, "0")}`;
    series.push({
      label: key,
      count: viewMap.get(key) || 0,
      uniqueCount: uniqueMap.get(key) || 0
    });
    cursor.setHours(cursor.getHours() + 1);
  }
  return series;
};

app.get("/admin/visitor-stats", requireAdmin, requireSuperAdmin, async (req, res) => {
  const shared = resolveAnalyticsRange({ from: req.query.from, to: req.query.to });
  const homeRange = clampVisitorRange(
    resolveAnalyticsRange({
      from: req.query.homeFrom || shared.from,
      to: req.query.homeTo || shared.to
    })
  );
  const eventRange = clampVisitorRange(
    resolveAnalyticsRange({
      from: req.query.eventFrom || shared.from,
      to: req.query.eventTo || shared.to
    })
  );
  const homeDateSql = `(viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $1::date AND (viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $2::date`;
  const homeDayCount = visitorRangeDayCount(homeRange);
  const homeHourly = homeDayCount > 0 && homeDayCount < 3;
  const homeSeriesSql = homeHourly
    ? `
        SELECT
          TO_CHAR(viewed_at AT TIME ZONE '${ANALYTICS_TZ}', 'YYYY-MM-DD HH24') AS bucket,
          COUNT(*)::int AS view_count,
          COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
        FROM site_page_view_hits
        WHERE page_key = 'home'
          AND ${homeDateSql}
        GROUP BY 1
        ORDER BY 1
      `
    : `
        SELECT
          TO_CHAR((viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date, 'YYYY-MM-DD') AS bucket,
          COUNT(*)::int AS view_count,
          COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
        FROM site_page_view_hits
        WHERE page_key = 'home'
          AND ${homeDateSql}
        GROUP BY 1
        ORDER BY 1
      `;
  try {
    const homeBreakdownSql = (column) => `
      SELECT ${column} AS type,
        COUNT(*)::int AS view_count,
        COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
      FROM site_page_view_hits
      WHERE page_key = 'home'
        AND ${homeDateSql}
        AND ${column} <> ''
      GROUP BY 1
      ORDER BY unique_count DESC, view_count DESC
    `;
    const [homeResult, homeSeriesResult, homeDeviceResult, homeReferrerResult, homeLocationResult, eventResult] =
      await Promise.all([
      pool.query(
        `
          SELECT
            COUNT(*)::int AS views,
            COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_visitors
          FROM site_page_view_hits
          WHERE page_key = 'home'
            AND ${homeDateSql}
        `,
        [homeRange.from, homeRange.to]
      ),
      pool.query(homeSeriesSql, [homeRange.from, homeRange.to]),
      pool.query(homeBreakdownSql("device_type"), [homeRange.from, homeRange.to]),
      pool.query(homeBreakdownSql("referrer_type"), [homeRange.from, homeRange.to]),
      pool.query(
        `
          SELECT
            COALESCE(NULLIF(country_code, ''), 'XX') AS country_code,
            AVG(latitude)::float AS latitude,
            AVG(longitude)::float AS longitude,
            COUNT(*)::int AS view_count,
            COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
          FROM site_page_view_hits
          WHERE page_key = 'home'
            AND ${homeDateSql}
            AND latitude IS NOT NULL
            AND longitude IS NOT NULL
          GROUP BY COALESCE(NULLIF(country_code, ''), 'XX')
          ORDER BY unique_count DESC, view_count DESC
        `,
        [homeRange.from, homeRange.to]
      ),
      pool.query(
        `
          SELECT
            e.id,
            e.name,
            e.slug,
            COALESCE(NULLIF(TRIM(p.organization), ''), '–') AS organization,
            COUNT(h.id)::int AS views,
            COUNT(DISTINCT NULLIF(h.visitor_id, ''))::int AS unique_visitors
          FROM events e
          LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id
          LEFT JOIN event_page_view_hits h
            ON h.event_id = e.id
           AND (h.viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $1::date
           AND (h.viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $2::date
          WHERE e.event_end_date IS NULL OR e.event_end_date >= CURRENT_DATE
          GROUP BY e.id, e.name, e.slug, p.organization
          ORDER BY unique_visitors DESC, LOWER(e.name) ASC
        `,
        [eventRange.from, eventRange.to]
      )
    ]);
    const home = homeResult.rows[0] || {};
    const withVisitorPercents = (rows) => {
      const total = rows.reduce((sum, row) => sum + (Number(row.unique_count) || 0), 0);
      return rows
        .filter((row) => (Number(row.unique_count) || 0) > 0 || (Number(row.view_count) || 0) > 0)
        .map((row) => ({
          type: row.type || "unknown",
          count: Number(row.unique_count) || 0,
          viewCount: Number(row.view_count) || 0,
          percent: total > 0 ? Math.round(((Number(row.unique_count) || 0) / total) * 100) : 0
        }));
    };
    const footerRange = clampVisitorRange(
      resolveAnalyticsRange({
        from: req.query.footerFrom || homeRange.from,
        to: req.query.footerTo || homeRange.to
      })
    );
    const footerDateSql = `(clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $1::date AND (clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $2::date`;
    const [footerCountResult, footerTotalResult, footerSeriesResult] = await Promise.all([
      pool.query(
        `SELECT COUNT(*)::int AS clicks FROM email_footer_clicks WHERE ${footerDateSql}`,
        [footerRange.from, footerRange.to]
      ),
      pool.query("SELECT COUNT(*)::int AS clicks FROM email_footer_clicks"),
      pool.query(
        `
          SELECT
            TO_CHAR((clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date, 'YYYY-MM-DD') AS bucket,
            COUNT(*)::int AS view_count,
            0::int AS unique_count
          FROM email_footer_clicks
          WHERE ${footerDateSql}
          GROUP BY 1
          ORDER BY 1
        `,
        [footerRange.from, footerRange.to]
      )
    ]);
    const emailFooter = {
      from: footerRange.from,
      to: footerRange.to,
      clicks: Number(footerCountResult.rows[0]?.clicks) || 0,
      totalClicks: Number(footerTotalResult.rows[0]?.clicks) || 0,
      series: fillDailySeries(footerRange.from, footerRange.to, footerSeriesResult.rows)
    };
    res.json({
      ok: true,
      home: {
        from: homeRange.from,
        to: homeRange.to,
        views: home.views || 0,
        uniqueVisitors: home.unique_visitors || 0,
        granularity: homeHourly ? "hour" : "day",
        series: homeHourly
          ? fillHomeHourlySeries(homeRange.from, homeRange.to, homeSeriesResult.rows)
          : fillDailySeries(homeRange.from, homeRange.to, homeSeriesResult.rows),
        devices: withVisitorPercents(homeDeviceResult.rows || []),
        referrers: withVisitorPercents(homeReferrerResult.rows || []),
        locations: (homeLocationResult.rows || [])
          .map((row) => ({
            countryCode: row.country_code || "XX",
            count: Number(row.unique_count) || 0,
            viewCount: Number(row.view_count) || 0,
            latitude: row.latitude != null ? Number(row.latitude) : null,
            longitude: row.longitude != null ? Number(row.longitude) : null
          }))
          .filter((row) => row.latitude != null && row.longitude != null && row.count > 0)
      },
      events: {
        from: eventRange.from,
        to: eventRange.to,
        rows: eventResult.rows.map((row) => ({
          id: row.id,
          name: row.name,
          slug: row.slug,
          organization: row.organization,
          views: row.views || 0,
          uniqueVisitors: row.unique_visitors || 0
        }))
      },
      emailFooter
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte hämta besöksstatistik." });
  }
});

app.get("/admin/login-activity", requireAdmin, requireSuperAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `
        SELECT u.username,
               COALESCE(NULLIF(TRIM(p.organization), ''), '') AS organization,
               u.last_login_at
        FROM admin_users u
        LEFT JOIN admin_user_profiles p ON p.user_id = u.id
        ORDER BY u.last_login_at DESC NULLS LAST, LOWER(u.username) ASC
      `
    );
    res.json({
      ok: true,
      rows: (result.rows || []).map((row) => ({
        username: row.username || "",
        organization: row.organization || "",
        lastLoginAt: row.last_login_at ? row.last_login_at.toISOString() : null
      }))
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte hämta inloggningar." });
  }
});

app.get("/admin/system-status", requireAdmin, requireSuperAdmin, async (_req, res) => {
  try {
    let databaseOk = false;
    let databaseLatencyMs = null;
    const dbStarted = Date.now();
    try {
      await pool.query("SELECT 1");
      databaseOk = true;
      databaseLatencyMs = Date.now() - dbStarted;
    } catch {
      databaseOk = false;
    }

    const [uploadDirStats, volumeStats, countResult] = await Promise.all([
      getUploadDirectoryStats(UPLOAD_DIR),
      getVolumeStats(UPLOAD_DIR),
      pool.query(`
        SELECT
          (SELECT COUNT(*)::int FROM events) AS events,
          (SELECT COUNT(*)::int FROM events WHERE event_end_date IS NULL OR event_end_date >= CURRENT_DATE) AS events_active,
          (SELECT COUNT(*)::int FROM admin_users) AS admin_users,
          (SELECT COUNT(*)::int FROM admin_user_profiles) AS organizations,
          (SELECT COUNT(*)::int FROM event_gallery_images) AS gallery_images,
          (SELECT COUNT(*)::int FROM speakers) AS speakers,
          (SELECT COUNT(*)::int FROM speakers WHERE COALESCE(image_url, '') <> '') AS speaker_images,
          (SELECT COUNT(*)::int FROM partners) AS partners,
          (SELECT COUNT(*)::int FROM partners WHERE COALESCE(image_url, '') <> '') AS partner_images,
          (SELECT COUNT(*)::int FROM hero_section WHERE COALESCE(image_url, '') <> '') AS hero_images,
          (SELECT COUNT(*)::int FROM program_items) AS program_items,
          (SELECT COUNT(*)::int FROM bookings) AS bookings,
          (SELECT COUNT(*)::int FROM bookings WHERE payment_status = 'paid') AS bookings_paid,
          (SELECT COUNT(*)::int FROM bookings WHERE payment_status = 'pending') AS bookings_pending,
          (SELECT COUNT(*)::int FROM discount_codes) AS discount_codes,
          (SELECT COUNT(*)::int FROM payout_requests) AS payout_requests,
          (SELECT COALESCE(SUM(view_count), 0)::int FROM event_page_views) AS total_page_views,
          (SELECT COUNT(*)::int FROM event_page_views WHERE view_count > 0) AS events_with_page_views
      `)
    ]);

    const counts = countResult.rows[0] || {};
    const limitBytes = Number(process.env.UPLOAD_DISK_LIMIT_BYTES) || DEFAULT_UPLOAD_DISK_LIMIT_BYTES;
    const warnPercent = Number(process.env.UPLOAD_DISK_WARN_PERCENT) || DEFAULT_UPLOAD_DISK_WARN_PERCENT;

    let usedBytes = uploadDirStats.bytes;
    let totalBytes = limitBytes;
    if (volumeStats.available && volumeStats.totalBytes > 0) {
      usedBytes = volumeStats.usedBytes;
      totalBytes = volumeStats.totalBytes;
    }

    const usedPercent =
      totalBytes > 0 ? Math.min(100, Math.round((usedBytes / totalBytes) * 100)) : 0;

    let diskLevel = "ok";
    if (usedPercent >= 90) diskLevel = "critical";
    else if (usedPercent >= warnPercent) diskLevel = "warning";

    const imageRowsInDb =
      (counts.gallery_images || 0) +
      (counts.speaker_images || 0) +
      (counts.partner_images || 0) +
      (counts.hero_images || 0);

    const avgFileBytes =
      uploadDirStats.files > 0
        ? Math.round(uploadDirStats.bytes / uploadDirStats.files)
        : 0;

    let emailUsage = null;
    let backupStatus = {
      configured: false,
      bucket: R2_BACKUP_BUCKET,
      database: emptyBackupTarget(R2_BACKUP_PREFIX, { level: "unconfigured", error: null }),
      uploads: emptyBackupTarget(R2_UPLOADS_PREFIX, { level: "unconfigured", error: null })
    };
    try {
      const [emailResult, backupResult] = await Promise.all([
        loadResendMonthlyUsage().catch((error) => {
          console.error("Failed to load Resend usage", error);
          return null;
        }),
        loadR2BackupStatus()
      ]);
      emailUsage = emailResult;
      backupStatus = backupResult;
    } catch (error) {
      console.error("Failed to load external system status", error);
    }
    if (!emailUsage) {
      let emailsSentThisMonth = 0;
      try {
        const emailCount = await pool.query(`
          SELECT COALESCE(SUM(recipient_count), 0)::int AS sent
          FROM outbound_emails
          WHERE sent_at >= (
            date_trunc('month', timezone('Europe/Stockholm', now())) AT TIME ZONE 'Europe/Stockholm'
          )
        `);
        emailsSentThisMonth = Number(emailCount.rows[0]?.sent) || 0;
      } catch (error) {
        console.error("Failed to count outbound emails", error);
      }
      emailUsage = {
        sentThisMonth: emailsSentThisMonth,
        monthlyLimit: RESEND_MONTHLY_EMAIL_LIMIT,
        resetsAt: null,
        source: "local"
      };
    }
    const emailMonthLabel = new Intl.DateTimeFormat("sv-SE", {
      month: "long",
      year: "numeric",
      timeZone: "Europe/Stockholm"
    }).format(new Date());

    res.json({
      ok: true,
      status: {
        database: { ok: databaseOk, latencyMs: databaseLatencyMs },
        uploads: {
          directoryBytes: uploadDirStats.bytes,
          directoryFiles: uploadDirStats.files,
          avgFileBytes,
          uploadDir: UPLOAD_DIR
        },
        volume: volumeStats,
        disk: {
          usedBytes,
          totalBytes,
          freeBytes: volumeStats.available
            ? volumeStats.freeBytes
            : Math.max(0, limitBytes - uploadDirStats.bytes),
          usedPercent,
          limitBytes,
          warnPercent,
          level: diskLevel
        },
        counts,
        images: {
          filesOnDisk: uploadDirStats.files,
          rowsInDatabase: imageRowsInDb,
          gallery: counts.gallery_images || 0,
          speakers: counts.speaker_images || 0,
          partners: counts.partner_images || 0,
          hero: counts.hero_images || 0,
          maxGalleryPerEvent: MAX_GALLERY_IMAGES_PER_EVENT
        },
        imageOptimization: true,
        runtime: {
          uptimeSeconds: Math.floor(process.uptime()),
          nodeVersion: process.version,
          environment: process.env.NODE_ENV || "development"
        },
        generatedAt: new Date().toISOString(),
        emails: {
          sentThisMonth: emailUsage.sentThisMonth,
          monthlyLimit: emailUsage.monthlyLimit,
          monthLabel: emailMonthLabel,
          source: emailUsage.source
        },
        backups: backupStatus
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load system status" });
  }
});

app.delete("/admin/partners/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    await pool.query("DELETE FROM partner_link_clicks WHERE partner_id = $1 AND event_id = $2", [
      id,
      eventId
    ]);
    const result = await pool.query(
      "DELETE FROM partners WHERE id = $1 AND event_id = $2 RETURNING image_url",
      [id, eventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Partner not found" });
      return;
    }
    const imageUrl = result.rows[0].image_url;
    if (imageUrl) {
      const filePath = path.resolve(imageUrl.replace(/^\/+/, ""));
      fs.unlink(filePath, () => {});
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete partner" });
  }
});

app.post("/admin/speakers/reorder", requireAdmin, async (req, res) => {
  const { ids, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!Array.isArray(ids) || ids.length === 0) {
    res.status(400).json({ ok: false, error: "Missing ids" });
    return;
  }
  const parsedIds = ids
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isFinite(id));
  if (parsedIds.length !== ids.length) {
    res.status(400).json({ ok: false, error: "Invalid ids" });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE speakers AS s
        SET position = u.ord
        FROM UNNEST($1::int[]) WITH ORDINALITY AS u(id, ord)
        WHERE s.id = u.id AND s.event_id = $2
      `,
      [parsedIds, parsedEventId]
    );
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: "Failed to reorder speakers" });
  } finally {
    client.release();
  }
});

app.delete("/admin/speakers/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const result = await pool.query(
      "DELETE FROM speakers WHERE id = $1 AND event_id = $2 RETURNING image_url",
      [id, eventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Speaker not found" });
      return;
    }
    const imageUrl = result.rows[0].image_url;
    if (imageUrl) {
      const filePath = path.resolve(imageUrl.replace(/^\/+/, ""));
      fs.unlink(filePath, () => {});
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete speaker" });
  }
});

app.put("/admin/program/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const { time, description, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  try {
    const result = await pool.query(
      "UPDATE program_items SET time_text = $1, description = $2 WHERE id = $3 AND event_id = $4 RETURNING id, time_text, description, created_at",
      [sanitizeProgramHtml(time), sanitizeProgramHtml(description), id, parsedEventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Program item not found" });
      return;
    }
    res.json({ ok: true, item: sanitizeProgramItem(result.rows[0]) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to update program item" });
  }
});

app.delete("/admin/program/:id", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const result = await pool.query(
      "DELETE FROM program_items WHERE id = $1 AND event_id = $2",
      [id, eventId]
    );
    if (result.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Program item not found" });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to delete program item" });
  }
});

app.post("/admin/program/reorder", requireAdmin, async (req, res) => {
  const { ids, eventId } = req.body || {};
  const parsedEventId = await ensureEventOwnership(eventId, req.userId, res);
  if (!parsedEventId) {
    return;
  }
  if (!Array.isArray(ids) || ids.length === 0) {
    res.status(400).json({ ok: false, error: "Missing ids" });
    return;
  }
  const parsedIds = ids
    .map((id) => Number.parseInt(id, 10))
    .filter((id) => Number.isFinite(id));
  if (parsedIds.length !== ids.length) {
    res.status(400).json({ ok: false, error: "Invalid ids" });
    return;
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `
        UPDATE program_items AS p
        SET position = u.ord
        FROM UNNEST($1::int[]) WITH ORDINALITY AS u(id, ord)
        WHERE p.id = u.id AND p.event_id = $2
      `,
      [parsedIds, parsedEventId]
    );
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ ok: false, error: "Failed to reorder program items" });
  } finally {
    client.release();
  }
});

const normalizeReceiptMatch = (value) => String(value || "").trim().toLowerCase();

const loadPaymentOrderForBooking = async (bookingId) => {
  const result = await pool.query(
    `
      SELECT payload, booking_id, booking_ids, status, created_at
      FROM payment_orders
      WHERE booking_id = $1 OR $1 = ANY(COALESCE(booking_ids, ARRAY[]::integer[]))
      ORDER BY CASE WHEN status = 'paid' THEN 0 ELSE 1 END, created_at DESC
      LIMIT 1
    `,
    [bookingId]
  );
  return result.rows[0] || null;
};

const findReceiptPayloadItem = (payload, booking) => {
  if (!payload) return null;
  if (Array.isArray(payload.items) && payload.items.length > 0) {
    const email = normalizeReceiptMatch(booking.email);
    const ticket = normalizeReceiptMatch(booking.ticket);
    const name = normalizeReceiptMatch(booking.name);
    return (
      payload.items.find(
        (item) =>
          normalizeReceiptMatch(item.email) === email &&
          normalizeReceiptMatch(item.priceName) === ticket &&
          normalizeReceiptMatch(item.name) === name
      ) ||
      payload.items.find(
        (item) =>
          normalizeReceiptMatch(item.email) === email &&
          normalizeReceiptMatch(item.priceName) === ticket
      ) ||
      payload.items.find((item) => normalizeReceiptMatch(item.email) === email) ||
      null
    );
  }
  if (payload.eventId || payload.priceAmount != null || payload.priceName) {
    return payload;
  }
  return null;
};

const buildBookingReceiptContext = async (bookingId, userId) => {
  const bookingResult = await pool.query(
    `
      SELECT b.id, b.event_id, b.name, b.email, b.ticket, b.pris, b.payment_status,
             b.created_at, b.order_number, b.refund_amount, b.refunded_at, b.voided_at,
             e.name AS event_name, e.confirmation_note, b.custom_fields
      FROM bookings b
      INNER JOIN events e ON e.id = b.event_id AND ${eventVisibleToUserCondition("e", "$2")}
      WHERE b.id = $1
    `,
    [bookingId, userId]
  );
  if (bookingResult.rowCount === 0) {
    return { ok: false, status: 404, error: "Bokning hittades inte." };
  }
  const booking = bookingResult.rows[0];
  const email = String(booking.email || "").trim();
  const order = await loadPaymentOrderForBooking(bookingId);
  const payload = order?.payload || {};
  const matchedItem = findReceiptPayloadItem(payload, booking);
  const ticketFromBooking = Math.round(parsePrisToNumber(booking.pris) * 100) / 100;
  const priceAmount =
    typeof matchedItem?.priceAmount === "number" && Number.isFinite(matchedItem.priceAmount)
      ? matchedItem.priceAmount
      : ticketFromBooking;
  const discountedAmount =
    typeof matchedItem?.discountedAmount === "number" && Number.isFinite(matchedItem.discountedAmount)
      ? matchedItem.discountedAmount
      : ticketFromBooking;
  const discountPercent =
    typeof matchedItem?.discountPercent === "number" && matchedItem.discountPercent > 0
      ? matchedItem.discountPercent
      : null;
  const priceName = String(matchedItem?.priceName || booking.ticket || "").trim();
  const orderBookingIds =
    Array.isArray(order?.booking_ids) && order.booking_ids.length > 0
      ? order.booking_ids.map(Number).filter((id) => id > 0)
      : order?.booking_id && Number(order.booking_id) > 0
        ? [Number(order.booking_id)]
        : [];
  const serviceFee =
    orderBookingIds.length <= 1 && typeof payload.serviceFee === "number" && payload.serviceFee > 0
      ? payload.serviceFee
      : 0;
  const orderNumber =
    (booking.order_number && String(booking.order_number).trim()) ||
    (payload.orderNumber && String(payload.orderNumber).trim()) ||
    formatOrderNumber(booking.created_at instanceof Date ? booking.created_at : new Date(booking.created_at));
  const sellerInfo = await getSellerInfoForEvent(booking.event_id);
  const vatCtx = await getEventVatContext(booking.event_id);
  const pricesCountResult = await pool.query("SELECT COUNT(*)::int AS count FROM prices WHERE event_id = $1", [
    booking.event_id
  ]);
  const pricesCount = Number(pricesCountResult.rows[0]?.count ?? 0);
  const ticketAmount = Math.round((Number.isFinite(discountedAmount) ? discountedAmount : 0) * 100) / 100;
  const eventHasPrices = pricesCount > 0 || ticketAmount > 0;
  const eventConfirmationNote =
    booking.confirmation_note && String(booking.confirmation_note).trim()
      ? String(booking.confirmation_note).trim()
      : "";
  const priceTable = buildReceiptPriceTable({
    ticketAmount,
    serviceFee,
    vatExempt: vatCtx.vatExempt,
    vatRatePercent: vatCtx.vatRatePercent
  });
  const hasPrice = eventHasPrices && (ticketAmount > 0 || serviceFee > 0);

  return {
    ok: true,
    booking,
    emailPayload: {
      name: booking.name,
      email,
      eventId: booking.event_id,
      eventName: booking.event_name || "",
      priceName,
      priceAmount,
      discountedAmount: ticketAmount,
      discountPercent,
      serviceFee,
      createdAt: booking.created_at,
      sellerName: sellerInfo.name,
      sellerOrgNumber: sellerInfo.orgNumber,
      sellerAddress: sellerInfo.address,
      orderNumber,
      eventHasPrices: hasPrice,
      eventConfirmationNote,
      customFields: booking.custom_fields
    },
    receipt: {
      name: booking.name || "",
      email,
      eventName: booking.event_name || "",
      ticket: priceName,
      orderNumber,
      createdAt: booking.created_at,
      paymentMethod: RECEIPT_PAYMENT_METHOD,
      sellerName: sellerInfo.name || "",
      sellerOrgNumber: sellerInfo.orgNumber || "",
      sellerAddress: sellerInfo.address || "",
      issuerName: RECEIPT_ISSUER,
      issuerOrgNumber: formatOrgNumberDisplay(RECEIPT_SELLER_ORG_NUMBER),
      issuerAddress: RECEIPT_SELLER_ADDRESS,
      discountPercent,
      priceAmount,
      ticketAmount,
      serviceFee,
      hasPrice,
      vatExempt: vatCtx.vatExempt,
      vatRatePercent: vatCtx.vatRatePercent,
      ticketVat: priceTable.ticketVat,
      serviceFeeVat: priceTable.serviceFeeVat,
      ticketNet: priceTable.ticketNet,
      serviceFeeNet: priceTable.serviceFeeNet,
      netAmount: priceTable.netAmount,
      vatAmount: priceTable.vatAmount,
      totalAmount: priceTable.totalAmount,
      priceTableRows: priceTable.rows,
      showVatExemptNote: priceTable.showVatExemptNote,
      canResend: Boolean(email)
    }
  };
};

app.get("/admin/bookings", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const result = await pool.query(
      `SELECT b.id, b.event_id, b.name, b.email, b.city, b.phone, b.organization, b.ticket, b.terms, b.payment_status, b.pris, b.custom_fields, b.created_at, b.checked_in_at,
        b.refunded_at, b.refund_amount, b.mollie_refund_id, b.voided_at, b.voided_by_user_id, b.discount_code, b.added_manually,
        COALESCE(b.order_number,
          (SELECT po.payload->>'orderNumber' FROM payment_orders po
           WHERE po.booking_id = b.id OR b.id = ANY(COALESCE(po.booking_ids, ARRAY[]::integer[]))
           LIMIT 1)) AS order_number
       FROM bookings b WHERE b.event_id = $1 ORDER BY b.created_at DESC`,
      [eventId]
    );
    res.json({ ok: true, bookings: result.rows });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load bookings" });
  }
});

app.post("/admin/bookings/manual", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.body?.eventId, req.userId, res);
  if (!eventId) return;

  const body = req.body || {};
  try {
    const sectionsResult = await pool.query(
      `
        SELECT show_name, show_email, show_phone, show_city, show_organization, show_discount_code
        FROM event_sections
        WHERE event_id = $1
      `,
      [eventId]
    );
    const sectionRow = sectionsResult.rows[0];
    const sections = sectionRow
      ? {
          showName: sectionRow.show_name !== false,
          showEmail: sectionRow.show_email !== false,
          showPhone: sectionRow.show_phone !== false,
          showCity: sectionRow.show_city !== false,
          showOrganization: sectionRow.show_organization === true,
          showDiscountCode: sectionRow.show_discount_code !== false
        }
      : {
          showName: defaultSectionVisibility.showName !== false,
          showEmail: defaultSectionVisibility.showEmail !== false,
          showPhone: defaultSectionVisibility.showPhone !== false,
          showCity: defaultSectionVisibility.showCity !== false,
          showOrganization: defaultSectionVisibility.showOrganization === true,
          showDiscountCode: defaultSectionVisibility.showDiscountCode !== false
        };

    const firstName = sections.showName ? String(body.firstName || "").trim().slice(0, 120) : "";
    const lastName = sections.showName ? String(body.lastName || "").trim().slice(0, 120) : "";
    const fullName = [firstName, lastName].filter(Boolean).join(" ");
    const email = sections.showEmail ? String(body.email || "").trim().slice(0, 200) : "";
    const city = sections.showCity ? String(body.city || "").trim().slice(0, 120) : "";
    const phone = sections.showPhone ? String(body.phone || "").trim().slice(0, 40) : "";
    const organization = sections.showOrganization ? String(body.organization || "").trim().slice(0, 200) : "";
    const discountCode = sections.showDiscountCode
      ? String(body.discountCode || "").trim().toUpperCase().slice(0, 40)
      : "";
    const terms = body.terms === true;
    const paidExternally = body.paidExternally === true;

    if (!firstName) {
      res.status(400).json({ ok: false, error: "Ange förnamn." });
      return;
    }
    if (sections.showEmail) {
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ ok: false, error: "Ange en giltig e-postadress." });
        return;
      }
    }
    if (sections.showCity && !city) {
      res.status(400).json({ ok: false, error: "Ange ort." });
      return;
    }
    if (sections.showPhone && !phone) {
      res.status(400).json({ ok: false, error: "Ange telefonnummer." });
      return;
    }
    if (sections.showOrganization && !organization) {
      res.status(400).json({ ok: false, error: "Ange organisation." });
      return;
    }
    if (!terms) {
      res.status(400).json({ ok: false, error: "Godkänn villkoren." });
      return;
    }

    const allowedFields = await loadCustomFieldsForEvent(eventId);
    const sanitizedFields = sanitizeCustomFields(
      Array.isArray(body.customFields) ? body.customFields : [],
      allowedFields
    );
    const customValidation = validateCustomFields(sanitizedFields, allowedFields);
    if (!customValidation.ok) {
      res.status(400).json({ ok: false, error: customValidation.error });
      return;
    }

    const prices = await loadPricesWithAvailability(eventId);
    let priceName = "Anmälan";
    let priceAmount = 0;
    let maxQuantity = null;
    if (prices.length > 0) {
      const requestedId = String(body.priceId || "").trim();
      const match = prices.find((price) => String(price.id) === requestedId && price.is_active !== false);
      if (!match) {
        res.status(400).json({ ok: false, error: "Välj en giltig biljett." });
        return;
      }
      if (match.remaining != null && match.remaining < 1) {
        res.status(400).json({ ok: false, error: `Biljetten "${match.name}" är slutsåld.` });
        return;
      }
      priceName = match.name;
      priceAmount = Number(match.current_amount ?? match.amount) || 0;
      maxQuantity = match.max_quantity;
    }

    const client = await pool.connect();
    let bookingId = null;
    let orderNumber = "";
    let createdAt = null;
    try {
      await client.query("BEGIN");
      if (maxQuantity != null) {
        const sold = await client.query(
          `
            SELECT COUNT(*)::int AS count
            FROM bookings
            WHERE event_id = $1
              AND ticket = $2
              AND voided_at IS NULL
              AND payment_status IN ('manual', 'paid', 'external')
          `,
          [eventId, priceName]
        );
        if ((sold.rows[0]?.count || 0) >= maxQuantity) {
          await client.query("ROLLBACK");
          res.status(400).json({ ok: false, error: `Biljetten "${priceName}" är slutsåld.` });
          return;
        }
      }
      const inserted = await client.query(
        `
          INSERT INTO bookings (
            event_id, name, last_name, email, city, phone, organization, ticket, other_info, terms,
            payment_status, pris, custom_fields, discount_code, added_manually
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, '', $9, $10, $11, $12, $13, TRUE)
          RETURNING id, created_at
        `,
        [
          eventId,
          fullName,
          lastName,
          email,
          city,
          phone,
          organization,
          priceName,
          terms,
          paidExternally ? "external" : "manual",
          String(priceAmount),
          JSON.stringify(sanitizedFields),
          discountCode
        ]
      );
      bookingId = inserted.rows[0].id;
      createdAt = inserted.rows[0].created_at;
      orderNumber = formatOrderNumber(createdAt);
      await client.query("UPDATE bookings SET order_number = $1 WHERE id = $2", [orderNumber, bookingId]);
      await client.query("COMMIT");
    } catch (dbErr) {
      await client.query("ROLLBACK").catch(() => {});
      throw dbErr;
    } finally {
      client.release();
    }

    await logEventActivity(eventId, "booking_created", {
      orderNumber,
      payload: {
        bookingIds: [bookingId],
        attendeeCount: 1,
        names: [fullName],
        manual: true,
        externalPayment: paidExternally,
        ticket: priceName
      }
    });

    let confirmationSent = false;
    if (email) {
      const eventRowRes = await pool.query("SELECT name, confirmation_note FROM events WHERE id = $1", [eventId]);
      const eventRowForEmail = eventRowRes.rows[0] || {};
      const eventConfirmationNote =
        eventRowForEmail.confirmation_note && String(eventRowForEmail.confirmation_note).trim()
          ? String(eventRowForEmail.confirmation_note).trim()
          : "";
      const sellerInfo = await getSellerInfoForEvent(eventId);
      const sent = await sendReceiptEmail({
        name: fullName,
        email,
        eventId,
        eventName: eventRowForEmail.name || "",
        priceName: prices.length > 0 ? priceName : "",
        priceAmount: prices.length > 0 ? priceAmount : null,
        eventHasPrices: prices.length > 0,
        createdAt,
        sellerName: sellerInfo.name,
        sellerOrgNumber: sellerInfo.orgNumber,
        sellerAddress: sellerInfo.address,
        orderNumber,
        eventConfirmationNote,
        customFields: sanitizedFields,
        manualConfirmation: true
      });
      confirmationSent = sent?.ok === true;
    }

    const baseMessage = paidExternally
      ? "Posten har lagts till. Beloppet ingår inte i totalen och kan inte återbetalas eller betalas ut."
      : "Posten har lagts till manuellt.";
    const emailMessage = !email
      ? ""
      : confirmationSent
        ? ` En bekräftelse har skickats till ${email}.`
        : " Bekräftelsen kunde inte skickas.";

    res.status(201).json({
      ok: true,
      bookingId,
      message: `${baseMessage}${emailMessage}`
    });
  } catch (error) {
    console.error("POST manual booking error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte lägga till posten." });
  }
});

app.get("/admin/bookings/:bookingId/refund-eligibility", requireAdmin, async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isFinite(bookingId) || bookingId <= 0) {
    res.status(400).json({ ok: false, error: "Ogiltigt boknings-id." });
    return;
  }
  try {
    const ctx = await buildBookingRefundContext(bookingId, req.userId);
    if (!ctx.ok) {
      res.status(ctx.status || 400).json({ ok: false, error: ctx.error });
      return;
    }
    res.json({
      ok: true,
      canRefund: true,
      bookingId: ctx.booking.id,
      name: ctx.booking.name,
      email: ctx.booking.email,
      ticket: ctx.booking.ticket,
      ticketPrice: ctx.ticketPrice,
      maxRefundAmount: ctx.maxRefundAmount,
      paymentPaidTotal: ctx.paymentPaidTotal,
      paymentRefundedTotal: ctx.paymentRefundedTotal,
      paymentRemaining: ctx.paymentRemaining,
      sharedCartPayment: ctx.sharedCartPayment,
      cartBookingCount: ctx.cartBookingCount,
      cartNote: ctx.sharedCartPayment
        ? `Kunden betalade ${ctx.cartBookingCount} biljetter i samma Mollie-betalning. Du återbetalar nu bara den här biljettens belopp (max ${ctx.ticketPrice.toFixed(2)} SEK). Övriga biljetter i samma betalning påverkas inte.`
        : null
    });
  } catch (error) {
    console.error("GET refund-eligibility error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte kontrollera återbetalning." });
  }
});

app.get("/admin/bookings/:bookingId/receipt", requireAdmin, async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isFinite(bookingId) || bookingId <= 0) {
    res.status(400).json({ ok: false, error: "Ogiltigt boknings-id." });
    return;
  }
  try {
    const ctx = await buildBookingReceiptContext(bookingId, req.userId);
    if (!ctx.ok) {
      res.status(ctx.status || 400).json({ ok: false, error: ctx.error });
      return;
    }
    res.json({ ok: true, receipt: ctx.receipt });
  } catch (error) {
    console.error("GET booking receipt error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte hämta kvitto." });
  }
});

app.post("/admin/bookings/:bookingId/resend-receipt", requireAdmin, receiptResendLimiter, async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isFinite(bookingId) || bookingId <= 0) {
    res.status(400).json({ ok: false, error: "Ogiltigt boknings-id." });
    return;
  }
  try {
    const ctx = await buildBookingReceiptContext(bookingId, req.userId);
    if (!ctx.ok) {
      res.status(ctx.status || 400).json({ ok: false, error: ctx.error });
      return;
    }
    if (!ctx.receipt.canResend || !ctx.emailPayload.email) {
      res.status(400).json({ ok: false, error: "Bokningen saknar e-postadress." });
      return;
    }
    const sent = await sendReceiptEmail(ctx.emailPayload);
    if (!sent?.ok) {
      res.status(500).json({ ok: false, error: sent?.error || "Kunde inte skicka kvitto." });
      return;
    }
    res.json({
      ok: true,
      message: `Kvittot har skickats till ${ctx.emailPayload.email}.`
    });
  } catch (error) {
    console.error("POST resend receipt error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka kvitto." });
  }
});

app.post("/admin/bookings/:bookingId/refund", requireAdmin, refundLimiter, async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isFinite(bookingId) || bookingId <= 0) {
    res.status(400).json({ ok: false, error: "Ogiltigt boknings-id." });
    return;
  }
  const requestedAmount = parsePrisToNumber(req.body?.amount);
  if (requestedAmount < 0.01) {
    res.status(400).json({ ok: false, error: "Ange ett belopp större än 0." });
    return;
  }

  try {
    const ctx = await buildBookingRefundContext(bookingId, req.userId);
    if (!ctx.ok) {
      res.status(ctx.status || 400).json({ ok: false, error: ctx.error });
      return;
    }
    const amountSek = Math.round(requestedAmount * 100) / 100;
    if (amountSek > ctx.maxRefundAmount + 0.001) {
      res.status(400).json({
        ok: false,
        error: `Beloppet får högst vara biljettpriset (${ctx.ticketPrice.toFixed(2)} SEK) och får inte överstiga återstående betalning (${ctx.maxRefundAmount.toFixed(2)} SEK).`
      });
      return;
    }

    const client = await pool.connect();
    let mollieRefundId = null;
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
        ADVISORY_LOCK_NAMESPACE_PAYOUT_EVENT,
        ctx.booking.event_id
      ]);
      await client.query("SELECT pg_advisory_xact_lock($1, $2)", [
        ADVISORY_LOCK_NAMESPACE_REFUND_BOOKING,
        bookingId
      ]);
      const locked = await client.query(
        `
          SELECT id, pris, refund_amount, refunded_at, payment_status
          FROM bookings
          WHERE id = $1 AND payment_status = 'paid' AND COALESCE(refund_amount, 0) < 0.01
          FOR UPDATE
        `,
        [bookingId]
      );
      if (locked.rowCount === 0) {
        await client.query("ROLLBACK");
        res.status(400).json({
          ok: false,
          error: "Återbetalning har redan gjorts eller bokningen kan inte återbetalas."
        });
        return;
      }
      const lockedBooking = locked.rows[0];
      const ticketPriceLocked = Math.round(parsePrisToNumber(lockedBooking.pris) * 100) / 100;
      if (amountSek > ticketPriceLocked + 0.001) {
        await client.query("ROLLBACK");
        res.status(400).json({
          ok: false,
          error: `Beloppet får högst vara biljettpriset (${ticketPriceLocked.toFixed(2)} SEK).`
        });
        return;
      }
      const priorRefundInTxn = await client.query(
        "SELECT 1 FROM payment_refunds WHERE booking_id = $1 LIMIT 1",
        [bookingId]
      );
      if (priorRefundInTxn.rowCount > 0) {
        await client.query("ROLLBACK");
        res.status(400).json({
          ok: false,
          error: "Återbetalning har redan gjorts för denna biljett. Endast en återbetalning per biljett är tillåten."
        });
        return;
      }

      const payoutLockStatus = await getEventPayoutRefundLockStatus(ctx.booking.event_id, client);
      if (payoutLockStatus) {
        await client.query("ROLLBACK");
        res.status(403).json({ ok: false, error: payoutRefundLockErrorMessage(payoutLockStatus) });
        return;
      }

      const refundRecord = await createMollieRefund(
        ctx.paymentId,
        amountSek,
        `Återbetalning biljett ${bookingId} (${ctx.booking.name || ""})`.trim(),
        { bookingId: String(bookingId), eventId: String(ctx.booking.event_id), userId: String(req.userId) }
      );
      mollieRefundId = refundRecord?.id || refundRecord?.resource || null;
      const fullyRefunded = amountSek >= ticketPriceLocked - 0.001;
      await client.query(
        `
          UPDATE bookings
          SET payment_status = $1,
              refunded_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
              refund_amount = $3,
              mollie_refund_id = $4
          WHERE id = $5
        `,
        [fullyRefunded ? "refunded" : "paid", fullyRefunded, amountSek, mollieRefundId, bookingId]
      );
      await client.query(
        `
          INSERT INTO payment_refunds (booking_id, payment_id, mollie_refund_id, amount_value, currency, created_by_user_id)
          VALUES ($1, $2, $3, $4, $5, $6)
        `,
        [bookingId, ctx.paymentId, mollieRefundId, amountSek, MOLLIE_CURRENCY, req.userId]
      );
      await client.query("COMMIT");
      res.json({
        ok: true,
        refundAmount: amountSek,
        mollieRefundId,
        message: `Återbetalning på ${amountSek.toFixed(2)} SEK har skickats till Mollie.`
      });
    } catch (dbErr) {
      await client.query("ROLLBACK").catch(() => {});
      console.error("POST refund error:", dbErr);
      res.status(500).json({
        ok: false,
        error: dbErr?.message || "Återbetalning misslyckades."
      });
    } finally {
      client.release();
    }
  } catch (error) {
    console.error("POST refund error:", error);
    res.status(500).json({
      ok: false,
      error: error?.message || "Återbetalning misslyckades."
    });
  }
});

app.post("/admin/bookings/:bookingId/void", requireAdmin, async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isFinite(bookingId) || bookingId <= 0) {
    res.status(400).json({ ok: false, error: "Ogiltigt boknings-id." });
    return;
  }
  // Default till makulering; tillåt att ångra via { voided: false }.
  const shouldVoid = req.body?.voided === false ? false : true;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const bookingResult = await client.query(
      `
        SELECT b.id
        FROM bookings b
        INNER JOIN events e ON e.id = b.event_id AND ${eventVisibleToUserCondition("e", "$2")}
        WHERE b.id = $1
        FOR UPDATE
      `,
      [bookingId, req.userId]
    );
    if (bookingResult.rowCount === 0) {
      await client.query("ROLLBACK");
      res.status(404).json({ ok: false, error: "Bokning hittades inte." });
      return;
    }
    if (shouldVoid) {
      await client.query(
        `UPDATE bookings SET voided_at = NOW(), voided_by_user_id = $2 WHERE id = $1`,
        [bookingId, req.userId]
      );
    } else {
      await client.query(
        `UPDATE bookings SET voided_at = NULL, voided_by_user_id = NULL WHERE id = $1`,
        [bookingId]
      );
    }
    await client.query("COMMIT");
    res.json({
      ok: true,
      voided: shouldVoid,
      message: shouldVoid
        ? "Anmälan har makulerats."
        : "Makuleringen har ångrats."
    });
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("POST void booking error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte uppdatera makulering." });
  } finally {
    client.release();
  }
});

const CHECKIN_PIN_ATTEMPTS = 10;

const checkInPinLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många försök. Vänta en stund." }
});
const checkInMailLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: "För många utskick. Försök igen om en stund." }
});

const newCheckInPin = () => String(crypto.randomInt(0, 10000)).padStart(4, "0");
const newCheckInToken = () => crypto.randomBytes(24).toString("base64url");

const addDateOnlyDays = (isoDate, days) => {
  const [year, month, day] = isoDate.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const checkInWindowState = (startDate, endDate, today) => {
  const start = startDate || endDate;
  const end = endDate || startDate;
  if (!start || !end || !today) return { state: "undated" };
  const opensOn = addDateOnlyDays(start, -2);
  if (today < opensOn) return { state: "early", opensOn, closesOn: end };
  if (today > end) return { state: "ended", opensOn, closesOn: end };
  return { state: "open", opensOn, closesOn: end };
};

const checkInWindowMessage = (windowState) => {
  if (windowState?.state === "early") {
    return "Incheckningen är inte öppen ännu. Länken fungerar från två dagar före eventet.";
  }
  if (windowState?.state === "ended") {
    return "Länken har gått ut. Den gäller inte dagen efter eventet.";
  }
  if (windowState?.state === "undated" || windowState?.state === "missing") {
    return "Incheckningen kan inte öppnas eftersom eventet saknar datum.";
  }
  return "";
};

async function loadCheckInWindow(eventId) {
  const result = await pool.query(
    `
      SELECT event_start_date, event_end_date,
             (NOW() AT TIME ZONE '${ANALYTICS_TZ}')::date AS today
      FROM events
      WHERE id = $1
    `,
    [eventId]
  );
  const row = result.rows[0];
  if (!row) return { state: "missing" };
  return checkInWindowState(
    toDateOnlyString(row.event_start_date),
    toDateOnlyString(row.event_end_date),
    toDateOnlyString(row.today)
  );
}

const rejectCheckInWindow = (res, windowState) => {
  if (windowState?.state === "open") return false;
  res.status(403).json({ ok: false, error: checkInWindowMessage(windowState) });
  return true;
};

const pinsMatch = (stored, given) => {
  const left = Buffer.from(String(stored || ""));
  const right = Buffer.from(String(given ?? "").trim());
  if (left.length === 0 || left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
};

const checkInAccessPayload = (row) => ({
  ok: true,
  path: `/check-in/${row.token}`,
  pin: row.pin,
  locked: row.locked === true,
  failedAttempts: Number(row.failed_attempts) || 0,
  attemptsLeft: row.locked ? 0 : Math.max(0, CHECKIN_PIN_ATTEMPTS - (Number(row.failed_attempts) || 0))
});

async function regenerateCheckInAccess(eventId) {
  const token = newCheckInToken();
  const pin = newCheckInPin();
  const result = await pool.query(
    `
      INSERT INTO event_checkin_access (event_id, token, pin, failed_attempts, locked, updated_at)
      VALUES ($1, $2, $3, 0, FALSE, NOW())
      ON CONFLICT (event_id) DO UPDATE
        SET token = EXCLUDED.token,
            pin = EXCLUDED.pin,
            failed_attempts = 0,
            locked = FALSE,
            updated_at = NOW()
      RETURNING token, pin, failed_attempts, locked
    `,
    [eventId, token, pin]
  );
  return result.rows[0];
}

async function ensureCheckInAccess(eventId) {
  const existing = await pool.query(
    "SELECT token, pin, failed_attempts, locked FROM event_checkin_access WHERE event_id = $1",
    [eventId]
  );
  if (existing.rowCount > 0) return existing.rows[0];
  return regenerateCheckInAccess(eventId);
}

const requireCheckInSession = async (req, res, next) => {
  if (!JWT_SECRET) {
    res.status(500).json({ ok: false, error: "JWT_SECRET is not set" });
    return;
  }
  const header = req.headers.authorization || "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
  const linkToken = String(req.params.token || "");
  if (!bearer || !linkToken) {
    res.status(401).json({ ok: false, error: "Logga in med pinkoden igen." });
    return;
  }
  try {
    const payload = jwt.verify(bearer, JWT_SECRET);
    if (payload?.role !== "checkin" || payload.accessToken !== linkToken) {
      res.status(401).json({ ok: false, error: "Logga in med pinkoden igen." });
      return;
    }
    const row = await pool.query(
      "SELECT event_id, locked FROM event_checkin_access WHERE token = $1",
      [linkToken]
    );
    if (row.rowCount === 0 || Number(row.rows[0].event_id) !== Number(payload.eventId)) {
      res.status(401).json({ ok: false, error: "Länken har gått ut. Fråga efter en ny giltig länk." });
      return;
    }
    if (row.rows[0].locked) {
      res.status(423).json({ ok: false, error: "Länken är låst. Be arrangören skapa en ny länk." });
      return;
    }
    if (rejectCheckInWindow(res, await loadCheckInWindow(row.rows[0].event_id))) return;
    req.checkInEventId = row.rows[0].event_id;
    next();
  } catch {
    res.status(401).json({ ok: false, error: "Logga in med pinkoden igen." });
  }
};

app.get("/admin/events/:id/check-in-access", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.params.id, req.userId, res);
  if (!eventId) return;
  try {
    const row = await ensureCheckInAccess(eventId);
    res.json(checkInAccessPayload(row));
  } catch (error) {
    console.error("GET check-in-access error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte läsa incheckningslänken." });
  }
});

app.post("/admin/events/:id/check-in-access", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.params.id, req.userId, res);
  if (!eventId) return;
  try {
    const row = await regenerateCheckInAccess(eventId);
    res.json(checkInAccessPayload(row));
  } catch (error) {
    console.error("POST check-in-access error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skapa en ny länk." });
  }
});

const checkInMailOrigin = (req) => {
  const origin = String(req.get("origin") || "").replace(/\/+$/, "");
  if (origin && (!allowedOrigins.length || allowedOrigins.includes(origin))) return origin;
  return String(primaryFrontendUrl || "").replace(/\/+$/, "");
};

app.post("/admin/events/:id/check-in-access/email", requireAdmin, checkInMailLimiter, async (req, res) => {
  const eventId = await ensureEventOwnership(req.params.id, req.userId, res);
  if (!eventId) return;
  const email = String(req.body?.email || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    res.status(400).json({ ok: false, error: "Ange en giltig e-postadress." });
    return;
  }
  if (!resend || !RESEND_FROM) {
    res.status(500).json({ ok: false, error: "E-post är inte konfigurerat." });
    return;
  }
  const origin = checkInMailOrigin(req);
  if (!origin) {
    res.status(500).json({ ok: false, error: "FRONTEND_URL is not set" });
    return;
  }
  try {
    const row = await ensureCheckInAccess(eventId);
    const eventResult = await pool.query("SELECT name FROM events WHERE id = $1", [eventId]);
    const eventName = String(eventResult.rows[0]?.name || "Event").replace(/[\r\n]+/g, " ").trim() || "Event";
    const link = `${origin}/check-in/${row.token}`;
    const lockedNote = row.locked
      ? "Länken är låst efter för många felaktiga försök. Be arrangören skapa en ny länk och pinkod."
      : "Öppna länken och fyll i pinkoden. Därefter kan du skanna QR-koder i dörren.";
    const subject = `Incheckning – ${eventName}`;
    const text = [
      "Hej!",
      "",
      `Du kan checka in deltagare på ${eventName}.`,
      "",
      `Länk: ${link}`,
      `Pinkod: ${row.pin}`,
      "",
      lockedNote,
      "Länken ger bara incheckning för det här eventet.",
      "Länken fungerar från två dagar före eventet och till och med eventets sista dag. Dagen efter fungerar den inte.",
      "",
      "Vänliga hälsningar,",
      "Kyrkevent.se"
    ].join("\n");
    const sent = await resend.emails.send({
      from: RESEND_FROM,
      to: email,
      subject,
      text,
      html: `
        <p>Hej!</p>
        <p>Du kan checka in deltagare på <strong>${escapeHtml(eventName)}</strong>.</p>
        <p><strong>Länk:</strong> <a href="${escapeHtml(link)}">${escapeHtml(link)}</a><br/>
        <strong>Pinkod:</strong> <span style="font-size:24px;letter-spacing:0.18em;font-weight:700;">${escapeHtml(row.pin)}</span></p>
        <p>${escapeHtml(lockedNote)}</p>
        <p>Länken ger bara incheckning för det här eventet.</p>
        <p>Länken fungerar från två dagar före eventet och till och med eventets sista dag. Dagen efter fungerar den inte.</p>
        <p>Vänliga hälsningar,<br/>Kyrkevent.se</p>
      `
    });
    if (sent?.error) {
      console.error("POST check-in-access email error:", sent.error);
      res.status(500).json({ ok: false, error: "Kunde inte skicka e-posten." });
      return;
    }
    res.json({ ok: true, email });
  } catch (error) {
    console.error("POST check-in-access email error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte skicka e-posten." });
  }
});

app.get("/check-in/:token", async (req, res) => {
  try {
    const row = await pool.query(
      `
        SELECT a.locked, a.failed_attempts, a.event_id, e.name,
               e.event_start_date, e.event_end_date,
               (NOW() AT TIME ZONE '${ANALYTICS_TZ}')::date AS today
        FROM event_checkin_access a
        JOIN events e ON e.id = a.event_id
        WHERE a.token = $1
      `,
      [req.params.token]
    );
    if (row.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Länken har gått ut. Fråga efter en ny giltig länk." });
      return;
    }
    const item = row.rows[0];
    const windowState = checkInWindowState(
      toDateOnlyString(item.event_start_date),
      toDateOnlyString(item.event_end_date),
      toDateOnlyString(item.today)
    );
    if (windowState.state !== "open") {
      res.status(403).json({
        ok: false,
        eventName: item.name || "Event",
        error: checkInWindowMessage(windowState)
      });
      return;
    }
    const locked = item.locked === true;
    res.json({
      ok: true,
      eventName: item.name || "Event",
      locked,
      attemptsLeft: locked ? 0 : Math.max(0, CHECKIN_PIN_ATTEMPTS - (Number(item.failed_attempts) || 0))
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte öppna incheckningen." });
  }
});

app.post("/check-in/:token/pin", checkInPinLimiter, async (req, res) => {
  const linkToken = String(req.params.token || "");
  const given = String(req.body?.pin ?? "").trim();
  try {
    const found = await pool.query(
      "SELECT event_id, pin, locked FROM event_checkin_access WHERE token = $1",
      [linkToken]
    );
    if (found.rowCount === 0) {
      res.status(404).json({ ok: false, error: "Länken har gått ut. Fråga efter en ny giltig länk." });
      return;
    }
    const row = found.rows[0];
    if (rejectCheckInWindow(res, await loadCheckInWindow(row.event_id))) return;
    if (row.locked) {
      res.status(423).json({
        ok: false,
        locked: true,
        attemptsLeft: 0,
        error: "Länken är låst. Be arrangören skapa en ny länk."
      });
      return;
    }
    if (!pinsMatch(row.pin, given)) {
      const updated = await pool.query(
        `
          UPDATE event_checkin_access
          SET failed_attempts = failed_attempts + 1,
              locked = failed_attempts + 1 >= $2,
              updated_at = NOW()
          WHERE token = $1 AND locked = FALSE
          RETURNING failed_attempts, locked
        `,
        [linkToken, CHECKIN_PIN_ATTEMPTS]
      );
      const next = updated.rows[0];
      const locked = next?.locked === true;
      const attemptsLeft = locked ? 0 : Math.max(0, CHECKIN_PIN_ATTEMPTS - (Number(next?.failed_attempts) || 0));
      res.status(locked ? 423 : 401).json({
        ok: false,
        locked,
        attemptsLeft,
        error: locked ? "För många felaktiga försök. Be arrangören skapa en ny länk." : "Fel pinkod."
      });
      return;
    }
    const cleared = await pool.query(
      `
        UPDATE event_checkin_access
        SET failed_attempts = 0, updated_at = NOW()
        WHERE token = $1 AND locked = FALSE
        RETURNING event_id
      `,
      [linkToken]
    );
    if (cleared.rowCount === 0) {
      res.status(423).json({
        ok: false,
        locked: true,
        attemptsLeft: 0,
        error: "Länken är låst. Be arrangören skapa en ny länk."
      });
      return;
    }
    if (!JWT_SECRET) {
      res.status(500).json({ ok: false, error: "JWT_SECRET is not set" });
      return;
    }
    const session = jwt.sign(
      { role: "checkin", eventId: cleared.rows[0].event_id, accessToken: linkToken },
      JWT_SECRET,
      { expiresIn: "18h" }
    );
    res.json({ ok: true, session });
  } catch (error) {
    console.error("POST check-in pin error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte logga in." });
  }
});

async function sendCheckInScan(res, eventId, body) {
  try {
    const normalized = normalizeQrOrderNumber(body?.raw ?? body?.text ?? "");
    if (!normalized) {
      res.status(400).json({ ok: false, error: "Ogiltig QR-kod." });
      return;
    }
    const [result, formFields] = await Promise.all([
      pool.query(
        `
          SELECT b.id, b.name, b.ticket, b.checked_in_at, b.custom_fields,
                 ${BOOKING_RESOLVED_ORDER_EXPR} AS resolved_order
          FROM bookings b
          WHERE b.event_id = $1
            AND ${BOOKING_RESOLVED_ORDER_EXPR} = $2
          ORDER BY b.name ASC NULLS LAST, b.id ASC
        `,
        [eventId, normalized]
      ),
      loadCheckInFormFields(eventId)
    ]);
    if (result.rowCount === 0) {
      res.json({ ok: false, error: "biljett finns ej" });
      return;
    }
    const matches = result.rows.map((row) => ({
      ...mapCheckInMatchRow(row, formFields),
      orderNumber: normalized
    }));
    res.json({ ok: true, matches });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Incheckning misslyckades." });
  }
}

async function sendCheckInSearch(res, eventId, body) {
  try {
    const query = String(body?.query ?? "").trim();
    if (query.length < 2) {
      res.status(400).json({ ok: false, error: "Ange minst 2 tecken." });
      return;
    }
    const escaped = query.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
    const likePattern = `%${escaped}%`;
    const digitsOnly = query.replace(/\D/g, "");
    const conditions = [
      "b.name ILIKE $2 ESCAPE '\\'",
      "COALESCE(b.email, '') ILIKE $2 ESCAPE '\\'",
      "COALESCE(b.ticket, '') ILIKE $2 ESCAPE '\\'",
      `${BOOKING_RESOLVED_ORDER_EXPR} ILIKE $2 ESCAPE '\\'`
    ];
    const params = [eventId, likePattern];
    if (digitsOnly.length >= 4) {
      const digitPattern = `%${digitsOnly.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_")}%`;
      conditions.push(`${BOOKING_RESOLVED_ORDER_EXPR} LIKE $${params.length + 1} ESCAPE '\\'`);
      params.push(digitPattern);
    }
    const [result, formFields] = await Promise.all([
      pool.query(
        `
          SELECT b.id, b.name, b.ticket, b.checked_in_at, b.custom_fields,
                 ${BOOKING_RESOLVED_ORDER_EXPR} AS resolved_order
          FROM bookings b
          WHERE b.event_id = $1
            AND (${conditions.join(" OR ")})
          ORDER BY b.name ASC NULLS LAST, b.id ASC
          LIMIT 25
        `,
        params
      ),
      loadCheckInFormFields(eventId)
    ]);
    if (result.rowCount === 0) {
      res.json({ ok: false, error: "ingen träff" });
      return;
    }
    res.json({ ok: true, matches: result.rows.map((row) => mapCheckInMatchRow(row, formFields)) });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Sökning misslyckades." });
  }
}

async function sendCheckInStats(res, eventId) {
  try {
    const counts = await loadCheckInCounts(eventId);
    res.json({ ok: true, ...counts });
  } catch (error) {
    console.error("GET check-in stats error:", error);
    res.status(500).json({ ok: false, error: "Kunde inte läsa incheckningsantalet." });
  }
}

async function sendCheckInConfirm(res, eventId, body) {
  try {
    const bodyIds = body?.bookingIds;
    const singleId = body?.bookingId;
    let bookingIds =
      Array.isArray(bodyIds) && bodyIds.length > 0
        ? bodyIds.map((id) => Number(id)).filter((n) => Number.isFinite(n) && n > 0)
        : Number.isFinite(Number(singleId)) && Number(singleId) > 0
          ? [Number(singleId)]
          : [];
    bookingIds = [...new Set(bookingIds)];
    if (bookingIds.length === 0) {
      res.status(400).json({ ok: false, error: "Saknar bokning(ar)." });
      return;
    }
    const result = await pool.query(
      `
        UPDATE bookings
        SET checked_in_at = COALESCE(checked_in_at, NOW())
        WHERE event_id = $1 AND id = ANY($2::int[])
        RETURNING id, checked_in_at
      `,
      [eventId, bookingIds]
    );
    if (result.rowCount !== bookingIds.length) {
      res.status(404).json({ ok: false, error: "En eller fler bokningar hittades inte för detta event." });
      return;
    }
    let counts = {};
    try {
      counts = await loadCheckInCounts(eventId);
    } catch {
      counts = {};
    }
    res.json({
      ok: true,
      count: result.rowCount,
      rows: result.rows.map((row) => ({ id: row.id, checkedInAt: row.checked_in_at })),
      ...counts
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte checka in." });
  }
}

const runOwnedCheckIn = async (req, res, send) => {
  const eventId = await ensureEventOwnership(req.params.eventId, req.userId, res);
  if (!eventId) return;
  await send(res, eventId, req.body);
};

app.get("/admin/events/:eventId/check-in/stats", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.params.eventId, req.userId, res);
  if (!eventId) return;
  await sendCheckInStats(res, eventId);
});
app.post("/admin/events/:eventId/check-in/scan", requireAdmin, (req, res) => runOwnedCheckIn(req, res, sendCheckInScan));
app.post("/admin/events/:eventId/check-in/search", requireAdmin, (req, res) => runOwnedCheckIn(req, res, sendCheckInSearch));
app.post("/admin/events/:eventId/check-in/confirm", requireAdmin, (req, res) => runOwnedCheckIn(req, res, sendCheckInConfirm));

app.get("/check-in/:token/stats", requireCheckInSession, (req, res) => sendCheckInStats(res, req.checkInEventId));
app.post("/check-in/:token/scan", requireCheckInSession, (req, res) => sendCheckInScan(res, req.checkInEventId, req.body));
app.post("/check-in/:token/search", requireCheckInSession, (req, res) => sendCheckInSearch(res, req.checkInEventId, req.body));
app.post("/check-in/:token/confirm", requireCheckInSession, (req, res) => sendCheckInConfirm(res, req.checkInEventId, req.body));

const toCsvRow = (values) =>
  values
    .map((value) => {
      if (value === null || value === undefined) {
        return "";
      }
      const text = String(value);
      if (/[",\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
      }
      return text;
    })
    .join(",");

const applyVoidedExcelRowStyles = (worksheet, voidedFlags, columnCount) => {
  voidedFlags.forEach((isVoided, dataRowIndex) => {
    if (!isVoided) return;
    const rowIndex = dataRowIndex + 1;
    for (let col = 0; col < columnCount; col++) {
      const cellRef = xlsx.utils.encode_cell({ r: rowIndex, c: col });
      if (!worksheet[cellRef]) continue;
      worksheet[cellRef].s = {
        font: { strike: true, color: { rgb: "FF777777" } }
      };
    }
  });
};

const exportBookingPaymentLabel = (row) => {
  const status = String(row?.payment_status || "").toLowerCase();
  if (status === "external") return "Betald externt";
  if (row?.added_manually === true && status === "manual") return "Manuell";
  return row?.payment_status || "";
};

app.get("/admin/bookings/export", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const result = await pool.query(
      "SELECT id, name, email, city, phone, organization, ticket, terms, payment_status, pris, discount_code, created_at, added_manually FROM bookings WHERE event_id = $1 ORDER BY created_at DESC",
      [eventId]
    );
    const header = [
      "ID",
      "Namn",
      "Email",
      "Stad",
      "Telnr",
      "Organisation",
      "Villkor",
      "Betalning",
      "Pris",
      "Rabattkod",
      "Skapad"
    ];
    const rows = result.rows.map((row) =>
      toCsvRow([
        row.id,
        row.name,
        row.email,
        row.city,
        row.phone,
        row.organization,
        row.terms ? "Ja" : "Nej",
        exportBookingPaymentLabel(row),
        row.pris || "",
        row.discount_code || "",
        row.created_at ? new Date(row.created_at).toLocaleString("sv-SE") : ""
      ])
    );
    const csv = [toCsvRow(header), ...rows].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="bookings-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    res.send(csv);
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to export bookings" });
  }
});

const FORM_STATS_TYPE_LABELS = {
  checkbox: "Kryssruta",
  checkbox_multi: "Flerval",
  select: "Rullgardin",
  radio: "Radioknappar",
  text: "Text",
  textarea: "Text"
};

const FORM_STATS_DONUT_COLORS = [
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

const FORM_STATS_CHOICE_TYPES = new Set(["checkbox", "checkbox_multi", "select", "radio"]);
const FORM_STATS_FOOTER_RESERVE = 62;
const FORM_STATS_LOGO_PATH = path.resolve(__dirname, "..", "..", "frontend", "public", "kyrkevent2.png");
const FORM_STATS_ARC_KAPPA = 4 * ((Math.sqrt(2) - 1) / 3);

const formStatsEntry = (booking, fieldId) => {
  const entries = Array.isArray(booking?.custom_fields) ? booking.custom_fields : [];
  return entries.find((entry) => String(entry?.id) === String(fieldId)) || null;
};

const formStatsMatchKey = (counts, value) => {
  const text = String(value || "").trim();
  if (!text) return "";
  const existing = [...counts.keys()].find(
    (option) => option.toLocaleLowerCase("sv") === text.toLocaleLowerCase("sv")
  );
  return existing || text;
};

const formStatsRowsForField = (field, bookings) => {
  const total = bookings.length;
  const withPercent = (rows) =>
    rows.map((row) => ({
      ...row,
      percent: total > 0 ? Math.round((row.count / total) * 100) : 0
    }));

  if (field.field_type === "checkbox") {
    let checked = 0;
    for (const booking of bookings) {
      if (formStatsEntry(booking, field.id)?.value === true) checked += 1;
    }
    return {
      note: "",
      rows: withPercent([
        { name: "Ikryssad", count: checked },
        { name: "Inte ikryssad", count: Math.max(0, total - checked) }
      ])
    };
  }

  if (field.field_type === "select" || field.field_type === "radio") {
    const defined = parseChoiceOptions(field.choice_options, field.field_type === "select" ? 50 : 20);
    const counts = new Map(defined.map((option) => [option, 0]));
    let none = 0;
    for (const booking of bookings) {
      const key = formStatsMatchKey(counts, formStatsEntry(booking, field.id)?.value);
      if (!key) {
        none += 1;
        continue;
      }
      if (!counts.has(key)) counts.set(key, 0);
      counts.set(key, counts.get(key) + 1);
    }
    const rows = [...counts.entries()].map(([name, count]) => ({ name, count }));
    if (none > 0) rows.push({ name: "Inget valt", count: none });
    return { note: "", rows: withPercent(rows) };
  }

  if (field.field_type === "checkbox_multi") {
    const defined = parseChoiceOptions(field.choice_options);
    const counts = new Map(defined.map((option) => [option, 0]));
    let none = 0;
    for (const booking of bookings) {
      const raw = formStatsEntry(booking, field.id)?.value;
      const picked = Array.isArray(raw) ? raw.map((item) => String(item || "").trim()).filter(Boolean) : [];
      if (picked.length === 0) {
        none += 1;
        continue;
      }
      const seen = new Set();
      for (const value of picked) {
        const key = formStatsMatchKey(counts, value);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        if (!counts.has(key)) counts.set(key, 0);
        counts.set(key, counts.get(key) + 1);
      }
    }
    const rows = [...counts.entries()].map(([name, count]) => ({ name, count }));
    if (none > 0) rows.push({ name: "Inget valt", count: none });
    return {
      note: "En person kan räknas i flera alternativ, så andelarna kan bli mer än 100 % tillsammans.",
      rows: withPercent(rows)
    };
  }

  const counts = new Map();
  let none = 0;
  for (const booking of bookings) {
    const raw = formStatsEntry(booking, field.id)?.value;
    const text = Array.isArray(raw)
      ? raw.map((item) => String(item || "").trim()).filter(Boolean).join(", ")
      : String(raw ?? "").trim();
    if (!text) {
      none += 1;
      continue;
    }
    const key = formStatsMatchKey(counts, text);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const rows = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "sv"));
  if (none > 0) rows.push({ name: "Inget svar", count: none });
  return { note: "", rows: withPercent(rows) };
};

const formStatsPdfFilename = (name) => {
  const base = String(name || "event")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `formularsvar-${base || "event"}.pdf`;
};

const appendFormStatsArc = (doc, x, y, radius, startAngle, endAngle) => {
  const twoPi = Math.PI * 2;
  const halfPi = Math.PI / 2;
  let deltaAng = endAngle - startAngle;
  if (Math.abs(deltaAng) > twoPi) deltaAng = Math.sign(deltaAng || 1) * twoPi;
  const numSegs = Math.max(1, Math.ceil(Math.abs(deltaAng) / halfPi));
  const segAng = deltaAng / numSegs;
  const handleLen = (segAng / halfPi) * FORM_STATS_ARC_KAPPA * radius;
  let curAng = startAngle;
  let deltaX = -Math.sin(curAng) * handleLen;
  let deltaY = Math.cos(curAng) * handleLen;
  let ax = x + Math.cos(curAng) * radius;
  let ay = y + Math.sin(curAng) * radius;
  doc.lineTo(ax, ay);
  for (let index = 0; index < numSegs; index += 1) {
    const cp1x = ax + deltaX;
    const cp1y = ay + deltaY;
    curAng += segAng;
    ax = x + Math.cos(curAng) * radius;
    ay = y + Math.sin(curAng) * radius;
    deltaX = -Math.sin(curAng) * handleLen;
    deltaY = Math.cos(curAng) * handleLen;
    doc.bezierCurveTo(cp1x, cp1y, ax - deltaX, ay - deltaY, ax, ay);
  }
};

const drawFormStatsDonut = (doc, cx, cy, slices) => {
  const outer = 48;
  const inner = 31;
  const total = slices.reduce((sum, row) => sum + row.count, 0);
  if (total <= 0) return;
  const gap = slices.length > 1 ? 0.05 : 0;
  let angle = -Math.PI / 2;
  slices.forEach((slice, index) => {
    const sweep = (slice.count / total) * Math.PI * 2;
    const pad = Math.min(gap, sweep * 0.28);
    const start = angle + pad / 2;
    const end = angle + sweep - pad / 2;
    angle += sweep;
    if (end - start < 0.02) return;
    doc.save();
    doc.fillColor(FORM_STATS_DONUT_COLORS[index % FORM_STATS_DONUT_COLORS.length]);
    doc.moveTo(cx + Math.cos(start) * outer, cy + Math.sin(start) * outer);
    appendFormStatsArc(doc, cx, cy, outer, start, end);
    doc.lineTo(cx + Math.cos(end) * inner, cy + Math.sin(end) * inner);
    appendFormStatsArc(doc, cx, cy, inner, end, start);
    doc.closePath();
    doc.fill();
    doc.restore();
  });
};

function writeFormStatsPdf(doc, { eventName, fields, bookings }) {
  const margin = 48;
  const pageWidth = doc.page.width - margin * 2;
  const labelWidth = pageWidth - 150;
  const countWidth = 70;
  const contentBottom = () => doc.page.height - FORM_STATS_FOOTER_RESERVE;
  const generated = new Date().toLocaleString("sv-SE", { dateStyle: "long", timeStyle: "short" });
  const answerFields = fields.filter(
    (field) => field.field_type !== "paragraph" && field.field_type !== "linebreak"
  );

  const drawHeader = () => {
    doc.save();
    doc.rect(0, 0, doc.page.width, 78).fill("#66788d");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(20).text("Formulärsvar", margin, 24, {
      width: pageWidth,
      lineBreak: false
    });
    doc.font("Helvetica").fontSize(11).text(eventName || "Event", margin, 48, {
      width: pageWidth,
      lineBreak: false
    });
    doc.restore();
    doc.y = 96;
    doc.fillColor("#64748b").font("Helvetica").fontSize(10);
    doc.text(`${bookings.length.toLocaleString("sv-SE")} anmälningar. Makulerade räknas inte.`, margin, doc.y, {
      width: pageWidth
    });
    doc.text(`Extra fält. Skapad ${generated}.`, margin, doc.y + 2, { width: pageWidth });
    doc.moveDown(1.2);
    doc.fillColor("#1e293b");
  };

  const ensureSpace = (height, onNewPage) => {
    if (doc.y + height <= contentBottom()) return;
    doc.addPage();
    drawHeader();
    if (onNewPage) onNewPage();
  };

  drawHeader();

  if (answerFields.length === 0) {
    doc.font("Helvetica").fontSize(12).fillColor("#334155");
    doc.text("Formuläret har inga extra fält som samlar svar.", margin, doc.y, { width: pageWidth });
    return;
  }

  answerFields.forEach((field, index) => {
    const stats = formStatsRowsForField(field, bookings);
    const typeLabel = FORM_STATS_TYPE_LABELS[field.field_type] || "Text";
    ensureSpace(88);
    if (index > 0) doc.moveDown(0.6);
    doc.font("Helvetica-Bold").fontSize(14).fillColor("#1e293b");
    doc.text(String(field.label || "Fält"), margin, doc.y, { width: pageWidth });
    doc.font("Helvetica").fontSize(10).fillColor("#64748b");
    doc.text(typeLabel, margin, doc.y + 1, { width: pageWidth });
    if (stats.note) {
      doc.text(stats.note, margin, doc.y + 1, { width: pageWidth });
    }
    doc.moveDown(0.4);

    const slices = stats.rows.filter((row) => row.count > 0);
    const drewChart = FORM_STATS_CHOICE_TYPES.has(field.field_type) && slices.length > 0;
    if (drewChart) {
      const chartSize = 118;
      ensureSpace(chartSize + 12);
      const chartTop = doc.y;
      const cx = margin + chartSize / 2;
      const cy = chartTop + chartSize / 2;
      drawFormStatsDonut(doc, cx, cy, slices);
      const lead = slices.reduce((best, row) => (row.count > best.count ? row : best), slices[0]);
      const centerName = String(lead.name || "");
      const shortName = centerName.length > 16 ? `${centerName.slice(0, 15)}…` : centerName;
      doc.fillColor("#1e293b").font("Helvetica-Bold").fontSize(11);
      doc.text(`${lead.percent} %`, cx - 30, cy - 12, { width: 60, align: "center", lineBreak: false });
      doc.fillColor("#64748b").font("Helvetica").fontSize(7);
      doc.text(shortName, cx - 34, cy + 3, { width: 68, align: "center", lineBreak: false });

      const legendX = margin + chartSize + 16;
      const legendWidth = pageWidth - chartSize - 16;
      const nameWidth = Math.max(80, legendWidth - 96);
      let legendY = chartTop;
      stats.rows.forEach((row) => {
        doc.font("Helvetica").fontSize(9);
        const nameHeight = doc.heightOfString(String(row.name || ""), { width: nameWidth });
        const rowHeight = Math.max(16, nameHeight + 2);
        if (legendY + rowHeight > contentBottom()) {
          doc.addPage();
          drawHeader();
          legendY = doc.y;
        }
        const sliceIndex = slices.findIndex((slice) => slice.name === row.name);
        const swatch = sliceIndex >= 0 ? FORM_STATS_DONUT_COLORS[sliceIndex % FORM_STATS_DONUT_COLORS.length] : "#e2e8f0";
        doc.save();
        doc.roundedRect(legendX, legendY + 2, 8, 8, 2).fill(swatch);
        doc.restore();
        doc.fillColor("#334155").font("Helvetica-Bold").fontSize(9);
        doc.text(row.count.toLocaleString("sv-SE"), legendX + 14, legendY, {
          width: 28,
          align: "right",
          lineBreak: false
        });
        doc.fillColor("#1e293b").font("Helvetica").fontSize(9);
        doc.text(String(row.name || ""), legendX + 48, legendY, { width: nameWidth });
        const nameBottom = doc.y;
        doc.fillColor("#64748b").font("Helvetica").fontSize(9);
        doc.text(`${row.percent} %`, legendX + legendWidth - 42, legendY, {
          width: 42,
          align: "right",
          lineBreak: false
        });
        legendY = Math.max(nameBottom, legendY + rowHeight) + 4;
      });
      doc.y = Math.max(chartTop + chartSize + 8, legendY + 6);
    }

    if (drewChart) return;

    const drawTableHeader = () => {
      const top = doc.y;
      doc.save();
      doc.rect(margin, top, pageWidth, 22).fill("#f1f5f9");
      doc.restore();
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#475569");
      doc.text("Svar", margin + 8, top + 6, { width: labelWidth - 8 });
      doc.text("Antal", margin + labelWidth, top + 6, { width: countWidth, align: "right" });
      doc.text("Andel", margin + labelWidth + countWidth, top + 6, { width: 72, align: "right" });
      doc.y = top + 22;
    };

    ensureSpace(44);
    drawTableHeader();

    stats.rows.forEach((row, rowIndex) => {
      doc.font("Helvetica").fontSize(10);
      const nameHeight = doc.heightOfString(row.name, { width: labelWidth - 16 });
      const rowHeight = Math.max(22, nameHeight + 10);
      ensureSpace(rowHeight + 8, drawTableHeader);
      const top = doc.y;
      if (rowIndex % 2 === 1) {
        doc.save();
        doc.rect(margin, top, pageWidth, rowHeight).fill("#f8fafc");
        doc.restore();
      }
      doc.fillColor("#1e293b").font("Helvetica").fontSize(10);
      doc.text(row.name, margin + 8, top + 5, { width: labelWidth - 16 });
      doc.text(row.count.toLocaleString("sv-SE"), margin + labelWidth, top + 5, {
        width: countWidth,
        align: "right"
      });
      doc.text(`${row.percent} %`, margin + labelWidth + countWidth, top + 5, {
        width: 72,
        align: "right"
      });
      doc.y = top + rowHeight;
      doc.save();
      doc.moveTo(margin, doc.y).lineTo(margin + pageWidth, doc.y).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
      doc.restore();
    });
  });
}

function drawFormStatsFooter(doc) {
  if (!fs.existsSync(FORM_STATS_LOGO_PATH)) return;
  const range = doc.bufferedPageRange();
  const logoWidth = 96;
  for (let index = range.start; index < range.start + range.count; index += 1) {
    doc.switchToPage(index);
    const x = (doc.page.width - logoWidth) / 2;
    const y = doc.page.height - 50;
    doc.image(FORM_STATS_LOGO_PATH, x, y, { width: logoWidth });
  }
}

function createFormStatsPdfBuffer(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      bufferPages: true,
      margins: { top: 48, left: 48, right: 48, bottom: FORM_STATS_FOOTER_RESERVE }
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      writeFormStatsPdf(doc, data);
      drawFormStatsFooter(doc);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

app.get("/admin/events/:id/form-stats.pdf", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.params.id, req.userId, res);
  if (!eventId) return;
  try {
    const eventResult = await pool.query("SELECT name FROM events WHERE id = $1", [eventId]);
    const fieldsResult = await pool.query(
      `
        SELECT id, label, field_type, choice_options
        FROM event_custom_fields
        WHERE event_id = $1
        ORDER BY position ASC, id ASC
      `,
      [eventId]
    );
    const bookingsResult = await pool.query(
      "SELECT custom_fields, voided_at FROM bookings WHERE event_id = $1",
      [eventId]
    );
    const bookings = bookingsResult.rows
      .filter((row) => !row.voided_at)
      .map((row) => {
        let customFields = row.custom_fields;
        if (typeof customFields === "string") {
          try {
            customFields = JSON.parse(customFields);
          } catch {
            customFields = [];
          }
        }
        return { ...row, custom_fields: customFields };
      });
    const pdf = await createFormStatsPdfBuffer({
      eventName: eventResult.rows[0]?.name || "Event",
      fields: fieldsResult.rows,
      bookings
    });
    const filename = formStatsPdfFilename(eventResult.rows[0]?.name);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(pdf);
  } catch (error) {
    console.error("GET /admin/events/:id/form-stats.pdf error:", error);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Kunde inte skapa PDF." });
    }
  }
});

app.get("/admin/events/:id/participant-count", requireAdmin, async (req, res) => {
  const { id } = req.params;
  const eventId = await ensureEventOwnership(id, req.userId, res);
  if (!eventId) {
    return;
  }
  try {
    const count = await getParticipantCountForEvent(eventId);
    res.json({ ok: true, count });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Kunde inte läsa antal anmälda." });
  }
});

app.get("/admin/bookings/export.xlsx", requireAdmin, async (_req, res) => {
  try {
    const eventId = await ensureEventOwnership(_req.query.eventId, _req.userId, res);
    if (!eventId) {
      return;
    }
    const splitChoices = String(_req.query.splitChoices || "") === "1";
    const customFieldsResult = await pool.query(
      `
        SELECT id, label, field_type, choice_options
        FROM event_custom_fields
        WHERE event_id = $1
        ORDER BY position ASC, id ASC
      `,
      [eventId]
    );
    const customFields = customFieldsResult.rows;
    const result = await pool.query(
      "SELECT id, name, email, city, phone, organization, ticket, terms, payment_status, pris, discount_code, custom_fields, created_at, voided_at, added_manually FROM bookings WHERE event_id = $1 ORDER BY created_at DESC",
      [eventId]
    );
    const customColumns = [];
    for (const field of customFields) {
      if (!splitChoices || field.field_type !== "checkbox_multi") {
        customColumns.push({ field, option: null, header: field.label });
        continue;
      }
      const defined = parseChoiceOptions(field.choice_options);
      const seen = new Set(defined.map((item) => item.toLocaleLowerCase("sv")));
      const extras = [];
      for (const row of result.rows) {
        const entries = Array.isArray(row.custom_fields) ? row.custom_fields : [];
        const match = entries.find((entry) => String(entry.id) === String(field.id));
        const picked = Array.isArray(match?.value) ? match.value : [];
        for (const raw of picked) {
          const text = String(raw ?? "").trim();
          if (!text) continue;
          const key = text.toLocaleLowerCase("sv");
          if (seen.has(key)) continue;
          seen.add(key);
          extras.push(text);
        }
      }
      const options = [...defined, ...extras];
      if (options.length === 0) {
        customColumns.push({ field, option: null, header: field.label });
        continue;
      }
      for (const option of options) {
        customColumns.push({ field, option, header: `${field.label}: ${option}` });
      }
    }
    const customCell = (row, column) => {
      const entries = Array.isArray(row.custom_fields) ? row.custom_fields : [];
      const match = entries.find((entry) => String(entry.id) === String(column.field.id));
      if (column.option) {
        const picked = Array.isArray(match?.value) ? match.value.map((item) => String(item).trim()) : [];
        return picked.includes(column.option) ? "Ja" : "Nej";
      }
      if (!match) return "";
      if (column.field.field_type === "checkbox") return match.value ? "Ja" : "Nej";
      if (column.field.field_type === "checkbox_multi") {
        return Array.isArray(match.value) ? match.value.join(", ") : "";
      }
      return String(match.value ?? "");
    };
    const header = [
      "ID",
      "Namn",
      "Email",
      "Stad",
      "Telnr",
      "Organisation",
      "Biljett",
      "Villkor",
      "Betalning",
      "Pris",
      "Rabattkod",
      ...customColumns.map((column) => column.header),
      "Skapad"
    ];
    const voidedFlags = result.rows.map((row) => !!row.voided_at);
    const rows = [
      header,
      ...result.rows.map((row) => [
        row.id,
        row.name,
        row.email,
        row.city,
        row.phone,
        row.organization,
        row.ticket || "",
        row.terms ? "Ja" : "Nej",
        exportBookingPaymentLabel(row),
        row.pris || "",
        row.discount_code || "",
        ...customColumns.map((column) => customCell(row, column)),
        row.created_at ? new Date(row.created_at).toLocaleString("sv-SE") : ""
      ])
    ];
    const workbook = xlsx.utils.book_new();
    const worksheet = xlsx.utils.aoa_to_sheet(rows);
    if (splitChoices) {
      worksheet["!autofilter"] = {
        ref: xlsx.utils.encode_range({
          s: { r: 0, c: 0 },
          e: { r: Math.max(rows.length - 1, 0), c: Math.max(header.length - 1, 0) }
        })
      };
    }
    applyVoidedExcelRowStyles(worksheet, voidedFlags, header.length);
    xlsx.utils.book_append_sheet(workbook, worksheet, "Bokningar");
    const buffer = xlsx.write(workbook, { bookType: "xlsx", type: "buffer", cellStyles: true });
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="bookings-${new Date().toISOString().slice(0, 10)}.xlsx"`
    );
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    res.send(buffer);
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to export bookings" });
  }
});

const BOOKINGS_PDF_FIELDS = [
  { key: "name", label: "Namn", weight: 1.25 },
  { key: "ticket", label: "Biljett", weight: 1.15 },
  { key: "email", label: "E-post", weight: 1.55 },
  { key: "phone", label: "Telefonnummer", weight: 1.15 },
  { key: "city", label: "Ort", weight: 1 },
  { key: "organization", label: "Organisation", weight: 1.2 },
  { key: "terms", label: "Villkor", weight: 0.75 },
  { key: "payment_status", label: "Betalning", weight: 1.05 },
  { key: "pris", label: "Pris", weight: 0.9 },
  { key: "discount_code", label: "Rabattkod", weight: 0.95 },
  { key: "order_number", label: "Ordernummer", weight: 1.05 },
  { key: "checked_in", label: "Incheckad", weight: 0.85 },
  { key: "created_at", label: "Skapad", weight: 1.2 }
];
const BOOKINGS_PDF_DEFAULT_KEYS = ["name", "ticket", "email", "phone", "city"];
const BOOKINGS_PDF_MAX_FIELDS = 8;

const bookingsPdfText = (value) => {
  const text = String(value ?? "").trim();
  return text || "–";
};

const bookingsPdfPrice = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "–";
  if (!/\d/.test(raw)) return raw;
  const amount = parsePrisToNumber(raw);
  return `${amount.toLocaleString("sv-SE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} SEK`;
};

const bookingsPdfPayment = (row) => {
  const refunded = parsePrisToNumber(row.refund_amount);
  const ticket = parsePrisToNumber(row.pris);
  const status = String(row.payment_status || "").toLowerCase();
  let label;
  if (status === "external") label = "Betald externt";
  else if (row.added_manually === true && status === "manual") label = "Manuell";
  else if (refunded > 0.001 && ticket > 0.001 && refunded < ticket - 0.001) label = "Delåterbetald";
  else if (refunded > 0.001) label = "Återbetald";
  else {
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
    label = labels[status] || bookingsPdfText(row.payment_status);
  }
  if (row.voided_at && label !== "–") return `${label}, makulerad`;
  if (row.voided_at) return "Makulerad";
  return label;
};

const bookingsPdfCustomValue = (row, field) => {
  let entries = row.custom_fields;
  if (typeof entries === "string") {
    try {
      entries = JSON.parse(entries);
    } catch {
      entries = [];
    }
  }
  if (!Array.isArray(entries)) return "–";
  const match = entries.find((entry) => String(entry?.id) === String(field.id));
  if (!match) return "–";
  if (field.field_type === "checkbox") return match.value ? "Ja" : "Nej";
  if (field.field_type === "checkbox_multi") {
    const picked = Array.isArray(match.value) ? match.value.map((item) => String(item || "").trim()).filter(Boolean) : [];
    return picked.length ? picked.join(", ") : "–";
  }
  return bookingsPdfText(match.value);
};

const bookingsListPdfFilename = (name) => {
  const eventName = String(name || "Event")
    .replace(/[\\/:*?"<>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 120);
  return `Bokningar ${eventName || "Event"}.pdf`;
};

function writeBookingsListPdf(doc, { eventName, bookings, columns }) {
  const margin = 40;
  const pageWidth = doc.page.width - margin * 2;
  const contentBottom = () => doc.page.height - FORM_STATS_FOOTER_RESERVE;
  const generated = new Date().toLocaleString("sv-SE", { dateStyle: "long", timeStyle: "short" });
  const weightSum = columns.reduce((sum, column) => sum + (column.weight || 1), 0) || 1;
  let usedWidth = 0;
  columns.forEach((column, index) => {
    if (index === columns.length - 1) {
      column.width = Math.max(48, pageWidth - usedWidth);
      return;
    }
    column.width = Math.max(48, Math.floor((pageWidth * (column.weight || 1)) / weightSum));
    usedWidth += column.width;
  });
  const activeCount = bookings.filter((booking) => !booking.voided_at).length;
  const voidedCount = bookings.length - activeCount;

  const cellValue = (booking, key) => {
    const value = String(booking[key] ?? "").trim();
    if (key === "name" && booking.voided_at) {
      return value ? `${value} (makulerad)` : "Makulerad";
    }
    return value || "–";
  };

  const drawHeader = () => {
    doc.save();
    doc.rect(0, 0, doc.page.width, 78).fill("#66788d");
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(20).text("Bokningar", margin, 24, {
      width: pageWidth,
      lineBreak: false
    });
    doc.font("Helvetica").fontSize(11).text(eventName || "Event", margin, 48, {
      width: pageWidth,
      lineBreak: false
    });
    doc.restore();
    doc.y = 96;
    doc.fillColor("#64748b").font("Helvetica").fontSize(10);
    const activeLabel = activeCount === 1 ? "anmälan" : "anmälningar";
    const voidedLabel =
      voidedCount === 1
        ? "1 makulerad visas nedtonad"
        : `${voidedCount.toLocaleString("sv-SE")} makulerade visas nedtonade`;
    const summary = `${activeCount.toLocaleString("sv-SE")} ${activeLabel}${
      voidedCount > 0 ? `. ${voidedLabel}.` : "."
    }`;
    doc.text(summary, margin, doc.y, { width: pageWidth });
    doc.text(`Sorterad på namn. Skapad ${generated}.`, margin, doc.y + 2, { width: pageWidth });
    doc.moveDown(0.8);
    doc.fillColor("#1e293b");
  };

  const drawColumnHeader = () => {
    doc.font("Helvetica-Bold").fontSize(9);
    const textHeight = Math.max(
      ...columns.map((column) => doc.heightOfString(column.label, { width: column.width - 12 }))
    );
    const headerHeight = Math.max(22, textHeight + 10);
    const top = doc.y;
    doc.save();
    doc.rect(margin, top, pageWidth, headerHeight).fill("#f1f5f9");
    doc.restore();
    doc.font("Helvetica-Bold").fontSize(9).fillColor("#475569");
    let x = margin;
    columns.forEach((column) => {
      doc.text(column.label, x + 6, top + 5, { width: column.width - 12 });
      x += column.width;
    });
    doc.y = top + headerHeight;
  };

  const ensureSpace = (height, onNewPage) => {
    if (doc.y + height <= contentBottom()) return;
    doc.addPage();
    drawHeader();
    if (onNewPage) onNewPage();
  };

  drawHeader();

  if (bookings.length === 0) {
    doc.font("Helvetica").fontSize(12).fillColor("#334155");
    doc.text("Inga bokningar ännu.", margin, doc.y, { width: pageWidth });
    return;
  }

  drawColumnHeader();

  bookings.forEach((booking, rowIndex) => {
    const values = columns.map((column) => cellValue(booking, column.key));
    doc.font("Helvetica").fontSize(9);
    const textHeight = Math.max(
      ...columns.map((column, index) => doc.heightOfString(values[index], { width: column.width - 12 }))
    );
    const rowHeight = Math.max(22, textHeight + 10);
    ensureSpace(rowHeight + 6, drawColumnHeader);
    const top = doc.y;
    const voided = !!booking.voided_at;
    if (voided || rowIndex % 2 === 1) {
      doc.save();
      doc.rect(margin, top, pageWidth, rowHeight).fill(voided ? "#f1f5f9" : "#f8fafc");
      doc.restore();
    }
    doc.fillColor(voided ? "#94a3b8" : "#1e293b").font("Helvetica").fontSize(9);
    let x = margin;
    columns.forEach((column, index) => {
      doc.text(values[index], x + 6, top + 5, { width: column.width - 12 });
      x += column.width;
    });
    doc.y = top + rowHeight;
    doc.save();
    doc.moveTo(margin, doc.y).lineTo(margin + pageWidth, doc.y).strokeColor("#e2e8f0").lineWidth(0.5).stroke();
    doc.restore();
  });
}

function createBookingsListPdfBuffer(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      layout: "landscape",
      bufferPages: true,
      margins: { top: 40, left: 40, right: 40, bottom: FORM_STATS_FOOTER_RESERVE }
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      writeBookingsListPdf(doc, data);
      drawFormStatsFooter(doc);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

app.get("/admin/bookings/export.pdf", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
  if (!eventId) return;
  try {
    const eventResult = await pool.query("SELECT name FROM events WHERE id = $1", [eventId]);
    const fieldsResult = await pool.query(
      `
        SELECT id, label, field_type
        FROM event_custom_fields
        WHERE event_id = $1 AND field_type NOT IN ('paragraph', 'linebreak')
        ORDER BY position ASC, id ASC
      `,
      [eventId]
    );
    const customById = new Map(fieldsResult.rows.map((field) => [String(field.id), field]));
    const requested = String(req.query.fields || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    const source = requested.length > 0 ? requested : BOOKINGS_PDF_DEFAULT_KEYS;
    const seen = new Set();
    const columns = [];
    for (const key of source) {
      if (columns.length >= BOOKINGS_PDF_MAX_FIELDS || seen.has(key)) continue;
      const standard = BOOKINGS_PDF_FIELDS.find((field) => field.key === key);
      if (standard) {
        seen.add(key);
        columns.push({ ...standard });
        continue;
      }
      const customMatch = key.match(/^custom:(\d+)$/);
      const customField = customMatch ? customById.get(customMatch[1]) : null;
      if (!customField) continue;
      seen.add(key);
      columns.push({
        key,
        label: String(customField.label || "Fält").slice(0, 80),
        weight: 1.15
      });
    }
    if (columns.length === 0) {
      BOOKINGS_PDF_DEFAULT_KEYS.forEach((key) => {
        const field = BOOKINGS_PDF_FIELDS.find((item) => item.key === key);
        if (field) columns.push({ ...field });
      });
    }
    const bookingsResult = await pool.query(
      `
        SELECT name, email, city, phone, organization, ticket, terms, payment_status, pris,
               discount_code, order_number, checked_in_at, created_at, custom_fields, voided_at, refund_amount, added_manually
        FROM bookings
        WHERE event_id = $1
      `,
      [eventId]
    );
    const bookings = bookingsResult.rows
      .map((row) => {
        const record = {
          name: row.name,
          ticket: bookingsPdfText(row.ticket),
          email: bookingsPdfText(row.email),
          phone: bookingsPdfText(row.phone),
          city: bookingsPdfText(row.city),
          organization: bookingsPdfText(row.organization),
          terms: row.terms ? "Ja" : "Nej",
          payment_status: bookingsPdfPayment(row),
          pris: bookingsPdfPrice(row.pris),
          discount_code: bookingsPdfText(row.discount_code),
          order_number: bookingsPdfText(row.order_number),
          checked_in: row.checked_in_at ? "Ja" : "Nej",
          created_at: row.created_at ? new Date(row.created_at).toLocaleString("sv-SE") : "–",
          voided_at: row.voided_at
        };
        for (const field of fieldsResult.rows) {
          record[`custom:${field.id}`] = bookingsPdfCustomValue(row, field);
        }
        return record;
      })
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), "sv", { sensitivity: "base" }));
    const pdf = await createBookingsListPdfBuffer({
      eventName: eventResult.rows[0]?.name || "Event",
      bookings,
      columns
    });
    const filename = bookingsListPdfFilename(eventResult.rows[0]?.name);
    const asciiFilename = filename
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^\x20-\x7E]/g, "");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${asciiFilename}"; filename*=UTF-8''${encodeURIComponent(filename)}`
    );
    res.send(pdf);
  } catch (error) {
    console.error("GET /admin/bookings/export.pdf error:", error);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Kunde inte skapa PDF." });
    }
  }
});

app.get("/admin/event-views", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) {
      return;
    }
    const result = await pool.query(
      "SELECT view_count FROM event_page_views WHERE event_id = $1",
      [eventId]
    );
    const viewCount = result.rowCount > 0 ? Number(result.rows[0].view_count) || 0 : 0;
    res.json({ ok: true, viewCount });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load views" });
  }
});

const VISIT_REPORT_SECTION_LABELS = {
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

const VISIT_REPORT_DEVICE_LABELS = {
  all: "Alla",
  mobile: "Mobil",
  desktop: "Dator",
  tablet: "Surfplatta",
  bot: "Bot",
  unknown: "Okänd"
};

const VISIT_REPORT_REFERRER_LABELS = {
  all: "Alla",
  direct: "Direkt",
  search: "Sökmotor",
  social: "Socialt",
  external: "Extern",
  unknown: "Okänd"
};

const VISIT_REPORT_SOCIAL_LABELS = {
  instagram: "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn"
};

const visitReportPdfFilename = (name) => {
  const base = String(name || "event")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `besoksstatistik-${base || "event"}.pdf`;
};

const visitReportNumber = (value) => Number(value || 0).toLocaleString("sv-SE");

const visitReportDate = (iso) => {
  if (!iso) return "";
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleDateString("sv-SE", { day: "numeric", month: "long", year: "numeric" });
};

const visitReportDay = (iso) => {
  if (!iso) return "";
  const date = new Date(`${iso}T12:00:00`);
  if (Number.isNaN(date.getTime())) return String(iso);
  return date.toLocaleDateString("sv-SE", { day: "numeric", month: "short" });
};

const visitReportParseIso = (iso) => {
  const [year, month, day] = String(iso || "").split("-").map(Number);
  if (!year || !month || !day) return null;
  return new Date(year, month - 1, day);
};

const visitReportIsoDate = (date) => {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
};

const visitReportYScale = (maxValue) => {
  const max = Math.max(0, Number(maxValue) || 0);
  if (max <= 0) return { top: 1, ticks: [0, 1] };
  const rough = Math.max(1, max / 4);
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 5, 10].map((factor) => factor * pow).find((value) => value >= rough - 1e-9) || pow * 10;
  const top = Math.ceil(max / step) * step;
  const ticks = [];
  for (let value = 0; value <= top + step * 0.01; value += step) ticks.push(Math.round(value));
  return { top, ticks };
};

const visitReportGroupDays = (rows, unit) => {
  const buckets = new Map();
  for (const row of rows) {
    const date = visitReportParseIso(row.key);
    if (!date) continue;
    let key = row.key;
    if (unit === "week") {
      const monday = new Date(date);
      monday.setDate(date.getDate() - ((date.getDay() + 6) % 7));
      key = visitReportIsoDate(monday);
    } else if (unit === "month") {
      key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    } else if (unit === "quarter") {
      key = `${date.getFullYear()}-Q${Math.floor(date.getMonth() / 3) + 1}`;
    } else if (unit === "year") {
      key = String(date.getFullYear());
    }
    const current = buckets.get(key) || { key, value: 0 };
    current.value += row.value;
    buckets.set(key, current);
  }
  const points = [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
  const years = new Set(points.map((point) => point.key.slice(0, 4)));
  return points.map((point) => {
    if (unit === "month") {
      const date = visitReportParseIso(`${point.key}-01`);
      return {
        label: date
          ? date.toLocaleDateString("sv-SE", years.size > 1 ? { month: "short", year: "numeric" } : { month: "short" })
          : point.key,
        value: point.value
      };
    }
    if (unit === "quarter") {
      const [year, quarter] = point.key.split("-Q");
      return { label: years.size > 1 ? `kv${quarter} ${year}` : `kv${quarter}`, value: point.value };
    }
    if (unit === "year") return { label: point.key, value: point.value };
    return { label: visitReportDay(point.key), value: point.value };
  });
};

const visitReportCountry = (code) => {
  const normalized = String(code || "").trim().toUpperCase();
  if (!normalized || normalized === "XX") return "Okänd plats";
  try {
    return new Intl.DisplayNames(["sv"], { type: "region" }).of(normalized) || normalized;
  } catch {
    return normalized;
  }
};

function writeVisitReportPdf(doc, { eventName, analytics }) {
  const margin = 48;
  const pageWidth = doc.page.width - margin * 2;
  const contentBottom = () => doc.page.height - FORM_STATS_FOOTER_RESERVE;
  const generated = new Date().toLocaleString("sv-SE", { dateStyle: "long", timeStyle: "short" });
  const fromLabel = visitReportDate(analytics.from);
  const toLabel = visitReportDate(analytics.to);
  const periodLabel = analytics.from === analytics.to ? fromLabel : `${fromLabel} – ${toLabel}`;
  const deviceLabel = VISIT_REPORT_DEVICE_LABELS[analytics.filters?.device] || "Alla";
  const referrerLabel = VISIT_REPORT_REFERRER_LABELS[analytics.filters?.referrer] || "Alla";
  const series = Array.isArray(analytics.series) ? analytics.series : [];
  const accent = "#66788d";

  const drawHeader = () => {
    doc.save();
    doc.rect(0, 0, doc.page.width, 92).fill(accent);
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(20).text("Besöksstatistik", margin, 22, {
      width: pageWidth,
      lineBreak: false
    });
    doc.font("Helvetica").fontSize(11).text(eventName || "Event", margin, 46, {
      width: pageWidth,
      lineBreak: false
    });
    doc.fontSize(10).text(periodLabel, margin, 64, { width: pageWidth, lineBreak: false });
    doc.restore();
    doc.y = 108;
    doc.fillColor("#64748b").font("Helvetica").fontSize(10);
    doc.text(`Enhet: ${deviceLabel}. Källa: ${referrerLabel}. Skapad ${generated}.`, margin, doc.y, {
      width: pageWidth
    });
    doc.moveDown(0.7);
    doc.fillColor("#1e293b");
  };

  const ensureSpace = (height) => {
    if (doc.y + height <= contentBottom()) return;
    doc.addPage();
    drawHeader();
  };

  const sectionTitle = (title) => {
    ensureSpace(36);
    doc.moveDown(0.45);
    const top = doc.y;
    doc.save();
    doc.roundedRect(margin, top, 4, 16, 2).fill(accent);
    doc.restore();
    doc.font("Helvetica-Bold").fontSize(13).fillColor("#1e293b");
    doc.text(title, margin + 12, top + 1, { width: pageWidth - 12 });
    doc.moveDown(0.35);
  };

  const drawMetricCards = () => {
    const peak = analytics.peak?.count
      ? analytics.granularity === "hour"
        ? `${analytics.peak.label} (${visitReportNumber(analytics.peak.count)} unika${
            analytics.peak.viewCount != null ? `, ${visitReportNumber(analytics.peak.viewCount)} visningar` : ""
          })`
        : `${visitReportDate(analytics.peak.label)} (${visitReportNumber(analytics.peak.count)} unika${
            analytics.peak.viewCount != null ? `, ${visitReportNumber(analytics.peak.viewCount)} visningar` : ""
          })`
      : "Ingen trafik i perioden";
    const cards = [
      { label: "UNIKA BESÖKARE", value: visitReportNumber(analytics.totalUniqueVisitors) },
      { label: "SIDVISNINGAR", value: visitReportNumber(analytics.totalViews) },
      { label: "MEST TRAFIK", value: peak },
      { label: "UNIKA SEDAN START", value: visitReportNumber(analytics.lifetimeUniqueVisitors) }
    ];
    const gap = 10;
    const cardWidth = (pageWidth - gap) / 2;
    doc.font("Helvetica").fontSize(9);
    const rowHeight = Math.max(
      58,
      ...cards.map((card) => 28 + doc.heightOfString(card.value, { width: cardWidth - 22 }))
    );
    ensureSpace(rowHeight * 2 + gap + 8);
    const startY = doc.y;
    cards.forEach((card, index) => {
      const col = index % 2;
      const row = Math.floor(index / 2);
      const x = margin + col * (cardWidth + gap);
      const y = startY + row * (rowHeight + gap);
      doc.save();
      doc.roundedRect(x, y, cardWidth, rowHeight, 8).fill("#f8fafc");
      doc.roundedRect(x, y, 4, rowHeight, 2).fill(index === 1 ? "#14b8a6" : index === 2 ? "#eab308" : accent);
      doc.restore();
      doc.fillColor("#64748b").font("Helvetica-Bold").fontSize(8);
      doc.text(card.label, x + 14, y + 10, { width: cardWidth - 22, lineBreak: false });
      doc.fillColor("#0f172a").font("Helvetica-Bold").fontSize(index === 2 ? 10 : 16);
      doc.text(card.value, x + 14, y + 24, { width: cardWidth - 22 });
    });
    doc.y = startY + rowHeight * 2 + gap;
  };

  const drawLineChart = () => {
    if (series.length === 0) {
      doc.font("Helvetica").fontSize(11).fillColor("#64748b");
      doc.text("Inga besökare i valt filter.", margin, doc.y, { width: pageWidth });
      return;
    }
    doc.font("Helvetica").fontSize(8);
    const labelsFit = (points, plotGuess) => {
      if (points.length <= 1) return true;
      const widest = Math.max(...points.map((point) => doc.widthOfString(String(point.label || ""))));
      return points.length * (widest + 8) <= plotGuess;
    };
    const plotGuess = Math.max(120, pageWidth - 46);
    let unit = "dag";
    let summed = false;
    let points = [];
    if (analytics.granularity === "hour") {
      unit = "timme";
      points = series.map((row) => ({ label: String(row.label || "").slice(0, 2), value: Number(row.uniqueCount) || 0 }));
    } else {
      const rows = series.map((row) => ({ key: String(row.label || ""), value: Number(row.uniqueCount) || 0 }));
      const daily = visitReportGroupDays(rows, "day");
      const widestDay = Math.max(1, ...daily.map((point) => doc.widthOfString(String(point.label || ""))));
      let dayStep = 1;
      while (dayStep < daily.length) {
        const shown = Math.floor((daily.length - 1) / dayStep) + 1;
        if (shown * (widestDay + 12) <= plotGuess) break;
        dayStep += 1;
      }
      if (daily.length <= 1 || dayStep <= 6) {
        unit = "dag";
        summed = false;
        points = daily;
      } else {
        const choices = [
          ["month", "månad"],
          ["quarter", "kvartal"],
          ["year", "år"]
        ];
        for (const [groupUnit, label] of choices) {
          const grouped = visitReportGroupDays(rows, groupUnit);
          unit = label;
          summed = true;
          points = grouped;
          if (labelsFit(grouped, plotGuess)) break;
        }
      }
    }
    const { top, ticks } = visitReportYScale(Math.max(...points.map((point) => point.value), 0));
    const yWidth = Math.max(18, ...ticks.map((tick) => doc.widthOfString(visitReportNumber(tick)))) + 8;
    const plotLeft = margin + yWidth;
    const plotWidth = Math.max(80, pageWidth - yWidth);
    const plotHeight = 132;
    const axisLabelHeight = 16;
    ensureSpace(plotHeight + axisLabelHeight + 28);
    const plotTop = doc.y + 4;
    const plotBottom = plotTop + plotHeight;
    const xAt = (index) =>
      points.length <= 1 ? plotLeft + plotWidth / 2 : plotLeft + (plotWidth * index) / (points.length - 1);
    const yAt = (value) => plotBottom - (plotHeight * value) / top;

    doc.save();
    doc.lineWidth(0.6).strokeColor("#e2e8f0");
    ticks.forEach((tick) => {
      const y = yAt(tick);
      doc.moveTo(plotLeft, y).lineTo(plotLeft + plotWidth, y).stroke();
    });
    doc.strokeColor("#94a3b8").lineWidth(1);
    doc.moveTo(plotLeft, plotTop).lineTo(plotLeft, plotBottom).lineTo(plotLeft + plotWidth, plotBottom).stroke();
    doc.restore();

    doc.font("Helvetica").fontSize(8).fillColor("#64748b");
    ticks.forEach((tick) => {
      const y = yAt(tick);
      doc.text(visitReportNumber(tick), margin, y - 4, { width: yWidth - 6, align: "right", lineBreak: false });
    });

    if (points.length === 1) {
      doc.save();
      doc.circle(xAt(0), yAt(points[0].value), 3).fill(accent);
      doc.restore();
    } else {
      doc.save();
      doc.lineWidth(1.8).strokeColor(accent).lineJoin("round").lineCap("round");
      points.forEach((point, index) => {
        const x = xAt(index);
        const y = yAt(point.value);
        if (index === 0) doc.moveTo(x, y);
        else doc.lineTo(x, y);
      });
      doc.stroke();
      if (points.length <= 40) {
        points.forEach((point, index) => {
          doc.circle(xAt(index), yAt(point.value), 2.4).fill(accent);
        });
      }
      doc.restore();
    }

    let labelStep = 1;
    while (labelStep < points.length) {
      const shown = points.filter((_, index) => index % labelStep === 0 || index === points.length - 1);
      const widest = Math.max(...shown.map((point) => doc.widthOfString(String(point.label || ""))));
      if (shown.length * (widest + 12) <= plotWidth) break;
      labelStep += 1;
    }
    doc.font("Helvetica").fontSize(8).fillColor("#64748b");
    points.forEach((point, index) => {
      if (index % labelStep !== 0 && index !== points.length - 1) return;
      const label = String(point.label || "");
      const width = Math.max(24, doc.widthOfString(label) + 4);
      const textX = Math.max(margin, Math.min(xAt(index) - width / 2, margin + pageWidth - width));
      doc.text(label, textX, plotBottom + 6, {
        width,
        align: "center",
        lineBreak: false
      });
    });

    doc.y = plotBottom + axisLabelHeight + 4;
    doc.font("Helvetica").fontSize(9).fillColor("#64748b");
    const caption = summed
      ? `Per ${unit}. Varje punkt är summan av unika besökare per dag.`
      : `Per ${unit}.`;
    doc.text(caption, margin, doc.y, { width: pageWidth });
    doc.moveDown(0.2);
  };

  const drawTable = (headers, rows, weights) => {
    const weightSum = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    let used = 0;
    const widths = weights.map((weight, index) => {
      if (index === weights.length - 1) return Math.max(40, pageWidth - used);
      const width = Math.floor((pageWidth * weight) / weightSum);
      used += width;
      return width;
    });
    const drawHead = () => {
      doc.font("Helvetica-Bold").fontSize(9);
      const textHeight = Math.max(...headers.map((header, index) => doc.heightOfString(header, { width: widths[index] - 12 })));
      const headerHeight = Math.max(22, textHeight + 10);
      ensureSpace(headerHeight + 8);
      const top = doc.y;
      doc.save();
      doc.rect(margin, top, pageWidth, headerHeight).fill("#f1f5f9");
      doc.restore();
      doc.fillColor("#475569").font("Helvetica-Bold").fontSize(9);
      let x = margin;
      headers.forEach((header, index) => {
        doc.text(header, x + 6, top + 5, { width: widths[index] - 12 });
        x += widths[index];
      });
      doc.y = top + headerHeight;
    };
    drawHead();
    if (rows.length === 0) {
      doc.font("Helvetica").fontSize(10).fillColor("#64748b");
      doc.text("Ingen data för valt filter.", margin, doc.y + 6, { width: pageWidth });
      doc.moveDown(0.8);
      return;
    }
    rows.forEach((row, rowIndex) => {
      doc.font("Helvetica").fontSize(9);
      const textHeight = Math.max(
        ...row.map((cell, index) => doc.heightOfString(String(cell), { width: widths[index] - 12 }))
      );
      const rowHeight = Math.max(20, textHeight + 8);
      if (doc.y + rowHeight > contentBottom()) {
        doc.addPage();
        drawHeader();
        drawHead();
      }
      const top = doc.y;
      if (rowIndex % 2 === 1) {
        doc.save();
        doc.rect(margin, top, pageWidth, rowHeight).fill("#f8fafc");
        doc.restore();
      }
      doc.fillColor("#1e293b").font("Helvetica").fontSize(9);
      let x = margin;
      row.forEach((cell, index) => {
        doc.text(String(cell), x + 6, top + 4, { width: widths[index] - 12 });
        x += widths[index];
      });
      doc.y = top + rowHeight;
    });
  };

  drawHeader();
  drawMetricCards();

  sectionTitle("Unika besökare över tid");
  drawLineChart();

  sectionTitle("Sektioner besökarna tittar på");
  const sections = (analytics.sectionAttention || []).filter((row) => Number(row.percent) > 0);
  if (sections.length === 0) {
    doc.font("Helvetica").fontSize(10).fillColor("#64748b");
    doc.text("Ingen sektionsdata för valt filter.", margin, doc.y, { width: pageWidth });
  } else {
    sections.forEach((row) => {
      const label = VISIT_REPORT_SECTION_LABELS[row.key] || row.key;
      ensureSpace(28);
      const top = doc.y;
      doc.fillColor("#334155").font("Helvetica").fontSize(10);
      doc.text(label, margin, top, { width: pageWidth - 48 });
      doc.fillColor("#64748b").font("Helvetica-Bold").fontSize(10);
      doc.text(`${Number(row.percent) || 0}%`, margin + pageWidth - 42, top, { width: 42, align: "right" });
      const barTop = top + 14;
      doc.save();
      doc.roundedRect(margin, barTop, pageWidth, 6, 3).fill("#e2e8f0");
      const fillWidth = Math.max(0, (pageWidth * (Number(row.percent) || 0)) / 100);
      if (fillWidth > 0) doc.roundedRect(margin, barTop, Math.max(6, fillWidth), 6, 3).fill(accent);
      doc.restore();
      doc.y = barTop + 14;
    });
  }

  sectionTitle("Besökares plats");
  const locations = analytics.locations || [];
  const locationTotal = locations.reduce((sum, row) => sum + (Number(row.count) || 0), 0);
  drawTable(
    ["Plats", "Unika", "Andel"],
    locations.map((row) => [
      visitReportCountry(row.countryCode),
      visitReportNumber(row.count),
      `${locationTotal > 0 ? Math.round(((Number(row.count) || 0) / locationTotal) * 100) : 0}%`
    ]),
    [1.6, 0.7, 0.6]
  );

  sectionTitle("Enhet");
  drawTable(
    ["Enhet", "Unika", "Andel"],
    (analytics.devices || []).map((row) => [
      VISIT_REPORT_DEVICE_LABELS[row.type] || row.type,
      visitReportNumber(row.count),
      `${Number(row.percent) || 0}%`
    ]),
    [1.6, 0.7, 0.6]
  );

  sectionTitle("Trafikkälla");
  drawTable(
    ["Källa", "Unika", "Andel"],
    (analytics.referrers || []).map((row) => [
      VISIT_REPORT_REFERRER_LABELS[row.type] || row.type,
      visitReportNumber(row.count),
      `${Number(row.percent) || 0}%`
    ]),
    [1.6, 0.7, 0.6]
  );

  sectionTitle("Partnerklick");
  doc.font("Helvetica").fontSize(9).fillColor("#64748b");
  doc.text("I perioden följer datumvalet. Totalt är alla klick sedan start.", margin, doc.y, { width: pageWidth });
  doc.moveDown(0.35);
  drawTable(
    ["Partner", "Länk", "I perioden", "Totalt"],
    (analytics.partnerClicks || []).map((row) => [
      String(row.name || "").trim() || "Partner",
      row.url || "",
      visitReportNumber(row.periodClicks),
      visitReportNumber(row.totalClicks)
    ]),
    [1.1, 1.8, 0.8, 0.7]
  );

  sectionTitle("Sociala medier");
  doc.font("Helvetica").fontSize(9).fillColor("#64748b");
  doc.text("I perioden följer datumvalet. Totalt är alla klick sedan start.", margin, doc.y, { width: pageWidth });
  doc.moveDown(0.35);
  drawTable(
    ["Kanal", "Länk", "I perioden", "Totalt"],
    (analytics.socialClicks || []).map((row) => [
      VISIT_REPORT_SOCIAL_LABELS[row.platform] || row.platform,
      row.url || "",
      visitReportNumber(row.periodClicks),
      visitReportNumber(row.totalClicks)
    ]),
    [1.1, 1.8, 0.8, 0.7]
  );
}

function createVisitReportPdfBuffer(data) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      bufferPages: true,
      margins: { top: 48, left: 48, right: 48, bottom: FORM_STATS_FOOTER_RESERVE }
    });
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    try {
      writeVisitReportPdf(doc, data);
      drawFormStatsFooter(doc);
      doc.end();
    } catch (error) {
      reject(error);
    }
  });
}

async function loadEventAnalytics(eventId, query) {
    const range = resolveAnalyticsRange({
      from: query.from,
      to: query.to,
      preset: query.preset
    });
    if (!range.from || !range.to) {
      const error = new Error("Ogiltigt datumintervall.");
      error.statusCode = 400;
      throw error;
    }

    const deviceFilter = normalizeDeviceFilter(query.device);
    const referrerFilter = normalizeReferrerFilter(query.referrer);
    const isSingleDay = range.from === range.to;
    const granularity = isSingleDay ? "hour" : "day";

    const filter = buildFilterSql(deviceFilter, referrerFilter, isSingleDay ? 3 : 4);
    const dateWhere = isSingleDay
      ? `(viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date = $2::date`
      : `(viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $2::date AND (viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $3::date`;
    const baseParams = isSingleDay
      ? [eventId, range.from, ...filter.params]
      : [eventId, range.from, range.to, ...filter.params];

    const seriesQuery = isSingleDay
      ? `
          SELECT
            EXTRACT(HOUR FROM viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::int AS bucket,
            COUNT(*)::int AS view_count,
            COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
          FROM event_page_view_hits
          WHERE event_id = $1
            AND ${dateWhere}
            ${filter.sql}
          GROUP BY 1
          ORDER BY 1
        `
      : `
          SELECT
            TO_CHAR((viewed_at AT TIME ZONE '${ANALYTICS_TZ}')::date, 'YYYY-MM-DD') AS bucket,
            COUNT(*)::int AS view_count,
            COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
          FROM event_page_view_hits
          WHERE event_id = $1
            AND ${dateWhere}
            ${filter.sql}
          GROUP BY 1
          ORDER BY 1
        `;

    const breakdownQuery = (column) => `
      SELECT ${column} AS type,
        COUNT(*)::int AS view_count,
        COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
      FROM event_page_view_hits
      WHERE event_id = $1
        AND ${dateWhere}
        ${filter.sql}
      GROUP BY 1
      ORDER BY unique_count DESC, view_count DESC
    `;

    const [seriesResult, deviceResult, referrerResult, locationResult, totalResult, lifetimeResult, lifetimeUniqueResult, ticketSalesResult, checkInResult, sectionViewResult, partnerClickResult, socialClickResult] =
      await Promise.all([
      pool.query(seriesQuery, baseParams),
      pool.query(breakdownQuery("device_type"), baseParams),
      pool.query(breakdownQuery("referrer_type"), baseParams),
      pool.query(
        `
          SELECT
            COALESCE(NULLIF(country_code, ''), 'XX') AS country_code,
            AVG(latitude)::float AS latitude,
            AVG(longitude)::float AS longitude,
            COUNT(*)::int AS view_count,
            COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
          FROM event_page_view_hits
          WHERE event_id = $1
            AND ${dateWhere}
            ${filter.sql}
            AND latitude IS NOT NULL
            AND longitude IS NOT NULL
          GROUP BY COALESCE(NULLIF(country_code, ''), 'XX')
          ORDER BY unique_count DESC, view_count DESC
        `,
        baseParams
      ),
      pool.query(
        `
          SELECT
            COUNT(*)::int AS view_count,
            COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
          FROM event_page_view_hits
          WHERE event_id = $1
            AND ${dateWhere}
            ${filter.sql}
        `,
        baseParams
      ),
      pool.query("SELECT view_count FROM event_page_views WHERE event_id = $1", [eventId]),
      pool.query(
        `
          SELECT COUNT(DISTINCT NULLIF(visitor_id, ''))::int AS unique_count
          FROM event_page_view_hits
          WHERE event_id = $1
        `,
        [eventId]
      ),
      pool.query(
        `
          SELECT
            COALESCE(NULLIF(TRIM(ticket), ''), 'Anmälan') AS name,
            COUNT(*)::int AS count
          FROM bookings
          WHERE event_id = $1
            AND voided_at IS NULL
            AND LOWER(payment_status) IN ('paid', 'manual', 'external')
          GROUP BY 1
          ORDER BY count DESC, name ASC
        `,
        [eventId]
      ),
      pool.query(
        `
          SELECT
            COUNT(*) FILTER (WHERE checked_in_at IS NOT NULL)::int AS checked_in,
            COUNT(*)::int AS total
          FROM bookings
          WHERE event_id = $1
            AND voided_at IS NULL
            AND LOWER(payment_status) IN ('paid', 'manual', 'external')
        `,
        [eventId]
      ),
      pool.query(
        `
          SELECT section_key, SUM(visible_ms)::bigint AS visible_ms
          FROM event_section_view_days
          WHERE event_id = $1
            AND view_date >= $2::date
            AND view_date <= $3::date
          GROUP BY section_key
          ORDER BY visible_ms DESC, section_key ASC
        `,
        [eventId, range.from, range.to]
      ),
      pool.query(
        `
          SELECT
            p.id,
            COALESCE(NULLIF(TRIM(p.name), ''), '') AS name,
            p.url,
            COUNT(c.id) FILTER (
              WHERE (c.clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $2::date
                AND (c.clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $3::date
            )::int AS period_clicks,
            COUNT(c.id)::int AS total_clicks
          FROM partners p
          LEFT JOIN partner_link_clicks c
            ON c.partner_id = p.id AND c.event_id = p.event_id
          WHERE p.event_id = $1
            AND TRIM(COALESCE(p.url, '')) <> ''
          GROUP BY p.id, p.name, p.url, p.position
          ORDER BY p.position ASC NULLS LAST, p.id ASC
        `,
        [eventId, range.from, range.to]
      ),
      pool.query(
        `
          SELECT
            v.platform,
            v.url,
            COUNT(c.id) FILTER (
              WHERE (c.clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $2::date
                AND (c.clicked_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $3::date
            )::int AS period_clicks,
            COUNT(c.id)::int AS total_clicks
          FROM (
            SELECT event_id, 'instagram' AS platform, 1 AS sort_order, social_instagram_url AS url
            FROM event_sections
            WHERE event_id = $1
              AND show_social = TRUE
              AND social_show_instagram = TRUE
              AND TRIM(COALESCE(social_instagram_url, '')) <> ''
            UNION ALL
            SELECT event_id, 'facebook', 2, social_facebook_url
            FROM event_sections
            WHERE event_id = $1
              AND show_social = TRUE
              AND social_show_facebook = TRUE
              AND TRIM(COALESCE(social_facebook_url, '')) <> ''
            UNION ALL
            SELECT event_id, 'linkedin', 3, social_linkedin_url
            FROM event_sections
            WHERE event_id = $1
              AND show_social = TRUE
              AND social_show_linkedin = TRUE
              AND TRIM(COALESCE(social_linkedin_url, '')) <> ''
          ) v
          LEFT JOIN social_link_clicks c
            ON c.event_id = v.event_id AND c.platform = v.platform
          GROUP BY v.platform, v.url, v.sort_order
          ORDER BY v.sort_order
        `,
        [eventId, range.from, range.to]
      )
    ]);

    const series = isSingleDay
      ? fillHourlySeries(seriesResult.rows)
      : fillDailySeries(range.from, range.to, seriesResult.rows);

    const totalViews = totalResult.rows[0]?.view_count ?? 0;
    const totalUniqueVisitors = totalResult.rows[0]?.unique_count ?? 0;
    const withPercents = (rows) => {
      const total = rows.reduce((sum, row) => sum + (Number(row.unique_count) || 0), 0) || 0;
      return rows.map((row) => ({
        type: row.type,
        count: Number(row.unique_count) || 0,
        viewCount: Number(row.view_count) || 0,
        percent: total > 0 ? Math.round((Number(row.unique_count) / total) * 100) : 0
      }));
    };

    const peak = series.reduce(
      (best, row) => (row.uniqueCount > (best?.uniqueCount ?? 0) ? row : best),
      null
    );

    const ticketCounts = (ticketSalesResult.rows || []).map((row) => Number(row.count) || 0);
    const ticketTotal = ticketCounts.reduce((sum, n) => sum + n, 0);
    const ticketPercents = allocateWholePercents(ticketCounts);
    const checkedIn = Number(checkInResult.rows[0]?.checked_in) || 0;
    const checkInTotal = Number(checkInResult.rows[0]?.total) || 0;
    const notCheckedIn = Math.max(0, checkInTotal - checkedIn);
    const [checkedPercent = 0, notCheckedPercent = 0] = allocateWholePercents([checkedIn, notCheckedIn]);
    const sectionMs = (sectionViewResult.rows || []).map((row) => Number(row.visible_ms) || 0);
    const sectionPercents = allocateWholePercents(sectionMs);
    const sectionAttention = (sectionViewResult.rows || []).map((row, index) => ({
      key: row.section_key,
      percent: sectionPercents[index] || 0
    }));

    return {
        granularity,
        from: range.from,
        to: range.to,
        totalViews,
        totalUniqueVisitors,
        lifetimeViews: Number(lifetimeResult.rows[0]?.view_count) || 0,
        lifetimeUniqueVisitors: Number(lifetimeUniqueResult.rows[0]?.unique_count) || 0,
        ticketSales: {
          total: ticketTotal,
          types: (ticketSalesResult.rows || []).map((row, index) => ({
            name: row.name,
            count: ticketCounts[index],
            percent: ticketPercents[index]
          }))
        },
        checkIn: {
          checkedIn,
          notCheckedIn,
          total: checkInTotal,
          checkedPercent,
          notCheckedPercent
        },
        sectionAttention,
        partnerClicks: (partnerClickResult.rows || []).map((row) => ({
          id: row.id,
          name: row.name || "",
          url: normalizeHttpUrl(row.url || ""),
          periodClicks: Number(row.period_clicks) || 0,
          totalClicks: Number(row.total_clicks) || 0
        })),
        socialClicks: (socialClickResult.rows || []).map((row) => ({
          platform: row.platform,
          url: normalizeHttpUrl(row.url || ""),
          periodClicks: Number(row.period_clicks) || 0,
          totalClicks: Number(row.total_clicks) || 0
        })),
        series,
        devices: withPercents(deviceResult.rows),
        referrers: withPercents(referrerResult.rows),
        locations: (locationResult.rows || [])
          .map((row) => ({
            countryCode: row.country_code || "XX",
            count: Number(row.unique_count) || 0,
            viewCount: Number(row.view_count) || 0,
            latitude: row.latitude != null ? Number(row.latitude) : null,
            longitude: row.longitude != null ? Number(row.longitude) : null
          }))
          .filter((row) => row.latitude != null && row.longitude != null),
        peak:
          peak && peak.uniqueCount > 0
            ? { label: peak.label, count: peak.uniqueCount, viewCount: peak.count }
            : null,
        filters: {
          device: deviceFilter,
          referrer: referrerFilter
        }
    };
}

app.get("/admin/event-analytics", requireAdmin, async (req, res) => {
  try {
    const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
    if (!eventId) return;
    const analytics = await loadEventAnalytics(eventId, req.query);
    res.json({ ok: true, analytics });
  } catch (error) {
    if (error.statusCode === 400) {
      res.status(400).json({ ok: false, error: error.message });
      return;
    }
    console.error("GET /admin/event-analytics error:", error);
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: "Failed to load analytics" });
    }
  }
});

app.get("/admin/events/:id/visit-report.pdf", requireAdmin, async (req, res) => {
  const eventId = await ensureEventOwnership(req.params.id, req.userId, res);
  if (!eventId) return;
  try {
    const eventResult = await pool.query("SELECT name FROM events WHERE id = $1", [eventId]);
    const analytics = await loadEventAnalytics(eventId, req.query);
    const pdf = await createVisitReportPdfBuffer({
      eventName: eventResult.rows[0]?.name || "Event",
      analytics
    });
    const filename = visitReportPdfFilename(eventResult.rows[0]?.name);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(pdf);
  } catch (error) {
    console.error("GET /admin/events/:id/visit-report.pdf error:", error);
    if (!res.headersSent) {
      const status = error.statusCode === 400 ? 400 : 500;
      res.status(status).json({
        ok: false,
        error: status === 400 ? error.message : "Kunde inte skapa PDF."
      });
    }
  }
});

const ACTIVITY_LOG_TYPES = new Set([
  "checkout_started",
  "mollie_created",
  "direct_registration",
  "payment_paid",
  "payment_canceled",
  "payment_expired",
  "payment_failed",
  "payment_open",
  "payment_status",
  "booking_created",
  "email_sent"
]);

app.get("/admin/event-activity-log", requireAdmin, async (req, res) => {
  try {
    const range = resolveAnalyticsRange({
      from: req.query.from,
      to: req.query.to,
      preset: req.query.preset
    });
    if (!range.from || !range.to) {
      res.status(400).json({ ok: false, error: "Ogiltigt datumintervall." });
      return;
    }

    const typeFilter = String(req.query.type || "all").trim();
    const limitRaw = Number.parseInt(req.query.limit, 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 500) : 200;
    const offsetRaw = Number.parseInt(req.query.offset, 10);
    const offset = Number.isFinite(offsetRaw) ? Math.max(offsetRaw, 0) : 0;

    const organizationFilter = String(req.query.organization || "").trim();
    const filterEventId = normalizeEventId(req.query.eventId);

    const isSuperAdmin = await userIsSuperAdmin(req.userId);

    const dateWhere = `(l.created_at AT TIME ZONE '${ANALYTICS_TZ}')::date >= $1::date AND (l.created_at AT TIME ZONE '${ANALYTICS_TZ}')::date <= $2::date`;
    const params = [range.from, range.to];
    let scopeSql = "";
    const joinSql = `
      JOIN events e ON e.id = l.event_id
      LEFT JOIN admin_user_profiles p ON p.user_id = e.user_id
    `;

    if (isSuperAdmin) {
      scopeSql = "1=1";
      if (organizationFilter) {
        params.push(organizationFilter);
        scopeSql += ` AND TRIM(COALESCE(p.organization, '')) = $${params.length}`;
      }
      if (filterEventId) {
        params.push(filterEventId);
        scopeSql += ` AND l.event_id = $${params.length}`;
      }
    } else {
      if (!filterEventId) {
        res.status(400).json({ ok: false, error: "eventId required" });
        return;
      }
      const eventId = await ensureEventOwnership(req.query.eventId, req.userId, res);
      if (!eventId) {
        return;
      }
      params.push(eventId);
      scopeSql = `l.event_id = $${params.length}`;
    }

    let typeSql = "";
    if (typeFilter !== "all" && ACTIVITY_LOG_TYPES.has(typeFilter)) {
      params.push(typeFilter);
      typeSql = ` AND l.activity_type = $${params.length}`;
    }

    const countResult = await pool.query(
      `
        SELECT COUNT(*)::int AS total
        FROM event_activity_log l
        ${joinSql}
        WHERE ${scopeSql}
          AND ${dateWhere}
          ${typeSql}
      `,
      params
    );

    const listParams = [...params, limit, offset];
    const rowsResult = await pool.query(
      `
        SELECT
          l.id,
          l.event_id,
          l.visitor_id,
          l.activity_type,
          l.order_number,
          l.payment_id,
          l.payload,
          l.created_at,
          e.name AS event_name,
          COALESCE(NULLIF(TRIM(p.organization), ''), '–') AS organization
        FROM event_activity_log l
        ${joinSql}
        WHERE ${scopeSql}
          AND ${dateWhere}
          ${typeSql}
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT $${listParams.length - 1}
        OFFSET $${listParams.length}
      `,
      listParams
    );

    res.json({
      ok: true,
      log: {
        from: range.from,
        to: range.to,
        total: countResult.rows[0]?.total ?? 0,
        limit,
        offset,
        entries: (rowsResult.rows || []).map((row) => ({
          id: row.id,
          eventId: row.event_id,
          eventName: row.event_name || "",
          organization: row.organization || "",
          visitorId: row.visitor_id || "",
          activityType: row.activity_type,
          orderNumber: row.order_number || "",
          paymentId: row.payment_id || "",
          payload: row.payload || {},
          createdAt: row.created_at
        }))
      }
    });
  } catch (error) {
    res.status(500).json({ ok: false, error: "Failed to load activity log" });
  }
});

const EVENT_UPDATED_AT_CHILD_TABLES = [
  "event_sections",
  "program_items",
  "prices",
  "place_settings",
  "hero_section",
  "speakers",
  "partners",
  "event_gallery_images",
  "event_custom_fields",
  "discount_codes"
];

const ensureEventUpdatedAt = async (db) => {
  await db.query(`
    UPDATE events e
    SET updated_at = GREATEST(
      e.updated_at,
      e.created_at,
      COALESCE((SELECT MAX(ps.updated_at) FROM place_settings ps WHERE ps.event_id = e.id), e.created_at),
      COALESCE((SELECT MAX(pi.created_at) FROM program_items pi WHERE pi.event_id = e.id), e.created_at),
      COALESCE((SELECT MAX(s.created_at) FROM speakers s WHERE s.event_id = e.id), e.created_at),
      COALESCE((SELECT MAX(p.created_at) FROM partners p WHERE p.event_id = e.id), e.created_at),
      COALESCE((SELECT MAX(g.created_at) FROM event_gallery_images g WHERE g.event_id = e.id), e.created_at),
      COALESCE((SELECT MAX(cf.created_at) FROM event_custom_fields cf WHERE cf.event_id = e.id), e.created_at),
      COALESCE((SELECT MAX(dc.created_at) FROM discount_codes dc WHERE dc.event_id = e.id), e.created_at)
    )
  `);
  await db.query(`
    CREATE OR REPLACE FUNCTION events_row_set_updated_at()
    RETURNS TRIGGER AS $$
    BEGIN
      NEW.updated_at = NOW();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  await db.query(`
    CREATE OR REPLACE FUNCTION bump_event_updated_at_from_child()
    RETURNS TRIGGER AS $$
    DECLARE eid INTEGER;
    BEGIN
      IF TG_OP = 'DELETE' THEN
        eid := OLD.event_id;
      ELSE
        eid := NEW.event_id;
      END IF;
      IF eid IS NOT NULL THEN
        UPDATE events SET updated_at = NOW() WHERE id = eid;
      END IF;
      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);
  await db.query("DROP TRIGGER IF EXISTS events_row_updated_at ON events");
  await db.query(`
    CREATE TRIGGER events_row_updated_at
    BEFORE UPDATE ON events
    FOR EACH ROW
    EXECUTE FUNCTION events_row_set_updated_at()
  `);
  for (const table of EVENT_UPDATED_AT_CHILD_TABLES) {
    const triggerName = `bump_event_updated_at_${table}`;
    await db.query(`DROP TRIGGER IF EXISTS ${triggerName} ON ${table}`);
    await db.query(`
      CREATE TRIGGER ${triggerName}
      AFTER INSERT OR UPDATE OR DELETE ON ${table}
      FOR EACH ROW
      EXECUTE FUNCTION bump_event_updated_at_from_child()
    `);
  }
};

const ensureBookingsTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id SERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  const emailVerifiedColumn = await pool.query(
    `
      SELECT 1
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'admin_users'
        AND column_name = 'email_verified'
    `
  );
  await pool.query(`
    ALTER TABLE admin_users
      ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS verification_token TEXT,
      ADD COLUMN IF NOT EXISTS verification_token_expires_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reset_password_token TEXT,
      ADD COLUMN IF NOT EXISTS reset_password_expires_at TIMESTAMPTZ
  `);
  if (emailVerifiedColumn.rowCount === 0) {
    await pool.query(
      "UPDATE admin_users SET email_verified = TRUE WHERE verification_token IS NULL"
    );
  }
  const migration = await pool.connect();
  try {
    await migration.query("BEGIN");
    const superAdminColumn = await migration.query(
      `
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'admin_users'
          AND column_name = 'is_superadmin'
      `
    );
    await migration.query(`
      ALTER TABLE admin_users
        ADD COLUMN IF NOT EXISTS is_superadmin BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS previous_login_at TIMESTAMPTZ
    `);
    if (superAdminColumn.rowCount === 0) {
      await migration.query(
        "UPDATE admin_users SET is_superadmin = TRUE WHERE LOWER(username) = 'admin'"
      );
    }
    await migration.query(`
      UPDATE admin_users
      SET last_login_at = COALESCE(last_login_at, NOW()),
          previous_login_at = COALESCE(previous_login_at, NOW())
      WHERE last_login_at IS NULL OR previous_login_at IS NULL
    `);
    await migration.query("COMMIT");
  } catch (error) {
    await migration.query("ROLLBACK");
    throw error;
  } finally {
    migration.release();
  }
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_trusted_devices (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS admin_trusted_devices_user_token
      ON admin_trusted_devices (user_id, token_hash)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_login_challenges (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      code_hash TEXT NOT NULL,
      device_token_hash TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await hashLegacyAccountTokens();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_user_profiles (
      user_id INTEGER PRIMARY KEY,
      first_name TEXT NOT NULL DEFAULT '',
      last_name TEXT NOT NULL DEFAULT '',
      organization TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      postal_code TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      bg_number TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE admin_user_profiles
      ADD COLUMN IF NOT EXISTS profile_id TEXT UNIQUE,
      ADD COLUMN IF NOT EXISTS org_number TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS subscription_plan TEXT NOT NULL DEFAULT 'bas',
      ADD COLUMN IF NOT EXISTS bas_event_credits INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS premium_activated_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS premium_ends_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS premium_avslut_requested_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS vat_exempt BOOLEAN NOT NULL DEFAULT FALSE
  `);
  try {
    await pool.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS admin_user_profiles_email_lower_unique
      ON admin_user_profiles (LOWER(TRIM(email)))
      WHERE TRIM(email) <> ''
    `);
  } catch (e) {
    // Index kan misslyckas om det finns dubletter i e-post; appen hindrar nya dubbletter ändå
    // eslint-disable-next-line no-console
    console.warn("Unique index on admin_user_profiles email skipped:", e.message);
  }
  const profilesToFix = await pool.query(`
    SELECT user_id FROM admin_user_profiles
    WHERE profile_id IS NULL OR length(profile_id) != 5
  `);
  for (const row of profilesToFix.rows || []) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const newId = generateShortProfileId();
      try {
        await pool.query(
          "UPDATE admin_user_profiles SET profile_id = $1 WHERE user_id = $2",
          [newId, row.user_id]
        );
        break;
      } catch (e) {
        if (e.code === "23505" && attempt < 9) continue;
        throw e;
      }
    }
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      user_id INTEGER,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      theme TEXT NOT NULL DEFAULT 'default',
      event_start_date DATE,
      event_end_date DATE,
      registration_deadline DATE,
      bas_credit_used BOOLEAN NOT NULL DEFAULT FALSE,
      max_participants INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_event_booking_seen (
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      seen_login_at TIMESTAMPTZ NOT NULL,
      PRIMARY KEY (user_id, event_id)
    )
  `);
  await pool.query(`
    ALTER TABLE events
      ADD COLUMN IF NOT EXISTS user_id INTEGER,
      ADD COLUMN IF NOT EXISTS theme TEXT NOT NULL DEFAULT 'default',
      ADD COLUMN IF NOT EXISTS event_start_date DATE,
      ADD COLUMN IF NOT EXISTS event_end_date DATE,
      ADD COLUMN IF NOT EXISTS registration_deadline DATE,
      ADD COLUMN IF NOT EXISTS bas_credit_used BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS max_participants INTEGER,
      ADD COLUMN IF NOT EXISTS vat_rate_percent INTEGER NOT NULL DEFAULT 25,
      ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  `);
  await pool.query(`ALTER TABLE events ALTER COLUMN theme SET DEFAULT 'zinc'`);
  const defaultEventResult = await pool.query(
    `
      INSERT INTO events (slug, name)
      VALUES ('default', 'Standardevent')
      ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
      RETURNING id
    `
  );
  defaultEventId = defaultEventResult.rows[0]?.id || null;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id SERIAL PRIMARY KEY,
      event_id INTEGER,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      city TEXT NOT NULL,
      phone TEXT NOT NULL,
      organization TEXT NOT NULL,
      ticket TEXT NOT NULL DEFAULT '',
      terms BOOLEAN NOT NULL DEFAULT FALSE,
      payment_status TEXT NOT NULL DEFAULT 'pending',
      pris TEXT NOT NULL DEFAULT '',
      custom_fields JSONB NOT NULL DEFAULT '[]',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_shares (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      owner_user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      shared_with_user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      shared_with_email TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      CONSTRAINT event_shares_event_user_unique UNIQUE (event_id, shared_with_user_id),
      CONSTRAINT event_shares_not_self CHECK (owner_user_id <> shared_with_user_id)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_shares_shared_with
      ON event_shares (shared_with_user_id)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_shares_event
      ON event_shares (event_id)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_sections (
      event_id INTEGER PRIMARY KEY,
      show_program BOOLEAN NOT NULL DEFAULT TRUE,
      show_place BOOLEAN NOT NULL DEFAULT TRUE,
      show_text BOOLEAN NOT NULL DEFAULT TRUE,
      show_speakers BOOLEAN NOT NULL DEFAULT TRUE,
      show_partners BOOLEAN NOT NULL DEFAULT TRUE,
      show_name BOOLEAN NOT NULL DEFAULT TRUE,
      show_email BOOLEAN NOT NULL DEFAULT TRUE,
      show_phone BOOLEAN NOT NULL DEFAULT TRUE,
      show_city BOOLEAN NOT NULL DEFAULT TRUE,
      show_organization BOOLEAN NOT NULL DEFAULT TRUE,
      show_translate BOOLEAN NOT NULL DEFAULT TRUE,
      show_discount_code BOOLEAN NOT NULL DEFAULT TRUE,
      show_faq BOOLEAN NOT NULL DEFAULT FALSE,
      section_order TEXT,
      form_field_order TEXT,
      section_label_program TEXT DEFAULT '',
      section_label_speakers TEXT DEFAULT '',
      section_label_partners TEXT DEFAULT '',
      section_label_faq TEXT DEFAULT '',
      faq_text TEXT DEFAULT '',
      speakers_layout TEXT NOT NULL DEFAULT 'grid',
      translate_default_language TEXT NOT NULL DEFAULT 'sv',
      show_gallery BOOLEAN NOT NULL DEFAULT FALSE,
      section_label_gallery TEXT DEFAULT '',
      gallery_mode TEXT NOT NULL DEFAULT 'grid',
      show_form_button BOOLEAN NOT NULL DEFAULT FALSE,
      section_label_form_button TEXT DEFAULT '',
      form_button_width TEXT NOT NULL DEFAULT 'wide',
      show_social BOOLEAN NOT NULL DEFAULT FALSE,
      section_label_social TEXT DEFAULT '',
      social_instagram_url TEXT DEFAULT '',
      social_facebook_url TEXT DEFAULT '',
      social_linkedin_url TEXT DEFAULT '',
      social_show_instagram BOOLEAN NOT NULL DEFAULT TRUE,
      social_show_facebook BOOLEAN NOT NULL DEFAULT TRUE,
      social_show_linkedin BOOLEAN NOT NULL DEFAULT TRUE,
      social_icon_style TEXT NOT NULL DEFAULT 'color',
      social_icon_shape TEXT NOT NULL DEFAULT 'rounded',
      social_caption TEXT DEFAULT '',
      faq_collapse BOOLEAN NOT NULL DEFAULT FALSE
    )
  `);
  await pool.query(`
    ALTER TABLE event_sections
      ADD COLUMN IF NOT EXISTS show_name BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_email BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_phone BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_city BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_organization BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_translate BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_discount_code BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS show_faq BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS section_order TEXT,
      ADD COLUMN IF NOT EXISTS form_field_order TEXT,
      ADD COLUMN IF NOT EXISTS section_label_program TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS section_label_speakers TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS section_label_partners TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS section_label_faq TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS faq_text TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS speakers_layout TEXT NOT NULL DEFAULT 'grid',
      ADD COLUMN IF NOT EXISTS translate_default_language TEXT NOT NULL DEFAULT 'sv',
      ADD COLUMN IF NOT EXISTS show_gallery BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS section_label_gallery TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS gallery_mode TEXT NOT NULL DEFAULT 'grid',
      ADD COLUMN IF NOT EXISTS show_form_button BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS section_label_form_button TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS form_button_width TEXT NOT NULL DEFAULT 'wide',
      ADD COLUMN IF NOT EXISTS faq_collapse BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS show_social BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS section_label_social TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS social_instagram_url TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS social_facebook_url TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS social_linkedin_url TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS social_show_instagram BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS social_show_facebook BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS social_show_linkedin BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS social_icon_style TEXT NOT NULL DEFAULT 'color',
      ADD COLUMN IF NOT EXISTS social_icon_shape TEXT NOT NULL DEFAULT 'rounded',
      ADD COLUMN IF NOT EXISTS social_caption TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS invert_text BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_program BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_faq BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_speakers BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_partners BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_gallery BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_place BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_form_button BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS invert_social BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS show_contact BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS section_label_contact TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_organization TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_street TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_postal_code TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_city TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_phone TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_email TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_website TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS contact_note TEXT DEFAULT '',
      ADD COLUMN IF NOT EXISTS invert_contact BOOLEAN NOT NULL DEFAULT FALSE
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_gallery_images (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      image_url TEXT NOT NULL,
      position INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_custom_fields (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL,
      is_required BOOLEAN NOT NULL DEFAULT FALSE,
      is_visible BOOLEAN NOT NULL DEFAULT TRUE,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE event_custom_fields
      ADD COLUMN IF NOT EXISTS is_visible BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS choice_options TEXT NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS max_choices INTEGER,
      ADD COLUMN IF NOT EXISTS min_choices INTEGER NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS include_in_confirmation BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_page_views (
      event_id INTEGER PRIMARY KEY,
      view_count INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_page_view_hits (
      id BIGSERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      device_type TEXT NOT NULL DEFAULT 'unknown',
      referrer_type TEXT NOT NULL DEFAULT 'direct',
      referrer_host TEXT NOT NULL DEFAULT ''
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_page_view_hits_event_viewed
      ON event_page_view_hits (event_id, viewed_at DESC)
  `);
  await pool.query(`
    ALTER TABLE event_page_view_hits
      ADD COLUMN IF NOT EXISTS visitor_id TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_page_view_hits_event_visitor
      ON event_page_view_hits (event_id, visitor_id)
      WHERE visitor_id <> ''
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_section_view_days (
      event_id INTEGER NOT NULL,
      section_key TEXT NOT NULL,
      view_date DATE NOT NULL,
      visible_ms BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY (event_id, section_key, view_date)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_page_view_hits (
      id BIGSERIAL PRIMARY KEY,
      page_key TEXT NOT NULL DEFAULT 'home',
      viewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      visitor_id TEXT NOT NULL DEFAULT ''
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_site_page_view_hits_page_viewed
      ON site_page_view_hits (page_key, viewed_at DESC)
  `);
  await pool.query(`
    ALTER TABLE site_page_view_hits
      ADD COLUMN IF NOT EXISTS device_type TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS referrer_type TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS referrer_host TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
      ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_activity_log (
      id BIGSERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      visitor_id TEXT NOT NULL DEFAULT '',
      activity_type TEXT NOT NULL,
      order_number TEXT,
      payment_id TEXT,
      payload JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_activity_log_event_created
      ON event_activity_log (event_id, created_at DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_activity_log_event_type
      ON event_activity_log (event_id, activity_type, created_at DESC)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_activity_log_created
      ON event_activity_log (created_at)
  `);
  await pool.query(`
    ALTER TABLE bookings
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS organization TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS ticket TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS terms BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'pending',
      ADD COLUMN IF NOT EXISTS pris TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS custom_fields JSONB NOT NULL DEFAULT '[]',
      ADD COLUMN IF NOT EXISTS order_number TEXT,
      ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS refund_amount NUMERIC(10, 2),
      ADD COLUMN IF NOT EXISTS mollie_refund_id TEXT,
      ADD COLUMN IF NOT EXISTS voided_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS voided_by_user_id INTEGER,
      ADD COLUMN IF NOT EXISTS discount_code TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS added_manually BOOLEAN NOT NULL DEFAULT FALSE
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_refunds (
      id SERIAL PRIMARY KEY,
      booking_id INTEGER NOT NULL,
      payment_id TEXT NOT NULL,
      mollie_refund_id TEXT,
      amount_value NUMERIC(10, 2) NOT NULL,
      currency TEXT NOT NULL DEFAULT 'SEK',
      created_by_user_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS payment_refunds_booking_id_unique
    ON payment_refunds (booking_id)
  `);

  const partialRefundFix = await pool.query(`
    SELECT id, pris, refund_amount, payment_status
    FROM bookings
    WHERE payment_status = 'refunded'
      AND COALESCE(refund_amount, 0) > 0
  `);
  for (const row of partialRefundFix.rows || []) {
    const ticket = Math.round(parsePrisToNumber(row.pris) * 100) / 100;
    const refunded = Math.round(parsePrisToNumber(row.refund_amount) * 100) / 100;
    if (ticket > 0.01 && refunded > 0 && refunded < ticket - 0.001) {
      await pool.query(
        `UPDATE bookings SET payment_status = 'paid', refunded_at = NULL WHERE id = $1`,
        [row.id]
      );
    }
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS program_items (
      id SERIAL PRIMARY KEY,
      event_id INTEGER,
      time_text TEXT NOT NULL,
      description TEXT NOT NULL,
      position INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE program_items
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS position INTEGER
  `);
  await pool.query(`
    UPDATE program_items
    SET position = sub.pos
    FROM (
      SELECT id, ROW_NUMBER() OVER (ORDER BY time_text ASC, id ASC) AS pos
      FROM program_items
    ) AS sub
    WHERE program_items.id = sub.id
      AND program_items.position IS NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS place_settings (
      id INTEGER PRIMARY KEY,
      event_id INTEGER,
      address TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE place_settings
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT ''
  `);
  if (defaultEventId) {
    await pool.query(
      `
        INSERT INTO place_settings (id, event_id, address, description)
        VALUES ($1, $1, '', '')
        ON CONFLICT (id) DO NOTHING
      `,
      [defaultEventId]
    );
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_orders (
      payment_id TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      status TEXT NOT NULL,
      booking_id INTEGER,
      booking_ids INTEGER[],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    ALTER TABLE payment_orders
      ADD COLUMN IF NOT EXISTS booking_ids INTEGER[]
  `);

  await pool.query(`
    ALTER TABLE payment_orders
      ADD COLUMN IF NOT EXISTS verify_token TEXT
  `);
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS payment_orders_verify_token_key
      ON payment_orders (verify_token)
  `);

  await pool.query(`
    UPDATE bookings b
    SET discount_code = UPPER(TRIM(po.payload->>'discountCode'))
    FROM payment_orders po
    WHERE po.booking_id = b.id
      AND COALESCE(b.discount_code, '') = ''
      AND COALESCE(TRIM(po.payload->>'discountCode'), '') <> ''
  `);
  await pool.query(`
    UPDATE bookings b
    SET discount_code = UPPER(TRIM(item.elem->>'discountCode'))
    FROM payment_orders po
    JOIN LATERAL unnest(po.booking_ids) WITH ORDINALITY AS matched(booking_id, ord) ON true
    JOIN LATERAL jsonb_array_elements(COALESCE(po.payload->'items', '[]'::jsonb)) WITH ORDINALITY AS item(elem, ord)
      ON item.ord = matched.ord
    WHERE b.id = matched.booking_id
      AND COALESCE(b.discount_code, '') = ''
      AND COALESCE(TRIM(item.elem->>'discountCode'), '') <> ''
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS speakers (
      id SERIAL PRIMARY KEY,
      event_id INTEGER,
      name TEXT NOT NULL,
      bio TEXT NOT NULL,
      image_url TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE speakers
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS position INTEGER
  `);
  await pool.query(`
    UPDATE speakers s
    SET position = sub.pos
    FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY created_at DESC, id DESC) AS pos
      FROM speakers
    ) AS sub
    WHERE s.id = sub.id AND s.position IS NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS partners (
      id SERIAL PRIMARY KEY,
      event_id INTEGER,
      name TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE partners
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS url TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS position INTEGER
  `);
  await pool.query(`
    UPDATE partners p
    SET position = sub.pos
    FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY created_at DESC, id DESC) AS pos
      FROM partners
    ) AS sub
    WHERE p.id = sub.id AND p.position IS NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS partner_link_clicks (
      id BIGSERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      partner_id INTEGER NOT NULL,
      clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_partner_link_clicks_event_partner
      ON partner_link_clicks (event_id, partner_id)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_partner_link_clicks_event_clicked
      ON partner_link_clicks (event_id, clicked_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS social_link_clicks (
      id BIGSERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      platform TEXT NOT NULL,
      clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_social_link_clicks_event_platform
      ON social_link_clicks (event_id, platform)
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_social_link_clicks_event_clicked
      ON social_link_clicks (event_id, clicked_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS email_footer_clicks (
      id BIGSERIAL PRIMARY KEY,
      event_id INTEGER,
      clicked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_email_footer_clicks_clicked
      ON email_footer_clicks (clicked_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_checkin_access (
      event_id INTEGER PRIMARY KEY,
      token TEXT NOT NULL UNIQUE,
      pin TEXT NOT NULL,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked BOOLEAN NOT NULL DEFAULT FALSE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    UPDATE event_gallery_images g
    SET position = sub.pos
    FROM (
      SELECT id, ROW_NUMBER() OVER (PARTITION BY event_id ORDER BY created_at ASC, id ASC) AS pos
      FROM event_gallery_images
    ) AS sub
    WHERE g.id = sub.id AND g.position IS NULL
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS prices (
      id SERIAL PRIMARY KEY,
      event_id INTEGER,
      name TEXT NOT NULL,
      amount INTEGER NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      position INTEGER NOT NULL,
      max_quantity INTEGER,
      is_active BOOLEAN NOT NULL DEFAULT TRUE
    )
  `);
  await pool.query(`
    ALTER TABLE prices
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS max_quantity INTEGER,
      ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS sales_end_date DATE,
      ADD COLUMN IF NOT EXISTS price_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS show_sales_end_on_card BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS sales_start_date DATE
  `);
  const priceCount = await pool.query(
    "SELECT COUNT(*)::int AS count FROM prices WHERE event_id = $1",
    [defaultEventId]
  );
  if (priceCount.rows[0].count === 0 && defaultEventId) {
    await pool.query(
      `
        INSERT INTO prices (event_id, name, amount, position)
        VALUES
          ($1, 'Student', 199, 1),
          ($1, 'Ordinarie', 399, 2),
          ($1, 'Premium', 899, 3)
      `,
      [defaultEventId]
    );
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS hero_section (
      id INTEGER PRIMARY KEY,
      event_id INTEGER,
      title TEXT NOT NULL,
      body_html TEXT NOT NULL,
      image_url TEXT NOT NULL DEFAULT ''
    )
  `);
  await pool.query(`
    ALTER TABLE hero_section
      ADD COLUMN IF NOT EXISTS event_id INTEGER,
      ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS video_url TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS background_kind TEXT NOT NULL DEFAULT 'image',
      ADD COLUMN IF NOT EXISTS show_event_name BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS show_cta_button BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS show_date_place BOOLEAN NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS cta_button_width TEXT NOT NULL DEFAULT 'medium',
      ADD COLUMN IF NOT EXISTS show_event_time BOOLEAN NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS event_time_text TEXT NOT NULL DEFAULT ''
  `);
  if (defaultEventId) {
    await pool.query(
      `
        INSERT INTO hero_section (id, event_id, title, body_html)
        VALUES ($1, $1, '', '')
        ON CONFLICT (id) DO NOTHING
      `,
      [defaultEventId]
    );
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS discount_codes (
      id SERIAL PRIMARY KEY,
      event_id INTEGER,
      code TEXT NOT NULL UNIQUE,
      percent INTEGER NOT NULL,
      max_uses INTEGER,
      used_count INTEGER NOT NULL DEFAULT 0,
      expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    ALTER TABLE discount_codes
      ADD COLUMN IF NOT EXISTS event_id INTEGER
  `);
  await pool.query("ALTER TABLE discount_codes DROP CONSTRAINT IF EXISTS discount_codes_code_key");
  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS discount_codes_event_code_unique
      ON discount_codes (event_id, code)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payout_requests (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL,
      profile_id TEXT NOT NULL DEFAULT '',
      organization TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pågår',
      event_ids INTEGER[] NOT NULL DEFAULT '{}',
      event_names TEXT NOT NULL DEFAULT '',
      amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pågår'");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS event_ids INTEGER[] NOT NULL DEFAULT '{}'");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS event_names TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS amount NUMERIC(12, 2) NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS bookings_anonymized_at TIMESTAMPTZ");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS org_number TEXT NOT NULL DEFAULT ''");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS payout_fee NUMERIC(12, 2) NOT NULL DEFAULT 0");
  await pool.query("ALTER TABLE payout_requests ADD COLUMN IF NOT EXISTS net_amount NUMERIC(12, 2)");
  await pool.query(`
    CREATE TABLE IF NOT EXISTS event_payout_disbursements (
      id SERIAL PRIMARY KEY,
      event_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      is_partial BOOLEAN NOT NULL DEFAULT TRUE,
      amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      payout_fee NUMERIC(12, 2) NOT NULL DEFAULT 0,
      net_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_by_admin_id INTEGER,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_event_payout_disbursements_event
      ON event_payout_disbursements (event_id, created_at DESC)
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(
    `
      INSERT INTO platform_settings (key, value)
      VALUES ($1, $2::jsonb)
      ON CONFLICT (key) DO NOTHING
    `,
    [PLATFORM_SETTINGS_SERVICE_FEE_KEY, JSON.stringify(DEFAULT_SERVICE_FEE_TIERS)]
  );
  await pool.query(
    `
      INSERT INTO platform_settings (key, value)
      VALUES ($1, $2::jsonb)
      ON CONFLICT (key) DO NOTHING
    `,
    [PLATFORM_SETTINGS_PREMIUM_PRICE_KEY, JSON.stringify(cachedPremiumPriceYear)]
  );
  await pool.query(
    `
      INSERT INTO platform_settings (key, value)
      VALUES ($1, $2::jsonb)
      ON CONFLICT (key) DO NOTHING
    `,
    [PLATFORM_SETTINGS_PAYOUT_FEE_KEY, JSON.stringify(cachedPayoutFeeAmount)]
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_messages (
      id SERIAL PRIMARY KEY,
      body TEXT NOT NULL,
      audience TEXT NOT NULL,
      active BOOLEAN NOT NULL DEFAULT TRUE,
      created_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      removed_at TIMESTAMPTZ,
      CONSTRAINT admin_messages_audience_check CHECK (audience IN ('bas', 'premium', 'all', 'upcoming', 'inactive_4m'))
    )
  `);
  await pool.query(`
    ALTER TABLE admin_messages DROP CONSTRAINT IF EXISTS admin_messages_audience_check
  `);
  await pool.query(`
    ALTER TABLE admin_messages
      ADD CONSTRAINT admin_messages_audience_check
      CHECK (audience IN ('bas', 'premium', 'all', 'upcoming', 'inactive_4m'))
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_admin_messages_active_created
      ON admin_messages (active, created_at DESC)
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_message_reads (
      message_id INTEGER NOT NULL REFERENCES admin_messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
      opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      dismissed_at TIMESTAMPTZ,
      PRIMARY KEY (message_id, user_id)
    )
  `);
  await pool.query(`
    ALTER TABLE admin_message_reads
      ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ
  `);

  await pool.query(`
    ALTER TABLE admin_user_profiles
      ALTER COLUMN subscription_plan SET DEFAULT 'bas'
  `);
  await pool.query(`
    UPDATE admin_user_profiles
    SET subscription_plan = 'bas'
    WHERE subscription_plan IS NULL OR subscription_plan = 'gratis'
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS outbound_emails (
      id SERIAL PRIMARY KEY,
      sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      recipient_count INTEGER NOT NULL DEFAULT 1 CHECK (recipient_count > 0)
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_outbound_emails_sent_at
      ON outbound_emails (sent_at)
  `);

  if (defaultEventId) {
    await pool.query("UPDATE bookings SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE program_items SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE prices SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE speakers SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE partners SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE place_settings SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE hero_section SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
    await pool.query("UPDATE discount_codes SET event_id = $1 WHERE event_id IS NULL", [
      defaultEventId
    ]);
  }
  await ensureEventUpdatedAt(pool);
};

waitForDatabase(pool)
  .then(() => ensureBookingsTable())
  .then(() => loadServiceFeeTiersFromDb())
  .then(() => loadPremiumPriceFromDb())
  .then(() => loadPremiumDiscountCodesFromDb())
  .then(() => loadTicketPriceCapFromDb())
  .then(() => loadPayoutFeeFromDb())
  .then(() => loadEventInactiveAfterDaysFromDb())
  .then(() => {
    startHealthMonitor(pool);
    startUploadsBackup(UPLOAD_DIR);
    startActivityLogRetention();
    startPaymentReconcile();
    app.listen(PORT, () => {
      // eslint-disable-next-line no-console
      console.log(`Backend listening on http://localhost:${PORT}`);
    });
  })
  .catch(async (error) => {
    // eslint-disable-next-line no-console
    console.error("Failed to ensure bookings table", error);
    await sendDbMonitorAlert({
      title: "Kyrkevent Bokning: databas vid uppstart",
      message: `Kunde inte initiera databasen vid start.\n${error.message}`,
      priority: 2
    });
    process.exit(1);
  });
