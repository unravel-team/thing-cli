import { readFileSync, readdirSync } from "node:fs";

// The one description of every command. `thing --help`, `thing help <command>`,
// the README table and unknown-flag warnings are all built from it, and
// test/help.mjs fails when it drifts from the dispatcher or the examples.
//
// usage:    one line per form, without the leading "thing"
// about:    what it does, in Markdown (also the README table row)
// flags:    accepted flags. GLOBAL_FLAGS are accepted everywhere
// examples: at least one runnable line
// topic:    the bundled guide in docs/
export const DOCS_URL = "https://usething.ai/docs";

const TIMEOUT = "How long to listen: 30s, 15m, 2h or 7d. Default 24h, at most 7d";
const COLLECTION = "Input collection declared by the page. Selects input.submitted";
const EVENT = "Event to listen for. Default content.changed, or input.submitted with --collection";
const MODE = "settled (default), periodic (every five minutes) or checkpoint (explicit versions only)";
const PINNED = "Inputs only. Fail unless this is still the current version";
const EVENTS = `Events: content.changed (default), version.created, artifact.rolled_back,
        comment.created, comment.replied, comment.resolved, input.submitted`;
const UNTRUSTED = "An event is a notification, not an approval. Read the answer with thing responses before acting.";

export const GLOBAL_FLAGS = {
  "--account": "Use a saved account for this command only",
  "--team": "Workspace address (workspaces are called teams in the API)",
  "--project": "Project slug inside the workspace",
  "--server": "Base URL of a self-hosted thing server",
  "--json": "Machine-readable output, including errors",
  "--help": "Show help for the command"
};
// Accepted for compatibility, left out of help: a token on the command line
// ends up in shell history. THING_TOKEN is the documented way.
const HIDDEN_FLAGS = ["--token"];

