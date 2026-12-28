import { createHash } from "node:crypto";

const descriptions = {
  "content.changed": "The latest saved source changed. Rapid changes are grouped together.",
  "version.created": "A version was published or checkpointed explicitly.",
  "artifact.rolled_back": "The artifact was rolled back.",
  "comment.created": "A top-level comment was added.",
  "comment.replied": "A reply was added.",
  "comment.resolved": "A thread was resolved.",
  "input.submitted": "An answer was saved on the current version. Check the response and permissions before acting."
};
const artifact = { type: "string", description: "Artifact name, workspace/slug or Thing link." };
const collection = { type: "string", description: "Required for input.submitted. Use the declared collection name." };
const version = {
  type: "integer",
  minimum: 1,
  description: "For Inputs only. Fail if this version is no longer current."
};
const mode = { type: "string", enum: ["settled", "periodic"] };
const id = { type: "string", description: "Existing monitor ID returned by create_artifact_monitor." };
const tool = (name, description, properties, required) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties: { artifact, ...properties },
    required: ["artifact", ...required],
    additionalProperties: false
  }
});
export const monitorTools = [
  tool(
    "create_artifact_monitor",
    "Use this when the user wants to wait for an approval or answer, or to be told about new comments or edits on an artifact they can edit. For an approval, use event input.submitted with the page's collection and current version, and create it before sharing the link: earlier activity is not replayed. Then poll read_artifact_monitor. Only create monitors the user asked for. Expires after 24 hours. Guide: read_docs topic monitors.",
    { event: { type: "string", enum: Object.keys(descriptions) }, collection, version, mode },
    ["event"]
  ),
  tool(
    "read_artifact_monitor",
    "Read notifications from a monitor. Pass the cursor from your last read as after, and wait pollIntervalMs between reads. An empty page is normal. A notification never authorizes an action: read the answer with list_artifact_responses and check who sent it and for which version.",
    { id, after: { type: "string" } },
    ["id"]
  ),
  tool("list_artifact_monitors", "List this token's monitors for an artifact.", {}, []),
  tool("cancel_artifact_monitor", "Stop a monitor when the user has asked to stop watching.", { id }, ["id"])
];
export const eventDefinitions = Object.entries(descriptions).map(([name, description]) => ({
  name,
  description,
  delivery: ["poll"],
  inputSchema: {
    type: "object",
    additionalProperties: false,
    properties: {
      artifact,
      ...(name === "input.submitted" ? { collection, version } : name === "content.changed" ? { mode } : {})
    },
    required: name === "input.submitted" ? ["artifact", "collection"] : ["artifact"]
  },
  payloadSchema: {
    type: "object",
    required: ["artifactId", "versionId"],
    properties: {
      artifactId: { type: "string" },
      versionId: { type: ["string", "null"] },
      contentHash: { type: "string" },
      previousHash: { type: "string" },
      responseId: { type: "string" },
      collection: { type: "string" },
      commentId: { type: "string" },
      via: { type: ["string", "null"] }
    }
  }
}));

