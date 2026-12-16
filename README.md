# dsh-image-studio

An **Images** workspace for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness): generate with
[Runware](https://runware.ai) (Nano Banana, GPT Image, Kling, FLUX, Seedream and true SVG vector models),
[fal.ai](https://fal.ai) or a ComfyUI you run yourself. See the published price before spending, keep every result in
the shared studio or inside a project, compare candidates, import a picture by link, and hand the winner to Kling as an
image-to-video shot. The model can ask which Runware model fits, quote the total, and generate into the same library
straight from the conversation — after you choose.

[Русская версия →](README.ru.md)

```text
Images
┌────────────────────────────────────────────────────────────────────────────┐
│  Gallery | Templates | Montage    All · Images · Videos · Favourites        │
│                                   [Import by link]  [Search prompts]        │
│  ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐                                │
│  │  🖼     │ │  🖼     │ │  🎬 5s │ │  🖼     │  click → lightbox             │
│  └────────┘ └────────┘ └────────┘ └────────┘  → Animate in Kling            │
│                                                        [＋ Create image]     │
└────────────────────────────────────────────────────────────────────────────┘
```

## Quick start

1. **Install** the plugin (see [Install](#install)) and open **Images** in the sidebar.
2. **Paste your Runware API key** into **Settings → Plugins → Image Studio** and press **Save**. A fal.ai key is
   optional and lives in the same card: see [Keys — Runware and fal.ai](#keys--runware-and-falai).
3. Press **＋ Create image** when you need a picture. A bottom sheet slides up over the gallery with the prompt,
   provider, model, tier, format, aspect and variant count; the price line sits under the controls, then press
   **Generate**. The sheet closes with its **×** (or Escape) and slides back down without moving the page. The gallery
   stays the default view.
4. Click a result: the lightbox downloads the original, copies the prompt, marks a favourite, and offers
   **Animate in Kling**.

## What you get

- **A real page, not a chat message.** The sidebar gains an **Images** entry. It opens on the gallery, templates and
  montage tabs; **＋ Create image** floats over the bottom edge and opens a bottom sheet only when you need it. There
  is no reserved footer strip and the sheet does not push the gallery. The whole panel is one scroll surface; the
  right-sidebar variant drops the repeated page title and uses tighter padding.
- **Runware underneath, and it is the default.** The curated menu currently covers Nano Banana 3, Nano Banana 2.1,
  Nano Banana 2 Lite, GPT Image 2.6 Flare and Sunburst, Kling IMAGE 4.0 and 3.0, FLUX 3 Image Klein, Seedream 5.0
  Flash and Recraft V4 Pro Vector. Models are addressed by Runware AIR such as `google:gemini-nano-banana@3`; the SVG
  model returns real editable vectors, and the flat-price models show exact per-image prices by tier.
- **Price before spending.** The page shows the published price per image and the batch total under the controls. The
  catalogue carries the checked tier tables, so a 1K draft and a 2K hero are visibly different choices. Per-token
  (GPT Image) and compute-billed (FLUX measured runs) estimates are marked as estimates; the actual reported cost is
  stored after the run.
- **fal.ai is still there.** Three text-to-image families are wired with the fields fal's own OpenAPI documents declare:
  `fal-ai/flux-2/klein/9b` (FLUX.2 Klein 9B — fast and inexpensive), `openai/gpt-image-2` (GPT Image 2 — quality tier,
  text rendering), `fal-ai/nano-banana-2` (Nano Banana 2 — Gemini, 0.5K–4K).
- **Any other fal model, without waiting for a release.** The **＋ Own model** button beside the model picker stores any
  fal endpoint slug (`owner/name`) in the plugin's own settings, and it appears in the picker like a built-in.
- **A local ComfyUI is the second provider.** The **Provider** toggle can send a generation to a ComfyUI server you
  already have running — the plugin downloads nothing, no models, workflows or custom nodes.
- **A clickable model picker in the chat.** **`runware_models`** returns the priced menu, **`runware_choose`** shows
  2–4 priced choices as buttons through the Harness question card, and **`image_generate`** spends only after the person
  clicks one (or explicitly names a model). An embedded **`image-studio-director`** skill adds the art-director
  questions for motion design and web work: scene, placement, aspect, drafts versus hero frames.
- **Everything you ever generated is still there.** Results land in a studio folder on disk with an index beside them, so
  browsing costs nothing, survives a restart, and works while the provider is down. Favourites, prompt search and
  per-kind filters narrow the grid.
- **The gallery can live inside a project.** The shared studio under `<DSH_HOME>/image-studio` is the default; the
  **Library** section of the plugin settings can point the same page at `<project>/dsh-media` instead, so screenshots
  and clips sit beside the code they belong to. The root is resolved per request, so the switch needs no restart. The
  panel itself shows none of these controls.
- **A card in the right panel too.** On a harness whose right sidebar exposes a tab registry, the plugin adds a
  **Project media** entry that opens the same page, so the gallery can stay beside the terminal.
- **Import by link.** Paste a direct `http(s)` link to an image or a video and it is downloaded into the same gallery.
- **A lightbox that is actually useful.** Judge the picture at full size, download the original, copy the prompt, mark
  it a favourite, or press **Animate in Kling** to turn that exact still into a shot.
- **A montage tab.** Pick clips and stills into a timeline, choose 9:16 / 4:5 / 1:1 / 16:9, and the host assembles them
  into one h264 file with ffmpeg — every segment normalized to the same size, frame rate and pixel format first, then
  joined without re-encoding. Stills become clips by looping them for the hold time you choose.
- **Templates.** Eight starter prompts (product hero, lifestyle, UGC selfie, flat lay, before/after, seasonal,
  character sheet, food close-up) in Russian and English. A template only fills the prompt box; nothing is spent until
  you press Generate.
- **Bilingual UI.** Russian and English, chosen from the interface language.
- **The keys never leave the credential store.** The settings card writes the Runware and fal keys through the harness
  credential seam; the host never returns a value to the page and never writes a secret into configuration.

## Requirements

| Requirement | Needed for |
|---|---|
| DSH core `0.3.0-rc.2` | The host half and the page. See [compatibility.json](compatibility.json). |
| Node.js `^22.19.0 \|\| >=24.0.0` | Everything; `package.json` declares it and CI runs Node 22.x and 24.x. |
| `ffmpeg` on `PATH`, or `ffmpegPath` in the row configuration | The **Montage** tab only. Without it the tab says so and hides the action; generation, the gallery and Kling are unaffected. |
| A Runware account and API key | The Runware provider (the default). Browsing, importing, the montage and the local ComfyUI path need no key. |
| A fal.ai account and API key (optional) | The fal.ai provider and Kling image-to-video. |
| A local ComfyUI server (optional) | The **Local ComfyUI** provider only. The plugin connects to a server that is already running (by default `http://127.0.0.1:8188`) and downloads no models, workflows or nodes. |
| `@deepseek-ai/dsh-tools` and the harness tools service (optional) | The `runware_models`, `runware_choose` and `image_generate` chat tools. Without either, the page and the plugin keep working. |
| The Harness interactive question surface (optional) | Clickable `runware_choose` buttons in the chat. Without it the model falls back to the same choices in plain text. |
| The Harness skills service (optional) | The embedded `image-studio-director` art-director skill. Without it the tools still work. |
| Windows or macOS | Both are supported. No native modules, no build step, no shell invocation; the only external process is ffmpeg, and only for the montage. |

React 18 and the DSH client packages the page builds on are supplied by the harness as optional peer dependencies, so
installing from Git needs no build-script approval.

## Install

### From the Plugins page (recommended)

1. Open **Plugins → Add plugin**.
2. Paste the repository spec and install:

   ```text
   github:naletko/dsh-image-studio
   ```

   A local clone works too — paste the absolute path to the folder. The bare name `dsh-image-studio` also works when the
   package is available from the npm registry the profile uses.
3. Install, then restart the harness only if the page asks for it. The sidebar then shows **Images**.

### From a terminal

```sh
dsh plugin --profile web add github:naletko/dsh-image-studio      # web profile
dsh plugin --profile desktop add github:naletko/dsh-image-studio  # only while DSH Desktop is fully quit
dsh --profile web --dump-config                                   # compose the tree without booting
```

The `desktop` profile belongs to the DSH Desktop application: it refuses terminal management while the app is running,
so use **Plugins → Add plugin** there.

To remove the plugin later, use **Plugins → Remove** or `dsh plugin --profile web remove dsh-image-studio`. The library
folder (the shared studio or a project's `dsh-media`), the credentials and the other plugins are left untouched.

## Keys — Runware and fal.ai

Each key is a **credential reference**, never a configuration value. Configuration (`cordis.patch.yml`, the profile
patch, `config.json`) holds only the *name* of the reference — by default `RUNWARE_API_KEY` for Runware and
`FAL_API_KEY` for fal — and never the key itself.

- **Runware:** create an API key in the [Runware dashboard](https://runware.ai) under **API keys**. Runware does not
  publish a key shape, so paste the complete value.
- **fal.ai:** the key from [fal.ai](https://fal.ai) → **Keys**; it is the whole `key_id:key_secret` string.

The easiest way to store either key:

1. Open **Settings → Plugins → Image Studio**. Both providers have their own status dot and field.
2. Paste the key and press **Save**. The plugin writes it through the harness credential seam (`ctx.credentials`).
3. The fields are write-only from the page: the host answers with *whether* a key is configured and *where it came from*,
   never with the value. The next **Generate** uses it, no restart needed.

The harness resolves each reference in its own order:

1. the environment the harness was launched with (`RUNWARE_API_KEY=…`, `FAL_API_KEY=…`) — read-only for the app;
2. the credential store, `~/.dsh/.credentials.yaml`:

   ```yaml
   version: 1
   refs:
     RUNWARE_API_KEY: <runware-api-key>
     FAL_API_KEY: <key_id>:<key_secret>
   ```

3. `<workspace>/.env`, then `~/.dsh/.env`.

If a key comes from the environment, the card says so and saving it from the page is disabled — the environment wins.
The reference names can be changed in the row configuration with `runwareKeyRef` and `falKeyRef`, which is useful when
a machine keeps its keys under different names. Each key is read from the store on every call, so rotating it needs no
restart.

## Choosing a model

### Runware: the priced menu

With **Runware** selected, the page offers the curated models below. The tier picker shows the frame each tier
produces for the chosen aspect (1:1, 4:3, 3:4, 16:9 or 9:16), and the price line under the controls shows
`price per image × count = total`. The prices were checked against Runware's model schemas and
[pricing documentation](https://runware.ai/docs/models-api/pricing) on **2026-12-15**.

| Model | AIR | Notes | Published price |
|---|---|---|---|
| Nano Banana 3 | `google:gemini-nano-banana@3` | Gemini flagship; typography, transparent PNG, SVG, 1K–8K | 1K $0.0336 · 2K $0.0504 · 4K $0.113 · 8K $0.34 |
| Nano Banana 2.1 | `google:nano-banana@2.1` | Previous Gemini generation; cheaper 4K | 1K $0.0336 · 2K $0.0504 · 4K $0.0756 |
| Nano Banana 2 Lite | `google:nano-banana@2-lite` | Cheapest Gemini tier; 1K only | 1K $0.0336 |
| GPT Image 2.6 Flare | `openai:gpt-image@2.6-flare` | Fast OpenAI model for iteration; transparent, SVG | token-billed; ~$0.17 typical |
| GPT Image 2.6 Sunburst | `openai:gpt-image@2.6-sunburst` | Slower, more precise variant; transparent, SVG | token-billed; ~$0.17 typical |
| Kling IMAGE 4.0 | `klingai:kling-image@4.0` | Kling stills at 2K/4K/8K | 2K $0.063 · 4K $0.094 · 8K $0.157 |
| Kling IMAGE 3.0 | `klingai:kling-image@3` | Cheaper Kling stills | $0.028 |
| FLUX 3 Image Klein | `bfl:flux@3-image-klein` | Fast, very cheap drafts; measured compute runs | 512 $0.0012 · 1024 $0.0024 · 2048 $0.0132 · 4096 $0.0971 |
| Seedream 5.0 Flash | `bytedance:seedream@5.0-flash` | Fast ByteDance stills; flat price | $0.0193 per image |
| Recraft V4 Pro Vector | `recraft:v4-pro@vector` | Real editable SVG output; one image per call | $0.30 |

The fixed-price models show an exact published estimate. GPT Image is billed per token and FLUX 3 Klein is billed by
measured compute, so those rows are marked as estimates — the eventual charge depends on the prompt and settings, and
Runware's reported cost is stored with the result after the run. The selected model determines which formats are offered:
PNG, JPG and WEBP on the raster models; SVG on Nano Banana 3, GPT Image 2.6 and Recraft V4 Pro Vector. A vector model
always produces one image per call. `runware_models` returns this same table with per-image and batch totals for the
conversation, so the model can recommend a cheap 1K draft and a stronger 2K/4K option before spending.

The client follows the execution contract from Runware's open-source
[Agent Skills](https://github.com/runware/runware-skills) (`runware-run`, `runware-models` and the
`integrate-with-runware` guide): one array-wrapped task envelope, AIR identifiers, schema-valid fields, asynchronous
`getResponse` polling and cost discipline. The price menu is implemented inside the plugin so a quote needs no network
round-trip and can be budgeted before the first call.

### fal.ai endpoints — including your own

With **fal.ai** selected, the picker ships three endpoints (see **What you get**). For anything else:

1. Press **＋ Own model** next to the model picker.
2. Paste the fal endpoint slug — the `owner/name` part of the endpoint URL, for example `fal-ai/qwen-image`.
3. Press **Add**. The slug is remembered in the plugin's own settings (`config.json` in the studio folder), appears in
   the picker marked `· custom`, and is selected straight away. Remove it with the **✕** chip; up to 40 slugs are kept.

Only a well-formed `owner/name` slug is accepted — a bare word, a URL or a duplicate of a built-in is ignored rather
than stored, and one bad entry never discards the rest of the list. The plugin does not carry a live catalogue of fal
models: it sends the prompt plus the fields the selected family documents, so an endpoint that needs a field this
plugin does not send fails with fal's own error text, which the page shows verbatim.

## Generate on a local ComfyUI

Generation can also run on a **ComfyUI you started yourself**. The plugin downloads nothing — no model weights, no
workflows, no custom nodes. It only talks to a server that is already running, and the default address is
`http://127.0.0.1:8188`.

- **Only a local address is accepted.** It must be `http(s)` on `127.0.0.1`, `localhost` or `::1`, and it is checked when
  the setting is saved **and again before every request**, so a hand-edited profile patch cannot point a generation at
  someone else's machine.
- **From the page:** switch **Provider** to **Local ComfyUI**, edit the address and press **Check connection**. The answer
  reports the server version, its device and VRAM, or the reason it did not answer. The address is the only local setting
  the page writes; the provider toggle itself is per session.
- **Everything else is row configuration:** `localWorkflow` (which graph to run), `localModel`, `localClip`, `localVae`
  (the model file names the graph's placeholders stand for) and `localSteps`.
- **The bundled template** [`workflow/qwen-image.json`](workflow/qwen-image.json) is a standard ComfyUI API-format graph
  with the placeholders `{{prompt}}`, `{{width}}`, `{{height}}`, `{{seed}}`, `{{steps}}`, `{{model}}`, `{{clip}}` and
  `{{vae}}`. The model file names are deliberately left empty — this repository ships no weights and names none. Fill them
  from the settings above, or point `localWorkflow` at a graph you exported from ComfyUI yourself.
- **The bundled graph has not been verified against a live server.** Treat it as a starting point, not as a claim about
  your installation: check the node classes and fill the file names. On a **GGUF** build the loader node becomes
  `UnetLoaderGGUF` instead of `UNETLoader`. A graph the server rejects is reported with ComfyUI's own message.
- **`count > 1` runs sequentially** — one job per image with a different seed — so it takes proportionally longer.
- **The aspect** fills the graph's `width`/`height`: 1:1 → 1024×1024, 4:3 → 1024×768, 3:4 → 768×1024, 16:9 → 1280×720,
  9:16 → 720×1280.
- **No fal key is read on this path.** Results land in the same gallery as any other generation, marked
  `local:<model file>` (`local:comfyui` when no file is set) with the label `ComfyUI · <model file>`, and behave like any
  other entry: view, download, favourite, delete, Animate in Kling.

## Generate from the conversation

On a harness that mounts the tools service and can load `@deepseek-ai/dsh-tools`, the plugin registers three chat tools
plus an embedded art-director skill. The generation tools write into the same library the page shows — the shared
studio or the current project's media, whichever source is selected. They are offered only when the composition mounts
the tools service and the package can be loaded; without either, the plugin and the page keep working.

### The Runware workflow

1. The person describes the image and how many they need.
2. The model calls **`runware_models`** with `count` and `aspect`. The tool returns every curated model, its tiers,
   per-image prices and estimated totals, plus a readable summary.
3. The model calls **`runware_choose`** with 2–4 priced choices and a question in the person's language. The Harness's
   question card shows them as clickable buttons in the chat — for example
   `Nano Banana 3 · 2K · 5 × $0.0504 = $0.252` and `FLUX 3 Klein · 1024 · 5 × $0.0024 = $0.012`. The recommended
   option is put first.
4. Only after the person clicks a choice does the model call **`image_generate`** with `provider: "runware"`, the chosen
   model, `resolution` tier, `count`, `format` and `maxUsd` equal to the approved total. A request whose published
   estimate exceeds `maxUsd` is refused before any network call, so a larger batch cannot silently exceed the budget.
5. The result carries the stored files, the estimate and the cost Runware reports. If the reported cost is present, it is
   saved in the job record and the tool result.

For token-billed GPT Image and measured FLUX runs the menu labels the number as an estimate; the actual charge may be
higher or lower. The model should say so before the person approves.

### Clickable choice and the art-director skill

`runware_choose` returns the exact model AIR, tier, estimated total and the next `image_generate` call after the person
clicks. It uses the same interactive question seam as the built-in `ask_user_question`: options are buttons, the person
may type a custom answer, and skipping or typing is returned as `custom`/`skipped` — never as approval. The question and
header are written in the person's language; labels stay numeric and compact so they read the same in every locale.
Without an interactive question surface the tool explains that and the model falls back to the same choices in plain
text.

The plugin also registers **`image-studio-director`**, a model- and user-invocable skill shown in the session's skill catalog. It
tells the model to act as art director before spending: for motion design think in shots, composition, lighting, camera
and safe areas for titles; for web work think placement, crop, aspect and transparency. It asks only the questions that
change the result, using clickable choices for scene/style decisions when the Harness offers them, then quotes with
`runware_models`, lets the person pick with `runware_choose`, and only then generates. It prefers cheap 1K models for
drafts and Nano Banana 3 / GPT Image 2.6 / 2K+ for final hero frames and text.

### `image_generate` parameters

| Parameter | | |
|---|---|---|
| `prompt` | required | What to draw: subject, composition, style, lighting, and any exact text to render. |
| `provider` | optional | `runware` or `fal`; defaults to the configured default (Runware on a fresh install). The local ComfyUI path is page-only. |
| `model` | optional | Runware AIR from `runware_models`, or a fal endpoint slug. Defaults to that provider's configured model. |
| `aspect` | optional | `1:1`, `4:3`, `3:4`, `16:9` or `9:16`; defaults to the page's aspect. |
| `count` | optional | 1–8 variations; vector models always store one. |
| `resolution` | optional | Runware tier from the menu (`1K`, `2K`, `1024`, `standard`, …). |
| `format` | optional | `PNG`, `JPG`, `WEBP` or `SVG`, limited to what the chosen model documents. |
| `quality` | optional | fal quality tier for endpoints that document one. |
| `maxUsd` | required for Runware | The total the person approved; the tool refuses an estimate above it. |

The result carries a one-line summary, the prompt, the model id and label, the provider, the aspect, the Runware tier,
format and estimates, how many images were stored, the library root, a markdown reference per image, and every saved file
with its `id`, `file`, `markdown`, `mime`, `bytes`, `url` and — when the provider reported them — `width` and `height`.

A failure is a **failed tool call**, not a value: a missing key, an invalid or unknown model (401/404), a timeout, an
empty answer, an unaffordable estimate, or a write error all raise a short human sentence. Those messages never contain
the key and never contain this machine's file paths; a full path appears only in a successful result's markdown link.

The generation tools run the same modules and write into the same library root as the page — there is no second
implementation. A local ComfyUI generation is started from the page.

## Import by link

**Gallery → Import by link** → paste a direct link to an image or a video file → **Download**.

The host downloads the link server-side and stores the result in the same gallery as any other entry (the link stays as
its caption). Only links a plugin should fetch are accepted: `http` and `https` only, and loopback, private, link-local
and `.local`/`.internal` hosts are refused, so the route cannot be used as a probe into your own network. Imported media
still has to fit the studio's per-file cap (64 MB).

## Kling image-to-video

Open a still in the lightbox and press **Animate in Kling**:

- the **video model** — Kling v3 Pro image-to-video by default, with Kling v3 Standard text-to-video as the other
  choice (a video entry only offers the text-to-video model, because it has no still to animate);
- a **motion prompt** — what should happen in the shot;
- a **duration** — 3, 5, 8, 10 or 12 seconds (5 by default).

The chosen still is sent to fal as a data URI, so no upload step and no public URL is needed. The job is polled while
Kling renders (bounded by `videoTimeoutMs`, 15 minutes by default, because Kling takes minutes), then the clip lands in
the gallery next to its source image.

## Montage

**Montage** collects clips and stills into a timeline, in the order you arrange them (Up / Down / Remove), then:

- **Frame** — 9:16 (default), 4:5, 1:1 or 16:9;
- **seconds per still** — how long a still is held (3 seconds by default, 30 maximum);
- up to 40 segments per cut.

The host normalizes every segment to the same size, 30 fps, codec and pixel format in a scratch directory, then joins
them with ffmpeg's concat demuxer without re-encoding, and stores the result in the gallery like any other video.
This is a cut, not an editor: no crossfades, music or titles yet. ffmpeg is required and is looked for on `PATH` unless
`ffmpegPath` names a binary; when it is missing, the tab says so instead of offering the action.

## Updating

The plugin updates itself, so nothing has to be removed and reinstalled:

- **Plugins page → the Image Studio card (or the row's Configure) → Updates** asks GitHub for the branch revision,
  shows the version installed next to the version on `main`, lists the recent commits, and hands the pinned commit to
  the harness plugin manager in one click.
- A newer branch also puts an **Update → <version>** button in the page header, next to the counters. When the
  deployment has no plugin manager, the button is disabled and its tooltip prints the manual spec.
- Afterwards reload the page. A browser-half change is live immediately; a host-half change needs an application
  restart, and the section says so when the running version has not moved.
- If the deployment has no plugin manager, the same section prints the spec to paste into **Plugins → Add plugin**:

  ```text
  github:naletko/dsh-image-studio
  ```

The check reads two things and nothing else: `raw.githubusercontent.com/<repo>/main/package.json` and the GitHub commits
API for the plugin's own repository (`updateRepo`, by default `naletko/dsh-image-studio`). The result is cached for five
minutes, and `updateCheck: false` in the row configuration switches the whole feature off. The install spec is built by
the plugin from the configured repository plus a validated commit hash — never from a request — so a hand-crafted call
cannot ask the package manager for something else.

## Where the library lives

The media can live in one of two places. The **Library** section of **Settings → Plugins → Image Studio** chooses which,
and the same choice can be made from configuration with the `library*` keys:

```text
Library:  Source: Shared studio ▾   Subfolder: ▾   [Apply]   Folder: <the root in use>

librarySource: studio                                  →  <DSH_HOME>/image-studio
librarySource: workspace, libraryWorkspace: /path/to/project, librarySubdir: shots/2026
                                                       →  /path/to/project/dsh-media/shots/2026
```

| Source | Media lives in | Notes |
|---|---|---|
| **Shared studio** (default) | `<DSH_HOME>/image-studio/` | One gallery per machine, independent of any project. |
| **A project** | `<project>/dsh-media[/<subfolder>]` | Created on first use. The subfolder takes up to 3 plain segments, e.g. `shots/2026`. |

Either folder holds the same three things:

```text
gallery.json      the index: one entry per image or video
config.json       non-secret settings (only in the shared studio — see below)
files/<id>.<ext>  the media itself, named from a generated id
```

`<DSH_HOME>` is `$DSH_HOME` or `~/.dsh`; `DSH_IMAGE_STUDIO_HOME` relocates it. The settings file **always** stays at
`<DSH_HOME>/image-studio/config.json`, even when the media points into a project: the switch that points the library
there must not travel with the project, or it could never be pointed back.

A configured project that no longer exists (moved, renamed, deleted) does not break the page — the studio falls back to
the shared folder, and `/state`'s `library.root` says which root actually answered. Switching source does **not** move
existing media: each gallery is a separate folder and the other one is simply not shown.

When the chosen project is a git repository that does not ignore the media folder yet, the page offers the
**Add dsh-media to .gitignore** button; it calls `POST /api/image-studio/gitignore`, which appends `dsh-media/` once and
never writes to a directory that is not a repository.

Nothing in either folder is ever served to another machine: `/api/image-studio/file` answers loopback callers only, and
every path is rebuilt from a validated id, never from a prompt or a remote URL. Both folders are safe to back up or
move: `gallery.json` is the index beside the files it points at.

## Configuration

Row configuration comes from the profile patch (`~/.dsh/profiles/<profile>/cordis.patch.yml`) or from the bundle row in
[`cordis.patch.yml`](cordis.patch.yml). A patch replaces the whole `config` value of a row instead of merging keys, so
an override must restate every key it needs. The profile patch also wins over what the settings card saved.

| Key | Default | Meaning |
|---|---|---|
| `falKeyRef` | `FAL_API_KEY` | Credential reference holding the fal key. |
| `runwareKeyRef` | `RUNWARE_API_KEY` | Credential reference holding the Runware key. |
| `defaultModel` | `fal-ai/flux-2/klein/9b` | fal model preselected on the page. |
| `defaultRunwareModel` | `google:gemini-nano-banana@3` | Runware AIR preselected on the page. |
| `defaultRunwareResolution` | `1K` | Runware tier preselected for that model. |
| `defaultRunwareFormat` | `PNG` | Runware output format preselected for that model. |
| `customModels` | `[]` | Your own fal endpoint slugs, as added with **＋ Own model**. |
| `librarySource` | `studio` | `studio` = the shared `<DSH_HOME>/image-studio`; `workspace` = inside a project. |
| `libraryWorkspace` | empty | Absolute path of an **existing** project directory (used when the source is `workspace`). |
| `librarySubdir` | empty | Relative subfolder inside the project, up to 3 plain segments (e.g. `shots/2026`); `..`, absolute paths and empty segments are ignored. |
| `defaultAspect` | `1:1` | Aspect preselected on the page. |
| `defaultCount` | `1` | Variants preselected on the page (1–8). |
| `imageTimeoutMs` | `240000` | Budget for one text-to-image job. |
| `runwareTimeoutMs` | `300000` | Budget for one Runware async task, including polling and download. |
| `videoTimeoutMs` | `900000` | Budget for one video job; Kling renders take minutes. |
| `ffmpegPath` | empty | ffmpeg executable for the montage; empty means `ffmpeg` from `PATH`. |
| `updateRepo` | `naletko/dsh-image-studio` | Repository the update check asks (`owner/name`). |
| `updateCheck` | `true` | Whether the page may ask GitHub for a newer revision. |
| `provider` | `runware` | Default provider (`runware`, `fal` or `local`) reported in `/state`. The page adopts it on first load; the **Provider** toggle then switches per session and the settings card saves the default. |
| `localUrl` | `http://127.0.0.1:8188` | Address of your ComfyUI. Only `http(s)` on `127.0.0.1`, `localhost` or `::1` is accepted. |
| `localWorkflow` | the bundled `workflow/qwen-image.json` | API-format graph to run; it must be an existing `.json` file when the configuration is read. |
| `localModel` | empty | The value of `{{model}}` — the UNET (or GGUF) file name inside ComfyUI. |
| `localClip` | empty | The value of `{{clip}}`. |
| `localVae` | empty | The value of `{{vae}}`. |
| `localSteps` | `20` | Sampling steps (`{{steps}}`), rounded and capped at 150. |
| `localTimeoutMs` | `300000` | Budget for one local job. |

## HTTP surface

Everything the page does goes through the plugin's own loopback routes. They exist so the browser half never touches a
provider, a key, or a file path.

| Route | Purpose |
|---|---|
| `GET /state` | Catalogue (including Runware models, tiers, prices and pricing date), defaults, both credential statuses, counters, the resolved library root and the `library` block, the local provider settings, ffmpeg status |
| `GET /workspaces` | The projects the library may point at (`supported: false` when the composition mounts no workspace registry) |
| `GET /local/status` | Probe the configured ComfyUI (`/system_stats`). A server that is off answers `reachable: false` with a reason — that is a normal answer, not an error |
| `GET /gallery?kind=&q=&favorite=` | The filtered index |
| `GET /file?id=` | Media bytes for one entry |
| `POST /credentials` | Store or clear the fal or Runware key by configured reference (`falKeyRef`, `runwareKeyRef`); write-only |
| `POST /config` | Non-secret defaults (including Runware model/tier/format), the custom model list, the library source, and the local provider settings |
| `POST /gitignore` | Append `dsh-media/` to the chosen project's `.gitignore`, once, and only for a git repository → `{ ok, changed }` |
| `POST /generate` | Queue a text-to-image job for `provider: "runware"` (default), `"fal"` or `"local"`; accepts Runware `resolution`/`format`; answers `202` with the job and its estimate |
| `POST /video`, `POST /montage` | Queue a video or montage job, answer `202` with the job |
| `GET /job?id=` | Job status, queue position, produced entries |
| `POST /import` | Download a public `http(s)` link into the gallery |
| `GET /update`, `POST /update/apply` | Ask GitHub for a revision, hand it to the plugin manager |
| `POST /favorite`, `POST /delete` | Housekeeping |

Every route refuses anything that is not a loopback request from a loopback origin, bodies are capped at 256 KB, and
media is only read from paths rebuilt from a validated id.

## Compatibility

| Package | Version |
|---|---|
| `dsh-image-studio` | the version in [package.json](package.json) |
| DSH core | `0.3.0-rc.2` — see [compatibility.json](compatibility.json) |
| Node | `^22.19.0 \|\| >=24.0.0` |
| React (supplied by the harness) | `^18.2.0` |
| `@deepseek-ai/cordis` | `>=4.0.1 <5.0.0-0` |
| `@deepseek-ai/dsh-client-ui-layout`, `…-sidebar` | `>=0.3.0-rc.2 <0.4.0` |
| `@deepseek-ai/dsh-client-ui-sidebar-right` | `>=0.3.0-rc.2 <0.4.0` |
| `@deepseek-ai/dsh-tools` (for the chat tools) | `>=0.3.0-rc.2 <0.4.0` |

Windows and macOS are both supported: no platform-specific code, no native modules and no build step — the browser half
is a plain script the harness loads itself, and the only external program is ffmpeg for the montage.

## Tests

```sh
npm run check                  # syntax, every file
node test/catalog-check.mjs    # request shaping for each model family
node test/fal-check.mjs        # the fal queue client against a scripted queue
node test/runware-check.mjs    # Runware schema shaping, async polling, prices, errors and one stored result
node test/gallery-check.mjs    # index, path confinement, pruning
node test/montage-check.mjs    # ffmpeg command planning, plus a real assembly when ffmpeg can run
node test/host-check.mjs       # the HTTP surface end to end, fake credentials and a fake queue
node test/local-check.mjs      # the ComfyUI client: the address guard, graph filling, queue/history/view against a scripted server
node test/metadata-check.mjs   # the browser half's module and slot registrations
node test/render-check.mjs     # every component rendered with real data, effects inert
node test/portability-check.mjs # the cross-platform claim: no shell, no platform branch, no hardcoded separator
node test/update-check.mjs     # version comparison and the install-spec rules
node test/manifest-check.mjs   # the bundle contract the harness reads
```

`node --test test/` spawns a child process per file, which some sandboxes refuse; running the files directly always
works, and that is what CI does.

## Known limits

- **Runware and fal.ai have curated catalogues, not live discovery.** Adding a model means adding an entry with its
  schema and verified price to `lib/runware-catalog.js` or `lib/catalog.js`. The update check carries a new snapshot to
  every machine. Video, the montage and Kling animation remain fal-side.
- **Runware prices are a checked snapshot.** The tier tables and rates were read from Runware's public schemas on
  2026-12-15. Token- and compute-billed runs are estimates; a live key is required to confirm account access, model
  availability and the final charge.
- **The bundled ComfyUI graph is unverified.** It has never been run against a live server here: check its node classes,
  fill the model file names, and swap node 1 for `UnetLoaderGGUF` on a GGUF build. The local path is text-to-image only —
  it runs the graph you configure.
- **The plugin ships no weights.** The local path downloads nothing and does not know any model file name of its own;
  whatever your server already has is what it runs.
- **`count > 1` locally is sequential.** One job per image with a different seed, so it takes proportionally longer.
- **The chat tools need the tools service.** Without the harness tools service or the `@deepseek-ai/dsh-tools` package
  `image_generate`, `runware_models` and `runware_choose` are not registered. Runware generation from the chat also
  requires a stored Runware key and an explicitly approved `maxUsd`.
- **Interactive buttons need a live question surface.** `runware_choose` uses the Harness question card, which is
  answerable from the normal conversation; a live child/subagent cannot ask the person there, so the main agent has to
  own the choice. Without any question surface the model falls back to plain-text options.
- **No reference-image input yet.** Image-to-image, editing, character consistency and masked edits are not exposed on
  the page, although both providers document those models.
- **Custom fal endpoints get the documented field set.** A custom fal slug is driven with the same request shape as a
  built-in family, so an endpoint that needs extra fields rejects the call; the page shows fal's error. Runware models
  are chosen from the curated menu instead.
- **Import takes public direct links only.** Local-network and non-`http(s)` links are refused by design. Point it at
  the file itself: the host stores the bytes it downloads and labels them by the response's content type, so a link to
  an HTML page produces a useless entry rather than an error.
- **Jobs live in memory.** A generation survives page reloads but not a harness restart; the media already written is
  kept either way.
- **The gallery is per machine.** It is a folder, not a sync service.
- **Switching the library does not migrate media.** Each source is its own folder: existing files stay where they were
  written and the other gallery is simply not shown until you switch back.
- **The montage is a cut, not an edit.** Segments join in order at the same size and frame rate; there are no
  crossfades, no music track and no titles yet. It needs ffmpeg on the machine.
- **Video is not visible to the model.** The harness content vocabulary has no video block, so the model learns a file
  path; images are returned to the conversation as attachments by the plugins that generate them, not by this page.

## Privacy

**What leaves the machine.** On the **Runware** path, the prompt, model AIR and generation settings go to
`api.runware.ai` over HTTPS with the Runware key in the `Authorization` header; the finished image is then downloaded
from the HTTPS URL Runware returns. Runware's own terms and privacy policy apply to that traffic. The `runware_models`
menu is computed locally from the bundled price snapshot and sends nothing.

On the **fal** path, only what fal needs to render: your prompt, the generation settings for the chosen model, and — for
image-to-video — the still you picked, sent as a data URI. Those go to `queue.fal.run` over HTTPS with your key in the
`Authorization` header. fal's own terms and privacy policy apply to that traffic. The `image_generate` chat tool uses
this same path when `provider: "fal"` is chosen.

**On the local path, nothing leaves the machine.** The ComfyUI provider talks only to the loopback address you
configured, reads no fal key, and writes the result into the same library. That traffic belongs to your own server.

**What stays local.** The chosen library folder — media, prompts, the index — and the non-secret settings, which always
stay in `<DSH_HOME>/image-studio`. Both keys sit in the harness credential store (or the launching environment) and are
read per call. The plugin sends no telemetry, has no account of its own, and does not talk to any other server. If the
library points into a project, those files are the project's own: they still never leave the machine, but they will be
committed to the repository unless `dsh-media/` is ignored — which is what the page's **Add dsh-media to .gitignore**
button (and the `POST /api/image-studio/gitignore` route behind it) is for.

The only other network calls it can make are:

- the **update check**, which reads the plugin's own repository from `raw.githubusercontent.com` and `api.github.com`
  (switch it off with `updateCheck: false`);
- the **import** you ask for, which fetches exactly the `http(s)` link you pasted, server-side.

The key is never logged, echoed, returned to the page, or written into a configuration file.

## License

MIT © 2026 Alex Naletko. See [LICENSE](LICENSE).

For the same guide written for an agent that installs and verifies plugins, see [AGENTS.md](AGENTS.md).
