import { assert, describe, it } from "@effect/vitest";

import {
  isLumiCodeUpstreamUpdateDisabled,
  LUMICODE_ALLOW_UPSTREAM_UPDATES_ENV,
} from "./DesktopUpdatePolicy.ts";

describe("isLumiCodeUpstreamUpdateDisabled", () => {
  it("blocks upstream updates in packaged LumiCode builds by default", () => {
    assert.isTrue(
      isLumiCodeUpstreamUpdateDisabled({
        isPackaged: true,
        mockUpdates: false,
        environment: {},
      }),
    );
    assert.isTrue(
      isLumiCodeUpstreamUpdateDisabled({
        isPackaged: true,
        mockUpdates: false,
        environment: { [LUMICODE_ALLOW_UPSTREAM_UPDATES_ENV]: "0" },
      }),
    );
  });

  it("only admits the two official endpoints, with no host or transport substitutions", () => {
    const github = { provider: "github", owner: "Anking8704", repo: "LumiCode" };
    const pages = { provider: "generic", url: "https://anking8704.github.io/LumiCode/updates/" };
    const blocked = (feed: Record<string, unknown>) =>
      isLumiCodeUpstreamUpdateDisabled({
        isPackaged: true,
        mockUpdates: false,
        environment: {},
        feed,
      });
    assert.isFalse(blocked(github));
    assert.isFalse(blocked(pages));
    for (const feed of [
      { provider: "github", owner: "pingdotgg", repo: "t3code" },
      { ...github, repo: "LumiCode-old" },
      { ...github, host: "untrusted.example" },
      { ...github, protocol: "http" },
      { ...github, private: true },
      { ...github, token: "token" },
      { ...pages, url: "https://anking8704.github.io/LumiCode/updates-fake/" },
      { ...pages, url: "https://anking8704.github.io@evil.example/LumiCode/updates/" },
      { ...pages, url: "https://hk.gh-proxy.org/" + pages.url },
    ])
      assert.isTrue(blocked(feed));
  });

  it("allows upstream updates when explicitly opted in", () => {
    assert.isFalse(
      isLumiCodeUpstreamUpdateDisabled({
        isPackaged: true,
        mockUpdates: false,
        environment: { [LUMICODE_ALLOW_UPSTREAM_UPDATES_ENV]: "1" },
      }),
    );
  });

  it("keeps mock updates and unpackaged runs on the original updater path", () => {
    assert.isFalse(
      isLumiCodeUpstreamUpdateDisabled({
        isPackaged: true,
        mockUpdates: true,
        environment: {},
      }),
    );
    assert.isFalse(
      isLumiCodeUpstreamUpdateDisabled({
        isPackaged: false,
        mockUpdates: false,
        environment: {},
      }),
    );
  });
});