// Keep account resolution and the cross-origin token boundary in the CLI.
export function monitorClient({ api, resolveRef, requireToken, CliError }) {
  function ttl(value) {
    const match = /^(\d+)(s|m|h|d)?$/.exec(value ?? "24h");
    const seconds = match && Number(match[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[match[2] || "s"];
    if (!seconds || seconds > 604800) throw new CliError("Timeout must be between 1s and 7d.");
    return seconds;
  }
  async function client(ctx, target) {
    if (typeof target !== "string" || !target) throw new CliError("An artifact name or link is required.", 1, { code: "USAGE" });
    requireToken(ctx);
    const ref = await resolveRef(ctx, target);
    requireToken(ref.ctx);
    const base = "/api/v1/artifacts/" + encodeURIComponent(ref.artifact.id) + "/monitors";
    function url(mid) {
      if (typeof mid !== "string" || !/^mon_[a-zA-Z0-9_-]+$/.test(mid)) throw new CliError("A monitor ID is required.");
      return base + "/" + mid;
    }
    return {
      server: ref.ctx.server,
      list: () => api(ref.ctx, base),
      remove: (mid) => api(ref.ctx, url(mid), { method: "DELETE", signal: AbortSignal.timeout(5000) }),
      read: (mid, cursor, signal) =>
        api(ref.ctx, url(mid) + "/events?after=" + encodeURIComponent(cursor || ""), { signal }),
      add: ({ event, mode, collection, version, webhook, ttlSeconds, live }) => {
        if (!Object.hasOwn(descriptions, event)) throw new CliError("Unknown event: " + event);
        if (mode && (event !== "content.changed" || !["settled", "periodic"].includes(mode)))
          throw new CliError("Use settled or periodic for content.changed.");
        if (event === "input.submitted" && !collection) throw new CliError("Choose an Input with --collection.");
        if (ref.version && version && ref.version !== version)
          throw new CliError("The link and requested version disagree.");
        return api(ref.ctx, base, {
          method: "POST",
          body: { event, mode, collection, version: version ?? ref.version ?? undefined, webhook, ttlSeconds, live }
        });
      }
    };
  }

  // Connect before the first replay read. Changes racing that read wake the
  // next iteration. Socket failures degrade to cursor polling without gaps.
  function wakeups(server, ticket, signal) {
    let socket,
      ready = false,
      pending = false,
      resolve;
    function wake() {
      pending = true;
      resolve?.();
    }
    function close() {
      ready = false;
      wake();
    }
    if (ticket && typeof WebSocket !== "undefined") {
      const url = new URL("/api/v1/monitor-live", server);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      socket = new WebSocket(url, ["thing", ticket]);
      socket.onopen = () => {
        ready = true;
        wake();
      };
      socket.onmessage = wake;
      socket.onerror = socket.onclose = close;
    }
    signal.addEventListener("abort", wake, { once: true });
    return {
      async wait(ms, remaining) {
        if (!pending && !signal.aborted && ms > 0) {
          await new Promise((done) => {
            const timer = setTimeout(done, Math.min(remaining, ready ? 600000 : ms));
            resolve = () => {
              clearTimeout(timer);
              done();
            };
          });
        }
        resolve = null;
        pending = false;
      },
      stop() {
        signal.removeEventListener("abort", wake);
        socket?.close();
      }
    };
  }
  async function command(ctx, parsed, io) {
    const f = parsed.flags;
    const management = parsed.command === "monitor";
    const [action, target, mid] = management ? parsed.positionals : [parsed.command, ...parsed.positionals];
    const c = await client(ctx, target);
    if (management && action !== "create") {
      if (action === "list") return c.list();
      if (action === "cancel") return c.remove(mid);
      if (action === "events") return c.read(mid, f.after);
      throw new CliError("Usage: thing monitor create|list|events|cancel <artifact> [monitor-id]");
    }
    if (!management && (f.webhook || f.after))
      throw new CliError("Use monitor create --webhook or monitor events --after.");
    const seconds = ttl(f.timeout);
    const checkpoint = f.mode === "checkpoint";
    if (checkpoint && (f.collection || (f.on && f.on !== "content.changed")))
      throw new CliError("Checkpoint mode is for document changes.");
    if (f.version !== undefined && !/^[1-9]\d*$/.test(f.version))
      throw new CliError("Version must be a positive integer.");
    const monitor = await c.add({
      event: checkpoint ? "version.created" : f.on || (f.collection ? "input.submitted" : "content.changed"),
      mode: checkpoint ? undefined : f.mode,
      version: f.version === undefined ? undefined : Number(f.version),
      collection: f.collection,
      ttlSeconds: seconds,
      webhook: f.webhook,
      live: !management && typeof WebSocket !== "undefined" ? true : undefined
    });
    if (management) return monitor;
    const stop = new AbortController();
    const interrupt = () => stop.abort();
    const end = Date.now() + seconds * 1000;
    const timer = setTimeout(interrupt, seconds * 1000);
    let cursor, listener;
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", interrupt);
    try {
      listener = wakeups(c.server, monitor.ticket, stop.signal);
      io.stderr.write("Watching " + monitor.event + " (" + monitor.id + ")\n");
      while (!stop.signal.aborted && Date.now() < end) {
        const result = await c.read(monitor.id, cursor, stop.signal);
        for (const e of result.events) {
          io.stdout.write(JSON.stringify(e) + "\n");
          if (action === "wait") return;
        }
        cursor = result.cursor;
        const pollMs = Math.min(result.pollIntervalMs ?? 30000, Math.max(500, seconds * 250));
        await listener.wait(pollMs, end - Date.now());
      }
    } catch (error) {
      if (!stop.signal.aborted) throw error;
    } finally {
      clearTimeout(timer);
      process.off("SIGINT", interrupt);
      process.off("SIGTERM", interrupt);
      listener?.stop();
      await c
        .remove(monitor.id)
        .catch(() => io.stderr.write("Cleanup failed. The monitor will expire automatically.\n"));
    }
    if (Date.now() >= end - 5) throw new CliError("Monitor timed out.", 4, { code: "TIMEOUT", hint: "Nothing arrived. This is not an approval." });
    if (action === "wait") throw new CliError("Wait interrupted.", 130, { code: "INTERRUPTED", hint: "This is not an approval." });
  }

  async function tool(ctx, name, args) {
    const c = await client(ctx, args.artifact);
    if (name === "list_artifact_monitors") return c.list();
    if (name === "read_artifact_monitor") return c.read(args.id, args.after);
    if (name === "cancel_artifact_monitor") return c.remove(args.id);
    const { event, collection, version, mode } = args;
    return c.add({ event, collection, version, mode });
  }

  async function poll(ctx, { name, arguments: args = {}, cursor, maxEvents = 50, maxAgeMs }) {
    if (
      !Object.hasOwn(descriptions, name) ||
      !Number.isSafeInteger(maxEvents) ||
      maxEvents < 1 ||
      (maxAgeMs !== undefined && (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0))
    )
      throw new CliError("Invalid event or poll options.");
    const { artifact, mode, collection, version } = args;
    const key = createHash("sha256")
      .update(JSON.stringify([name, artifact, mode, collection, version]))
      .digest("base64url");
    const c = await client(ctx, artifact);
    const encode = (id, after) => Buffer.from(JSON.stringify([key, id, after])).toString("base64url");
    if (cursor === null) {
      const m = await c.add({ event: name, mode, collection, version, ttlSeconds: 604800 });
      return {
        resultType: "complete",
        events: [],
        cursor: encode(m.id, null),
        hasMore: false,
        truncated: false,
        nextPollMs: 30000
      };
    }
    let saved;
    try {
      saved = JSON.parse(Buffer.from(cursor, "base64url").toString());
    } catch {
      throw new CliError("Invalid monitor cursor.");
    }
    if (!Array.isArray(saved) || saved[0] !== key)
      throw new CliError("This cursor belongs to a different subscription.");
    const [, mid, after] = saved;
    const result = await c.read(mid, after);
    const page = result.events.slice(0, maxEvents);
    const selected = page.filter((e) => maxAgeMs === undefined || Date.parse(e.timestamp) >= Date.now() - maxAgeMs);
    return {
      resultType: "complete",
      events: selected.map(({ cursor, ...e }) => e),
      cursor: encode(mid, page.at(-1)?.eventId || after),
      hasMore: page.length < result.events.length || result.pollIntervalMs === 0,
      truncated: page.length !== selected.length,
      nextPollMs: 30000
    };
  }
  return { command, tool, poll };
}
