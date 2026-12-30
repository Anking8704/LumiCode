import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { buildHostedPairingUrl } from "../../hostedPairing";
import { setPairingTokenOnUrl } from "@t3tools/shared/remote";

export function resolveDesktopPairingUrl(endpointUrl: string, credential: string): string {
  const url = new URL(endpointUrl);
  url.username = "";
  url.password = "";
  url.search = "";
  url.pathname = "/pair";
  return setPairingTokenOnUrl(url, credential).toString();
}

export function resolveHostedPairingUrl(endpointUrl: string, credential: string): string | null {
  // The desktop fallback is loopback, which would point the scanning phone at itself.
  const hosted = import.meta.env.VITE_HOSTED_APP_URL?.trim();
  if (!hosted || !URL.canParse(hosted)) return null;
  const site = new URL(hosted);
  const url = new URL(endpointUrl);
  if (
    url.protocol !== "https:" ||
    site.protocol !== "https:" ||
    site.username ||
    site.password ||
    isLocalLoopbackHost(site.hostname) ||
    site.hostname.replace(/\.$/, "").endsWith(".localhost")
  ) {
    return null;
  }

  return buildHostedPairingUrl({
    host: endpointUrl,
    token: credential,
  });
}
