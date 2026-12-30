// oxlint-disable effecttsgo/node-builtin-import -- Fixture uses electron-updater's native EventEmitter and file streams.
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import { NsisUpdater } from "electron-updater";
import { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js";
import { expect, it, vi } from "vite-plus/test";
import {
  LUMICODE_GITHUB_FEED,
  LUMICODE_MIRROR,
  LUMICODE_PAGES_FEED,
  LUMICODE_RELEASES,
} from "@t3tools/shared/lumicodeUpdates";
import { checkLumiCodeWindowsUpdate } from "./lumiCodeWindowsUpdate.ts";

const name = "LumiCode-0.2.3-x64.exe";
const url = `${LUMICODE_RELEASES}/download/v0.2.3/${name}`;
const bytes = Buffer.from("unsigned NSIS fixture");
const sha512 = NodeCrypto.createHash("sha512").update(bytes).digest("base64");

class IsolatedUpdater extends NsisUpdater {
  readonly launch = vi.fn();
  protected override async spawnLog(command: string, args?: string[]) {
    this.launch(command, args);
    return true;
  }
}

function fixture() {
  const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "lumicode-nsis-"));
  const appUpdateConfigPath = NodePath.join(root, "app-update.yml");
  NodeFS.writeFileSync(
    appUpdateConfigPath,
    "provider: github\nowner: Anking8704\nrepo: LumiCode\nupdaterCacheDirName: fixture\n",
  );
  const updater = new IsolatedUpdater(null, {
    version: "0.2.2",
    name: "LumiCode",
    isPackaged: true,
    appUpdateConfigPath,
    userDataPath: root,
    baseCachePath: root,
    whenReady: async () => {},
    quit: vi.fn(),
    relaunch: vi.fn(),
    onQuit: vi.fn(),
  });
  const executor = new ElectronHttpExecutor();
  Object.assign(updater, { httpExecutor: executor, _testOnlyOptions: { platform: "win32" } });
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  updater.logger = null;
  updater.channel = "latest";
  updater.allowDowngrade = false;
  const verify = vi.fn(async () => "unexpected signature check");
  updater.verifyUpdateCodeSignature = verify;
  const downloads: string[] = [];
  let permitted:
    | ((details: { url: string }, respond: (response: { cancel: boolean }) => void) => void)
    | null = null;
  Object.defineProperty(updater, "netSession", {
    value: {
      webRequest: {
        onBeforeRequest: (listener: typeof permitted) => {
          permitted = listener;
        },
      },
    },
  });
  const checkRequest = (target: string) => {
    if (!permitted) throw new Error("Missing metadata guard");
    permitted({ url: target }, ({ cancel }) => {
      if (cancel) throw new Error("Blocked " + target);
    });
  };
  const response = {
    bytes,
    digest: sha512,
    mirror: LUMICODE_MIRROR + url,
    redirect: "",
    stall: false,
  };
  const requestStarted = Promise.withResolvers<void>();
  const abort = vi.fn();
  const throughExecutor = executor.request.bind(executor);
  vi.spyOn(executor, "request").mockImplementation(async (options, ...rest) => {
    const target = `https://${options.hostname}${options.path}`;
    checkRequest(target);
    if (response.stall) return throughExecutor(options, ...rest);
    if (target === LUMICODE_RELEASES + ".atom") {
      return `<feed><entry><link href="${LUMICODE_RELEASES}/tag/v0.2.3"/><title>v0.2.3</title></entry></feed>`;
    }
    if (target === LUMICODE_RELEASES + "/latest") return JSON.stringify({ tag_name: "v0.2.3" });
    const github = target === LUMICODE_RELEASES + "/download/v0.2.3/latest.yml";
    if (!github && !target.startsWith(LUMICODE_PAGES_FEED.url + "latest.yml?"))
      throw new Error(target);
    if (response.redirect) checkRequest(response.redirect);
    return `version: 0.2.3\nfiles:\n  - url: ${github ? name : response.mirror}\n    size: ${bytes.length}\n    sha512: ${response.digest}\n`;
  });
  executor.createRequest = (options: { hostname: string; path: string }, callback) => {
    const request = Object.assign(new NodeEvents.EventEmitter(), {
      abort,
      end() {
        if (response.stall) return requestStarted.resolve();
        downloads.push(`https://${options.hostname}${options.path}`);
        const body = Object.assign(new NodeStream.PassThrough(), {
          statusCode: 200,
          headers: { "content-length": String(response.bytes.length) },
        });
        request.emit("response", body);
        body.end(response.bytes);
      },
    });
    request.on("response", callback);
    return request as unknown as Electron.ClientRequest;
  };
  return {
    updater,
    downloads,
    abort,
    started: requestStarted.promise,
    verify,
    response,
    [Symbol.dispose]: () => {
      NodeFS.rmSync(root, { recursive: true, force: true });
    },
  };
}

