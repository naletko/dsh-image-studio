# Agent installation guide

Use this guide when someone asks you to install, update, verify, or remove `dsh-image-studio` in a DeepSeek Harness
profile. Current release: **dsh-image-studio@0.8.0**, qualified against DSH core **0.3.0-rc.2**.

## Safety

- Confirm the target installation and the profile before touching anything.
- Install the exact requested version; never a moving branch.
- **Never print, echo, log, or commit a Runware or fal key.** If a key is needed, tell the person to paste it into the
  plugin's settings card; do not ask for it in a message, do not write it into `cordis.patch.yml`, and do not `cat`
  `~/.dsh/.credentials.yaml` into a transcript.
- Preserve conversations, attachments, other plugins, settings, and credentials.
- Do not start, stop, or restart the harness without permission.

## Install

**Plugins page (works while the application is running, and the only path for the `desktop` profile):**

1. Open **Plugins → Add plugin**.
2. Paste one of these and install:
   ```text
   dsh-image-studio
   github:naletko/dsh-image-studio
   /absolute/path/to/dsh-image-studio
   ```
3. Restart the harness only if the page asks for it. The sidebar should then show an **Images** entry. Runware is the
   default provider; fal.ai and a local ComfyUI remain available in the provider switch.

**Terminal (profile not owned by the desktop app, or after the app is fully quit):**

```sh
dsh plugin --profile web add dsh-image-studio
dsh plugin --profile desktop add dsh-image-studio   # only with DSH Desktop fully closed
dsh --profile web --dump-config                      # compose the tree without booting
```

The `desktop` profile is managed exclusively by the Electron application: while the app runs, `dsh plugin --profile
desktop …` is refused. Use the Plugins page there.

## Configure the keys

Each key is a credential reference (default `RUNWARE_API_KEY` for Runware, `FAL_API_KEY` for fal), never a configuration
value. Two supported routes:

1. **Settings → Plugins → Image Studio** — paste the Runware key and, if needed, the fal `key_id:key_secret` and press
   Save. The plugin writes each through `ctx.credentials`; a value is never returned to the page and never written into a
   config file.
2. Edit `~/.dsh/.credentials.yaml` directly (the store reloads on change, no restart needed):
   ```yaml
   version: 1
   refs:
     RUNWARE_API_KEY: <runware-api-key>
     FAL_API_KEY: <key_id>:<key_secret>
   ```
   A key in the launching environment wins over the file, and is read-only for the app.

The reference names can be changed with `runwareKeyRef` / `falKeyRef` in the row configuration when a machine stores its
keys under different names.

## Choose where the library lives

The gallery is not pinned to the shared studio any more: it can live inside a project, beside the code it belongs to.
`GET /api/image-studio/state` reports a `library` block (`source`, `workspaces`, `workspace`, `subdir`, `root`, `git`,
`ignored`), and the **Library** section of the plugin settings card writes the same keys through
`POST /api/image-studio/config`. The gallery panel itself carries no library controls.

| Key | Accepts | Default |
|---|---|---|
| `librarySource` | `studio` (the shared `<DSH_HOME>/image-studio`) or `workspace` (inside a project) | `studio` |
| `libraryWorkspace` | absolute path of an **existing** project directory | empty |
| `librarySubdir` | relative path of at most 3 plain segments, e.g. `shots/2026`; no `..`, absolute path, or empty segment | empty |

With `source: workspace` the media lives in `<libraryWorkspace>/dsh-media[/<librarySubdir>]`, created on first use.
The settings file (`config.json`) always stays in `<DSH_HOME>/image-studio`, so the switch that points the library at
a project is never stored inside that project. A configured project that no longer exists falls back to the shared
studio instead of failing every route; the `root` field says which one answered.

Routes an operator may use directly:

- `GET /api/image-studio/workspaces` — the project list from `ctx.workspaceRegistry`, mapped to `{ name, dir }`
  (`supported: false` when the composition mounts no registry).
- `POST /api/image-studio/gitignore` — idempotently appends `dsh-media/` to `<libraryWorkspace>/.gitignore`, and only
  when `<libraryWorkspace>/.git` exists. Answers `{ ok, changed }`; a folder that is not a git repository is never
  written to.

Every route resolves the root on the request, so switching source needs no restart. A project library is the person's
own files: never move, rewrite, or delete one unless they asked for it.

## Verify

```sh
node --check index.js && node --check client.js && node --check lib/library.js
node test/catalog-check.mjs
node test/fal-check.mjs
node test/runware-check.mjs
node test/gallery-check.mjs
node test/montage-check.mjs
node test/host-check.mjs
node test/metadata-check.mjs
node test/render-check.mjs
node test/manifest-check.mjs
```

(`node --test test/` spawns a child per file, which some sandboxes refuse; running the files directly always works.)

In a live session, with permission:

1. Ask for **Plugins → Add plugin** with the folder path and confirm the **Images** entry appears.
2. Ask the person to open **Images**, generate one image with their key, and confirm it appears in the gallery.
3. Confirm `/api/image-studio/state` answers on loopback and that no response body contains the key.
4. Only if they want it: select a still and press **Animate in Kling**, then **Montage** to assemble a cut.

