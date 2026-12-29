# pp

ProjectProject from your terminal. `pp` runs the same tools agents use over MCP, with its own sign-in, so it keeps working when an agent host's MCP connection doesn't.

## Install

Open Terminal and paste the line for your ProjectProject server, replacing `pp.example.com` with its address:

```sh
curl -fsSL https://pp.example.com/api/cli/install.sh | sh
```

This installs the `pp` that matches your server and then signs you in: your browser opens, you approve, and you're done. Nothing else needs to be installed first. `pp` goes into `~/.local/bin`, and the installer adds that folder to your terminal's PATH, so open a new Terminal window afterwards.

To install the latest release without signing in to a server yet:

```sh
curl -fsSL https://github.com/ProjectProjectOrg/project-project/releases/latest/download/install.sh | sh
```

`pp` runs on Apple silicon Macs and Linux (arm64 and x64).

### Upgrade

```sh
pp upgrade              # the version that matches your server
pp upgrade --latest     # the latest stable release
pp upgrade --nightly    # the latest nightly
```

Once a day `pp` asks your server which release it runs. When yours is different, commands still work and end with a line suggesting `pp upgrade`. If a command's input has changed between your `pp` and the server, that command stops and tells you to run `pp upgrade`; other commands keep working. Set `PP_NO_UPDATE_CHECK=1` to turn the daily check off.

### Uninstall

```sh
pp uninstall
```

This signs you out of every server, deletes `~/.config/pp`, takes the installer's line out of your shell profile and removes the `pp` binary. It asks first; agents and scripts pass `--yes`.

### From the repository

```sh
bun run --cwd apps/cli pp -- <command>   # run from source
bun run --cwd apps/cli build             # writes apps/cli/dist/pp
```

## Sign in

```sh
pp login pp.example.com
```

`pp` reads the server's discovery documents, opens your browser to sign in, and saves the server. Once you approve, the browser shows a ProjectProject page saying you're signed in, or why not, and you can go back to your terminal. If the browser doesn't open, `pp` prints the link to visit. On a machine without a browser, such as a server you reach over SSH, sign in with a code instead:

```sh
pp login pp.example.com --device
```

`pp` prints a link and a code. Open the link on any device, sign in to ProjectProject, type the code and approve; `pp` finishes on its own. The link never carries the code, so approving always takes the code from your own terminal.

You can sign in to more than one server. The one you signed in to last becomes your default; switch with `pp servers use <address>`, or pick one per command with `--server` or `PP_SERVER`.

```sh
pp servers list
pp logout            # revokes the sign-in and forgets the server
```

Saved servers and their tokens live in `~/.config/pp/servers.json` (or `$XDG_CONFIG_HOME/pp`), readable only by you.

## Your org and project

Most commands work inside an org and a project. You don't have to name them every time: when you sign in, `pp` remembers which ones to use. If you belong to one org with one project, it picks those. If you have several, it asks you to choose, but only when you're at a terminal yourself; agents are never asked.

```sh
pp status                 # the server, account, org and project in use, and why
pp use acme/website       # use acme's website project from now on
pp use                    # choose from a list
pp use --clear            # forget the choice
```

For each command, `pp` takes the first of these that gives an answer:

1. `--org` and `--project`
2. The `PP_ORG` and `PP_PROJECT` environment variables
3. Your choice from `pp use` or sign-in. Its project only counts when the org is the same, so `--org other` doesn't borrow it.
4. Your only org, or the org's only project
5. Otherwise the command stops and lists the orgs or projects to choose from

## For agents

`pp guide` prints how to work with ProjectProject through `pp`: the same guidance agents get over MCP, with `pp` commands instead of tool names. Agents should read it first.

## Commands

Every tool has a command, generated from the same catalog as the MCP server:

```sh
pp tickets list --status todo --assignee mine
pp tickets search "upload retry" --limit 10
pp tickets get T-80
pp tickets comments T-80
pp tickets activity T-80 --all
pp tickets history T-80
pp tickets revision T-80 <revision-id>
pp tickets update T-80 --status in_progress
pp tickets comment T-80 --body @notes.md
pp tickets attach T-130 ./screenshot.png
```

Docs live in your personal space, the org's general space, or a project:

```sh
pp docs spaces                                   # the spaces you can read, with their number of docs
pp docs list                                     # your default project's docs, or every doc without one
pp docs list --space personal                    # or general, project (every project) or all
pp docs search "release steps" --space all
pp docs get k3v9x2ab
pp docs create --title "Handbook" --space general
pp docs create --title "API notes" --project website --content @notes.md
pp docs move k3v9x2ab --parent-id null           # to the top level of its space
pp docs move k3v9x2ab --target-space general     # to another space; or --target-project-slug website
```

`pp docs create` uses your default project unless you pass `--space`. A doc's id is unique in the org, so `get`, `update` and `move` don't need a project.

`pp tickets search` searches unarchived ticket titles, descriptions and comments and returns ranked matches with snippets. It returns up to 20 results by default (`--limit` accepts 1 to 50), without pagination. `pp tickets list --q` searches titles and ticket IDs only and supports structured filters. `pp tickets comments` reads the full discussion; `pp tickets activity` reads changes, newest first, and supports `--cursor` and `--all`. `pp tickets history` lists the revisions of a ticket's description, with edits by one person within 10 minutes as one revision; `pp tickets revision` prints the description before and after one of them.

- Flags that take several values are repeated: `--status todo --status in_progress`. Yes/no flags turn off with `--no-`, as in `--no-has-branch`.
- `pp tickets list --sort updated` sorts by a key in its natural direction; add `:asc` or `:desc` to choose.
- Clear a field with `null` (`--parent null`, `--starts-at null`) and a list with an empty value (`--tags ''`, `--assignees ''`).
- Text flags accept `@file`, or `@-` for standard input.
- JSON flags take JSON or `@file`.
- Add `--json` to any command for machine-readable output.
- Paginated list commands such as `pp tickets list` print one page and a `--cursor` hint for the next; add `--all` to follow every page from there.

`pp` only prompts when you run `pp use` or `pp login` at a terminal, or ask for it with `--wizard`, so agents can run it without hanging. Shell completions: `pp --completions zsh` (also `bash` and `fish`).

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | Success |
| 1 | Unexpected error |
| 2 | Wrong usage: `pp` can't tell which org or project to use, or bad input to `pp` itself |
| 3 | Not signed in, or the sign-in expired or was revoked: run `pp login` |
| 4 | Forbidden: your role doesn't allow this |
| 5 | Not found |
| 6 | The server rejected the input |
| 7 | Conflict with the current state |
| 8 | The server can't be reached, or isn't a ProjectProject server |
| 9 | An external service (GitHub, storage) failed |
| 10 | `pp` doesn't match the server's version: run `pp upgrade` |
