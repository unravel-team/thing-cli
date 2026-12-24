import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { rexOpen, fingerprint } from "../src/rex.js";
import { Review, checkDecision, plain, programStatus } from "../src/rex-review.js";
import { run } from "../src/index.js";
const root = mkdtempSync(join(tmpdir(), "thing-rex-"));
const source = "block:10000000-0000-0000-0000-000000000001";
const review = "block:10000000-0000-0000-0000-000000000002";
const env = {
  ...process.env,
  REX_BLOCK: source,
  XDG_CONFIG_HOME: root,
  THING_NO_UPDATE_NOTICES: "1",
  PATH: root + ":" + process.env.PATH
};
delete env.REX_CLIENT;
delete env.THING_TOKEN;
delete env.THING_SERVER;
mkdirSync(join(root, "thing"));
const credentials = { server: "https://thing.test", token: "private-credential" };
writeFileSync(
  join(root, "thing/config.json"),
  JSON.stringify({
    activeAccount: "test",
    accounts: { test: credentials, second: { ...credentials, token: "different-token" } }
  })
);
const log = join(root, "calls");
writeFileSync(
  join(root, "rex"),
  `#!/usr/bin/env node
const fs=require("fs");
const args=process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify(args)+"\\n");
const last=args.find(v=>v.startsWith("block:"));
const block_id=last||"block:wrong";
if(args.includes("whoami")) console.log(JSON.stringify({instance_id:"rex-server"}));
else if(args.includes("client")) {
 const clients=["client:abc","client:def"].map(client_id=>({client_id,connection_state:"connected",session_ids:["session:one"]}));
 console.log(JSON.stringify({clients}));
}
else if(args.includes("types")) console.log(JSON.stringify({creators:[{name:"com.superlogical.terminal"}]}));
else if(args.includes("inspect")) console.log(JSON.stringify({session_id:"session:one",block:{creator_name:"com.superlogical.terminal",placement:"placed",window_id:"window:one",block_id:process.env.STALE?"block:missing":block_id}}));
else if(args.includes("split")) console.log(JSON.stringify({anchor_id:last,block_ids:[${JSON.stringify(review)}]}));
else if(!args.includes("open")&&!args.includes("focus"))process.exit(2);
`,
  { mode: 0o755 }
);
const calls = () =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
    : [];
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(input);
  if (u.pathname.endsWith("/client-policy")) return Response.json({ status: "current" });
  assert.equal(u.origin, "https://thing.test");
  if (u.pathname.includes("/by-path/"))
    return Response.json({
      artifact: { id: "art_1", slug: "plan", team: "design", latestVersion: 1 },
      versions: [{ id: "ver_1", number: 1, contentHash: "hash1" }],
      access: "editor"
    });
  throw Error("Unexpected request");
};
async function command(args, overrides = {}) {
  let out = "",
    err = "";
  const code = await run([...args, "--json"], {
    cwd: root,
    env: { ...env, ...overrides },
    stdout: { write: (x) => (out += x) },
    stderr: { write: (x) => (err += x) }
  });
  return { code, data: JSON.parse(out), err };
}
const args = ["rex", "review", "design/plan", "--collection", "approval", "--reviewer", "reviewer@example.test"];
const preview = await command([...args, "--dry-run"]);
assert.equal(preview.code, 0, JSON.stringify(preview));
assert.equal(calls().filter((a) => a.includes("split")).length, 0);
const first = await command(args);
assert.equal(first.code, 0, JSON.stringify(first));
assert.equal(first.data.review, review);
assert.equal((await command(args)).data.reused, true);
const splits = calls().filter((a) => a.includes("split"));
assert.equal(splits.length, 1);
assert(splits[0].includes(source) && splits[0].includes("--focus=false") && splits[0].includes("--shell=none"));
assert(!JSON.stringify(calls()).match(/private-credential|reviewer@|design\/plan|send-key|capture/));
assert.equal((await command(args, { STALE: "1" })).code, 1);
assert.equal((await command(args, { REX_BLOCK: "" })).code, 1);
assert.equal((await command(args, { PATH: "/missing" })).code, 1);
assert.equal((await command([...args, "--account", "second"])).data.reused, false);
assert.equal((await command(args, { REX_BLOCK: "block:10000000-0000-0000-0000-000000000003" })).data.reused, false);
assert.equal((await command(["rex", "review", "design/plan", "--version", "3"])).code, 1);

assert.equal(
  (await command(["rex", "review", "design/plan", "--collection", "approval"], { THING_REVIEWER: "" })).code,
  1
);
assert.equal((await command([...args, "--timeout", "8d"])).code, 1);
assert.equal((await command([...args, "--reviewer", "another"])).code, 1);
assert.equal((await command(args, { THING_TOKEN: "temporary-only" })).code, 1);
const url = "https://thing.test/design/plan";
assert.equal(rexOpen(url, env), false);
assert.equal(rexOpen(url, { ...env, REX_CLIENT: "client:aaa" }), false);
assert.equal(rexOpen(url, { ...env, REX_CLIENT: "client:abc" }), true);
assert.deepEqual(
  calls()
    .filter((a) => a.includes("open"))
    .map((a) => a.slice(-5)),
  [["--client", "client:abc", "open", "--", url]]
);
assert(!plain("\x1b]52;c;evil\x07\nline\u202e\x9b").match(/[\x00-\x1f\x7f-\x9f\u202e]/));
assert.match(programStatus("blocked", "Review pending"), /7501;id=thing-review:state=blocked:msg=/);

