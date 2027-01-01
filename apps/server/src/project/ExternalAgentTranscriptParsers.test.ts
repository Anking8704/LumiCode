import { describe, expect, it } from "vite-plus/test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Schema } from "effect";
import { AgentSessionImportSelectedInput, AgentSessionInspectPathInput } from "@t3tools/contracts";
import { discoverExternalFiles, parseExternalTranscript, readExternalFile, localAbsolutePath, literalPath, type ExternalFile } from "./ExternalAgentTranscriptParsers.ts";

const parse = (text: string, source: ExternalFile["source"] = "customFile", filePath = "export.jsonl") =>
  parseExternalTranscript({filePath, source}, text, 1_700_000_000_000);
const lines = (...values: unknown[]) => values.map(item => JSON.stringify(item)).join("\n");
const texts = (results: ReturnType<typeof parse>) => results[0]?.messages.map(m => m.text);
const fixture = async (run: (root: string, put: (p: string, data: string) => Promise<string>) => Promise<void>) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "lumi-import-")));
  try {
    await run(root, async (p, data) => {
      const target = path.join(root, p);
      await fs.mkdir(path.dirname(target), {recursive:true});
      await fs.writeFile(target, data);
      return target;
    });
  } finally { await fs.rm(root, {recursive:true, force:true}); }
};

