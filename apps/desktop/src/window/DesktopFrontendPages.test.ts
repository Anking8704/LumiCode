import { expect, it } from "vite-plus/test";

import { pickerHtml } from "./DesktopFrontendPages.ts";

it("links the custom frontend warning and guide to the LumiCode repository", () => {
  const html = pickerHtml("");
  expect(html).toContain('href="https://github.com/Anking8704/LumiCode/blob/main/LICENSE"');
  expect(html).toContain(
    'href="https://github.com/Anking8704/LumiCode/blob/main/docs/user/custom-frontends.md"',
  );
  expect(html).not.toMatch(/t3\.codes|T3 Tools|T3 Code|pingdotgg/);
});
