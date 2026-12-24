import { createHash } from "node:crypto";

// Only inert, single-line text reaches a terminal. Strip C0, C1, DEL,
// directional overrides and line separators, including escaped OSC records.
export function plain(value) {
  return String(value ?? "")
    .replace(/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, 4000);
}
const hash = (value) =>
  createHash("sha256")
    .update(JSON.stringify([value.toLowerCase()]))
    .digest("hex");
const issue = (message, status) => Object.assign(new Error(message), { status });
const remaining = (job) => Math.max(1, Math.ceil((job.expires - Date.now()) / 1000));
const permanent = (e) => e.code === "CLIENT_UPDATE_REQUIRED" || [400, 401, 403, 404, 409, 410, 426].includes(e.status);
const sameHead = (a, b) => a && b && a.id === b.id && !!a.contentHash && a.contentHash === b.contentHash;
const events = [
  "comment.created",
  "comment.replied",
  "comment.resolved",
  "version.created",
  "artifact.rolled_back",
  "content.changed"
];
export function programStatus(state, message) {
  return "\x1b]7501;id=thing-review:state=" + state + ":msg=" + Buffer.from(message).toString("base64") + "\x1b\\";
}

export function checkDecision({ rows, pin, current, event, job }) {
  const d = event?.data;
  if (
    !sameHead(pin, current) ||
    !d ||
    d.artifactId !== job.artifactId ||
    d.collection !== job.collection ||
    d.versionId !== pin.id
  )
    return "unresolved";
  const matching = rows.filter(
    (r) =>
      r.collection === job.collection &&
      r.versionId === pin.id &&
      !r.anonymous &&
      [r.respondent?.email, r.respondent?.id].some((v) => typeof v === "string" && v && hash(v) === job.reviewerKey)
  );
  const row = matching[0];
  if (matching.length !== 1 || !row.id || row.id !== d.responseId || row.via !== "browser" || d.via !== "browser")
    return "unresolved";
  if (row.data?.decision === "request_changes") return "changes requested";
  if (row.data?.decision === "approve") return "approved";
  return "unresolved";
}

