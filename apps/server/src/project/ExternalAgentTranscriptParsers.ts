// oxlint-disable effecttsgo/node-builtin-import -- lstat, bounded directory iterators and read-only SQLite are required here.
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import type { AgentSessionSource } from "@t3tools/contracts";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";
import { createTranscriptJsonReader, TranscriptJsonLimitError } from "./AgentSessionJson.ts";
import type { AgentSessionThreadMessage } from "./AgentSessionScanner.ts";

type Row = Record<string, unknown>;
const object = (value: unknown): Row =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? value as Row : {};
const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
const bytes = 1024 * 1024;
const maxFileBytes = 16 * bytes;
const maxJsonBytes = 8 * bytes;
const maxRows = 20_000;
const safeSegment = /^[a-zA-Z0-9_-]{1,160}$/;
const allowedExtension = /\.(?:jsonl|json|txt|md|markdown)$/i;
export const sessionDigest = (value: string) => createHash("sha256").update(value).digest("hex");

export interface ExternalFile {
  readonly filePath: string;
  readonly source: AgentSessionSource;
  readonly sessionId?: string;
  readonly title?: string;
  readonly cwd?: string;
  readonly profile?: string;
  readonly storage?: "sqlite" | "sqlite-v2" | "json";
}

export interface ExternalTranscript {
  readonly source: AgentSessionSource;
  readonly providerSessionId: string;
  readonly cwd: string | null;
  readonly title: string;
  readonly model: string | null;
  readonly messages: ReadonlyArray<AgentSessionThreadMessage>;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly omittedMessageCount: number;
}

function json(text: string): unknown {
  if (Buffer.byteLength(text) > maxJsonBytes) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function timestamp(value: unknown, fallback: string) {
  const raw = typeof value === "number" ? value : str(value);
  if (!raw) return fallback;
  const date = new Date(typeof raw === "string" && /^\d{13}$/.test(raw) ? Number(raw) : raw);
  return Number.isFinite(date.valueOf()) && date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999
    ? date.toISOString() : fallback;
}

function content(value: unknown): string {
  if (typeof value === "string") return value.trim();
  const blocks = Array.isArray(value) ? value : [value];
  return blocks.map((block: unknown) => {
    if (typeof block === "string") return block;
    const part = object(block);
    if (part.thought || part.synthetic || part.ignored) return "";
    return !part.type || ["text", "input_text", "output_text"].includes(str(part.type)) ? str(part.text) : "";
  }).filter(Boolean).join("\n").trim();
}

function cleanRequest(text: string) {
  const body = /<(?:user_request|user_query)\b[^>]*>([\s\S]*?)(?:<\/(?:user_request|user_query)>|$)/i.exec(text)?.[1] ?? text;
  return body.replace(/<(additional_metadata|lumicode_instructions|environment_details|system-reminder|ide_opened_file)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, "").trim();
}

export function localAbsolutePath(value: string): boolean {
  if (!value || value.length > 4096 || /[\x00-\x1f]|^[\\/]{2}|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(value)) return false;
  if (process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(value) ||
    /:|[. ](?:[\\/]|$)|(?:^|[\\/])(?:con|prn|aux|nul|com\d|lpt\d)(?:[.\\/]|$)/i.test(value.slice(2)))) return false;
  return path.isAbsolute(value) && path.parse(value).root !== path.resolve(value);
}

function workspace(value: unknown) {
  let raw = str(value);
  if (/^file:\/\//i.test(raw)) {
    try {
      const uri = new URL(raw);
      if (uri.hostname) return null;
      raw = fileURLToPath(uri, { windows: /^\/[A-Za-z](?:%3a|:)/i.test(uri.pathname) });
    } catch { return null; }
  }
  return raw.length <= 4096 && /^(?:[a-z]:[\\/]|\/(?!\/))/i.test(raw) &&
    !/[\x00-\x1f]|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(raw) ? raw : null;
}