describe("external conversation formats", () => {
  it("peels request wrappers and keeps only completed Antigravity text", () => {
    const result = parse(lines(
      {type:"USER_INPUT",source:"USER_EXPLICIT",content:"<USER_REQUEST>\n<lumicode_instructions>hidden</lumicode_instructions>\nquestion\n</USER_REQUEST>\n<ADDITIONAL_METADATA>Active Workspaces:\n- R:\\my repo -> work\n</ADDITIONAL_METADATA>"},
      {type:"CHECKPOINT",content:"hidden"},
      {type:"PLANNER_RESPONSE",source:"MODEL",content:"",tool_calls:[{}]},
      {type:"PLANNER_RESPONSE",source:"MODEL",content:"draft",status:"RUNNING"},
      {type:"PLANNER_RESPONSE",source:"MODEL",content:"answer",status:"DONE",model:"gemini",created_at:"2026-12-23T06:11:00Z"},
    ));
    expect(result[0]).toMatchObject({source:"antigravity",cwd:"R:\\my repo",model:"gemini",updatedAt:"2026-12-23T06:11:00.000Z"});
    expect(texts(result)).toEqual(["question","answer"]);
    expect(parse(lines({type:"USER_INPUT", content:"request"}), "customFile",
      "/home/user/brain/native-id/.system_generated/logs/transcript.jsonl")[0]?.providerSessionId)
      .toBe("native-id");
    expect(parse(lines({type:"CHECKPOINT"},{type:"PLANNER_RESPONSE",content:""}))).toEqual([]);
  });

  it("imports both observed CodeBuddy layouts without tool output or runtime metadata", () => {
    const result = parse(lines(
      {type:"session-meta",sessionId:"s",timestamp:1710000000000},
      {type:"message",role:"user",content:[{type:"input_text",text:"<user_request>request</user_request>"},{type:"input_text",text:"<runtime_info>hidden</runtime_info>"}],timestamp:1710000000000,cwd:"/work"},
      {type:"function_call",role:"assistant",content:"noise"},
      {type:"message",role:"assistant",providerData:{requestModelId:"model"},content:[{type:"output_text",text:"yes"}]},
      {type:"ai-title",aiTitle:"saved title"},
      {type:"user",message:{role:"user",content:"more"}},
      {type:"assistant",message:{role:"assistant",content:[{type:"text",text:"done"},{type:"tool_use",text:"noise"}]},timestamp:"2026-01-03T10:00:00.000Z"},
    ));
    expect(result[0]).toMatchObject({source:"codebuddy",providerSessionId:"s",cwd:"/work",model:"model",title:"saved title",createdAt:new Date(1710000000000).toISOString()});
    expect(texts(result)).toEqual(["request","yes","more","done"]);
    expect(parse(lines({ type: "user", message: { role: "user", content: "hello" } }),
      "customFile", "/home/user/.codebuddy/projects/repo/id.jsonl")[0])
      .toMatchObject({ source: "codebuddy", providerSessionId: "id" });
  });

  it("parses Cursor records, Gemini chat and grouped CLI logs", () => {
    expect(texts(parse(lines({role:"user",message:{content:[{type:"text",text:"<user_query>Hello</user_query>"}]}},{role:"assistant",message:{content:[{type:"text",text:"Hi"}]}})))).toEqual(["Hello","Hi"]);
    const chat = parse(JSON.stringify({sessionId:"g",startTime:"2026-02-01T00:00:00Z",messages:[{type:"user",content:[{text:"Hi"}]},{type:"gemini",content:"Hello"}]}),"customFile","export.json");
    expect(chat[0]).toMatchObject({source:"geminiCli",providerSessionId:"g"});
    expect(texts(chat)).toEqual(["Hi","Hello"]);
    const logs = parse(JSON.stringify([{sessionId:"1",type:"user",message:"one"},{sessionId:"2",type:"user",message:"two"}]),"geminiCli","logs.json");
    expect(logs.map(s=>s.providerSessionId)).toEqual(["1","2"]);
  });

  it("keeps fenced examples intact and ignores bad JSONL records, empty and oversized input", () => {
    expect(texts(parse("## User\nFix\n## Assistant\n~~~\nuser: code\n~~~\n**用户：** 完成","customFile","chat.md"))).toEqual(["Fix","~~~\nuser: code\n~~~","完成"]);
    expect(texts(parse("user:\n<user_query>Hi</user_query>\nassistant:\nHello","cursor","a.txt"))).toEqual(["Hi","Hello"]);
    expect(texts(parse('{\n{"role":"user","content":"kept"}\nnot JSON'))).toEqual(["kept"]);
    expect(parse("x".repeat(17 * 1024 * 1024))).toEqual([]);
    expect(parse(lines(
      { role: "user", content: "small" },
      { role: "assistant", content: "大".repeat(3 * 1024 * 1024) },
    ))).toEqual([]);
    expect(parse("[]")).toEqual([]);
    expect(Schema.is(AgentSessionImportSelectedInput)({projectId:"p",ids:[]})).toBe(false);
    expect(Schema.is(AgentSessionImportSelectedInput)({projectId:"p",ids:Array(101).fill("id")})).toBe(false);
    expect(Schema.is(AgentSessionInspectPathInput)({path:"x".repeat(5000)})).toBe(false);
  });

  it("rejects traversal, device paths and links, and never walks excluded directories", () => fixture(async (root, put) => {
    const file = await put("files/chat.md", "User: hello");
    await put("files/canvases/other.md","User: hidden");
    await put("files/node_modules/pkg/other.jsonl","{}");
    await put("elsewhere/other.md","User: elsewhere");
    const link = path.join(root,"files","linked");
    await fs.symlink(path.join(root,"elsewhere"),link,"junction");
    expect(await literalPath(path.join(link,"other.md"))).toBe(false);
    const scan = (customPath:string) => discoverExternalFiles({home:root,stateDir:root,customPath});
    expect((await scan(path.dirname(file))).files.map(f=>f.filePath)).toEqual([file]);
    for (const target of ["../secret.md",root+"/../file.json","//host/share/a.json","\\\\?\\C:\\System","bad\0path"]) {
      expect(localAbsolutePath(target)).toBe(false);
      expect((await scan(target)).files).toEqual([]);
    }
  }));

  it("reads Antigravity summary URIs and both OpenCode database generations read-only", () => fixture(async(root,put)=>{
    await put(".gemini/antigravity/brain/abc/.system_generated/logs/transcript_full.jsonl",lines({type:"USER_INPUT",content:"test"}));
    const summary = new DatabaseSync(path.join(root,".gemini/antigravity/conversation_summaries.db"));
    summary.exec("CREATE TABLE conversation_summaries(conversation_id,title,workspace_uris)");
    summary.prepare("INSERT INTO conversation_summaries VALUES (?,?,?)").run("abc","DB title",'["file:///R%3A/repo"]');
    summary.close();
    const dbPath = await put(".local/share/opencode/opencode.db","");
    const db = new DatabaseSync(dbPath);
    db.exec("CREATE TABLE session(id,title,directory,time_updated); CREATE TABLE message(id, session_id,time_created,data); CREATE TABLE part(id,message_id,time_created,data); CREATE TABLE session_v2(id,title,directory,time_updated); CREATE TABLE session_message(id,session_id,type,time_created,data,seq); CREATE TABLE session_part(message_id,type,ordinal,data);");
    db.exec("INSERT INTO session VALUES('s1','Old','/work',1); INSERT INTO session_v2 VALUES('s2','New','/work',1)");
    db.prepare("INSERT INTO message VALUES ('m','s1',1,?)").run('{"role":"user"}');
    db.prepare("INSERT INTO part VALUES ('p','m',2,?)").run('{"type":"text","text":"first"}');
    db.prepare("INSERT INTO session_message VALUES ('q','s2','user',1,?,1)").run('{"text":"second"}');
    db.prepare("INSERT INTO session_message VALUES ('a','s2','assistant',2,?,2)").run('{"model":{"id":"abc"}}');
    db.prepare("INSERT INTO session_part VALUES ('a','text',1,?)").run('{"type":"text","text":"answer"}');
    db.close();
    const files = (await discoverExternalFiles({home:root,stateDir:root})).files;
    expect(files.find(f=>f.source==="antigravity")).toMatchObject({title:"DB title",cwd:"R:\\repo"});
    const read = (id:string) => readExternalFile(files.find(f=>f.sessionId===id)!,1,()=>null);
    expect(texts(await read("s1"))).toEqual(["first"]);
    expect(texts(await read("s2"))).toEqual(["second","answer"]);
    expect((await read("s2"))[0]?.model).toBe("abc");
  }));

  it("joins OpenCode JSON session, message and part files and rejects untrusted ids", () => fixture(async(root,put)=>{
    const storage = ".local/share/opencode/storage/";
    const filePath = await put(storage+"session/p/s.json",'{"id":"s","title":"session","directory":"/work"}');
    await put(storage+"message/s/m.json",'{"id":"m","role":"user"}');
    await put(storage+"part/m/p.json",'{"id":"p","type":"text","text":"question"}');
    const read = () => readExternalFile({source:"opencode",filePath,storage:"json"}, 1,()=>null);
    expect(texts(await read())).toEqual(["question"]);
    await fs.writeFile(filePath,'{"id":"../../elsewhere"}');
    expect(await read()).toEqual([]);
  }));
});
