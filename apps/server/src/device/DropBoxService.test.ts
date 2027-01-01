import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AuthSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  createPendingAttachmentId,
  resolveAttachmentPathById,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import { makeDropBoxService } from "./DropBoxService.ts";

const draft = {
  id: "item", threadId: "thread", sourceDeviceId: "mobile", kind: "draft",
  direction: "to_desktop", text: "keep me", attachments: [],
} as const;
const phone = {
  sessionId: AuthSessionId.make("phone"), method: "dpop-access-token", subject: "one-time-token",
} as const;
const other = { ...phone, sessionId: AuthSessionId.make("other") };
const desktop = { ...phone, sessionId: AuthSessionId.make("host"), subject: "desktop-bootstrap" };
const cursor = { deviceId: draft.sourceDeviceId };
const first = { id: draft.id, expectedVersion: 1 };

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped();
  const path = yield* Path.Path;
  const file = path.join(dir, "queue.json");
  const attachmentsDir = path.join(dir, "attachments");
  yield* fs.makeDirectory(attachmentsDir);
  const root = path.join(dir, "drop-box-attachments");
  const upload = { id: createPendingAttachmentId(".txt"), name: "task.txt", mimeType: "text/plain", sizeBytes: 5 };
  const source = path.join(attachmentsDir, upload.id + ".txt");
  yield* fs.writeFileString(source, "hello");
  const box = yield* makeDropBoxService(file, attachmentsDir);
  return { fs, dir, path, file, attachmentsDir, root, upload, source, box };
});

