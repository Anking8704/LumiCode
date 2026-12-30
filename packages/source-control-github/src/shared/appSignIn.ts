import type { SourceControlAppSignIn } from "@t3tools/source-control-core/shared/definition";

/** Signing in through the T3 Code for GitHub app lifts the per-user API rate limit to the app's. */
export const APP_SIGN_IN: SourceControlAppSignIn = {
  appName: "T3 Code for GitHub",
  hosts: ["github.com"],
  installUrl: "https://github.com/apps/t3-code-for-github/installations/new",
  revokeUrl: "https://github.com/settings/apps/authorizations",
};
