/**
 * Public-origin derivation.
 *
 * The QR code on the prescription PDF must point at the host the doctor
 * actually reached: the LAN IP in a clinic, localhost on a laptop, a tunnel
 * URL in a demo. So the origin is taken from the request headers rather than
 * hard-coded, and shared by every route that builds a link.
 */

/**
 * Derives the public origin of the current request.
 *
 * An explicitly forwarded host wins (reverse proxy / tunnel); otherwise the
 * `host` header is used. The protocol comes from `x-forwarded-proto` when
 * present, because TLS is usually terminated by the proxy.
 */
export function deriveOrigin(request: Request): string {
  const url = new URL(request.url);

  const forwardedHost = request.headers.get("x-forwarded-host");
  const forwardedProto = request.headers.get("x-forwarded-proto");

  if (forwardedHost) {
    const proto = forwardedProto?.split(",")[0]?.trim() || url.protocol.replace(":", "");
    return `${proto}://${forwardedHost.split(",")[0]?.trim()}`;
  }

  const host = request.headers.get("host");
  if (host) {
    const proto = forwardedProto?.split(",")[0]?.trim() || url.protocol.replace(":", "");
    return `${proto}://${host}`;
  }

  return url.origin;
}
