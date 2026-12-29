# Use thing over MCP

Publish, read and wait from any client that runs local MCP servers.

```json
{
  "mcpServers": {
    "thing": {
      "command": "npx",
      "args": ["-y", "@unravel-tech/thing@latest", "mcp"]
    }
  }
}
```

It uses the account saved by `thing login`, or `THING_TOKEN` from the server's `env`.
Per-client setup guides: https://usething.ai/artifacts

| Task | Tools |
| --- | --- |
| Check the account | `whoami` |
| Publish or add a version | `push_artifact` |
| Find and read pages | `list_artifacts`, `get_artifact`, `list_artifact_versions` |
| Work on a canvas with people | `read_canvas`, `change_canvas` |
| Read feedback | `list_artifact_comments`, `list_artifact_responses` |
| Wait for changes or answers | `create_artifact_monitor`, then `read_artifact_monitor` |
| Answer a page for the user, when asked | `submit_artifact_response` |
| Read these guides | `read_docs`, or the `thing://docs/<topic>` resources |

`server_info` reports the installed version and any update. A client that keeps
an old version running needs a restart after an update.
