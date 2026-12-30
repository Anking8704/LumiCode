import { hasTracingPublicConfig } from "../cloud/publicConfig";

// Start off until the saved connection-traces preference loads.
let sending = false;
let changedSinceLoad = false;

export const connectionTracesEnabled = () => sending;
export function setConnectionTracesEnabled(enabled: boolean): void {
  changedSinceLoad = true;
  sending = enabled;
}

// Direct-only builds never need to read telemetry preferences during startup.
if (hasTracingPublicConfig()) {
  void import("../../persistence/imperative")
    .then(({ loadPreferences }) => loadPreferences())
    .then((preferences) => {
      if (!changedSinceLoad) sending = preferences.connectionTracesEnabled === true;
    })
    .catch((error: unknown) => {
      console.warn("[tracing] could not read the connection traces setting", error);
    });
}
