function moneyToOre(value) {
  const normalized = String(value ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(",", ".");
  if (!normalized) return null;
  const amount = Number(normalized);
  if (!Number.isFinite(amount)) return null;
  return Math.round(amount * 100);
}

function firstFiniteAmount(...values) {
  for (const value of values) {
    const ore = moneyToOre(value);
    if (ore != null) return ore;
  }
  return null;
}

export function expectedPaymentAmountOre(payload = {}, { basPricePerEvent = 0 } = {}) {
  if (!payload || typeof payload !== "object") return null;

  if (payload.type === "premium") {
    return firstFiniteAmount(payload.amountSek, payload.chargeAmount);
  }

  if (payload.type === "bas") {
    const stored = firstFiniteAmount(payload.chargeAmount, payload.amountSek);
    if (stored != null) return stored;
    const quantity = Math.floor(Number(payload.quantity)) || 1;
    return moneyToOre(quantity * Number(basPricePerEvent || 0));
  }

  const storedCharge = firstFiniteAmount(payload.chargeAmount);
  if (storedCharge != null) return storedCharge;

  const serviceFeeOre = moneyToOre(payload.serviceFee) ?? 0;
  if (Array.isArray(payload.items) && payload.items.length > 0) {
    let ticketOre = 0;
    for (const item of payload.items) {
      const itemOre = firstFiniteAmount(item?.discountedAmount, item?.priceAmount);
      if (itemOre == null) return null;
      ticketOre += itemOre;
    }
    return ticketOre + serviceFeeOre;
  }

  const ticketOre = firstFiniteAmount(payload.discountedAmount, payload.priceAmount);
  if (ticketOre == null) return null;
  return ticketOre + serviceFeeOre;
}

export function paymentAmountMatches(payment, payload, { currency = "SEK", basPricePerEvent = 0 } = {}) {
  const expectedOre = expectedPaymentAmountOre(payload, { basPricePerEvent });
  const paidOre = moneyToOre(payment?.amount?.value);
  const paidCurrency = String(payment?.amount?.currency || "")
    .trim()
    .toUpperCase();
  const expectedCurrency = String(currency || "SEK")
    .trim()
    .toUpperCase();

  if (expectedOre == null || paidOre == null) {
    return { ok: false, expectedOre, paidOre, paidCurrency, expectedCurrency };
  }
  if (paidCurrency !== expectedCurrency) {
    return { ok: false, expectedOre, paidOre, paidCurrency, expectedCurrency };
  }
  return {
    ok: paidOre === expectedOre,
    expectedOre,
    paidOre,
    paidCurrency,
    expectedCurrency
  };
}

export function parseMollieWebhookPaymentId(body) {
  const raw = body && typeof body === "object" ? body.id : "";
  const paymentId = String(raw || "").trim();
  if (!/^tr_[A-Za-z0-9]+$/.test(paymentId)) return "";
  return paymentId;
}

function normalizePublicBaseUrl(value) {
  const raw = String(value || "")
    .trim()
    .replace(/\/+$/, "");
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return "";
    const host = url.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".localhost")
    ) {
      return "";
    }
    return `${url.origin}${url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
}

export function resolveBackendPublicUrl({
  backendPublicUrl = "",
  backendHealthUrl = ""
} = {}) {
  const fromPublic = normalizePublicBaseUrl(backendPublicUrl);
  if (fromPublic) return fromPublic;

  const health = String(backendHealthUrl || "").trim();
  if (!health) return "";
  try {
    const url = new URL(health);
    const path = url.pathname.replace(/\/+$/, "");
    const basePath = path.toLowerCase().endsWith("/health")
      ? path.slice(0, -"/health".length)
      : path;
    return normalizePublicBaseUrl(`${url.origin}${basePath}`);
  } catch {
    return "";
  }
}

export function mollieWebhookUrl(publicBaseUrl) {
  const base = normalizePublicBaseUrl(publicBaseUrl);
  return base ? `${base}/payments/webhook` : "";
}
