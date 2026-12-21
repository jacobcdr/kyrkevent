function normalizeOrigin(value) {
  return String(value || "")
    .trim()
    .replace(/\/+$/, "");
}

export function resolvePaymentFrontendOrigin({
  requestOrigin,
  allowedOrigins = [],
  primaryFrontendUrl = ""
} = {}) {
  const origin = normalizeOrigin(requestOrigin);
  if (origin && allowedOrigins.includes(origin)) {
    return origin;
  }
  return normalizeOrigin(primaryFrontendUrl);
}

export function paymentStatusRedirectUrl(options) {
  const origin = resolvePaymentFrontendOrigin(options);
  return origin ? `${origin}/payment-status` : "";
}