function workspaceHint(text: string) {
  const match = /(?:Command Working Directory|Active Workspaces?)\s*:?\s*(?:[-*]\s*)?[("'\x60[]*((?:file:\/\/\/|[A-Za-z]:[\\/]|\/)[^\r\n<>"'\x60\]]+)/i.exec(text.slice(0, 65536));
  return workspace(match?.[1]?.split(/\s+(?:-$|->|→|\(|\|)/)[0]);
}

function markdown(text: string): Row[] {
  const rows: Row[] = [];
  let role = "";
  let lines: string[] = [];
  let fence: string | undefined;
  const flush = () => {
    if (role && lines.length) rows.push({ role, content: lines.join("\n").trim() });
    lines = [];
  };
  const input = text.split(/\r?\n/, 100_001);
  if (input.length > 100_000) return [];
  for (const line of input) {
    const mark = /^\s*(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = fence === mark ? undefined : fence ?? mark;
    const label = !fence && /^(#{1,6}\s+|\*\*|__)?(user|human|you|assistant|ai|model|claude|chatgpt|gemini|cursor|用户|我|助手|模型)(?:\*\*|__)?\s*([:：](?:\*\*|__)?\s*|$)(.*)$/i.exec(line.trim());
    if (label && (label[1] || label[3])) {
      flush();
      role = /^(user|human|you|用户|我)$/i.test(label[2]!) ? "user" : "assistant";
      if (label[4]) lines.push(label[4]);
    } else if (role) lines.push(line);
  }
  flush();
  return rows;
}

const brainSessionId = (filePath: string) =>
  /[\\/]brain[\\/]([a-zA-Z0-9_-]{1,160})[\\/]\.system_generated[\\/]logs[\\/]transcript(?:_full)?\.jsonl$/i.exec(filePath)?.[1];

export function externalFallbackSessionId(source: AgentSessionSource, filePath: string) {
  const brainId = source === "antigravity" ? brainSessionId(filePath) : undefined;
  if (brainId) return brainId;
  const filename = path.parse(filePath).name;
  if (["codebuddy", "claudeAgent", "pi"].includes(source) && safeSegment.test(filename)) {
    return filename;
  }
  return sessionDigest(normalizeProjectPathForComparison(filePath));
}

function detect(rows: Row[], root: Row, filePath: string): AgentSessionSource {
  const sample = rows.slice(0, 40);
  if (/[\\/]\.cursor[\\/]projects[\\/].*[\\/]agent-transcripts[\\/]/i.test(filePath)) return "cursor";
  if (/[\\/]\.gemini[\\/]tmp[\\/].*[\\/](?:chats[\\/][^\\/]+|logs)\.json$/i.test(filePath)) return "geminiCli";
  if (brainSessionId(filePath)) return "antigravity";
  if (sample.some(r => r.type === "USER_INPUT" || r.type === "PLANNER_RESPONSE")) return "antigravity";
  if (sample.some(r => r.type === "session_meta" || r.type === "response_item" || r.type === "event_msg")) return "codex";
  if (sample.some(r => r.type === "session-meta" || r.__codebuddyLocal || r.providerData) ||
      /[\\/]\.(?:codebuddy|workbuddy)[\\/]projects[\\/]/i.test(filePath)) return "codebuddy";
  if (sample.some(r => r.type === "session" && r.id)) return "pi";
  if (sample.some(r => r.type === "gemini" || r.session_id) || root.startTime) return "geminiCli";
  if (sample.some(r => (r.type === "assistant" || r.type === "user") && r.message)) return "claudeAgent";
  if (sample.some(r => r.role && r.message || r.type === "turn_ended")) return "cursor";
  return "customFile";
}

export type NativeParser = (source: "codex" | "claudeAgent" | "pi", rows: Row[], fallbackSessionId: string) => ExternalTranscript | null;

// A manually chosen Claude transcript can begin with a single image-heavy user record.
// Inspect only its envelope to select a streaming parser. Never import this projection.
function largeLineHeader(line: string): Row {
  let remaining = 64 * 1024;
  const reader = createTranscriptJsonReader((size) => {
    remaining -= size;
    if (remaining < 0) throw new TranscriptJsonLimitError({ message: "Transcript header too large" });
  }, (keys) => keys.length === 0 ||
    (keys.length === 1 && (keys[0] === "type" || keys[0] === "id" || keys[0] === "message")) ||
    (keys.length === 2 && keys[0] === "message" && keys[1] === "role"));
  for (let offset = 0; offset < line.length; offset += 32768) {
    reader.write(line.slice(offset, offset + 32768));
  }
  return object(reader.finish());
}

export function parseExternalTranscript(
  file: ExternalFile, text: string, mtimeMs: number, parseNative?: NativeParser,
  onOversizedLine?: (source: AgentSessionSource) => void,
): ExternalTranscript[] {
  const fallback = new Date(mtimeMs).toISOString();
  const body = text.replace(/^\uFEFF/, "").trim();
  if (!body || Buffer.byteLength(body) > maxFileBytes) return [];
  const isMarkdown = /\.(md|markdown|txt)$/i.test(file.filePath) && !/^[{[]/.test(body);
  const document = !isMarkdown && (!file.filePath.endsWith(".jsonl") || body[0] === "[") ? json(body) : undefined;
  const root = object(document);
  const entries = Array.isArray(document) ? document : Array.isArray(root.messages) ? root.messages
    : Array.isArray(root.logs) ? root.logs : document ? [document] : null;
  const lines = isMarkdown || entries ? [] : body.split("\n", maxRows + 1);
  if (lines.some((line) => Buffer.byteLength(line) > maxJsonBytes)) {
    if (onOversizedLine) {
      const source = file.source === "customFile"
        ? detect(lines.slice(0, 40).map((line) =>
            Buffer.byteLength(line) > maxJsonBytes ? largeLineHeader(line) : object(json(line))),
          root, file.filePath)
        : file.source;
      onOversizedLine(source);
    }
    return [];
  }
  const rows: Row[] = isMarkdown ? markdown(body) : entries ? entries.slice(0, maxRows + 1).map(object)
    : lines.map(line => object(json(line)));
  if (rows.length > maxRows) return [];
  const source = file.source === "customFile" ? detect(rows, root, file.filePath) : file.source;
  const brainId = source === "antigravity" ? brainSessionId(file.filePath) : undefined;
  const fallbackId = file.sessionId ?? externalFallbackSessionId(source, file.filePath);
  if (source === "codex" || source === "claudeAgent" || source === "pi") {
    const parsed = parseNative?.(source, rows, fallbackId);
    return parsed ? [parsed] : [];
  }
  const groups = new Map<string, Row[]>();
  const commonId = file.sessionId || brainId || str(root.sessionId) ||
    rows.map(r => str(r.sessionId) || str(r.session_id) || str(r.conversation_id)).find(Boolean) ||
    (Array.isArray(root.messages) ? str(root.id) : "") || fallbackId;
  for (const row of rows) {
    const id = source === "geminiCli" ? str(row.sessionId) || str(row.session_id) || commonId : commonId;
    if (id.length > 256 || /[\x00-\x1f]/.test(id)) continue;
    const group = groups.get(id);
    if (group) group.push(row);
    else if (groups.size < 500) groups.set(id, [row]);
    else return [];
  }
  const results: ExternalTranscript[] = [];
  for (const [providerSessionId, group] of groups) {
    const messages: AgentSessionThreadMessage[] = [];
    let cwd = workspace(file.cwd) ?? workspace(root.cwd) ?? workspace(root.directory) ?? workspace(root.projectPath);
    let title = file.title || str(root.title) || str(root.summary);
    let model = str(root.model);
    for (const [index, row] of group.entries()) {
      const msg = object(row.message);
      const meta = object(row.meta);
      const provider = object(row.providerData);
      cwd ??= workspace(row.cwd) ?? workspace(meta.cwd) ?? workspace(row.directory);
      if (str(row.aiTitle) || str(row.customTitle) || str(meta.title)) title = str(row.customTitle) || str(row.aiTitle) || str(meta.title);
      if (row.isMeta || row.isSidechain || row.isCompactSummary || row.type === "reasoning") continue;
      let role = str(row.role) || str(msg.role) || str(row.type);
      let value = row.content ?? msg.content ?? row.text ?? (typeof row.message === "string" ? row.message : undefined) ?? row.parts;
      if (source === "antigravity") {
        if (!cwd && index < 24) cwd = workspaceHint(str(row.content)) ?? workspaceHint(str(row.command_working_directory)) ?? workspace(row.command_working_directory);
        if (row.status && row.status !== "DONE" && row.status !== "COMPLETED") continue;
        if (row.type === "USER_INPUT" && (!row.source || row.source === "USER_EXPLICIT")) role = "user";
        else if (row.type === "PLANNER_RESPONSE" && (!row.source || row.source === "MODEL")) role = "assistant";
        else continue;
        value = row.content;
      }
      if (source === "codebuddy" && row.type && !["user", "assistant", "message"].includes(str(row.type))) continue;
      if (role === "gemini" || role === "model" || role === "ai") role = "assistant";
      if (role === "human") role = "user";
      if (role !== "assistant" && role !== "user") continue;
      model = str(row.model) || str(msg.model) || str(provider.requestModelId) || str(provider.model) || str(row.modelID) || model;
      const raw = content(value);
      const clean = role === "user" && source !== "customFile" ? cleanRequest(raw) : raw;
      if (!clean) continue;
      messages.push({ role, text: clean, createdAt: timestamp(row.timestamp ?? row.created_at ?? object(row.time).created ?? root.startTime, fallback) });
    }
    const first = messages.find(m => m.role === "user");
    if (!first) continue;
    results.push({
      source, providerSessionId, cwd,
      title: (title || first.text.split("\n", 1)[0] || "Imported conversation").slice(0, 160).trim(),
      model: model.slice(0, 180) || null, messages,
      createdAt: timestamp(root.startTime, messages[0]!.createdAt),
      updatedAt: timestamp(root.lastUpdated, messages.at(-1)!.createdAt),
      omittedMessageCount: 0,
    });
  }
  return results;
}

const skipFolders = new Set(["node_modules", "canvases", ".git", ".svn", ".hg", "vendor", ".cache"]);
interface WalkBudget { remaining: number; truncated: boolean }
async function* walk(root: string, depth: number, budget: WalkBudget): AsyncGenerator<string> {
  if (budget.remaining <= 0 || depth < 0) { budget.truncated = true; return; }
  if (!await literalPath(root, "directory")) return;
  const dir = await fs.opendir(root).catch(() => null);
  if (!dir) return;
  for await (const item of dir) {
    if (--budget.remaining < 0) { budget.truncated = true; return; }
    if (item.isSymbolicLink() || skipFolders.has(item.name.toLowerCase())) continue;
    const full = path.join(root, item.name);
    if (item.isDirectory() && depth > 0) yield* walk(full, depth - 1, budget);
    else if (item.isFile() && allowedExtension.test(item.name)) yield full;
  }
}

// Realpath also catches junctions and linked ancestors. Do not turn a path from transcript text into a read.
export async function literalPath(target: string, kind: "file" | "directory" = "file") {
  if (!localAbsolutePath(target)) return false;
  try {
    const canonical = await fs.realpath(target);
    if (path.relative(path.resolve(target), canonical) !== "") return false;
    const info = await fs.lstat(target);
    return !info.isSymbolicLink() && (kind === "file" ? info.isFile() : info.isDirectory());
  } catch { return false; }
}

async function boundedText(target: string, limit: number) {
  if (!await literalPath(target)) return undefined;
  const file = await fs.open(target, "r");
  try {
    const before = await file.stat();
    if (!before.isFile() || before.size > limit || before.size === 0) return undefined;
    const data = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < before.size) {
      const { bytesRead } = await file.read(data, offset, before.size - offset, offset);
      if (!bytesRead) return undefined;
      offset += bytesRead;
    }
    const after = await file.stat();
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) return undefined;
    return data.toString("utf8");
  } finally { await file.close(); }
}

async function readDatabase<A>(target: string, fallback: A, read: (db: DatabaseSync) => A) {
  if (!await literalPath(target)) return fallback;
  try {
    const db = new DatabaseSync(target, { readOnly: true, allowExtension: false });
    try {
      db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=75");
      return read(db);
    } finally { db.close(); }
  } catch { return fallback; }
}

function antigravitySummaries(root: string) {
  return readDatabase(path.join(root, "conversation_summaries.db"), new Map<string, {title: string; cwd: string}>(), db => {
    const result = new Map<string, {title: string; cwd: string}>();
    for (const row of db.prepare("SELECT substr(conversation_id,1,160) id, substr(title,1,160) title, substr(workspace_uris,1,4096) uris FROM conversation_summaries LIMIT 5000").iterate()) {
      const uris = json(str(row.uris));
      const cwd = workspace(Array.isArray(uris) ? uris[0] : row.uris);
      result.set(str(row.id), { title: str(row.title), cwd: cwd ?? "" });
    }
    return result;
  });
}

async function openCodeSessions(filePath: string) {
  return readDatabase(filePath, [] as ExternalFile[], db => {
    const found: ExternalFile[] = [];
    for (const table of ["session_v2", "session"] as const) {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)) continue;
      const rows = db.prepare("SELECT substr(id,1,160) id, substr(title,1,160) title, substr(directory,1,4096) cwd FROM " + table + " ORDER BY time_updated DESC LIMIT 5000");
      for (const row of rows.iterate()) {
        const sessionId = str(row.id);
        if (safeSegment.test(sessionId)) found.push({ source: "opencode", filePath, sessionId, cwd: str(row.cwd),
          title: str(row.title), storage: table === "session_v2" ? "sqlite-v2" : "sqlite" });
      }
    }
    return found;
  });
}

function readOpenCodeDatabase(file: ExternalFile) {
  return readDatabase(file.filePath, [] as Row[], db => {
    const v2 = file.storage === "sqlite-v2";
    const query = v2
      ? "SELECT id, type, time_created, CASE WHEN length(CAST(data AS BLOB)) <= 1048576 THEN data END data FROM session_message WHERE session_id=? ORDER BY seq LIMIT 20001"
      : "SELECT id, time_created, CASE WHEN length(CAST(data AS BLOB)) <= 1048576 THEN data END data FROM message WHERE session_id=? ORDER BY time_created, id LIMIT 20001";
    const parts = db.prepare(v2
      ? "SELECT CASE WHEN length(CAST(data AS BLOB)) <= 1048576 THEN data END data FROM session_part WHERE message_id=? AND type='text' ORDER BY ordinal LIMIT 1001"
      : "SELECT CASE WHEN length(CAST(data AS BLOB)) <= 1048576 THEN data END data FROM part WHERE message_id=? ORDER BY time_created, id LIMIT 1001");
    const messages: Row[] = [];
    let budget = maxFileBytes;
    let rowCount = 0;
    for (const row of db.prepare(query).iterate(file.sessionId ?? "")) {
      if (++rowCount > maxRows || !row.data || (budget -= str(row.data).length * 2 + 128) < 0) return [];
      const data = object(json(str(row.data)));
      const role = str(row.type) || str(data.role);
      if (role !== "assistant" && role !== "user") continue;
      const blocks: string[] = [];
      let partCount = 0;
      for (const part of parts.iterate(str(row.id))) {
        if (++partCount > 1000 || part.data == null) return [];
        const raw = str(part.data);
        if ((budget -= raw.length * 2 + 128) < 0) return [];
        const text = content(json(raw));
        if (text) blocks.push(text);
      }
      messages.push({ role, timestamp: row.time_created, model: str(data.modelID) || str(object(data.model).id),
        content: blocks.join("\n") || content(data.text ?? data.content) });
    }
    return messages;
  });
}

async function readOpenCodeStorage(file: ExternalFile) {
  const storage = path.resolve(path.dirname(file.filePath), "../..");
  const session = object(json(await boundedText(file.filePath, bytes) ?? ""));
  const id = str(session.id);
  if (!safeSegment.test(id) || path.basename(file.filePath, ".json") !== id) return [];
  const messages: Row[] = [];
  const budget = { remaining: maxRows, truncated: false };
  let remaining = maxFileBytes;
  for await (const entry of walk(path.join(storage, "message", id), 0, budget)) {
    const raw = await boundedText(entry, bytes);
    if (!raw || (remaining -= raw.length * 2) < 0) return [];
    const msg = object(json(raw));
    const messageId = str(msg.id);
    if (!safeSegment.test(messageId) || (msg.sessionID && msg.sessionID !== id)) continue;
    const parts: Row[] = [];
    for await (const part of walk(path.join(storage, "part", messageId), 0, budget)) {
      const block = await boundedText(part, bytes);
      if (!block || (remaining -= block.length * 2) < 0) return [];
      const data = object(json(block));
      if (data.messageID && data.messageID !== messageId) continue;
      if (data.type === "text") parts.push(data);
    }
    messages.push({ ...msg, content: parts.length ? parts.sort((a,b) => str(a.id).localeCompare(str(b.id))) : msg.content });
  }
  if (budget.truncated) return [];
  messages.sort((a,b) => Number(object(a.time).created) - Number(object(b.time).created));
  return [{ ...session, messages }];
}

export async function readExternalFile(
  file: ExternalFile, mtimeMs: number, parseNative: NativeParser,
  onOversizedLine?: (source: AgentSessionSource) => void,
) {
  if (file.storage) {
    const rows = file.storage === "json" ? await readOpenCodeStorage(file) : await readOpenCodeDatabase(file);
    if (!rows.length) return [];
    return parseExternalTranscript(file, JSON.stringify(file.storage === "json" ? rows[0] : rows), mtimeMs, parseNative);
  }
  const text = await boundedText(file.filePath, /\.json$/i.test(file.filePath) ? maxJsonBytes : maxFileBytes);
  return text ? parseExternalTranscript(file, text, mtimeMs, parseNative, onOversizedLine) : [];
}

export async function discoverExternalFiles(input: {
  home: string; stateDir: string; source?: AgentSessionSource; customPath?: string;
}) {
  const {home, stateDir, customPath} = input;
  const files: ExternalFile[] = [];
  const budget = { remaining: 40_000, truncated: false };
  const include = (source: AgentSessionSource) => !input.source || source === input.source;
  const add = (file: ExternalFile) => {
    if (files.length >= 10_000) budget.truncated = true;
    else files.push(file);
  };
  if (customPath !== undefined) {
    if (!localAbsolutePath(customPath)) return { files, truncated: false };
    if (await literalPath(customPath)) {
      if (allowedExtension.test(customPath)) add({ source: "customFile", filePath: path.resolve(customPath) });
    } else {
      for await (const filePath of walk(customPath, 8, budget)) add({ source: "customFile", filePath });
    }
    return { files, truncated: budget.truncated };
  }
  if (include("antigravity")) {
    const roots = new Set([path.join(home, ".gemini", "antigravity")]);
    for (const root of new Set([stateDir, path.join(home, ".lumicode", "userdata")])) {
      const profiles = path.join(root, "providers", "antigravity");
      if (!await literalPath(profiles, "directory")) continue;
      for await (const profile of await fs.opendir(profiles)) {
        if (--budget.remaining < 0 || roots.size >= 128) { budget.truncated = true; break; }
        if (profile.isDirectory()) roots.add(path.join(profiles, profile.name, "antigravity-acp"));
      }
    }
    for (const root of roots) {
      const brain = path.join(root, "brain");
      if (!await literalPath(brain, "directory")) continue;
      const summaries = await antigravitySummaries(root);
      for await (const folder of await fs.opendir(brain)) {
        if (--budget.remaining < 0) { budget.truncated = true; break; }
        if (!folder.isDirectory() || !safeSegment.test(folder.name)) continue;
        const logs = path.join(brain, folder.name, ".system_generated", "logs");
        for (const filename of ["transcript.jsonl", "transcript_full.jsonl"]) {
          const filePath = path.join(logs, filename);
          if (!await literalPath(filePath)) continue;
          add({ source: "antigravity", filePath, sessionId: folder.name, ...summaries.get(folder.name),
            ...(path.basename(root) === "antigravity-acp" ? {profile: path.basename(path.dirname(root))} : {}) });
        }
      }
    }
  }
  if (include("codebuddy")) {
    for (const dir of [".codebuddy", ".workbuddy"]) {
      for await (const filePath of walk(path.join(home, dir, "projects"), 1, budget)) {
        if (filePath.endsWith(".jsonl")) add({source:"codebuddy", filePath});
      }
    }
  }
  if (include("cursor")) {
    for await (const filePath of walk(path.join(home, ".cursor", "projects"), 4, budget)) {
      if (/[\\/]agent-transcripts[\\/]/.test(filePath)) add({source:"cursor", filePath});
    }
  }
  if (include("geminiCli")) {
    for await (const filePath of walk(path.join(home, ".gemini", "tmp"), 2, budget)) {
      if (/[\\/](?:chats[\\/][^\\/]+|logs)\.json$/i.test(filePath)) add({ source: "geminiCli", filePath });
    }
  }
  if (include("opencode")) {
    const root = path.join(home, ".local", "share", "opencode");
    for (const file of await openCodeSessions(path.join(root, "opencode.db"))) add(file);
    for await (const filePath of walk(path.join(root,"storage","session"), 1, budget)) {
      if (filePath.endsWith(".json")) add({source:"opencode", filePath, storage:"json"});
    }
  }
  return { files, truncated: budget.truncated };
}