it.layer(NodeServices.layer)("Drop Box", (it) => {
  it.effect("keeps a private claim after the pending sweep and retries by the original upload id", () =>
    Effect.scoped(Effect.gen(function* () {
      const { fs, file, attachmentsDir, root, upload, box } = yield* fixture;
      const input = { ...draft, attachments: [upload] };
      const results = yield* Effect.all([box.create(input, phone), box.create(input, phone)], { concurrency: 2 });
      assert.deepStrictEqual(results[0], results[1]);
      assert.equal(results[0].status, "received_desktop");
      assert.equal(results[0].sourceSessionId, phone.sessionId);
      assert.equal("uploadIds" in results[0], false);
      const attachmentId = results[0].attachments[0]!.id;
      assert.notEqual(attachmentId, upload.id);
      assert.equal((yield* fs.readDirectory(root)).length, 1);
      sweepStalePendingAttachments({ attachmentsDir, nowMs: Number.MAX_SAFE_INTEGER });
      assert.equal(resolveAttachmentPathById({ attachmentsDir, attachmentId: upload.id }), null);
      const alias = resolveAttachmentPathById({ attachmentsDir, attachmentId });
      assert.equal(yield* fs.readFileString(alias!), "hello");
      const restored = yield* makeDropBoxService(file);
      assert.deepStrictEqual(yield* restored.create(input, phone), results[0]);
      assert.equal((yield* Effect.flip(restored.create({ ...input, text: "changed" }, phone))).code, "conflict");
      const running = yield* restored.mark({ ...first, status: "running" }, desktop);
      assert.equal(running.version, 2);
      assert.equal((yield* Effect.flip(restored.remove(first, phone))).code, "conflict");
      assert.equal((yield* Effect.flip(restored.mark({
        ...first, expectedVersion: 2, status: "received_desktop",
      }, desktop))).code, "invalid");
      yield* restored.remove({ ...first, expectedVersion: 2 }, phone);
      assert.equal(yield* fs.exists(alias!), false);
      assert.deepStrictEqual(yield* fs.readDirectory(root), []);
      assert.deepStrictEqual((yield* (yield* makeDropBoxService(file)).list(cursor, desktop)).items, []);
    })));

  it.effect("recovers legacy pending files without trusting a claimed sender", () =>
    Effect.scoped(Effect.gen(function* () {
      const { fs, file, attachmentsDir, upload } = yield* fixture;
      const legacy = {
        ...draft, attachments: [upload], version: 1, status: "received_desktop",
        createdAt: "2026-12-01", updatedAt: "2026-12-01",
      };
      yield* fs.writeFileString(file, JSON.stringify([legacy]));
      const restored = yield* makeDropBoxService(file, attachmentsDir);
      assert.deepStrictEqual((yield* restored.list(cursor, phone)).items, []);
      const item = (yield* restored.list(cursor, desktop)).items[0]!;
      assert.equal(item.sourceSessionId, undefined);
      const attachmentId = item.attachments[0]!.id;
      assert.notEqual(attachmentId, upload.id);
      sweepStalePendingAttachments({ attachmentsDir, nowMs: Number.MAX_SAFE_INTEGER });
      const alias = resolveAttachmentPathById({ attachmentsDir, attachmentId });
      assert.equal(yield* fs.readFileString(alias!), "hello");
      yield* restored.remove(first, desktop);
      assert.equal(yield* fs.exists(alias!), false);
    })));

  it.effect("rejects fake image bytes even when name, type and size agree", () =>
    Effect.scoped(Effect.gen(function* () {
      const { fs, path, attachmentsDir, box } = yield* fixture;
      const image = { id: createPendingAttachmentId(), name: "test.png", mimeType: "image/png", sizeBytes: 5 };
      yield* fs.writeFileString(path.join(attachmentsDir, image.id + ".png"), "hello");
      const result = yield* Effect.flip(box.create({ ...draft, attachments: [image] }, phone));
      assert.equal(result.code, "invalid");
      assert.deepStrictEqual((yield* box.list(cursor, desktop)).items, []);
    })));

  it.effect("rolls back partial claims on invalid uploads and failed queue publication", () =>
    Effect.scoped(Effect.gen(function* () {
      const { fs, file, attachmentsDir, root, upload, source, box } = yield* fixture;
      const create = (attachments: readonly (typeof upload)[]) =>
        Effect.flip(box.create({ ...draft, attachments }, phone));
      assert.equal((yield* create([upload, { ...upload, id: createPendingAttachmentId(".txt") }])).code, "missing");
      assert.equal((yield* create([upload, upload])).code, "invalid");
      assert.equal((yield* create([{ ...upload, sizeBytes: 1 }])).code, "invalid");
      assert.equal((yield* create([{ ...upload, mimeType: "image/png" }])).code, "invalid");
      assert.equal((yield* create([{ ...upload, id: "../" + upload.id }])).code, "invalid");
      yield* fs.makeDirectory(file);
      assert.equal((yield* create([upload])).code, "storage");
      assert.equal(yield* fs.exists(file + ".tmp"), false);
      assert.deepStrictEqual(yield* fs.readDirectory(root), []);
      assert.deepStrictEqual(yield* fs.readDirectory(attachmentsDir), [upload.id + ".txt"]);
      assert.equal(yield* fs.readFileString(source), "hello");
      assert.deepStrictEqual((yield* box.list(cursor, desktop)).items, []);
    })));

  it.effect("isolates senders and recipients even with a forged device id, cursor or version", () =>
    Effect.gen(function* () {
      const box = yield* makeDropBoxService();
      assert.equal((yield* Effect.flip(box.create({ ...draft, text: "  " }, phone))).code, "invalid");
      yield* box.create(draft, phone);
      assert.equal((yield* Effect.flip(box.create(draft, other))).code, "conflict");
      assert.deepStrictEqual((yield* box.list(cursor, other)).items, []);
      assert.equal((yield* Effect.flip(box.list({ ...cursor, before: draft.id }, other))).code, "missing");
      assert.equal((yield* Effect.flip(box.remove({ ...first, expectedVersion: 2 }, other))).code, "missing");
      for (const caller of [phone, other]) {
        assert.equal((yield* Effect.flip(box.mark({ ...first, status: "running" }, caller))).code, "missing");
      }
      const report = {
        ...draft, direction: "to_mobile", targetDeviceId: phone.sessionId, kind: "diff",
      } as const;
      assert.equal((yield* Effect.flip(box.create({ ...report, id: "spoof" }, other))).code, "invalid");
      for (let i = 0; i < 17; i++) yield* box.create({ ...report, id: String(i) }, desktop);
      assert.deepStrictEqual((yield* box.list({ deviceId: phone.sessionId }, other)).items, []);
      const page = yield* box.list(cursor, phone);
      assert.equal(page.items.length, 16);
      assert.deepStrictEqual((yield* box.list({ ...cursor, before: page.next! }, phone)).items.map((i) => i.id), ["0", draft.id]);
      const acknowledge = { id: "0", expectedVersion: 1, status: "received_mobile" } as const;
      assert.equal((yield* Effect.flip(box.mark(acknowledge, other))).code, "missing");
      assert.equal((yield* box.mark(acknowledge, phone)).version, 2);
      assert.equal((yield* Effect.flip(box.remove(acknowledge, desktop))).code, "conflict");
      yield* box.remove({ id: "0", expectedVersion: 2 }, desktop);
    }));
});
