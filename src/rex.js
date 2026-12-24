import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync, statSync, lstatSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { runReview } from "./rex-review.js";

export const fingerprint = (...values) => createHash("sha256").update(JSON.stringify(values)).digest("hex");
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
function save(file, value) {
  const temp = file + "." + randomUUID();
  writeFileSync(temp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  renameSync(temp, file);
}
const fallback = "Run this command inside the original Rex terminal or use thing watch in a separate terminal.";
function rex(env, ...args) {
  const result = spawnSync("rex", ["--autostart=false", "--timeout", "4s", ...args], {
    env,
    encoding: "utf8",
    timeout: 6000,
    stdio: ["ignore", "pipe", "pipe"]
  });
  if (result.status !== 0) throw new Error("Rex is missing or unavailable. " + fallback);
  if (args.includes("--json")) {
    try {
      return JSON.parse(result.stdout);
    } catch {
      throw new Error("Unsupported Rex server. " + fallback);
    }
  }
}
function terminal(env, id) {
  if (typeof id !== "string" || !/^block:[a-f0-9-]{36}$/i.test(id))
    throw new Error("Missing or invalid REX_BLOCK. " + fallback);
  const info = rex(env, "block", "inspect", id, "--json");
  const b = info.block;
  if (
    !info.session_id ||
    !b?.window_id ||
    b.block_id !== id ||
    b.placement !== "placed" ||
    b.creator_name !== "com.superlogical.terminal"
  )
    throw new Error("The original Rex block is gone. " + fallback);
  return { session: info.session_id, window: b.window_id };
}
function identity(env) {
  const instance = rex(env, "whoami", "--json").instance_id;
  if (!instance) throw new Error("Rex must support server instance IDs. " + fallback);
  return instance;
}
function verify(env, job) {
  if (job.instance !== identity(env)) throw new Error("Rex restarted. " + fallback);
  for (const id of [job.source, job.review]) {
    const current = terminal(env, id);
    if (current.session !== job.session || current.window !== job.window)
      throw new Error("Rex layout changed. " + fallback);
  }
}

// Only use the client attached to this exact session. On ambiguity the user
// still has the printed URL. Never ask Rex to pick a client by keyboard focus.
export function rexOpen(url, env) {
  if (!env.REX_BLOCK) return false;
  try {
    const { session } = terminal(env, env.REX_BLOCK);
    const clients = rex(env, "client", "ls", "--json").clients.filter(
      (c) =>
        c.connection_state === "connected" &&
        c.session_ids?.includes(session) &&
        (!env.REX_CLIENT || env.REX_CLIENT === c.client_id)
    );
    if (clients.length !== 1 || !/^client:[a-f0-9-]+$/i.test(clients[0].client_id)) return false;
    rex(env, "--client", clients[0].client_id, "open", "--", url);
    return true;
  } catch {
    return false;
  }
}

function lifetime(value = "2h") {
  const m = /^(\d+)(s|m|h|d)$/.exec(value);
  const seconds = m && Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2]];
  if (!seconds || seconds > 604800) throw new Error("Use a review timeout between 1s and 7d.");
  return seconds;
}
function reviewFile(path, folder) {
  if (
    typeof path !== "string" ||
    dirname(path) !== folder ||
    !/^review-[a-f0-9-]{36}\.json$/.test(path.split(/[\\/]/).at(-1))
  )
    return false;
  const stat = lstatSync(path);
  return stat.isFile() && !(stat.mode & 0o077);
}
function credential(job) {
  const accounts = read(job.config).accounts || {};
  for (const [name, a] of Object.entries(accounts)) {
    if (a.token && a.server === job.server && fingerprint(name, a.token, a.server) === job.accountKey)
      return { server: a.server, token: a.token };
  }
  throw new Error("The original Thing login changed. Start a new review.");
}

