# Sign in and choose where pushes land

Manage saved accounts, and pick the workspace and project a command uses.

```sh
thing login
thing whoami --json
thing accounts
```

`thing login` prints a browser approval link and waits. Pass the exact link to
the person and keep the process running. Never ask for a password or token in chat.

- Account order: `THING_TOKEN`, `--account`, the account bound to this repository
  (`thing switch work --local`), then the global choice (`thing switch work`).
- Workspace order: `--team`, `.thing.json` in the working directory,
  `thing use acme`, your server default (`thing default acme`), then your personal space.

In CI, set `THING_TOKEN` to a service account token from the workspace or project
page, not to a person's token.
