// Canvases: pushing boards, reading a frame, sending changes, and the MCP
// tools for the same. Runs against a stub server.
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { run } from "../src/index.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const home = await mkdtemp(join(tmpdir(), "thing-canvas-"));
const SERVER = "https://thing.test";
mkdirSync(join(home, "thing"));
writeFileSync(join(home, "thing", "config.json"), JSON.stringify({ server: SERVER, activeAccount: "default", accounts: { default: { server: SERVER, token: "tok" } } }));
const pushed = [];
const batches = [];
const reads = [];

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
  const p = url.pathname;
  const meta = (slug, id) => json({ artifact: { id, slug, title: slug, team: "acme", url: `${SERVER}/acme/${slug}` }, versions: [], access: "editor" });
  if (p === "/api/v1/artifacts/by-path/acme/flow") return meta("flow", "art-1");
  if (p === "/api/v1/artifacts/by-path/acme/page") return meta("page", "art-2");
  if (p === "/api/v1/artifacts/art-2/canvas") return json({ error: "not found" }, 404);
  if (p === "/api/v1/artifacts/art-1/canvas" && init.method === "POST") {
    const body = JSON.parse(String(init.body));
    batches.push(body);
    if (body.ops.some((op) => op.set === "nowhere")) return json({ status: "rejected", errors: ["there is no nowhere"] }, 422);
    if (body.ops.some((op) => op.text === "At once")) return json({ status: "applied", rev: 5, conflicts: [] });
    return json({ status: "proposed", proposal: "p1", changes: ["“Pay” now says “Pay now”"] });
  }
  if (p === "/api/v1/artifacts/art-1/canvas") {
    reads.push(url.search);
    return new Response(url.searchParams.get("frame") ? '<frame id="f1" rev="4">Pay</frame>' : '<board rev="4"></board>', { headers: { "Content-Type": "text/plain" } });
  }
  if (p === "/api/v1/artifacts" && init.method === "POST") {
    pushed.push(JSON.parse(String(init.body)));
    return json({ artifact: { id: "art-1", slug: "flow", team: "acme", visibility: "team", url: `${SERVER}/acme/flow` }, version: { id: "v", number: 1 } });
  }
  if (p === "/api/v1/client-policy") return json({}, 404);
  return json({ error: `unexpected ${p}` }, 500);
};

async function cli(args, stdin) {
  let stdout = "";
  let stderr = "";
  const code = await run(args, { cwd: home, env: { ...process.env, XDG_CONFIG_HOME: home, THING_SERVER: "", THING_TOKEN: "" }, ...(stdin === undefined ? {} : { stdin: Readable.from([stdin]) }), stdout: { write: (c) => { stdout += c; } }, stderr: { write: (c) => { stderr += c; } } });
  return { code, stdout, stderr };
}

// Push
const flow = "flowchart LR\n  A --> B\n";
writeFileSync(join(home, "flow.mmd"), flow);
assert((await cli(["push", join(home, "flow.mmd")])).code === 0, "a Mermaid file can be pushed");
assert(pushed[0].filename === "flow.mmd" && Buffer.from(pushed[0].contentBase64, "base64").toString() === flow, "it is sent as it is");
writeFileSync(join(home, "song.mp3"), "x");
const bad = await cli(["push", join(home, "song.mp3")]);
assert(bad.code === 1 && bad.stderr.includes("mmd") && pushed.length === 1, "other files are still refused, naming what works");

// Read
assert((await cli(["canvas", "acme/flow"])).stdout.includes("<board"), "without a frame it lists the board");
assert((await cli(["canvas", `${SERVER}/acme/flow?frame=f1`, "--by", "Claude"])).stdout.includes('<frame id="f1"'), "a frame link reads that frame");
assert(reads[1] === "?frame=f1&by=Claude", `the frame and name are passed on: ${reads[1]}`);
assert(JSON.parse((await cli(["canvas", "acme/flow", "--frame", "f1", "--json"])).stdout).content.includes("Pay"), "--json carries the text");
const page = await cli(["canvas", "acme/page"]);
assert(page.code === 1 && page.stderr.includes("not a canvas"), "a page that is not a canvas says so");

// Change
writeFileSync(join(home, "batch.json"), JSON.stringify({ frame: "f1", base: 4, ops: [{ set: "a", text: "Pay now" }] }));
const sent = await cli(["canvas", "acme/flow", "--changes", "batch.json", "--by", "Claude"]);
assert(sent.code === 0 && sent.stdout.includes("has to accept") && sent.stdout.includes("Pay now"), "a suggestion is not reported as done");
assert(batches[0].frame === "f1" && batches[0].base === 4 && batches[0].by === "Claude", "the batch is passed on");
assert((await cli(["canvas", "acme/flow", "--frame", "f1", "--changes", "-"], '{"ops":[{"del":"a"}]}')).code === 0 && batches[1].frame === "f1", "changes can come from standard input");
const direct = await cli(["canvas", `${SERVER}/acme/flow?frame=f1`, "--changes", "-"], '{"ops":[{"set":"a","text":"At once"}]}');
assert(direct.code === 0 && direct.stdout.startsWith("Applied") && batches[2].frame === "f1", "a link to a frame is enough to change it");
const refused = await cli(["canvas", "acme/flow", "--frame", "f1", "--changes", "-"], '{"ops":[{"set":"nowhere","text":"x"}]}');
assert(refused.code === 1 && refused.stderr.includes("there is no nowhere"), "a refusal gives the reason");
const count = batches.length;
for (const text of ["nope", "[]", '{"frame":"f1"}']) assert((await cli(["canvas", "acme/flow", "--changes", "-"], text)).code === 1, `${text} is refused`);
assert(batches.length === count, "nothing malformed is sent");

// MCP
const call = (id, name, args) => JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const session = await cli(["mcp"], `${[
  JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  call(2, "read_canvas", { artifact: "acme/flow", frame: "f1" }),
  call(3, "change_canvas", { artifact: "acme/flow", frame: "f1", base: 4, ops: [{ set: "a", text: "x" }] }),
  call(4, "change_canvas", { artifact: "acme/flow", frame: "f1", ops: [{ set: "nowhere", text: "x" }] }),
  call(5, "push_artifact", { filename: "flow.mmd", content: flow })
].join("\n")}\n`);
const replies = Object.fromEntries(session.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((r) => [r.id, r.result]));
assert(["read_canvas", "change_canvas"].every((n) => replies[1].tools.some((t) => t.name === n)), "both tools are listed");
assert(replies[2].content[0].text.startsWith("<frame"), "read_canvas returns the text itself");
assert(replies[3].content[0].text.includes('"proposed"'), "change_canvas returns the status");
assert(replies[4].isError && replies[4].content[0].text.includes("there is no nowhere"), "a refusal is an error with the reason");
assert(!replies[5].isError && pushed.at(-1).filename === "flow.mmd", "inline Mermaid can be pushed");

console.log("Canvas push, read, change and MCP passed");
