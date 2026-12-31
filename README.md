# my-usage

A local, offline dashboard for your own AI coding-agent usage - the tokens you're burning over time, and what it'd notionally cost - built from the session data already on your machine.

> **Status:** early. The first slice works end to end: scan opencode, Claude Code and Codex CLI, price, chart, serve, open.

## Why

Most AI coding tools show you one session at a time, if that. You don't get a feel for what you did across a whole day or week. And for subscription or gateway usage the reported cost is usually $0, so there's no cost signal at all.

This closes that gap - an over-time view of your usage, with a notional cost worked out from token counts and published model rates, so you get a number even when the tool says $0. The idea is to build a bit of a sixth sense for cost, the way you learn to glance at the fuel gauge without thinking about it.

## How it works

- Reads your local coding-agent session data, read-only - opencode, Claude Code and Codex CLI so far, more agents to follow.
- Computes notional cost as tokens times published per-model rates, with cache reads and writes priced separately. A response large enough to pass a model's long-context threshold is priced at the table's higher rates: its input, cache-read and cache-write tokens add up to more than the threshold (the table's `*_above_<N>k_tokens` keys, for example 200,000 tokens for claude-sonnet-4-5), and then every one of its tokens, output included, costs the tier's rate for its kind; a rate the tier lacks stays the base rate. A response of exactly the threshold, or any size when the model has no tier, is priced at the base rates. Output tokens do not count toward the threshold. A model's Rates block shows the base rates and each tier's.
- Rolls it into an over-time view and serves it from a local server, opened in your browser.
- Reading opencode's database may leave an empty `-wal` file and a `-shm` file of about 32 KB next to it, if those sidecars weren't already there - SQLite's own machinery for reading a WAL-mode database, even read-only. opencode's next clean close removes them; the database file itself is never modified.

## Local by design

Everything runs on your machine. It reads local files and serves a local page from a local server - no account, no upload, nothing ever leaves the machine. That's the point: it's what lets it run in locked-down environments.

## Proxies and offline machines

The only network call this tool makes is fetching the public [LiteLLM price table](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json), cached locally afterward. A cache no older than 24 hours skips the fetch entirely; once it passes 24 hours old, every run makes exactly one refresh attempt - success replaces the cache, failure falls back to the stale cache with one warning line on stderr.

That fetch honors `HTTPS_PROXY` and `HTTP_PROXY` (lowercase forms work too, and take priority over the uppercase ones), so it works behind a mandatory corporate proxy without any extra setup. `NO_PROXY` opts specific hosts out - a bare hostname, a `.`- or `*.`-prefixed one for its subdomains, an optional `:port` qualifier, a comma- or whitespace-separated list, or `*` to bypass every host.

On a machine with no outbound access at all, seed the cache by hand: copy that same JSON file to

- macOS / Linux: `~/.cache/my-usage/litellm-model-prices.json` (note: not `~/Library/Caches` on macOS)
- Windows: `<home>\.cache\my-usage\litellm-model-prices.json`, where `<home>` is your account's home directory

or, on any OS, to `$XDG_CACHE_HOME/my-usage/litellm-model-prices.json` if `XDG_CACHE_HOME` is set to an absolute path. That keeps this tool silent on the network for 24 hours at a time, not indefinitely: once the seeded file passes 24 hours old, every run makes one outbound fetch attempt before falling back to the seeded copy (with a stderr warning) if that attempt fails. Pass `--no-price-refresh` to turn that attempt off for good - it treats the cache as always fresh, so a permanently air-gapped machine with a hand-seeded cache stays silent on the network indefinitely instead of one blocked connection and one warning line per run.

## Price overrides

A model the price table lacks shows as unpriced (its tokens count, its cost is $0, and the CSV export's `unpriced_tokens` column says how many of a line's tokens had no rate), and the table can misprice one it has. To price either yourself, create `price-overrides.json` in the same folder as the cached table (`~/.cache/my-usage/` on macOS and Linux and under `<home>\.cache\my-usage\` on Windows, or `$XDG_CACHE_HOME/my-usage/` when that is set to an absolute path; see above):

```json
{
  "anthropic/claude-sonnet-4-5": { "input": 3, "output": 15, "cacheRead": 0.3, "cacheWrite": 3.75 },
  "example-gateway/example-model": { "input": 1, "output": 4 }
}
```

- **Keys** are `<provider>/<model>`, split at the first slash: the provider id as the usage source records it (`anthropic`, `openai`, `amazon-bedrock`, ...) and the model id exactly as it appears in the By Model table. Nothing is rewritten or guessed, so a different spelling of the id does not match.
- **Rates** are USD per million tokens, the way price pages quote them: `input`, `output`, `cacheRead` and `cacheWrite`. Each is a number from 0 to 1000000, and each is optional. A `cacheWrite` applies to every cache-write token, 5-minute and 1-hour alike: it replaces the table's 1-hour cache-write rate too, so give none if you want Claude Code's 1-hour writes priced at the table's higher rate. A rate you give applies at every size of response: it replaces the table's long-context rate for that kind of token too, so a response above a long-context threshold is not priced higher for it. The rates you leave out keep the table's, long-context ones included.
- **Overrides win.** A rate you give replaces the table's. A rate you leave out comes from the table's entry for that model, so `{ "output": 12 }` changes only the output price. Reasoning tokens keep the table's own reasoning rate when it has one, and bill at the output rate otherwise. For a model the table does not list at all, give at least `input` and `output`; with only one of them the row stays unpriced. A bucket with tokens and no rate (a cache write on an entry with no `cacheWrite`) also leaves the row unpriced, so add the rate.
- **They are marked.** A model priced this way carries an "override" badge in the By Model table, and does not carry the "list price" badge a gateway row would otherwise show.
- **The rates in effect show on the page.** Open a model's details in the By Model table: its Rates block lists the input, cache read, cache write, output and reasoning rates in USD per million tokens, the price-table key they came from, and whether an override or the model maker's list price supplied them. A model with no rate says so and gives the key an override needs. The block shows the rates as of the page's last load of its numbers. An edit to `price-overrides.json` does not change an open page by itself; reload the page to see it.
- **A bad file is ignored, whole.** If the file cannot be read, is not valid JSON, has a key that is not `provider/model`, an unknown field (a misspelled rate), or a rate outside 0 to 1000000, one line naming the file and the problem goes to stderr and the table's prices are used unchanged. No file at all is normal and says nothing.

The file is read on every run (a leading UTF-8 byte order mark, which Windows PowerShell adds, is fine), works with `--no-price-refresh`, and also prices a model when the table could not be loaded at all.

## Usage

Needs Node 26.13.0 or newer (the opencode reader uses `node:sqlite`); an older Node gets a one-line upgrade message instead of a stack trace.

Run it straight from npm, no install needed:

```
npx @flexion.us/my-usage
yarn dlx @flexion.us/my-usage
pnpm dlx @flexion.us/my-usage
```

Or install it globally and run `my-usage`:

```
npm install -g @flexion.us/my-usage
my-usage
```

From a checkout:

```
yarn install --immutable
yarn build
node dist/index.js        # or `yarn dev`, which builds and runs in one step
```

`yarn build` compiles the Node side with `tsc` and bundles the page (React + recharts, under `src/web/`) with vite into `dist/web/`. The server serves that bundle plus three read-only JSON routes - the data route (`/api/usage.json`), a route that lists one day's individual responses (`/api/usage/day?day=YYYY-MM-DD`, for the drawer a day on the Daily Cost chart opens) and a small change-check route (`/api/usage/version`); nothing is fetched from anywhere else.

That scans your local usage data from each supported agent, works out the notional cost, starts a local server on a free port, prints the URL, and opens it in your default browser. The server binds to `127.0.0.1` only and keeps serving until you press Ctrl+C - reload or reopen the page as often as you like in the meantime.

While the page is open it also keeps itself current. The numbers it opens with come in one request, and carry the reading of your usage (the newest response time per source, and how many usage files could not be read), so opening the page waits for no second look at your files. Then once a minute, and only while its tab is visible, it asks the server whether the reading changed. The server looks at your usage files again to answer that - nothing is watched in between - reading again only the files whose size or modification time moved since the last look (or whose last read failed; the opencode database is read every time, because new rows can sit in its -wal file), so a look over thousands of session files costs a stat each and not a read - and the page reloads its numbers only when something changed - including a usage file that starts failing or reads again, which moves no response time. An "Updated just now" line under the title says how fresh what you see is. A look at your usage files never goes to the network: it prices with the price table the run started with (or, if the run had none, a copy already in the cache, of any age), so the table is neither fetched nor re-checked for age while the page is open. When every usage file fails to read (a locked one, say), or a look cannot finish, the numbers already on show stay, and the reason is printed once on stderr. When only some usage files fail, the page shows what could be read until they read again, its note on unreadable usage files says how many were skipped ("1 of 12,345 usage files could not be read - see terminal for details."), and each one that newly fails is named on stderr once (told again if it reads in between and fails again). A usage file that failed along with all the others is named when the others read again and it still fails.

```
Usage: my-usage [options]

Scans your local opencode, Claude Code and Codex CLI usage, works out a notional
cost, and serves a dashboard from a local server (bound to 127.0.0.1 only), opened in
your default browser. Press Ctrl+C to stop.

Options:
  --port <n>          Listen on this port (default: a free port chosen by the OS)
  --plan <usd>        What a subscription costs per month, in dollars like 20 or 17.50 (0.01 to 9999999.99);
                      repeat it to add several
                      (shows how many times over the window's notional cost covers the plan)
  --no-open           Don't open a browser; just print the URL
  --refresh-prices    Refetch the LiteLLM price table instead of using the cached copy
  --no-price-refresh  Skip the automatic refresh of a stale price cache (--refresh-prices still forces one)
  -h, --help          Show this help
  -v, --version       Print the version and exit

Environment:
  OPENCODE_DB         Read only this opencode database (a relative path starts in its data folder)
  XDG_DATA_HOME       Move opencode's data folder from ~/.local/share
  CLAUDE_CONFIG_DIR   Read Claude Code transcripts from here instead of ~/.claude
  CODEX_HOME          Read Codex CLI rollouts from here instead of ~/.codex
  XDG_CACHE_HOME      Keep the price cache under here (an absolute path) instead of ~/.cache
  HTTPS_PROXY         Send the price fetch through this proxy
  HTTP_PROXY          Proxy for the price fetch when HTTPS_PROXY is not set
  NO_PROXY            Hosts that skip the proxy for the price fetch
```

`--port` is for when you want a stable URL to bookmark; if that port is already taken, the command fails and says so rather than quietly picking another. `--plan 20` tells the dashboard what your subscription costs per month, in dollars and optional cents (`17.50`; at least 0.01, up to 7 digits before the point); give it once per subscription (`--plan 20 --plan 100`) and the prices are added up. A Plan Value tile then shows the window's notional cost as a multiple of that price prorated to the window (a month counts as 30 days, so the default 30-day window is one full month's price): "4.2x" means the usage would have cost 4.2 times what the plan did. Without `--plan` there is no tile. The price lives only in that run's command line; nothing is written to disk or sent anywhere. `--no-open` is for headless or SSH sessions. `--refresh-prices` is the way to pick up rates for a newly released model without deleting the cache file by hand (see [Proxies and offline machines](#proxies-and-offline-machines) for where that file lives). `--no-price-refresh` is the opposite: it suppresses the automatic refresh a stale cache would otherwise trigger, for a permanently offline machine that hand-seeds the cache - an explicit `--refresh-prices` still works even with this set, since the two answer different questions. `--version` prints the installed version (the `version` field of the package's own `package.json`) and a newline to stdout, then exits `0` without scanning, fetching prices, starting a server or opening a browser; if `--help` is given too, the help wins.

If no usage data is found at all, you get a hint on stderr and an empty dashboard rather than an error. If a usage file is found but fails to read - for example, an opencode database written entirely by opencode's V2 (2.0-preview) schema, which isn't supported yet - that file is skipped with a warning on stderr (and a callout on the page) while the dashboard still renders from whatever else was found. Only when every discovered usage file fails to read does the command report a failure; see [Exit codes](#exit-codes) below for exactly what each of those outcomes means for the exit code.

## Sources

Claude Code transcripts and Codex rollouts are read as streams, one line at a time (a Codex `.jsonl.zst` is decompressed as it is read), so a session file of any size is read, in memory that does not grow with it. A single line longer than 64 MiB, far more than any usage line, is passed over like a line that is not JSON, and the rest of the file is still read.

Only the session files that still exist are read. An agent that deletes old ones (Claude Code's `cleanupPeriodDays` setting does) takes the earlier days of its usage with them, so a window that reaches back past them is missing usage, and its change against the window before it is not a fair comparison. The data route says, for each source, how far back it goes: the day its oldest session file was last modified (Claude Code, Codex), or the day of opencode's earliest response, as local calendar days. When the window on show, or the window before it that it is compared with, starts before that day for a source with usage on show, the page says so under the tiles, naming the source and the day: "Claude Code session files on this machine go back to 2026-12-14. Earlier days can be missing its usage, so totals and comparisons that reach past it are incomplete." The note follows the source picker, and shows nothing when everything on show lies inside what the files still cover. A file's last-modified time is not the date of what it holds (a transcript last written on the 14th can hold a response from September), but it is what a cleanup of old files goes by. With Month to date on show and the month's first day before that day, the page does not project the month's end from days whose usage is partly gone: a sentence saying the month's early days are incomplete stands in the projection's place.

- **opencode** - every `opencode.db` / `opencode-<channel>.db` under `$XDG_DATA_HOME/opencode`, or `~/.local/share/opencode`; set `OPENCODE_DB` to point at a specific file. Besides tokens, model and completion time, it reads each assistant message's `time.created`, which the Response latency section measures from, and the `directory` of the message's session, which the Projects section groups by.
- **Claude Code** - every session transcript, `projects/*/*.jsonl` under `~/.claude`, or under `$CLAUDE_CONFIG_DIR` when that is set (it replaces `~/.claude`), and the transcripts of the sub-agents a session started: `projects/*/<session>/subagents/agent-*.jsonl` and `projects/*/<session>/subagents/workflows/*/agent-*.jsonl` (a workflow's journal and `.json` files are not read). A sub-agent's responses are read like any other and counted in the session that started it, so the Sessions and Projects sections show a session's whole cost. A sub-agent's file does not say which skill its session was in, so its responses count as outside any skill, and a Skill call made inside it is not counted. Only the token counts, model and timestamp of each assistant response are read, never the message text (the cache-write count is read both whole and as the part Claude Code wrote to its 1-hour cache, `cache_creation.ephemeral_1h_input_tokens`; the page and the CSV show the whole, and the price table's 1-hour cache-write rate, `cache_creation_input_token_cost_above_1hr`, prices that part, with the entry's cache-write rate pricing the rest and any entry with no 1-hour rate), plus the `cwd` (folder path) of each response's line, which the Projects section groups by (a project is named by its folder's last two segments, and a Claude Code worktree, `<repo>/.claude/worktrees/<name>`, counts under its repository, so the Projects and Sessions tables show the repository's name for it), and the timestamp of each user line (a prompt or a tool result), which marks when a response's wait began so the Response latency section can time it. A response that Claude Code wrote on several lines is counted once, by its message id, and so is a response copied into a second transcript when a session is resumed or forked. Rows are priced as Anthropic API usage, except that a Bedrock model id (`us.anthropic.claude-...-v1:0`, with or without a geo prefix) is priced at the Bedrock rate and a Vertex AI id (`claude-...@20250929`) at the Vertex rate. A model id the price table doesn't list, including any other id Claude Code reports, shows as unpriced: its tokens are counted and its cost is $0 (the CSV export's `unpriced_tokens` column marks them). The Skills section reads one more thing from a transcript: the name of each Skill tool call (`input.skill`), plus whether a user line is a typed prompt or a tool result (its shape only), to count each skill's invocations and attribute the responses that follow a call in the same turn. The Efficiency section's tool-use rate reads the name of every `tool_use` block in a response (never its `input`: the command, path or prompt sent to the tool). The day drawer's Stop column reads one more field of a response's line, `message.stop_reason` (why the response ended: `tool_use`, `end_turn`, `max_tokens`, ...), kept only when it is a lowercase word of letters and underscores, at most 32 characters; a response cut off at `max_tokens` is marked, and a Codex or opencode response shows `-`. A prompt, a skill's arguments and any message text are never read. opencode records no skills, so a window of only opencode usage shows an empty state there.
- **Codex CLI** - every session rollout, `sessions/YYYY/MM/DD/rollout-*.jsonl` (and `.jsonl.zst`, which Codex compresses old ones to) and the rollouts of archived sessions, which Codex moves to `archived_sessions/` (a missing folder is normal), under `~/.codex`, or under `$CODEX_HOME` when that is set (it replaces `~/.codex`). Only the token counts (input, cached input, output, reasoning), model, provider, timestamp and working directory (`cwd`, a folder path, from `session_meta` and `turn_context`) of each response are read, never the message text or instructions, and of a tool call only its name (`function_call` and `custom_tool_call` names, `local_shell` and `web_search`), never the arguments or input sent to it, which the Efficiency section's tool-use rate counts per response. Each response is counted once, by its Responses API response id, so a response copied into a second rollout when a session is forked or resumed is not counted twice; a rollout from an older Codex that records no response id is read from its `token_count` events instead. A sub-agent or review thread Codex starts writes a rollout of its own; it is counted in the session that started it (the `session_id` in its `session_meta`), not as a session of its own, as Claude Code's sub-agents are. The format was read from codex-cli 0.175.0 (openai/codex tag `rust-v0.175.0`), and lines or event types a newer Codex adds are ignored. Codex's input count includes its cached tokens and its output count includes reasoning; both are split out before pricing. Rows are priced as OpenAI API usage under the default `openai` provider, and a custom provider's rows are priced at the model maker's list price (carrying a "list price" badge in the By Model table and the model drawer), or show as unpriced when the model is not listed. Codex records no skills and no response times, so those sections skip its rows. opencode does record tool calls, in its `part` table, but this tool never reads that table, so the tool-use rate reads "not read" in a window of only opencode usage, and in a mixed window covers only the Claude Code and Codex responses.

## Exit codes

- `0` - ran fine. Covers no usage data being found for any source, every discovered usage file reading successfully, and a partial failure where some usage files read fine while others were skipped with a warning.
- `1` - failed, for one of three reasons: a genuine error before any usage file was even read (a broken `OPENCODE_DB` override, an unsupported Node version, a checkout that skipped `yarn build` so there's no page to serve, ...); every discovered usage file failing to read, leaving nothing to render; or a failure late in the run, after the usage files were already read and priced - most commonly the chosen `--port` already being in use.
- `2` - called wrong: an unrecognized flag or similar command-line mistake; see `--help`.

A caller scripting on the exit code (`my-usage || alert`) can treat `0` as "ran fine, whether or not there was anything to show" and `1` as "something needs a look."

## License

[MIT](LICENSE)