export const COMMANDS = [
  {
    name: "version", usage: ["version"], topic: "automation",
    about: "Show the installed CLI version. `thing --version` does the same",
    examples: ["thing version", "thing version --json"]
  },
  {
    name: "update", usage: ["update [--force] [--manager npm|bun]"], topic: "automation",
    about: "Install the latest release globally; `--force` runs even when the server reports this version as current",
    flags: { "--force": "Reinstall even when already current", "--manager": "npm or bun. Detected when omitted" },
    examples: ["thing update", "thing update --manager bun"]
  },
  {
    name: "help", usage: ["help [command]"], topic: "automation",
    about: "Show every command, or one command's flags, examples and exit codes. Works offline and signed out, as does `thing <command> --help`",
    examples: ["thing help", "thing help wait", "thing help wait --json"]
  },
  {
    name: "docs", usage: ["docs [topic]"], topic: "automation",
    about: "List the bundled guides, or print one as Markdown. The text matches the installed version and needs no network",
    examples: ["thing docs", "thing docs monitors"]
  },
  {
    name: "login", usage: ["login [--account name] [--server url] [--no-browser]"], topic: "accounts",
    about: "Add or refresh a named account with device-code login; defaults the name to the authenticated email",
    flags: { "--no-browser": "Print the approval link instead of opening it" },
    examples: ["thing login", "thing login --account work --no-browser"]
  },
  {
    name: "accounts", usage: ["accounts"], topic: "accounts",
    about: "List saved accounts and show which one this directory resolves to",
    examples: ["thing accounts"]
  },
  {
    name: "switch", usage: ["switch <account> [--local]", "switch --clear-local"], topic: "accounts",
    about: "Change the global default account, or bind an account to the current Git repository/working directory. `--clear-local` removes the binding inherited by the current directory",
    flags: { "--local": "Bind the account to this repository or directory", "--clear-local": "Remove that binding" },
    examples: ["thing switch work", "thing switch work --local"]
  },
  {
    name: "logout", usage: ["logout [--account name] [--all]"], topic: "accounts",
    about: "Remove saved credentials",
    flags: { "--all": "Remove every saved account" },
    examples: ["thing logout", "thing logout --all"]
  },
  {
    name: "whoami", usage: ["whoami"], topic: "accounts",
    about: "Show the resolved identity and where pushes land",
    examples: ["thing whoami --json"]
  },
  {
    name: "setup", usage: ["setup claude [--remove] [--dry-run]"], topic: "automation",
    about: "Let Claude Code auto mode publish to thing without refusals: adds usething.ai and `thing push` to the `autoMode` trust entries in `~/.claude/settings.json`, keeping Claude Code's defaults. Run it yourself (in Claude Code type `! npx -y @unravel-tech/thing@latest setup claude`); `--remove` undoes it",
    flags: { "--remove": "Undo the setup", "--dry-run": "Show the change without writing it" },
    examples: ["thing setup claude --dry-run", "thing setup claude"]
  },
  {
    name: "use", usage: ["use <team> [project]"], topic: "accounts",
    about: "Set a local active team/project override for this machine",
    examples: ["thing use acme", "thing use acme q4-launch"]
  },
  {
    name: "default", usage: ["default [team] [--clear]"], topic: "accounts",
    about: "Show or set your server-side default push target (used when no `--team` is given, from any machine)",
    flags: { "--clear": "Go back to the server's choice" },
    examples: ["thing default", "thing default acme"]
  },
  {
    name: "push",
    usage: ["push <file.html|.md|.canvas|.excalidraw|.mmd|.pdf|.png|.jpg|.gif|.webp> [--name x] [--team t] [--project p] [--home] [--visibility private|team|public] [--password p] [--no-login] [--no-browser]"],
    topic: "publishing",
    about: "Authenticate if needed, then push a new immutable version and print the served URL. `--visibility` is `private` (only you and people you add), `team` (everyone in the org, the default) or `public` (anyone with the link). `--password` lets anyone who knows it open the artifact beside team and people access",
    flags: {
      "--name": "Artifact name. Pushing the same name again adds a version at the same link. Defaults to the filename",
      "--home": "Make this the project's page. Needs --project",
      "--visibility": "private, team or public. Personal spaces are public only",
      "--password": "Let anyone who knows it open the artifact",
      "--no-login": "Fail instead of starting browser sign-in. Use in CI",
      "--no-browser": "Print the approval link instead of opening it"
    },
    notes: ["Act on any notes the push prints: each names a mistake in the page."],
    examples: ["thing push report.html", "thing push plan.md --name q4-plan --team acme --visibility private --json"]
  },
  {
    name: "list",
    usage: ["list [--team t] [--label l] [--search text] [--sort updated|created] [--order desc|asc] [--limit n] [--offset n]"],
    topic: "reading",
    about: "List artifacts you can see; filter with `--label` or `--search`, sort with `--sort created` or `updated` and `--order asc` or `desc`, page with `--limit` and `--offset`",
    flags: {
      "--label": "Only artifacts with this label", "--search": "Match the title or name", "--sort": "updated or created",
      "--order": "desc or asc", "--limit": "Page size", "--offset": "Skip this many"
    },
    examples: ["thing list --search checkout", "thing list --team acme --limit 20 --json"]
  },
  {
    name: "get", usage: ["get <name|team/slug|link> [--version n] [--output file]"], topic: "reading",
    about: "Read the pushed source of a version. HTML and Markdown print to stdout; PDFs and images save under their download name (never overwriting) or to `--output`",
    flags: { "--version": "An older version. Default is the latest", "--output": "Write to this file" },
    examples: ["thing get acme/report --output report.html", "thing get https://usething.ai/acme/report/v/2"]
  },
  {
    name: "projects", usage: ["projects [--team t]"], topic: "projects",
    about: "List the projects you can reach",
    examples: ["thing projects --team acme"]
  },
  {
    name: "project",
    usage: [
      "project create <name> --team t [--restricted] [--brief text]",
      "project show|delete <project>",
      "project add <project> <email> [--role viewer|commenter|editor|owner]",
      "project remove <project> <email>",
      "project set <project> [--name n] [--brief b] [--access open|restricted] [--slug s] [--home <artifact>|none] [--archive|--restore]"
    ],
    topic: "projects",
    about: "Create and manage a project, its people and its page",
    flags: {
      "--restricted": "create: only added people and workspace admins can see it", "--brief": "What the project is for",
      "--role": "add: viewer (default), commenter, editor or owner", "--name": "set: new name", "--access": "set: open or restricted",
      "--slug": "set: new address", "--home": "set: artifact to show as the project's page, or none",
      "--archive": "set: archive the project", "--restore": "set: restore it"
    },
    examples: ['thing project create "Q4 launch" --team acme --restricted', "thing project add acme/q4-launch dana@client.example --role commenter"]
  },
  {
    name: "export", usage: ["export --all [--output file]", "export --team <slug> [--output file]"], topic: "reading",
    about: "Download everything your account holds (account, every artifact version, your comments and Inputs answers), or a whole team as its admin, in one zip. Artifacts expire 30 days after their newest push, so keep a copy. Never overwrites a file",
    flags: { "--all": "Everything your account holds", "--output": "Zip file to write" },
    examples: ["thing export --all --output thing-backup.zip"]
  },
  {
    name: "comments", usage: ["comments <name>"], topic: "reading",
    about: "Pull comments and replies from a viewable artifact",
    examples: ["thing comments acme/report --json"]
  },
  {
    name: "versions", usage: ["versions <name>"], topic: "reading",
    about: "Version history for an artifact; works for viewers and public links",
    examples: ["thing versions acme/report"]
  },
  {
    name: "rex",
    usage: ["rex review <name> [--collection approval --reviewer id] [--version n] [--timeout 2h] [--dry-run]"],
    topic: "monitors",
    about: "Open an opt-in review beside the current Rex terminal",
    flags: {
      "--collection": COLLECTION, "--reviewer": "Expected reviewer's thing user ID or email. Or set THING_REVIEWER",
      "--version": PINNED, "--timeout": "How long the review stays open, at most 7d", "--dry-run": "Check the setup without opening a pane"
    },
    notes: ["Full guide: https://usething.ai/rex.txt"],
    examples: ["thing rex review acme/plan --dry-run", "thing rex review acme/plan --collection approval --version 1 --timeout 2h"]
  },
  {
    name: "watch",
    usage: ["watch <name> [--on event] [--collection c] [--mode settled|periodic|checkpoint] [--timeout 24h] [--jsonl]"],
    topic: "monitors",
    about: "Stream future changes, one JSON object per line, until stopped. Needs editor access",
    flags: { "--on": EVENT, "--collection": COLLECTION, "--mode": MODE, "--version": PINNED, "--timeout": TIMEOUT, "--jsonl": "Accepted for clarity. Output is always one JSON object per line" },
    notes: [EVENTS, "To stop after one event, use thing wait. To survive a restart, use thing monitor."],
    exits: { 4: "Timed out", 0: "Stopped with Ctrl+C" },
    examples: ["thing watch acme/plan --jsonl", "thing watch acme/plan --on comment.created --timeout 1h"]
  },
  {
    name: "wait",
    usage: ["wait <name> [--on event] [--collection c] [--mode settled|periodic|checkpoint] [--version n] [--timeout 24h] [--json]"],
    topic: "monitors",
    about: "Wait for one event, print it and exit. Use it to pause until someone answers. Needs editor access",
    flags: { "--on": EVENT, "--collection": COLLECTION, "--mode": MODE, "--version": PINNED, "--timeout": TIMEOUT },
    notes: [EVENTS, UNTRUSTED, "Start the wait before sharing the link: earlier activity is not replayed."],
    exits: { 0: "An event arrived", 4: "Timed out", 130: "Interrupted" },
    examples: ["thing wait acme/plan --collection approval --version 1 --timeout 2h --json", "thing wait acme/plan --on comment.created --timeout 15m"]
  },
  {
    name: "monitor",
    usage: [
      "monitor create <name> [--on event] [--collection c] [--mode settled|periodic|checkpoint] [--version n] [--webhook https://...] [--timeout 24h]",
      "monitor list <name>",
      "monitor events <name> <id> [--after cursor]",
      "monitor cancel <name> <id>"
    ],
    topic: "monitors",
    about: "Manage a saved subscription and resume after a cursor. Most scripts only need `watch` or `wait`",
    flags: {
      "--on": EVENT, "--collection": COLLECTION, "--mode": MODE, "--version": PINNED, "--timeout": TIMEOUT,
      "--webhook": "create: HTTPS endpoint on a host the server operator allows", "--after": "events: cursor from the last page you processed"
    },
    notes: [EVENTS, UNTRUSTED],
    examples: ["thing monitor create acme/plan --on comment.created --timeout 7d --json", "thing monitor events acme/plan mon_REPLACE_ME --after LAST_CURSOR --json"]
  },
  {
    name: "responses", usage: ["responses <name> [--mine] [--collection c] [--history] [--csv]"], topic: "inputs",
    about: "Read a page's Inputs answers (every respondent for publishers and editors). Each row says whether it came from the browser or an agent",
    flags: { "--mine": "Only your own answers", "--collection": "Only this collection", "--history": "Include replaced answers", "--csv": "CSV instead of text" },
    examples: ["thing responses acme/plan --collection approval --json", "thing responses acme/survey --csv"]
  },
  {
    name: "respond", usage: ["respond <name> <collection> (--data '{json}' | --field key=value ...) [--version n]"], topic: "inputs",
    about: "Answer a page's Inputs as the signed-in user. `--field` repeats and types `true`, `false`, `null` and numbers. Recorded as `via: agent`",
    flags: { "--data": "Answers as one JSON object", "--field": "One key=value answer. Repeatable", "--version": "Version to answer. Default is the latest" },
    notes: ["Only answer when the person you work for asked you to."],
    examples: ["thing respond acme/survey feedback --field choice=B --field confidence=4"]
  },
  {
    name: "canvas", usage: ["canvas <name|team/slug|link> [--frame id] [--by name]", "canvas <name> --changes <file.json|-> [--frame id] [--by name]"], topic: "canvas",
    about: "Read a canvas: its frames, or one frame with its comments and how to change it. `--changes` sends a batch of changes. They go straight on the board, unless its people asked for suggestions",
    flags: { "--frame": "Work in this frame only", "--changes": "JSON file with the changes, or - for standard input", "--by": "Name shown to people on the canvas" },
    notes: ["Read the frame first: the reply has the ids, rev and operations to use.", "Say who you are with --by: people see whose agent made a change, and can undo it.", "If the status is `proposed`, a person still has to accept it. Read the canvas again to see whether they did."],
    examples: ["thing canvas acme/checkout", "thing canvas acme/checkout --frame f1", "thing canvas acme/checkout --changes batch.json --by Claude --json"]
  },
  {
    name: "rollback", usage: ["rollback <name> <version>"], topic: "publishing",
    about: "Point latest back to an earlier version",
    examples: ["thing rollback acme/report 2"]
  },
  {
    name: "open", usage: ["open <name>"], topic: "reading",
    about: "Open the artifact in a browser",
    examples: ["thing open acme/report"]
  },
  {
    name: "mcp", usage: ["mcp [--version]"], topic: "mcp",
    about: "Run a Model Context Protocol server over stdio. See [MCP](#mcp) for its tools",
    flags: { "--version": "Print the version and exit" },
    examples: ["thing mcp"]
  }
];