const pin = { id: "v1", contentHash: "first", number: 1 };
const job = {
  artifactId: "a1",
  expires: Date.now() + 60000,
  collection: "approval",
  reviewerKey: fingerprint("abc"),
  initial: pin
};
const answer = {
  id: "r",
  collection: "approval",
  versionId: "v1",
  respondent: { id: "abc" },
  via: "browser",
  data: { decision: "approve" }
};
const event = {
  eventId: "e1",
  name: "input.submitted",
  data: { artifactId: "a1", collection: "approval", versionId: "v1", responseId: "r", via: "browser" }
};
const check = (p = {}) => checkDecision({ rows: [answer], pin, current: pin, event, job, ...p });
assert.equal(check(), "approved");
assert.equal(check({ rows: [{ ...answer, data: { decision: "request_changes" } }] }), "changes requested");
for (const override of [
  { id: "other" },
  { versionId: "v2" },
  { collection: "x" },
  { respondent: { id: "xyz" } },
  { anonymous: true },
  { via: "agent" },
  { data: { decision: "yes" } }
]) {
  assert.equal(check({ rows: [{ ...answer, ...override }] }), "unresolved");
}
for (const override of [
  { artifactId: "other" },
  { versionId: "v2" },
  { collection: "x" },
  { responseId: "other" },
  { via: "agent" }
]) {
  assert.equal(check({ event: { ...event, data: { ...event.data, ...override } } }), "unresolved");
}
assert.equal(check({ rows: [answer, answer] }), "unresolved");
assert.equal(check({ current: { ...pin, contentHash: "changed" } }), "unresolved");

// Each successful refresh commits all event cursors together. A failed read
// must replay through the original account without losing the decision.
const ctx = { token: "login", server: "https://thing.test" };
let head = pin,
  failed = false,
  denied = false,
  stale = false,
  submitted = false,
  deleted = [],
  sequence = 0;
let comments = [
  { id: "c", body: "v1 question", versionNumber: 1 },
  { id: "d", parentId: "c", body: "reply", versionNumber: 1 }
];
const api = async (c, path, options) => {
  assert.equal(c, ctx);
  assert(path.startsWith("/api/v1/artifacts/a1"));
  const { pathname, searchParams } = new URL(path, ctx.server);
  if (denied) throw Object.assign(Error(), { status: 403 });
  if (options.method === "POST") {
    const b = options.body;
    return { artifactId: "a1", id: b.event, event: b.event, versionId: head.id, ticket: "ticket" };
  }
  if (options.method === "DELETE") {
    deleted.push(pathname.split("/").pop());
    return {};
  }
  if (pathname.endsWith("/comments")) return { comments };
  if (pathname.endsWith("/responses")) {
    assert.equal(searchParams.get("versionId"), "v1");
    if (failed) throw Error("socket closed");
    return { responses: [answer], total: 1 };
  }
  if (pathname.endsWith("/events")) {
    const isInput = path.includes("/input.submitted/");
    if (isInput && stale) throw Object.assign(Error(), { status: 410 });
    const after = searchParams.get("after");
    return {
      cursor: "cursor" + sequence,
      events: isInput && submitted && after !== "cursor" + sequence ? [event] : []
    };
  }
  return { artifact: { id: "a1", latestVersionId: head.id, teamSlug: "design", slug: "plan" }, versions: [head] };
};
const sockets = [];
class Socket {
  constructor() {
    sockets.push(this);
  }
  close() {
    this.closed = true;
  }
}
let wakes = 0;
const makeReview = () => new Review({ ctx, api, job, Socket, wake: () => wakes++ });
const panel = makeReview();
await panel.sync();
assert.equal(panel.subs.size, 7);
assert.equal(panel.comments.length, 2);
assert.equal(panel.decision, "pending");
const input = panel.subs.get("input.submitted");
input.socket.onopen();
input.socket.onmessage();
input.socket.onclose();
assert.equal(input.connected, false);
assert.equal(wakes, 3);
submitted = true;
sequence++;
failed = true;
await assert.rejects(panel.sync(), /socket closed/);
assert.equal(input.cursor, "cursor0");
assert(!panel.seen.has(event.eventId));
failed = false;
await panel.sync();
assert.equal(panel.decision, "approved");
assert.equal(input.cursor, "cursor1");
assert(panel.seen.has(event.eventId));
comments[0].resolvedAt = "now";
await panel.sync();
assert.equal(panel.comments.length, 0);
assert.equal(panel.decision, "approved");
stale = true;
await panel.sync();
assert.match(panel.decision, /unresolved/);
assert(!panel.subs.has("input.submitted"));
stale = false;
await panel.sync();
assert.match(panel.decision, /unresolved/);
submitted = false;
panel.needsReview = true;
await panel.sync();
assert.equal(panel.decision, "pending");
head = { ...pin, contentHash: "another" };
await panel.sync();
assert.match(panel.decision, /unresolved/);
assert.equal(panel.pin, null);
head = { number: 2, id: "v2", contentHash: "second" };
comments[0].resolvedAt = null;
await panel.sync();
assert.equal(panel.headVersion.number, 2);
assert.equal(panel.comments[0].version, 1);
denied = true;
await assert.rejects(panel.sync(), (e) => e.status === 403);
denied = false;
await panel.close();
assert.equal(deleted.length, 8);
assert(sockets.every((s) => s.closed));
const expired = makeReview();
expired.job = { ...job, expires: 0 };
await assert.rejects(expired.sync(), (e) => e.status === 410);
// A push between CLI validation and split startup must not silently repin.
const racing = makeReview();
await assert.rejects(racing.sync(), (e) => e.status === 409);
assert.equal(racing.subs.size, 0);
console.log("Rex review tests passed");