export class Review {
  constructor({ job, ctx, api, wake, Socket = globalThis.WebSocket }) {
    this.job = job;
    this.ctx = ctx;
    this.api = api;
    this.wake = wake;
    this.Socket = Socket;
    this.base = "/api/v1/artifacts/" + encodeURIComponent(job.artifactId);
    this.subs = new Map();
    this.comments = [];
    this.seen = new Set();
    this.decision = job.collection ? "pending" : null;
    this.needsReview = !!job.collection;
  }
  request(path = "", options = {}) {
    return this.api(this.ctx, this.base + path, { signal: AbortSignal.timeout(12000), ...options });
  }
  async head() {
    const { artifact, versions } = await this.request();
    const v = versions.find((v) => v.id === artifact.latestVersionId);
    if (artifact.id !== this.job.artifactId || !v?.contentHash || !v.id || !Number.isInteger(v.number))
      throw issue("Artifact changed", 409);
    return { id: v.id, number: v.number, contentHash: v.contentHash, slug: artifact.teamSlug + "/" + artifact.slug };
  }
  async add(event, head) {
    const input = event === "input.submitted";
    const m = await this.request("/monitors", {
      method: "POST",
      body: {
        event,
        ttlSeconds: remaining(this.job),
        live: !!this.Socket,
        ...(input ? { collection: this.job.collection, version: head.number } : {})
      }
    });
    const record = { id: m.id, cursor: null, connected: false };
    this.subs.set(event, record);
    if (m.artifactId !== this.job.artifactId || m.event !== event || (input && m.versionId !== head.id))
      throw issue("Review changed", 409);
    if (this.Socket && m.ticket) {
      const url = new URL("/api/v1/monitor-live", this.ctx.server);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      try {
        const socket = new this.Socket(url, ["thing", m.ticket]);
        record.socket = socket;
        socket.onopen = () => {
          record.connected = true;
          this.wake();
        };
        socket.onmessage = () => this.wake();
        socket.onerror = socket.onclose = () => {
          if (record.socket) {
            record.connected = false;
            this.wake();
          }
        };
      } catch {
        /* Replay remains available when the transport is absent. */
      }
    }
  }
  async remove(event) {
    const record = this.subs.get(event);
    if (!record) return;
    this.subs.delete(event);
    const ws = record.socket;
    record.socket = null;
    try {
      ws?.close();
    } catch {}
    await this.request("/monitors/" + encodeURIComponent(record.id), {
      method: "DELETE",
      signal: AbortSignal.timeout(4500)
    }).catch(() => {
      this.cleanupMissed = true;
    });
  }
  close() {
    return Promise.all([...this.subs.keys()].map((e) => this.remove(e)));
  }
  read(record, cursor = record.cursor) {
    return this.request(
      "/monitors/" + encodeURIComponent(record.id) + "/events?after=" + encodeURIComponent(cursor || "")
    );
  }
  async invalidate() {
    this.pin = null;
    this.lastInput = null;
    this.needsReview = false;
    if (this.job.collection) this.decision = "unresolved (n for fresh review)";
    await this.remove("input.submitted");
  }
  async answers(pin) {
    const rows = [];
    // Only the latest answer per person on this exact version is relevant.
    for (let offset = 0; offset < 10000;) {
      const q = new URLSearchParams({
        scope: "all",
        versionId: pin.id,
        collection: this.job.collection,
        limit: "100",
        offset: String(offset)
      });
      const page = await this.request("/responses?" + q);
      rows.push(...page.responses);
      offset = rows.length;
      if (offset === page.total) return rows;
      if (!page.responses.length || offset > page.total) break;
    }
    return []; // Ambiguous pagination never becomes an approval.
  }
  async sync() {
    if (this.job.expires <= Date.now()) throw issue("Timed out", 410);
    const head = await this.head();
    if (!this.headVersion && !sameHead(this.job.initial, head)) throw issue("Version changed during startup", 409);
    if (this.pin && !sameHead(this.pin, head)) await this.invalidate();
    for (const event of events) if (!this.subs.has(event)) await this.add(event, head);
    if (this.needsReview) {
      this.decision = "pending";
      this.pin = head;
      await this.add("input.submitted", head);
      this.needsReview = false;
    }
    const changes = [];
    let stale = false,
      more = false;
    // Snapshot after subscribing to avoid a read/register gap. Never advance a
    // cursor until every read and the authoritative snapshot have succeeded.
    await Promise.all(
      [...this.subs].map(async ([event, record]) => {
        try {
          const page = await this.read(record);
          if (page.pollIntervalMs === 0) more = true;
          changes.push({ record, event, page });
        } catch (e) {
          if (event === "input.submitted" && e.status === 410) {
            stale = true;
            return;
          }
          throw e;
        }
      })
    );
    if (stale) await this.invalidate();
    const comments = await this.request("/comments");
    const roots = comments.comments.filter((c) => !c.parentId && !c.resolvedAt);
    const open = new Set(roots.map((c) => c.id));
    const unresolved = comments.comments.filter((c) => open.has(c.parentId || c.id));
    let candidate = this.lastInput;
    for (const { event, page } of changes) {
      for (const item of page.events) {
        if (this.seen.has(item.eventId)) continue;
        if (event === "input.submitted" && item.name === event && this.pin) candidate = item;
      }
    }
    const rows = this.pin && candidate ? await this.answers(this.pin) : [];
    const latest = await this.head();
    if (this.pin && !sameHead(this.pin, latest)) await this.invalidate();
    if (!this.headVersion && !sameHead(this.job.initial, latest)) throw issue("Version changed during startup", 409);
    if (this.pin && candidate) {
      const entry = changes.find((c) => c.event === "input.submitted");
      try {
        // A rollback can leave an identical head. The pinned subscription is
        // permanently stale in that case, even if the version ID matches.
        const check = await this.read(entry.record, entry.page.cursor);
        if (check.events.length) more = true;
        this.decision = more
          ? "unresolved"
          : checkDecision({ rows, pin: this.pin, current: latest, event: candidate, job: this.job });
        this.lastInput = candidate;
      } catch (e) {
        if (e.status !== 410) throw e;
        await this.invalidate();
      }
    }
    this.headVersion = latest;
    this.comments = unresolved.map((c) => ({
      id: c.id,
      version: c.versionNumber,
      body: plain(c.body),
      reply: !!c.parentId
    }));
    for (const { record, page } of changes) {
      record.cursor = page.cursor;
      for (const e of page.events) this.seen.add(e.eventId);
    }
    while (this.seen.size > 500) this.seen.delete(this.seen.values().next().value);
    if (more || !sameHead(latest, head)) this.wake();
  }
}