const EXITS = { 0: "Success", 1: "Error", 2: "The server rejected your token", 3: "This CLI is too old for the server. Run thing update" };

export const findCommand = (name) => COMMANDS.find((c) => c.name === name);

export function usage() {
  return `Usage: thing <command> [options]

Commands:
${COMMANDS.flatMap((c) => c.usage.map((line) => `  ${line}`)).join("\n")}

  <name> may also be team/slug or a link, including /v/N and ?k= links.
  --team takes a workspace's address (workspaces are called teams in the API).

Global options:
  --version, -V
  --account name
  --json
  --help, -h

Learn more:
  thing help <command>   # flags, examples and exit codes
  thing docs [topic]     # bundled guides: ${topics().map((t) => t.topic).join(", ")}
  ${DOCS_URL}
`;
}

export function commandHelp(c) {
  const flags = { ...c.flags, ...Object.fromEntries(Object.entries(GLOBAL_FLAGS).filter(([name]) => !c.flags?.[name])) };
  const width = Math.max(...Object.keys(flags).map((name) => name.length));
  const list = (entries, pad) => entries.map(([name, text]) => `  ${String(name).padEnd(pad)}  ${text}`).join("\n");
  const exits = { ...EXITS, ...c.exits };
  const sections = [
    `Usage:\n${c.usage.map((line) => `  thing ${line}`).join("\n")}`,
    `${c.about.replace(/\[([^\]]+)\]\(#[^)]*\)/g, "thing docs mcp")}.`,
    `Flags:\n${list(Object.entries(flags), width)}`,
    ...(c.notes?.length ? [c.notes.join("\n")] : []),
    `Examples:\n${c.examples.map((line) => `  ${line}`).join("\n")}`,
    `Exit codes:\n${list(Object.entries(exits), 3)}`,
    `Guide: thing docs ${c.topic}`
  ];
  return {
    text: `${sections.join("\n\n")}\n`,
    json: { command: c.name, usage: c.usage.map((line) => `thing ${line}`), about: c.about, flags, notes: c.notes || [], examples: c.examples, exitCodes: exits, docs: `thing docs ${c.topic}` }
  };
}

