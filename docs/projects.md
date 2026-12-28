# Group work and invite guests

A project holds a workspace's related artifacts and can be limited to chosen people.

```sh
thing project create "Q4 launch" --team acme --restricted --brief "Ship by week 3"
thing push plan.html --team acme --project q4-launch
thing project add acme/q4-launch dana@client.example --role commenter
thing projects --team acme
```

- An open project is visible to the whole workspace. A restricted one is only
  visible to people added to it and workspace admins.
- People from outside the workspace join as guests and see only that project.
  Confirm with the person you work for before adding anyone.
- Roles are viewer, commenter, editor and owner.

Give a project its own page by pushing HTML with `--home`:

```sh
thing push index.html --team acme --project q4-launch --home
```

Inside that page, `await window.thing.project.get()` lists the artifacts each
reader can open.
