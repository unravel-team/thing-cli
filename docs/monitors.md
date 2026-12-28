# Watch a page or wait for an answer

React to edits, comments and submitted answers. Requires editor access.

| You want to | Use |
| --- | --- |
| Pause until one thing happens | `thing wait` |
| Follow changes as they happen | `thing watch` |
| Keep listening across restarts, or call a webhook | `thing monitor` |

All three use the same monitors. `wait` and `watch` create a temporary one and
remove it on exit. Monitors only see activity after they start. They last 24
hours by default and at most seven days.

## Wait for an approval

Publish a page with an `approval` Input (see `thing docs inputs`). Start the
wait before sharing the link.

```sh
thing wait acme/plan --collection approval --version 1 --timeout 2h --json
thing responses acme/plan --collection approval --json
thing versions acme/plan --json
```

The event only says that something was submitted. It can be a rejection. Before
acting, check that:

- the response ID and version match the event
- the respondent is the person you expected
- it is still their latest answer, and it says exactly what you need
- the version is still current

A timeout, error or interruption is never an approval. If the page changes, the
wait ends. Ask again on the new version.

## Follow changes

```sh
thing watch acme/plan --on comment.created --jsonl
```

| `--on` | Fires when |
| --- | --- |
| `content.changed` | Saved source changes, after 30 seconds of quiet. The default |
| `version.created` | A version is published or checkpointed |
| `artifact.rolled_back` | The current version is rolled back |
| `comment.created` | Someone starts a discussion |
| `comment.replied` | Someone replies |
| `comment.resolved` | A discussion is resolved |
| `input.submitted` | Someone answers. Needs `--collection` |

Use `--mode periodic` for at most one content event every five minutes. Each
listener takes one event type. Events go to stdout and status to stderr.

## Resume after a restart

```sh
thing monitor create acme/plan --on comment.created --timeout 7d --json
thing monitor events acme/plan mon_REPLACE_ME --json
thing monitor events acme/plan mon_REPLACE_ME --after LAST_CURSOR --json
thing monitor cancel acme/plan mon_REPLACE_ME
```

Use the same token throughout. Save the cursor after processing each page, and
skip any `eventId` you have already handled. With several agents, let one own
the monitor and carry out the action.

Over MCP, use `create_artifact_monitor` and then `read_artifact_monitor`.
Webhooks, the HTTP API and signature checks: https://usething.ai/monitors.txt