// Bundled guides: docs/<topic>.md, titled by its first line and summarised by
// the paragraph under it.
const DOCS = new URL("../docs/", import.meta.url);

export function topics() {
  return readdirSync(DOCS).filter((file) => file.endsWith(".md")).sort().map((file) => {
    const markdown = readFileSync(new URL(file, DOCS), "utf8");
    const [title, summary = ""] = markdown.split("\n\n");
    return { topic: file.slice(0, -3), title: title.replace(/^# /, ""), summary: summary.replace(/\s*\n\s*/g, " "), markdown };
  });
}

// Matched against the list, never joined into a path.
export function findTopic(name) {
  const all = topics();
  return all.find((t) => t.topic === name) || all.find((t) => t.topic === findCommand(name)?.topic) || null;
}

export function topicList() {
  const all = topics();
  const width = Math.max(...all.map((t) => t.topic.length));
  return `Topics:\n${all.map((t) => `  ${t.topic.padEnd(width)}  ${t.summary}`).join("\n")}`;
}

function distance(a, b) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
    }
  }
  return rows[a.length][b.length];
}

export function closest(word, candidates) {
  const [best] = candidates.map((c) => [distance(word, c), c]).sort((a, b) => a[0] - b[0]);
  return best && best[0] <= Math.max(1, Math.floor(word.length / 3)) ? best[1] : null;
}

