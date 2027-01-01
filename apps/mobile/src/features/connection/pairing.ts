import { markedTextEnglish, type MarkedText } from "@t3tools/client-runtime/errors";
import {
  isPrivateNetworkHost,
  isSharedAddressSpaceHost,
  isTailnetHost,
} from "@t3tools/shared/hostClassification";
import {
  getPairingTokenFromUrl,
  mobileComputerOrigin as computerOrigin,
  readHostedPairingRequest,
  readPairingAppLink,
  setPairingTokenOnUrl,
} from "@t3tools/shared/remote";
import * as Schema from "effect/Schema";
import { msg } from "gt-react-native";

export class InvalidComputerAddress extends Schema.TaggedError<InvalidComputerAddress>()(
  "InvalidComputerAddress",
  {},
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Use a local address or an HTTPS URL for a remote computer.")];
  }
}

export class PairingQrPayloadEmptyError extends Schema.TaggedError<PairingQrPayloadEmptyError>()(
  "PairingQrPayloadEmptyError",
  {},
) {
  override get message(): string {
    return markedTextEnglish(this.i18nMessage);
  }

  get i18nMessage(): MarkedText {
    return [msg("Scanned QR code did not contain a pairing URL.")];
  }
}

export { computerOrigin };

export function computerNetwork(host: string): "tailscale" | "lan" | "https" {
  const origin = computerOrigin(host);
  if (!origin) return "https";
  const { hostname } = new URL(origin);
  if (isTailnetHost(hostname) || isSharedAddressSpaceHost(hostname)) return "tailscale";
  return isPrivateNetworkHost(hostname) ? "lan" : "https";
}

export function buildPairingUrl(host: string, code: string): string {
  const origin = computerOrigin(host);
  if (!origin || !code.trim()) return "";
  // Always exchange against the displayed origin. Never carry a second host in the query.
  return setPairingTokenOnUrl(new URL(origin), code.trim()).toString();
}

export function parsePairingUrl(input: string): { host: string; code: string } {
  const value = input.trim();
  const url = readPairingAppLink(value) ?? value;
  const invalid = { host: "", code: "" };
  try {
    const parsed = new URL(url);
    if (!/^https?:$|^wss?:$/u.test(parsed.protocol) || parsed.username || parsed.password)
      return invalid;
    const hosted = readHostedPairingRequest(parsed);
    const host = computerOrigin(hosted?.host ?? parsed.origin);
    return host ? { host, code: getPairingTokenFromUrl(parsed) ?? "" } : invalid;
  } catch {
    return invalid;
  }
}

export function extractPairingUrlFromQrPayload(payload: string): string {
  const trimmed = payload.trim();
  const unwrapped = readPairingAppLink(trimmed) ?? trimmed;
  const { host, code } = parsePairingUrl(unwrapped);
  if (!host || !code) throw new PairingQrPayloadEmptyError({});
  return unwrapped;
}
