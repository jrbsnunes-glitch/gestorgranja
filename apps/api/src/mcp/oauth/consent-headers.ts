type HeaderSink = { setHeader(name: string, value: string): void };

/** A tela de consentimento não entra em iframe, não fica em cache e não manda referrer. */
export function applyConsentHeaders(res: HeaderSink): void {
  res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