const flagsOf = (c) => [...new Set([...Object.keys(c.flags || {}), ...Object.keys(GLOBAL_FLAGS), ...HIDDEN_FLAGS])];

// Unknown flags warn instead of failing: scripts written for older versions
// may pass some that were always ignored.
export function flagWarnings(name, flags) {
  const c = findCommand(name);
  if (!c) return [];
  const known = flagsOf(c);
  return Object.keys(flags).map((key) => `--${key}`).filter((flag) => !known.includes(flag)).map((flag) => {
    const near = closest(flag, known.filter((k) => !HIDDEN_FLAGS.includes(k)));
    return `warning: thing ${name} ignored unknown flag ${flag}.${near ? ` Did you mean ${near}?` : ` See thing help ${name}.`}`;
  });
}

export function commandTable() {
  const cell = (text) => text.replaceAll("|", "\\|");
  return ["| Command | What it does |", "| --- | --- |", ...COMMANDS.map((c) => `| ${c.usage.map((line) => `\`thing ${cell(line)}\``).join("<br>")} | ${cell(c.about)} |`)].join("\n");
}

// Finds `thing ...` in fenced and inline code and reports commands or flags
// that do not exist.
export function checkExamples(markdown) {
  const code = [];
  const prose = markdown.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, block) => { code.push(...block.split("\n")); return ""; });
  code.push(...[...prose.matchAll(/`([^`]+)`/g)].map((m) => m[1]));
  const problems = [];
  for (const line of code) {
    const match = /^\s*(?:[!$] )?(?:npx -y @unravel-tech\/thing(?:@\S+)?|thing) ([^#]+)/.exec(line.replaceAll("\\|", "|"));
    if (!match) continue;
    const [name] = match[1].trim().split(/\s+/);
    if (name.startsWith("-") || name.startsWith("<")) continue;
    const c = findCommand(name);
    if (!c) problems.push(`unknown command in "${line.trim()}"`);
    else for (const [flag] of match[1].matchAll(/(?<![\w-])--[a-z][a-z-]*/g)) if (!flagsOf(c).includes(flag)) problems.push(`unknown flag ${flag} in "${line.trim()}"`);
  }
  return problems;
}
