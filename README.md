# resorter-web

**[Rank a list in your browser →](https://hiandrewquinn.github.io/resorter-web/)**

A zero-install front end for [Gwern's resorter](https://gwern.net/resorter): paste a list,
answer “which of these two is better?” a handful of times, get back a ranked and star-rated
list. Works on Windows, macOS, Linux, Chromebooks and phones. There is nothing to install
and nothing to configure.

It is not a reimplementation. The actual
[`resorter.r`](https://github.com/hiAndrewQuinn/resorter) — Gwern's R script, unmodified,
byte for byte — runs inside the page, on a real R interpreter compiled to WebAssembly.
Your list never leaves your browser.

## Why this exists

`resorter.r` is a lovely little tool built on the Bradley–Terry model: you can't reliably
rank forty things, but you can reliably say which of two things you prefer, and the model
turns enough of those answers into a ranking. The obstacle was never the idea; it was
getting R and `BradleyTerry2` installed. Gwern's own instructions devote a section to
what to do when the dependencies fail to compile.

So: no installation. Same script.

## How it works

[webR](https://docs.r-wasm.org/webr/latest/) boots R inside a web worker and installs
`BradleyTerry2` and `argparser` as pre-built WebAssembly binaries — no compiler, no
`apt-get`, no C libraries. The page then writes the list to R's in-memory filesystem and
sources `resorter.r`, which is an ordinary interactive stdin/stdout program. The page just
gives it a better pair of hands: buttons instead of typing `1`, `2` or `3` at a terminal.

Three small things don't survive the trip into a browser, and all three are handled from
the *outside*, in [`web/shims.R`](web/shims.R), without touching the script:

| Problem | Fix |
|---|---|
| `scan("stdin", …)` sees EOF immediately under webR and returns `character(0)` | Redirect `scan()` to `readline()`, which is wired to webR's input queue and blocks properly |
| The question is `cat()`-ed without a newline, so it sits in R's stdout buffer and never reaches the page | Rebuild the question inside the shim and smuggle it out through `readline()`'s prompt, which *does* reach JavaScript. The page gets the two items as structured data rather than by scraping terminal text |
| `--levels` comes from `commandArgs()`, fixed for the life of the process | Wrap `parse_args()` so the page can change it between runs |

This works because `source()` evaluates in the global environment, and the global
environment shadows both attached packages and `base` — so a binding defined beforehand
transparently intercepts the script's calls. `resorter.r` itself is never patched, never
vendored, and never even committed here: it is fetched from upstream at build time by
[`fetch-resorter.sh`](fetch-resorter.sh).

## Running it locally

```sh
git clone https://github.com/hiAndrewQuinn/resorter-web.git
cd resorter-web
./dev.sh            # fetches resorter.r, then serves on http://127.0.0.1:8000
```

`dev.sh` uses [`devserver.py`](devserver.py), which sends the `Cross-Origin-Opener-Policy`
and `Cross-Origin-Embedder-Policy` headers that webR's SharedArrayBuffer channel requires.
GitHub Pages can't send those headers, so the deployed site gets them from
[`coi-serviceworker`](https://github.com/gzuidhof/coi-serviceworker) instead, which is why
the live page reloads itself once on your first visit.

To test the deployed configuration instead, serve `web/` with no special headers at all
(`cd web && python3 -m http.server`) and let the service worker do the work.

## Deploying

Pushing to `main` runs [`.github/workflows/pages.yml`](.github/workflows/pages.yml), which
re-fetches `resorter.r`, sanity-checks it, and publishes `web/` to GitHub Pages. A weekly
cron re-deploys so upstream changes get picked up. Set **Settings → Pages → Source** to
**GitHub Actions** once, and pin `RESORTER_REF` in the workflow to a commit SHA if you'd
rather not track `main`.

## Notes

- First load pulls roughly 30–50 MB (R itself, plus `lme4`, `Matrix` and friends). It is
  cached afterwards, and you can start typing your list while it downloads.
- At least 3 items. Duplicates are dropped.
- You can drag a newline-delimited `.txt`, `.csv` or `.md` file onto the box instead of
  typing, or use **Choose a file…**. The file is read in the page with `Blob.text()` and
  never uploaded; there is no server to upload it to. Up to 1 MB and 5000 lines, and if
  the box wasn't empty an **Undo** puts your old list back.
- Item names can contain commas, quotes and emoji; the wire format between R and the page
  is length-prefixed precisely so that they can.
- The number of questions is `n·log(n) + 1`, the same as the command-line tool. **Finish
  now** stops early and still produces a full ranking, just a less confident one.
- webR is pinned to a specific version in [`web/app.js`](web/app.js); bump it deliberately.

## Credits & licence

The algorithm and `resorter.r` are [Gwern Branwen's](https://gwern.net/resorter). This
front end wraps [hiAndrewQuinn/resorter](https://github.com/hiAndrewQuinn/resorter).
R in the browser is [webR](https://docs.r-wasm.org/webr/latest/), by the Posit team.
`coi-serviceworker` is MIT-licensed, by Guido Zuidhof. Everything here is CC0, matching
upstream.
