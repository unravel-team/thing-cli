# Publish and update a page

Push a file, get a durable link, and add versions at the same address.

```sh
thing push report.html --name q4-report --team acme --visibility private --json
```

- Supported files: one self-contained HTML page, Markdown, PDF, PNG, JPG, GIF or WebP.
- Mermaid (`.mmd`), Excalidraw and `.canvas` files become a canvas people edit together. See `thing docs canvas`.
- The first push opens browser sign-in if needed, waits, and then continues.
- Pushing the same `--name` again adds a version. The plain link always shows the latest.
- `/v/N` on the link is a permanent version. `/diff/N/M` shows what changed.
- Artifacts expire 30 days after their newest push unless the workspace keeps them longer.

## Choose who can see it

| `--visibility` | Who can open it |
| --- | --- |
| `private` | You and people you add |
| `team` | Everyone in the workspace. The default there |
| `public` | Anyone with the link |

A personal space only holds public artifacts. To restrict a page, push it to a
workspace with `--team`. Never make a workspace artifact public without the
person's permission. `--password` also lets in anyone who knows the password.
Put work for a client in a restricted project. See `thing docs projects`.

## Update a page someone shared

```sh
thing get acme/q4-report --output q4-report.html
thing comments acme/q4-report
thing push q4-report.html --name q4-report --team acme
```

Read the current source first, so the new version keeps other people's changes.
To undo a push, run `thing rollback acme/q4-report 2`.

## Before you say it is published

Wait for the push to return a URL, then report that URL and the visibility.
Act on `notes` in the result: each names a mistake that breaks part of the page.

If Claude Code auto mode refuses the push, do not reword or retry it. Ask the
person to run `! npx -y @unravel-tech/thing@latest setup claude` once.
