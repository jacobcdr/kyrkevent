import sanitizeHtml from "sanitize-html";

export const PROGRAM_DIVIDER_MARKER = "__evento_divider__";

const EVENT_HTML_OPTIONS = {
  allowedTags: [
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
  allowedAttributes: {
    a: ["href", "rel", "target"],
    font: ["size"],
    span: ["style"],
    p: ["style"],
    div: ["style"],
    li: ["style"],
    ul: ["style"],
    ol: ["style"],
    h2: ["style"],
    h3: ["style"]
  },
  allowedStyles: {
    "*": {
      "text-align": [/^left$/i, /^right$/i, /^center$/i, /^justify$/i],
      "font-size": [
        /^\d+(\.\d+)?(px|pt|em|rem|%)$/i,
        /^(xx-small|x-small|small|medium|large|x-large|xx-large)$/i
      ]
    }
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesByTag: {
    a: ["http", "https", "mailto"]
  },
  allowProtocolRelative: false,
  transformTags: {
    a: (_tagName, attribs) => ({
      tagName: "a",
      attribs: {
        href: attribs.href || "",
        rel: "noopener noreferrer",
        target: "_blank"
      }
    })
  }
};

export function sanitizeEventHtml(value) {
  return sanitizeHtml(String(value ?? ""), EVENT_HTML_OPTIONS).trim();
}

export function sanitizeProgramHtml(value) {
  const raw = String(value ?? "").trim();
  if (raw === PROGRAM_DIVIDER_MARKER) {
    return PROGRAM_DIVIDER_MARKER;
  }
  return sanitizeEventHtml(raw);
}

const CONFIRMATION_NOTE_OPTIONS = {
  allowedTags: ["p", "br", "div", "span", "b", "strong", "i", "em", "u", "ul", "ol", "li"],
  allowedAttributes: {},
  allowedSchemes: []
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

export function sanitizeConfirmationNoteHtml(value) {
  const raw = String(value ?? "");
  const html = confirmationNoteLooksLikeHtml(raw)
    ? raw
    : escapeConfirmationHtml(raw).replace(/\r\n|\r|\n/g, "<br>");
  const sanitized = sanitizeHtml(html, CONFIRMATION_NOTE_OPTIONS).trim();
  const text = sanitized.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").trim();
  return text ? sanitized : "";
}

const decodeConfirmationEntities = (value) =>
  String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"');

const stripConfirmationTags = (value) => decodeConfirmationEntities(String(value || "").replace(/<[^>]+>/g, ""));

export function confirmationNoteToPlainText(value) {
  const html = sanitizeConfirmationNoteHtml(value);
  if (!html) return "";
  const withLists = html.replace(/<(ul|ol)[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => {
    let index = 0;
    const items = String(inner || "").replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, (__, item) => {
      index += 1;
      const prefix = String(tag).toLowerCase() === "ol" ? `${index}. ` : "• ";
      return `${prefix}${stripConfirmationTags(item).trim()}\n`;
    });
    return `\n${items}`;
  });
  return decodeConfirmationEntities(
    withLists
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|div)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
  )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function confirmationNoteToEmailHtml(value) {
  const html = sanitizeConfirmationNoteHtml(value);
  if (!html) return "";
  return html
    .replace(/<p>/gi, '<p style="margin:0 0 8px;">')
    .replace(/<ul>/gi, '<ul style="margin:0 0 12px;padding-left:20px;">')
    .replace(/<ol>/gi, '<ol style="margin:0 0 12px;padding-left:20px;">');
}

export function sanitizeProgramItem(row) {
  if (!row) return row;
  return {
    ...row,
    time_text: sanitizeProgramHtml(row.time_text),
    description: sanitizeProgramHtml(row.description)
  };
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

export function sanitizePartner(row) {
  if (!row) return row;
  return {
    ...row,
    url: normalizeHttpUrl(row.url)
  };
}
