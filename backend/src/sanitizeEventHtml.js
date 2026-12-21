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
