import DOMPurify from "dompurify";

export const PROGRAM_DIVIDER_MARKER = "__evento_divider__";

const EVENT_HTML_CONFIG = {
  ALLOWED_TAGS: [
    "p",
    "br",
    "div",
    "span",
    "b",
    "strong",
    "i",
    "em",
    "u",
    "ul",
    "ol",
    "li",
    "a",
    "font",
    "h2",
    "h3"
  ],
  ALLOWED_ATTR: ["href", "rel", "target", "size", "style"],
  ALLOW_DATA_ATTR: false,
  ALLOW_UNKNOWN_PROTOCOLS: false
};

const SAFE_FONT_SIZE =
  /^(\d+(\.\d+)?(px|pt|em|rem|%)|xx-small|x-small|small|medium|large|x-large|xx-large)$/i;
const SAFE_TEXT_ALIGN = /^(left|right|center|justify)$/i;
const SAFE_HREF = /^(https?:|mailto:)/i;

let hookInstalled = false;

function keepSafeStyle(styleValue) {
  const kept = [];
  for (const part of String(styleValue || "").split(";")) {
    const separator = part.indexOf(":");
    if (separator < 0) continue;
    const name = part.slice(0, separator).trim().toLowerCase();
    const value = part.slice(separator + 1).trim();
    if (name === "text-align" && SAFE_TEXT_ALIGN.test(value)) {
      kept.push(`text-align: ${value.toLowerCase()}`);
    } else if (name === "font-size" && SAFE_FONT_SIZE.test(value)) {
      kept.push(`font-size: ${value}`);
    }
  }
  return kept.join("; ");
}

function ensureSanitizeHook() {
  if (hookInstalled) return;
  hookInstalled = true;
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href") || "";
      if (!SAFE_HREF.test(href)) {
        node.removeAttribute("href");
      }
      node.setAttribute("rel", "noopener noreferrer");
      node.setAttribute("target", "_blank");
    }
    if (node.hasAttribute?.("style")) {
      const safeStyle = keepSafeStyle(node.getAttribute("style"));
      if (safeStyle) {
        node.setAttribute("style", safeStyle);
      } else {
        node.removeAttribute("style");
      }
    }
  });
}

export function sanitizeEventHtml(value) {
  ensureSanitizeHook();
  return DOMPurify.sanitize(String(value ?? ""), EVENT_HTML_CONFIG).trim();
}

export function sanitizeProgramHtml(value) {
  const raw = String(value ?? "").trim();
  if (raw === PROGRAM_DIVIDER_MARKER) {
    return PROGRAM_DIVIDER_MARKER;
  }
  return sanitizeEventHtml(raw);
}

const CONFIRMATION_NOTE_CONFIG = {
  ALLOWED_TAGS: ["p", "br", "div", "span", "b", "strong", "i", "em", "u", "ul", "ol", "li"],
  ALLOWED_ATTR: [],
  ALLOW_DATA_ATTR: false
};

const CONFIRMATION_HTML_TAG = /<\/?(?:p|br|div|span|b|strong|i|em|u|ul|ol|li)\b/i;

const escapeConfirmationHtml = (value) =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function confirmationNoteLooksLikeHtml(value) {
  return CONFIRMATION_HTML_TAG.test(String(value || ""));
}

export function confirmationNoteToEditorHtml(value) {
  const raw = String(value ?? "");
  if (!raw.trim()) return "";
  if (confirmationNoteLooksLikeHtml(raw)) {
    return sanitizeConfirmationNoteHtml(raw);
  }
  return escapeConfirmationHtml(raw).replace(/\r\n|\r|\n/g, "<br>");
}

export function sanitizeConfirmationNoteHtml(value) {
  ensureSanitizeHook();
  const raw = String(value ?? "");
  const html = confirmationNoteLooksLikeHtml(raw)
    ? raw
    : escapeConfirmationHtml(raw).replace(/\r\n|\r|\n/g, "<br>");
  const sanitized = DOMPurify.sanitize(html, CONFIRMATION_NOTE_CONFIG).trim();
  const text = sanitized.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
  return text ? sanitized : "";
}

export function normalizeHttpUrl(value) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (/[\u0000-\u001F\u007F]/.test(trimmed) || trimmed.startsWith("//")) return "";
  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
  if (hasScheme && !/^https?:/i.test(trimmed)) return "";
  try {
    const parsed = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (!parsed.hostname) return "";
    return parsed.href;
  } catch {
    return "";
  }
}

export function normalizeEditorLink(url) {
  const trimmed = String(url || "").trim();
  if (!trimmed) return "";
  const withScheme = /^(https?:|mailto:)/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:" && parsed.protocol !== "mailto:") {
      return "";
    }
    return parsed.href;
  } catch {
    return "";
  }
}