it("uses the real GitHub and Generic providers, checks proxy bytes and passes silent NSIS restart flags without a publisher", async () => {
  using test = fixture();
  const { updater, response, downloads } = test;
  updater.setFeedURL(LUMICODE_GITHUB_FEED);
  const github = await checkLumiCodeWindowsUpdate(updater, "github", "x64");
  expect(github).toEqual({ version: "0.2.3", name, sha512, size: bytes.length });
  response.bytes = Buffer.from("Unsigned NSIS fixture");
  await expect(updater.downloadUpdate()).rejects.toMatchObject({ code: "ERR_CHECKSUM_MISMATCH" });
  updater.setFeedURL(LUMICODE_PAGES_FEED);
  expect(await checkLumiCodeWindowsUpdate(updater, "generic", "x64")).toEqual(github);
  await expect(updater.downloadUpdate()).rejects.toMatchObject({ code: "ERR_CHECKSUM_MISMATCH" });
  expect(updater.install(true, true)).toBe(false);
  expect(updater.launch).not.toHaveBeenCalled();
  response.bytes = bytes;
  const [installer] = await updater.downloadUpdate();
  expect(downloads).toEqual([url, LUMICODE_MIRROR + url, LUMICODE_MIRROR + url]);
  expect(NodeFS.readFileSync(installer!)).toEqual(bytes);
  expect(test.verify).not.toHaveBeenCalled();
  expect(updater.install(true, true)).toBe(true);
  expect(updater.launch).toHaveBeenCalledWith(installer, ["--updated", "/S", "--force-run"]);
});

it("aborts a stalled GitHub metadata request and lets the next provider check run independently", async () => {
  using test = fixture();
  test.updater.setFeedURL(LUMICODE_GITHUB_FEED);
  test.response.stall = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const failure = checkLumiCodeWindowsUpdate(test.updater, "github", "x64").catch(
      (error: unknown) => error,
    );
    await test.started;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await failure).toMatchObject({ message: "Request timed out" });
    expect(test.abort).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
  test.response.stall = false;
  test.updater.setFeedURL(LUMICODE_PAGES_FEED);
  expect(await checkLumiCodeWindowsUpdate(test.updater, "generic", "x64")).toEqual({
    version: "0.2.3",
    name,
    sha512,
    size: bytes.length,
  });
});

it("rejects mirror-hosted metadata, weakened digests and unrelated executables before offering an update", async () => {
  using test = fixture();
  const { updater, response } = test;
  const offer = vi.fn();
  updater.on("update-available", offer);
  updater.setFeedURL(LUMICODE_PAGES_FEED);
  response.redirect = LUMICODE_MIRROR + url;
  await expect(checkLumiCodeWindowsUpdate(updater, "generic", "x64")).rejects.toThrow("Blocked");
  response.redirect = "";
  response.digest = "null";
  await expect(checkLumiCodeWindowsUpdate(updater, "generic", "x64")).rejects.toThrow("manifest");
  response.digest = sha512;
  response.mirror = "https://github.com/pingdotgg/t3code/releases/download/v0.2.3/T3-Code.exe";
  await expect(checkLumiCodeWindowsUpdate(updater, "generic", "x64")).rejects.toThrow("manifest");
  expect(offer).not.toHaveBeenCalled();
});