Do not spend the person's Runware or fal credits without asking first, and use `runware_models` plus an approved `maxUsd`
for any Runware generation from a conversation.

## Update

The plugin can update itself: **Settings → Plugins → Image Studio** has an **Updates** section that asks GitHub for the
branch revision, shows what changed, and hands the pinned commit to the harness plugin manager (`ctx.pluginManager`).
A newer branch also surfaces a button in the page header. Prefer that over reinstalling by hand, and ask the person to
reload the page afterwards — a host-half change needs an application restart, which the section says too.

Terminal equivalent, when the profile is not owned by the desktop app:

```sh
dsh plugin --profile web remove dsh-image-studio
dsh plugin --profile web add github:naletko/dsh-image-studio
```

## Generate from the conversation

The plugin registers `runware_models`, `runware_choose` and `image_generate`, plus the embedded
`image-studio-director` skill, so the model can art-direct a scene, quote a Runware batch, show clickable choices and
then generate into the same library the page shows — the shared studio or the current project's media, depending on the
chosen source. The expected flow is: ask only the essential scene/placement questions, call `runware_models` with
`count` and `aspect`, call `runware_choose` with 2–4 shortlist entries recommended-first, let the person click, then call
`image_generate` with `provider: "runware"`, the exact returned model/tier, and `maxUsd` equal to the approved total.
`runware_choose` uses the Harness question surface and returns the selected model, price and next call; a custom or
skipped answer is never approval. Without the surface it explains the plain-text fallback. A Runware estimate above
`maxUsd` is refused before any request. `image_generate` also accepts `provider: "fal"`, `model` as a fal slug, `aspect`,
`count`, `format` and `quality`.

The result carries a summary, the provider, model and tier, the library root, a markdown link, estimates/reported cost
when available, and every saved file with its size. Failures — no key, 401/404, a timeout, an empty answer, an
unapproved budget, an unknown model, a write error — are thrown as short human sentences that never contain a key or
this machine's paths. The tools are registered only when the composition mounts the tools service; without it the
plugin and the page keep working.

## Generate on a local ComfyUI

Generation can also run on a ComfyUI the person started themselves. **The plugin never downloads anything** — no models,
no workflows, no custom nodes — it only talks to a server that is already running, by default
`http://127.0.0.1:8188`. Only a local address is accepted (`127.0.0.1`, `localhost`, `::1`), checked when the setting is
saved and again before every request, so a hand-edited profile cannot point it off the machine.

The page edits the address and offers a connection test; the workflow template and the model file names
(`localWorkflow`, `localModel`, `localClip`, `localVae`, `localSteps`) are row-configuration settings. The bundled
`workflow/qwen-image.json` is a plain ComfyUI API graph with `{{prompt}}`, `{{width}}`, `{{height}}`, `{{seed}}`,
`{{steps}}`, `{{model}}`, `{{clip}}`, `{{vae}}` placeholders; on a GGUF build the loader node becomes
`UnetLoaderGGUF`. That graph has not been verified against a live server, and a model path is filled from settings — an
empty value means ComfyUI reports its own validation error, which is shown as it came. `count > 1` runs sequentially
with different seeds, results land in the same gallery as `local:<model file>`, and no fal key is read on this path.
## Uninstall

```sh
dsh plugin --profile web remove dsh-image-studio
```

Removing the plugin must preserve the gallery (`<DSH_HOME>/image-studio`), any project library (`<project>/dsh-media`),
credentials, sessions, settings, and other plugins. Media is deliberately left in place; delete a folder only when the
person asks for it.

## Failure handling

Keep the causes separate, and report which one you proved:

- **The bundle did not load** — the patch row or the package name is wrong; check `cordis.patch.yml` against
  `package.json` (`dsh.bundle.patch`, and the row `name` equal to the package name).
- **The page is missing but the plugin loaded** — the browser half did not apply: check the client console for the
  module id `dsh-image-studio`, and that `dsh.client.platform` is `web`.
- **No images appear** — the active provider's key is unset (the page says so), the account has no credit, or the
  provider rejected the parameters; read the job's own error text from `/api/image-studio/job?id=…` rather than
  guessing. For Runware, confirm `RUNWARE_API_KEY` and that the selected model is in the bundled menu.
- **Montage says ffmpeg is missing** — install ffmpeg, or set `ffmpegPath` in the row configuration.
- **A project library looks empty** — read the `library` block of `/api/image-studio/state`: `source`, `workspace`,
  `root`, `git`. A project that was moved or renamed no longer validates, so the studio falls back to the shared one;
  `/api/image-studio/workspaces` shows what the registry still knows.
- **Garbled media, mixed sizes** — a segment normalized from an unusual source; check `gallery.json` for the entry and
  re-run with that segment removed.

Do not patch files inside an installed DSH, disable browser security, or upload anyone's media to reproduce a problem.
