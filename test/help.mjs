import { readFileSync, readdirSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { run } from "../src/index.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const home = await mkdtemp(join(tmpdir(), "thing-cli-help-"));
const env = { HOME: home, XDG_CONFIG_HOME: join(home, "config"), THING_SERVER: "https://thing.test" };
let requests = 0;
let answer = () => { throw new TypeError("fetch failed"); };
globalThis.fetch = async (input, init) => { requests += 1; return answer(new URL(String(input)), init); };

async function thing(args, { token, stdin } = {}) {
  let stdout = "";
  let stderr = "";
  const code = await run(args, {
    cwd: home,
    env: { ...env, ...(token ? { THING_TOKEN: token } : {}) },
    ...(stdin ? { stdin: Readable.from([stdin]) } : {}),
    stdout: { write: (chunk) => { stdout += chunk; } },
    stderr: { write: (chunk) => { stderr += chunk; } }
  });
  return { code, stdout, stderr };
}

// Help works offline, signed out, and exits 0 however it is asked for.
const index = await thing(["--help"]);
for (const args of [["help"], ["-h"], []]) {
  const result = await thing(args);
  assert(result.code === 0 && result.stdout === index.stdout, `thing ${args.join(" ")} should print the command list`);
}
assert(index.stdout.includes("thing docs") && index.stdout.includes("https://usething.ai/docs"), "help should lead to the docs");

const wait = await thing(["wait", "--help"]);
assert(wait.code === 0, `wait --help failed: ${wait.stderr}`);
for (const part of ["thing wait <name>", "--collection", "--timeout", "Examples:", "Exit codes:", "thing docs monitors"]) {
  assert(wait.stdout.includes(part), `wait --help should include ${part}`);
}
for (const args of [["help", "wait"], ["wait", "-h"], ["wait", "a/b", "--help"], ["--help", "wait"]]) {
  const result = await thing(args);
  assert(result.code === 0 && result.stdout === wait.stdout, `thing ${args.join(" ")} should print wait help`);
}
const helpJson = JSON.parse((await thing(["wait", "--help", "--json"])).stdout);
assert(helpJson.command === "wait" && helpJson.flags["--timeout"] && helpJson.docs === "thing docs monitors", "help --json should be structured");
assert((await thing(["mcp", "--help"])).stdout.includes("thing mcp"), "mcp --help should not start a server");
assert((await thing(["push", "--help"])).stdout.includes("--home"), "push help should list every flag");

// Every command has complete help, and the registry matches the dispatcher.
const { COMMANDS } = await import("../src/commands.js");
const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
const dispatched = new Set([...source.slice(source.indexOf("switch (parsed.command)")).matchAll(/case "([a-z]+)"/g)].map((m) => m[1]));
for (const { name } of COMMANDS) {
  const result = await thing([name, "--help"]);
  assert(result.code === 0 && result.stdout.includes("Usage:") && result.stdout.includes("Examples:"), `${name} needs help and examples`);
  assert(dispatched.has(name), `${name} is documented but not implemented`);
}
for (const name of dispatched) assert(COMMANDS.some((c) => c.name === name), `${name} is implemented but not documented`);

// Docs are bundled Markdown.
const topics = await thing(["docs"]);
assert(topics.code === 0 && topics.stdout.includes("monitors") && topics.stdout.includes("inputs"), "docs should list topics");
const monitors = await thing(["docs", "monitors"]);
assert(monitors.code === 0 && monitors.stdout.startsWith("# ") && monitors.stdout.includes("thing wait"), "docs monitors should print Markdown");
assert((await thing(["docs", "wait"])).stdout === monitors.stdout, "a command name should open its topic");
assert(JSON.parse((await thing(["docs", "monitors", "--json"])).stdout).markdown === monitors.stdout, "docs --json should carry the same text");
const missingTopic = await thing(["docs", "../package"]);
assert(missingTopic.code === 1 && missingTopic.stderr.includes("Topics:"), "an unknown topic should list the real ones");
assert(requests === 0, "help and docs must not use the network");

// Errors name the next step.
answer = (url) => url.pathname === "/api/v1/client-policy"
  ? new Response("{}", { status: 404 })
  : new Response(JSON.stringify({ error: "not found" }), { status: 404 });
const typo = await thing(["wacth", "a/b"]);
assert(typo.code === 1 && typo.stderr.includes("Did you mean `thing watch`?"), "a typo should be corrected");
assert(typo.stderr.split("\n").length < 6, "a typo should not print the whole command list");
const nonsense = await thing(["zzzzzzzz"]);
assert(nonsense.code === 1 && !nonsense.stderr.includes("Did you mean"), "do not guess wildly");
assert(nonsense.stderr.includes("thing update"), "an unknown command may just be newer than this CLI");

const signedOut = await thing(["wait", "a/b", "--json"]);
const signedOutError = JSON.parse(signedOut.stdout);
assert(signedOut.code === 1 && signedOutError.error.startsWith("Not logged in"), "error stays a string for existing clients");
assert(signedOutError.code === "NOT_LOGGED_IN" && signedOutError.hint.includes("thing login") && signedOutError.docs === "thing docs monitors", "JSON errors need code, hint and docs");
assert(!signedOutError.hint.includes("--no-login"), "--no-login only applies to push");
const usage = JSON.parse((await thing(["watch", "--json"])).stdout);
assert(usage.code === "USAGE" && usage.hint.includes("thing help watch"), "a missing argument should lead to help");
const missing = JSON.parse((await thing(["get", "a/b", "--json"], { token: "t" })).stdout);
assert(missing.code === "NOT_FOUND" && missing.hint, "a missing artifact should be NOT_FOUND");
answer = () => { throw Object.assign(new Error("Unable to connect."), { code: "ConnectionRefused" }); };
assert(JSON.parse((await thing(["get", "a/b", "--json"], { token: "t" })).stdout).code === "NETWORK", "Bun's connection errors should be NETWORK too");
answer = () => { throw new TypeError("fetch failed"); };
assert(JSON.parse((await thing(["get", "a/b", "--json"], { token: "t" })).stdout).code === "NETWORK", "an unreachable server should be NETWORK");

// A misspelled flag used to be dropped silently, which can publish with the
// wrong visibility. It warns on stderr and leaves stdout and exit codes alone.
answer = () => new Response(JSON.stringify({ artifacts: [] }), { status: 200 });
const flag = await thing(["list", "--serach", "x", "--json"], { token: "t" });
assert(flag.code === 0 && JSON.parse(flag.stdout) && flag.stderr.includes("--serach") && flag.stderr.includes("--search"), "an unknown flag should warn");
const known = await thing(["list", "--search", "x", "--team", "a", "--json"], { token: "t" });
assert(known.code === 0 && known.stderr === "", `known flags should not warn: ${known.stderr}`);

// MCP clients get the same docs, and instructions on every connection.
const rpc = (id, method, params = {}) => JSON.stringify({ jsonrpc: "2.0", id, method, params });
const session = await thing(["mcp"], {
  stdin: [
    rpc(1, "initialize"), rpc(2, "resources/list"),
    rpc(3, "resources/read", { uri: "thing://docs/monitors" }), rpc(4, "resources/read", { uri: "thing://docs/nope" }),
    rpc(5, "tools/call", { name: "read_docs", arguments: { topic: "monitors" } }), rpc(6, "tools/call", { name: "read_docs", arguments: {} }),
    rpc(7, "tools/call", { name: "whoami", arguments: {} }), rpc(8, "server/discover")
  ].join("\n") + "\n"
});
const replies = Object.fromEntries(session.stdout.trim().split("\n").map((line) => JSON.parse(line)).map((r) => [r.id, r]));
assert(replies[1].result.instructions?.includes("push_artifact") && replies[1].result.instructions.includes("read_docs"), "initialize should explain the workflow");
assert(replies[1].result.capabilities.resources && replies[8].result.capabilities.resources, "resources should be advertised");
assert(replies[2].result.resources.some((r) => r.uri === "thing://docs/monitors" && r.mimeType === "text/markdown"), "docs should be resources");
assert(replies[3].result.contents[0].text === monitors.stdout, "the resource should be the bundled text");
assert(replies[4].error?.code === -32002, "an unknown resource should be an error");
assert(replies[5].result.content[0].text === monitors.stdout, "read_docs should return plain Markdown");
assert(replies[6].result.content[0].text.includes("monitors"), "read_docs without a topic should list topics");
assert(replies[7].result.isError && replies[7].result.content[0].text.includes("THING_TOKEN"), "MCP errors should name the fix");

// Examples in the README and docs only use commands and flags that exist.
const { checkExamples, commandTable } = await import("../src/commands.js");
const docsDir = new URL("../docs/", import.meta.url);
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");
const pages = [["README.md", readme], ...readdirSync(docsDir).map((f) => [`docs/${f}`, readFileSync(new URL(f, docsDir), "utf8")])];
const problems = pages.flatMap(([file, text]) => checkExamples(text).map((p) => `${file}: ${p}`));
for (const c of COMMANDS) problems.push(...checkExamples("```\n" + c.examples.join("\n") + "\n```").map((p) => `${c.name} example: ${p}`));
assert(problems.length === 0, problems.join("\n"));
assert(checkExamples("```\nthing wacth a/b\nthing list --serach x\n```").length === 2, "the example checker should catch mistakes");
assert(readme.includes(commandTable()), "README command table is stale. Run npm run docs");

console.log("Help, docs and error guidance passed");
