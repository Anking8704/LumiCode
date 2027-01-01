import { layerRemoteHttpClient } from "@t3tools/client-runtime/rpc";
import { fetch as expoFetch } from "expo/fetch";

// React Native's XHR fetch ignores redirect mode. Keep credentials on the validated origin.
export const layerHttpClient = layerRemoteHttpClient((url, options) => {
  const init = { ...options, redirect: "error" as const };
  // Expo ignores RequestInit.cache. Route probes must never accept a cached descriptor.
  if (init.cache === "no-store") {
    const headers = new Headers(init.headers);
    headers.set("cache-control", "no-cache, no-store");
    init.headers = headers;
  }
  return expoFetch(url, init);
});
