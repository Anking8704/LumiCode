import { DEFAULT_HOSTED_APP_URL } from "@t3tools/shared/connectAuth";
import { isLocalLoopbackHost } from "@t3tools/shared/hostClassification";
import { getPairingTokenFromUrl, setPairingTokenOnUrl } from "@t3tools/shared/remote";

export interface HostedPairingRequest {
  readonly host: string;
  readonly token: string;
  readonly label: string;
}

export type HostedAppChannel = "latest" | "nightly";

function explicitHostedAppUrl(): string {
  return import.meta.env.VITE_HOSTED_APP_URL?.trim() || "";
}

export function configuredHostedAppUrl(): string {
  return explicitHostedAppUrl() || DEFAULT_HOSTED_APP_URL;
}

function configuredBackendUrl(): string {
  return import.meta.env.VITE_HTTP_URL?.trim() || import.meta.env.VITE_WS_URL?.trim() || "";
}

export function isHostedStaticApp(url?: URL): boolean {
  const hosted = explicitHostedAppUrl();
  if (!hosted || configuredBackendUrl()) {
    return false;
  }

  if (url === undefined && (typeof window === "undefined" || window.location === undefined)) {
    return false;
  }

  try {
    const site = new URL(hosted);
    return (
      (site.protocol === "http:" || site.protocol === "https:") &&
      !isLocalLoopbackHost(site.hostname) &&
      (url ?? new URL(window.location.href)).origin === site.origin
    );
  } catch {
    return false;
  }
}

export function readHostedPairingRequest(url: URL = new URL(window.location.href)) {
  const host = url.searchParams.get("host")?.trim() ?? "";
  const token = getPairingTokenFromUrl(url)?.trim() ?? "";
  const label = url.searchParams.get("label")?.trim() ?? "";

  if (!host || !token) {
    return null;
  }

  return {
    host,
    token,
    label,
  } satisfies HostedPairingRequest;
}

export function hasHostedPairingRequest(url: URL = new URL(window.location.href)): boolean {
  return readHostedPairingRequest(url) !== null;
}

export function buildHostedPairingUrl(input: {
  readonly host: string;
  readonly token: string;
  readonly label?: string | null;
}): string {
  const url = new URL("/pair", configuredHostedAppUrl());
  url.searchParams.set("host", input.host);

  const label = input.label?.trim();
  if (label) {
    url.searchParams.set("label", label);
  }

  return setPairingTokenOnUrl(url, input.token).toString();
}

export function buildHostedChannelSelectionUrl(input: {
  readonly channel: HostedAppChannel;
}): string {
  const url = new URL("/__t3code/channel", configuredHostedAppUrl());
  url.searchParams.set("channel", input.channel);
  return url.toString();
}