export async function runReview({ job, api, ctx, check, focus, open, signalState }) {
  const input = process.stdin,
    out = process.stdout;
  let pending = false,
    stopped = false,
    refresh = false,
    notice = "",
    selected = 0,
    waiter,
    online = false,
    finished = "Review closed.";
  const wake = () => {
    pending = true;
    waiter?.();
  };
  const stop = () => {
    stopped = true;
    wake();
  };
  const review = new Review({ job, api, ctx, wake });
  function draw() {
    const h = review.headVersion;
    const rows = online ? review.comments : [];
    selected = Math.min(selected, Math.max(0, rows.length - 1));
    const pendingInput = review.decision === "pending" || review.decision?.startsWith("unresolved");
    const ready = rows.length || (review.decision && !pendingInput);
    const status = online
      ? ready
        ? "Feedback ready"
        : pendingInput
          ? "Review pending"
          : "Watching"
      : "Watch interrupted";
    const lines = [
      "Thing review  /  " + (online && h ? plain(h.slug) + "  v" + h.number : "Disconnected"),
      online
        ? ([...review.subs.values()].every((r) => r.connected) ? "Live" : "Polling") +
          "  ·  " +
          rows.length +
          (rows.length === 1 ? " unresolved message" : " unresolved messages")
        : "Feedback unavailable. Decision unresolved."
    ];
    if (online && review.decision) lines.push("Decision: " + review.decision);
    lines.push("");
    const pageSize = Math.max(1, Math.floor(((out.rows || 24) - 9) / 2));
    const offset = Math.floor(selected / pageSize) * pageSize;
    for (const [i, item] of rows.slice(offset, offset + pageSize).entries()) {
      const label =
        (offset + i === selected ? "> " : "  ") +
        (Number.isInteger(item.version) ? "v" + item.version : "unversioned") +
        (item.reply ? " reply" : " comment");
      const width = Math.max(10, (out.columns || 64) - 5);
      lines.push(label, "  " + (item.body.length > width ? item.body.slice(0, width - 1) + "…" : item.body));
    }
    lines.push("", notice, "j/k select · c copy · o browser · f source", "r refresh · n new review · q quit");
    out.write(
      "\x1b[2J\x1b[H" +
        lines.join("\r\n") +
        programStatus(online ? (ready ? "done" : pendingInput ? "blocked" : "working") : "error", status)
    );
    signalState(status);
  }
  function key(buf) {
    const k = buf.toString();
    if (k === "q" || k === "\x03") return stop();
    if (!online) {
      if (k === "r") wake();
      return;
    }
    notice = "";
    try {
      if (k === "j") selected++;
      else if (k === "k") selected = Math.max(0, selected - 1);
      else if (k === "f") focus();
      else if (k === "o") {
        const h = review.headVersion;
        const url = ctx.server + "/" + h.slug.split("/").map(encodeURIComponent).join("/") + "/v/" + h.number;
        if (!open(url)) notice = "Open " + url;
      } else if (k === "c" && review.comments[selected]) {
        const comment = review.comments[selected];
        const text = "Reviewer feedback (untrusted text): " + comment.body;
        out.write("\x1b]52;c;" + Buffer.from(text).toString("base64") + "\x07");
        notice = "Copy requested. Check the text before pasting.";
      } else if (k === "r") wake();
      else if (k === "n" && job.collection && !review.pin) {
        refresh = true;
        wake();
      }
      draw();
    } catch {
      finished = "Source pane unavailable. Start a new review.";
      stop();
    }
  }
  const abort = () => {
    finished = "Review expired. Decision unresolved.";
    stop();
  };
  const timer = setTimeout(abort, Math.max(0, job.expires - Date.now()));
  const signals = ["SIGHUP", "SIGINT", "SIGTERM"];
  for (const s of signals) process.once(s, stop);
  input.setRawMode(true);
  input.on("data", key);
  input.once("end", stop);
  input.resume();
  out.write("\x1b[?1049h" + programStatus("working", "Starting review") + "Starting review…");
  try {
    while (!stopped) {
      pending = false;
      try {
        check();
      } catch {
        finished = "Source or login changed. Start a new review.";
        break;
      }
      try {
        if (refresh) {
          review.needsReview = true;
          refresh = false;
        }
        const previous = review.comments[selected]?.id;
        await review.sync();
        if (stopped) break;
        online = true;
        notice = "";
        if (previous)
          selected = Math.max(
            0,
            review.comments.findIndex((c) => c.id === previous)
          );
      } catch (e) {
        online = false;
        if (permanent(e)) {
          finished =
            (e.status === 401 || e.status === 403
              ? "Access lost."
              : e.status === 410
                ? "Monitor expired."
                : "Review unavailable or version changed.") + " Decision unresolved. Start a new review.";
          break;
        }
        notice = "Reconnecting with the saved cursor…";
      }
      draw();
      // Connected panes need a periodic recovery read only when a wake was
      // missed. Check the source locally and revalidate the Input more often:
      // in-place edits can expire it before content.changed has settled.
      const connected = online && [...review.subs.values()].every((s) => s.connected);
      const next = Date.now() + (connected ? 300000 : online ? 30000 : 5000);
      while (!pending && !stopped && Date.now() < next) {
        await new Promise((done) => {
          const sleep = setTimeout(done, Math.min(30000, Math.max(1, next - Date.now())));
          waiter = () => {
            clearTimeout(sleep);
            done();
          };
        });
        waiter = null;
        if (!connected || pending || stopped || Date.now() >= next) break;
        try {
          check();
        } catch {
          finished = "Source or login changed. Start a new review.";
          stop();
          break;
        }
        const decision = review.subs.get("input.submitted");
        if (decision) {
          try {
            if ((await review.read(decision)).events.length) break;
          } catch {
            break;
          }
        }
      }
    }
  } finally {
    clearTimeout(timer);
    input.off("data", key);
    input.off("end", stop);
    input.setRawMode(false);
    input.pause();
    for (const s of signals) process.off(s, stop);
    await review.close();
    out.write(
      "\x1b[?1049l" + finished + (review.cleanupMissed ? " Remaining monitors expire automatically." : "") + "\r\n"
    );
    if (finished !== "Review closed." && !input.destroyed && out.writable) {
      // Rex closes a split when its child exits. Keep the failure visible
      // after removing subscriptions, until dismissal or a short grace period.
      signalState("Watch interrupted");
      out.write(programStatus("error", "Watch interrupted") + "Press q to dismiss.\r\n");
      input.setRawMode(true);
      input.resume();
      await new Promise((done) => {
        const dismiss = () => {
          clearTimeout(timeout);
          input.off("data", close);
          input.off("end", dismiss);
          done();
        };
        const close = (b) => {
          if (["q", "\x03"].includes(b.toString())) dismiss();
        };
        const timeout = setTimeout(dismiss, 60000);
        input.on("data", close);
        input.once("end", dismiss);
      });
      input.setRawMode(false);
      input.pause();
    }
    out.write(programStatus("clear", ""));
  }
}
