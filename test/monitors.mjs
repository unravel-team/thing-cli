import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/index.js";

const cwd = await mkdtemp(join(tmpdir(), "thing-monitors-"));
const env = { XDG_CONFIG_HOME: cwd, THING_TOKEN: "tok", THING_SERVER: "https://thing.test" };
const monitor = {
  id: "mon_1",
  artifactId: "art_1",
  event: "input.submitted",
  collection: "approval",
  versionId: "v1",
  mode: "immediate"
};
const event = {
  eventId: "evt_1",
  name: monitor.event,
  cursor: "evt_1",
  timestamp: new Date().toISOString(),
  data: { versionId: "v1", responseId: "r1" }
};
let last,
  cancelled = 0,
  timeout = false;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(input);
  assert.equal(url.origin, env.THING_SERVER);
  const p = url.pathname;
  if (p.endsWith("client-policy")) return Response.json({ status: "current" });
  assert.equal(init.headers.Authorization, "Bearer tok");
  if (p.endsWith("/by-path/acme/plan"))
    return Response.json({
      artifact: { id: "art_1", team: "acme", latestVersion: 1 },
      versions: [{ id: "v1", number: 1 }]
    });
  if (p.endsWith("/monitors") && init.method === "POST") {
    last = JSON.parse(init.body);
    return Response.json({ ...monitor, event: last.event, mode: last.mode || "immediate" });
  }
  if (p.endsWith("/monitors/mon_1/events"))
    return Response.json({
      events: timeout || url.searchParams.get("after") === event.eventId ? [] : [event],
      cursor: timeout ? null : event.eventId,
      pollIntervalMs: 30000
    });
  if (p.endsWith("/monitors/mon_1") && init.method === "DELETE") {
    cancelled++;
    return Response.json({ ok: true });
  }
  throw new Error("Unexpected " + input);
};
async function command(args, messages = []) {
  let out = "",
    err = "";
  const code = await run(args, {
    cwd,
    env,
    stdout: { write: (t) => (out += t) },
    stderr: { write: (t) => (err += t) },
    stdin: Readable.from(messages.map((x) => JSON.stringify(x) + "\n"))
  });
  return { code, out, err };
}
const wait = await command([
  "wait",
  "acme/plan",
  "--collection",
  "approval",
  "--version",
  "1",
  "--timeout",
  "2h",
  "--json"
]);
assert.equal(wait.code, 0, wait.err + wait.out);
assert.equal(JSON.parse(wait.out).data.responseId, "r1");
assert.equal(last.version, 1);
assert.equal(last.ttlSeconds, 7200);
assert.equal(cancelled, 1);
const add = await command([
  "monitor",
  "create",
  "acme/plan",
  "--on",
  "content.changed",
  "--mode",
  "periodic",
  "--json"
]);
assert.equal(add.code, 0, add.out);
assert.equal(last.mode, "periodic");
assert.equal(cancelled, 1);
assert.equal((await command(["wait", "acme/plan", "--timeout", "0s"])).code, 1);
assert.equal((await command(["watch", "acme/plan", "--mode", "invalid"])).code, 1);
timeout = true;
assert.equal((await command(["wait", "acme/plan", "--timeout", "1s"])).code, 4);
assert.equal(cancelled, 2);
timeout = false;
const rpc = async (method, params = {}) => {
  const result = await command(["mcp"], [{ id: 1, jsonrpc: "2.0", method, params }]);
  assert.equal(result.code, 0, result.err);
  const reply = JSON.parse(result.out);
  assert(!reply.error, reply.error?.message);
  return reply.result;
};
assert((await rpc("server/discover")).capabilities.extensions["io.modelcontextprotocol/events"]);
assert((await rpc("events/list")).events.some((x) => x.name === "input.submitted"));
const req = { name: "input.submitted", arguments: { artifact: "acme/plan", collection: "approval", version: 1 } };
const first = await rpc("events/poll", { ...req, cursor: null });
assert.equal(first.events.length, 0);
const second = await rpc("events/poll", { ...req, cursor: first.cursor });
assert.equal(second.events[0].eventId, event.eventId);
assert(!("cursor" in second.events[0]));
timeout = true;
const response = setTimeout(() => {
  timeout = false;
}, 100);
const late = await command(["wait", "acme/plan", "--collection", "approval", "--timeout", "2s", "--json"]);
clearTimeout(response);
assert.equal(late.code, 0, late.err + late.out);
assert.equal(JSON.parse(late.out).eventId, "evt_1");
const stream = await command(["watch", "acme/plan", "--collection", "approval", "--jsonl", "--timeout", "1s"]);
assert.equal(stream.code, 4);
assert.equal(JSON.parse(stream.out.trim()).eventId, event.eventId);
const tools = await rpc("tools/list");
for (const name of [
  "create_artifact_monitor",
  "read_artifact_monitor",
  "list_artifact_monitors",
  "cancel_artifact_monitor"
])
  assert(tools.tools.some((t) => t.name === name));
const added = await rpc("tools/call", {
  name: "create_artifact_monitor",
  arguments: { ...req.arguments, event: req.name }
});
assert.equal(JSON.parse(added.content[0].text).id, monitor.id);
const read = await rpc("tools/call", {
  name: "read_artifact_monitor",
  arguments: { artifact: "acme/plan", id: monitor.id }
});
assert.equal(JSON.parse(read.content[0].text).events[0].eventId, event.eventId);
console.log("Monitor CLI, cleanup, timeouts and resumable MCP polling passed.");
