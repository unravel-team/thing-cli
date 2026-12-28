# Script the CLI and handle errors

Run thing from agents, scripts and CI with predictable output.

```sh
THING_TOKEN=... npx -y @unravel-tech/thing@latest push report.html --no-login --json
```

- `--json` puts the result or error on stdout. Status and warnings go to stderr.
- `--no-login` makes a push fail instead of waiting for browser sign-in.
- `thing help wait --json` describes a command's flags, examples and exit codes.

A failed command prints:

```json
{
  "error": "Not logged in.",
  "code": "NOT_LOGGED_IN",
  "hint": "Run `thing login`, or set THING_TOKEN.",
  "docs": "thing docs publishing"
}
```

Branch on `code`, not on `error`, whose wording can change.

| Exit | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Error. Read `code` |
| 2 | The server rejected the token |
| 3 | This CLI is too old for the server. Run `thing update` |
| 4 | `thing wait` or `thing watch` timed out |
| 130 | `thing wait` was interrupted |

| Code | What to do |
| --- | --- |
| `USAGE`, `UNKNOWN_COMMAND` | Run the command named in `hint` |
| `NOT_LOGGED_IN`, `UNAUTHORIZED` | Sign in, or replace `THING_TOKEN` |
| `FORBIDDEN` | Check the account with `thing whoami`, then ask the owner for access |
| `NOT_FOUND` | Check the name, or whether another account can see it |
| `CONFLICT` | Read the current state and start again |
| `EXPIRED` | The monitor ended. Check the current version and create another |
| `RATE_LIMITED`, `SERVER_ERROR`, `NETWORK` | Wait and retry |
| `TIMEOUT` | Nothing arrived. Never treat this as approval |
| `INTERRUPTED` | The wait was stopped. Never treat this as approval |
| `CLIENT_UPDATE_REQUIRED` | Run `thing update` |
| `ERROR` | Read `error` |

If a guide mentions a command this version does not have, run `thing update`.