export async function rexCommand(parsed, state, io, { api, context, resolveRef, requireToken, output }) {
  const [action, target] = parsed.positionals;
  const env = state.env;
  if (action === "_pane") {
    if (parsed.json || !process.stdin.isTTY || !process.stdout.isTTY)
      throw new Error("This command requires a Rex terminal.");
    if (!target || !/^review-[a-f0-9-]{36}\.json$/.test(target.split(/[\\/]/).at(-1)))
      throw new Error("Invalid review file.");
    for (let i = 0; i < 100 && !existsSync(target); i++) await delay(60);
    const folder = dirname(target);
    if (!reviewFile(target, folder)) throw new Error("Invalid review file.");
    const job = read(target);
    const key = fingerprint(job.instance, job.session, job.source, job.accountKey, job.artifactId);
    if (
      job.config !== join(dirname(folder), "config.json") ||
      folder !== join(dirname(job.config), "rex") ||
      job.pointer !== join(folder, key + ".json") ||
      read(job.pointer).file !== target
    )
      throw new Error("Invalid review binding.");
    if (job.review !== env.REX_BLOCK || job.source === job.review || job.expires <= Date.now())
      throw new Error("This review is no longer attached. " + fallback);
    const check = () => verify(env, job);
    check();
    try {
      const ctx = credential(job);
      await runReview({
        job,
        api,
        ctx,
        check: () => {
          check();
          credential(job);
        },
        focus: () => {
          check();
          rex(env, "block", "focus", job.source, "--session", job.session, "--window", job.window);
        },
        open: (url) => {
          check();
          return rexOpen(url, env);
        },
        signalState: (status) => save(target, { ...job, status })
      });
    } finally {
      if (existsSync(job.pointer) && read(job.pointer).file === target) rmSync(job.pointer, { force: true });
      rmSync(target, { force: true });
    }
    return;
  }
  if (action !== "review" || !target)
    throw new Error("Usage: thing rex review workspace/page [--collection approval --reviewer user-id]");
  const f = parsed.flags;
  const source = env.REX_BLOCK;
  const anchor = terminal(env, source);
  const instance = identity(env);
  if (!rex(env, "block", "types", "--json").creators?.some((c) => c.name === "com.superlogical.terminal"))
    throw new Error("This Rex server cannot split a terminal. " + fallback);
  const ctx = context(state, f);
  requireToken(ctx);
  const saved = state.global.accounts?.[ctx.account];
  if (!saved || saved.token !== ctx.token || saved.server !== ctx.server)
    throw new Error("Use a saved Thing login on this host. Run thing login, then select it with --account.");
  const ref = await resolveRef(ctx, target);
  requireToken(ref.ctx);
  if (ref.meta.access !== "editor") throw new Error("Open an artifact you can edit.");
  const version = ref.artifact.latestVersion;
  const snapshot = ref.meta.versions?.find((v) => v.number === version);
  if (!snapshot?.id || !snapshot.contentHash) throw new Error("Cannot verify the current artifact version.");
  const initial = { number: version, id: snapshot.id, contentHash: snapshot.contentHash };
  if ((ref.version && ref.version !== version) || (f.version !== undefined && Number(f.version) !== version))
    throw new Error("Select the current version to start a review.");
  const reviewer = f.reviewer || env.THING_REVIEWER;
  if (
    f.collection &&
    (!/^[a-z][a-z0-9_-]{0,63}$/.test(f.collection) || typeof reviewer !== "string" || !reviewer.trim())
  )
    throw new Error(
      "Provide a named collection and an expected reviewer ID or email with --reviewer or THING_REVIEWER."
    );
  if (f.reviewer && !f.collection) throw new Error("Choose an Input with --collection.");
  const seconds = lifetime(f.timeout);
  const accountKey = fingerprint(ctx.account, ctx.token, ctx.server);
  const artifactId = ref.artifact.id;
  const collection = f.collection || null;
  const reviewerKey = collection ? fingerprint(reviewer.trim().toLowerCase()) : null;
  const binding = fingerprint(instance, anchor.session, source, accountKey, artifactId);
  const folder = join(dirname(resolve(state.globalPath)), "rex");
  const pointer = join(folder, binding + ".json");
  if (f["dry-run"])
    return output(
      io,
      parsed.json,
      { source, artifactId, version, dryRun: true },
      "Would open a review beside this terminal for v" + version + "."
    );
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const lock = pointer + ".lock";
  if (existsSync(lock) && Date.now() - statSync(lock).mtimeMs > 60000) rmSync(lock, { force: true });
  try {
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
  } catch {
    throw new Error("This review is already being opened. Retry in a moment.");
  }
  try {
    if (existsSync(pointer)) {
      const { file } = read(pointer);
      if (existsSync(file) && reviewFile(file, folder)) {
        const old = read(file);
        if (
          old.expires > Date.now() &&
          old.instance === instance &&
          old.session === anchor.session &&
          old.source === source &&
          old.accountKey === accountKey &&
          old.artifactId === artifactId &&
          old.pointer === pointer &&
          old.review !== source
        ) {
          // Even a temporary inspection failure must not open a duplicate pane.
          try {
            verify(env, old);
          } catch {
            const list = rex(env, "block", "ls", "--session", anchor.session, "--json");
            if (!Array.isArray(list.blocks) || list.blocks.some((b) => b.block_id === old.review))
              throw new Error("Cannot verify the existing review. " + fallback);
            rmSync(file, { force: true });
          }
          if (existsSync(file)) {
            if (old.collection !== collection || old.reviewerKey !== reviewerKey)
              throw new Error("Close the previous review with q before changing its reviewer.");
            return output(
              io,
              parsed.json,
              { source, review: old.review, artifactId, reused: true, status: old.status },
              "Review already open beside the source pane."
            );
          }
        }
      }
    }
    const file = join(folder, "review-" + randomUUID() + ".json");
    const result = rex(
      env,
      "split",
      "--block",
      source,
      "--session",
      anchor.session,
      "--window",
      anchor.window,
      "--label",
      "Thing review",
      "--focus=false",
      "--shell=none",
      "--json",
      "--",
      process.execPath,
      fileURLToPath(new URL("./index.js", import.meta.url)),
      "rex",
      "_pane",
      file
    );
    const review = result.block_ids?.[0];
    if (result.anchor_id !== source || !review || review === source)
      throw new Error("Could not confirm the review split. " + fallback);
    const job = {
      ...anchor,
      instance,
      source,
      review,
      artifactId,
      initial,
      collection,
      reviewerKey,
      accountKey,
      server: ctx.server,
      config: resolve(state.globalPath),
      pointer,
      expires: Date.now() + seconds * 1000,
      status: "starting"
    };
    verify(env, job);
    save(pointer, { file });
    save(file, job);
    return output(
      io,
      parsed.json,
      { source, review, artifactId, version, reused: false },
      "Review opened beside the source pane. Press f there to return."
    );
  } finally {
    rmSync(lock, { force: true });
  }
}
