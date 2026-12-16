# Changelog

Notable changes to `dsh-image-studio`, newest first. The version in
[package.json](package.json) is the one running; [compatibility.json](compatibility.json) lists the DSH cores each
release was qualified against.

## 0.8.0

- **The create form is now a bottom sheet.** Pressing **＋ Create image** slides a sheet up from the bottom of the
  panel; it sits above the gallery instead of being inserted at the top, so the page never jumps. The sheet scrolls
  internally, with the header and Generate button fixed. The **×** (or Escape, or a backdrop click) slides it back down
  after a 200–260 ms ease; the panel underneath keeps its scroll position.
- **The floating button has no footer strip.** The gallery now reaches the bottom edge of the panel. **＋ Create image**
  floats over the content at the bottom-right, and during a queued generation a small progress pill takes its place
  instead of opening a full-width bar. The scroller has transparent bottom padding so the last row can be reached.
- **A more deliberate form.** The prompt is a proper bordered field, the provider/model/aspect/count/tier/format
  controls are a responsive grid, the price is a distinct summary line, and the primary action is a full-width
  **Generate** button at the bottom of the sheet. The custom-fal-model row and the local ComfyUI address live inside
  the sheet too. The right-sidebar variant still drops the repeated page title.
- **Tests.** Render tests cover the overlay sheet (5 selects and price inside it, outside the scroll area), opening and
  closing keyframes, the floating create action, and the absence of the old footer strip. README and Russian README
  descriptions are updated.

## 0.7.0

- **The panel opens on the gallery again.** The prompt composer is no longer permanent: the page and the right-sidebar
  tab show the Gallery / Templates / Montage tabs, filters, count and the grid immediately. A small **＋ Create image**
  button in a bottom footer opens the composer only when it is needed; it scrolls the panel to the form and focuses the
  prompt. Generating closes the composer and leaves a compact progress line, so the gallery stays visible.
- **Whole-panel scrolling.** The panel has one scroll surface containing the tabs, filters and content; only the small
  footer with Create image (and job progress) stays fixed. The old inner gallery-only scroller is gone.
- **Library controls moved out of the panel.** The **Source / Project / Subfolder / Apply / .gitignore** block lives in
  the plugin settings card under **Library**. The gallery panel no longer spends space on media-source controls.
- **A quieter right-sidebar layout.** The right-sidebar variant drops the repeated Images title and subtitle, tightens
  padding, and still uses the same gallery, templates, montage, lightbox and create form as the main page.
- **Tests.** Rendering tests cover the closed composer, the opened composer with its price controls, the single scroll
  surface, the absence of the media-source bar from the panel, the library block in settings, and the compact sidebar
  layout. README and Russian README diagrams and instructions are updated.

## 0.6.0

- **Clickable model choice in the chat.** `runware_choose` asks through the Harness `userQuestions` seam — the same
  question card as `ask_user_question` — with 2–4 priced Runware model/tier buttons, a question and header in the
  person's language, and returns the exact model, tier and total after the click. A custom typed answer or a skipped
  card is never treated as approval. Without an interactive surface it explains the plain-text fallback.
- **Art-director workflow.** The plugin registers the model-invocable `image-studio-director` skill in the session's
  catalog: for motion design and web work it asks only the scene questions that change the result, quotes with
  `runware_models`, lets the person pick with `runware_choose`, and generates only with the approved `maxUsd`. It
  prefers cheap 1K drafts and stronger 2K/4K or GPT Image choices for final frames.
- **Clearer agent instructions.** Tool descriptions now point from `runware_models` to `runware_choose` and only then
  to `image_generate`; the Runware picker's guidance carries the director workflow for motion design, web design and
  drafts-versus-hero choices.
- **Icon refresh.** The plugin tile keeps the shared blue gradient of the plugin set and gains an AI sparkle plus a
  pale back ridge; the right-sidebar glyph uses the same drawing. The icon is still self-contained SVG.
- **Tests and packaging.** `test/host-check.mjs` covers clicking an option, custom/skipped answers, the
  no-question-surface fallback, and skill registration. `package.json`, CI syntax checks and both READMEs are updated.

## 0.5.0

- **Runware is a first-class provider and the new default.** Generate through Runware's task API with an async submit
  and `getResponse` polling, using the code from the author's image-generation skill (`taskType`, AIR, async delivery,
  cost). The curated menu covers Nano Banana 3 / 2.1 / 2 Lite, GPT Image 2.6 Flare and Sunburst, Kling IMAGE 4.0 and
  3.0, FLUX 3 Image Klein, Seedream 5.0 Flash and Recraft V4 Pro Vector.
- **A price menu before spending.** Each model has tiers, documented frames per aspect, per-image prices and batch
  totals. The page shows the estimate under the controls; the `runware_models` tool gives the agent the same table and
  asks it to present choices before generating. Fixed-price models are exact published estimates; token- and
  compute-billed models are marked as estimates and the reported cost is stored after the run.
- **Two keys, both write-only from the page.** Settings → Plugins → Image Studio has separate Runware and fal key
  fields, each stored through `ctx.credentials`; `POST /credentials` accepts only the configured references. The state
  route reports only `configured`, `source` and `writable`, never a value.
- **`image_generate` can use Runware or fal.** The Runware path requires an approved `maxUsd` and refuses an estimate
  above it before any network call. New parameters: `provider`, `resolution`, `format`, `maxUsd`; existing fal
  generation, the local ComfyUI provider, the library and montage all keep working.
- **Real SVG output.** The gallery accepts and safely serves `image/svg+xml` (sandbox CSP and `nosniff`), so Recraft
  V4 Pro Vector, Nano Banana 3 and GPT Image 2.6 SVG results are stored and browsable like any other image.
- **Qualified against DSH `0.3.0-rc.2`.** `engines.dsh` is `^0.3.0-rc.2`, optional peers cover the 0.3 line, and the
  compatibility file records the running core. The Runware client, task shaping, async polling, error scrubbing and
  stored-result path are covered by `test/runware-check.mjs`.

## 0.4.2

- **Works with DSH `0.2.2-rc.3`.** 0.4.1 already declared `engines.dsh` (`>=0.2.0-rc.1 <0.3.0`), so the 0.2.2 core
  admits the plugin without a version exemption; this release re-qualifies it against that core and records
  `0.2.2-rc.3` in `compatibility.json`. No API the plugin uses changed between `0.2.1-rc.2` and `0.2.2-rc.3`: the
  sidebar and layout slots, `sidebarRightTabs`, `ctx.tools`, `ctx.workspaceRegistry`, `ctx.credentials`, the
  `webServer` routes and `ctx.pluginManager.installBundle` all keep the shapes 0.4.1 was built against.
- No product behaviour changed: the page, the library switch, the local ComfyUI provider and the `image_generate`
  tool are the same as 0.4.1.

## 0.4.1

- **Works with DSH `0.2.1-rc.2` again.** The 0.2.1 core enforces the plugin's declared dsh requirements before it
  mounts a bundle: an optional peer range that stopped at `0.2.0-rc.2` made the whole plugin look incompatible and
  the core skipped it silently (no Images page, no sidebar entry). The manifest now declares `engines.dsh`
  (`>=0.2.0-rc.1 <0.3.0`), which is the core's own forward-compatible gate, and the optional peers were widened to
  the same `0.2.x` range. `compatibility.json` lists `0.2.1-rc.2` as the tested core.
- No product behaviour changed: the page, the library switch, the local ComfyUI provider and the `image_generate`
  tool are the same as 0.4.0.

## 0.4.0

- **The gallery can live in a project.** `librarySource: workspace` puts the media in `<project>/dsh-media[/<subfolder>]`,
  created on first use, while `config.json` always stays in the shared studio. The root is resolved per request, so
  switching needs no restart, and a project that no longer exists falls back to the shared studio instead of failing
  every route.
- **A library control and a card in the right panel.** The page header switches the source, sets an optional subfolder
  and shows the folder in use; next to Files, Terminal and Browser, **Project media** opens the same page through the
  sidebar's right-tab registry (`sidebarRightTabs`). A project that is a git repository and does not ignore the media
  folder yet gets an **Add dsh-media to .gitignore** button.
- **`image_generate` for the conversation.** The model can generate into the same library the page reads — `prompt`,
  `aspect`, `count` and an optional fal `model` — using the same generation code and the same library root. A failure
  throws a readable error instead of returning a value, and that text never carries the key or this machine's paths.
- **A local ComfyUI provider.** Generation can run on a server the person already started; the plugin downloads nothing
  — no models, no workflows, no custom nodes — and accepts only a loopback address, checked on save and again before
  every request. `GET /local/status` probes the server, `provider: "local"` on `POST /generate` runs the configured API
  graph, `count > 1` runs sequentially with different seeds, and results are stored as `local:<model file>`.
- **Packaging and coverage.** `CHANGELOG.md` and `workflow/*.json` ship in `files`, `test/local-check.mjs` covers the
  ComfyUI client, and `@deepseek-ai/dsh-tools` plus `@deepseek-ai/dsh-client-ui-sidebar-right` are declared as optional
  peers.
- New host routes: `GET /workspaces` (the project list from the workspace registry), `POST /gitignore`, `GET /local/status`,
  a `library` block in `/state` (`source`, `workspaces`, `workspace`, `subdir`, `root`, `git`, `ignored`), and `provider`
  on `POST /generate`.

## 0.2.0

- **Any fal model, not just the three built in.** The model picker has an **＋ Own model** /
  **＋ Своя модель** button: paste any fal endpoint slug (`owner/name`) and it is stored in the plugin's own
  settings, offered in the picker like a built-in, and selectable as the default. Up to 40 slugs, validated and
  deduplicated on the host, removable from the same panel.

## 0.1.4

- **Import by link.** The Gallery tab can download a direct `http(s)` link into the studio. The host fetches it
  server-side and refuses anything that is not a public-internet link, so the route cannot be used to probe the local
  network.

## 0.1.3

- **Self-update.** A new **Updates** section in the settings card asks GitHub for the branch revision, lists the recent
  commits, and hands the pinned commit to the harness plugin manager; a newer branch also surfaces an update button in
  the page header. With no plugin manager, the section prints the manual install spec instead.
- **New card icons** drawn from the same visual language as the plugin icon.

## 0.1.2

- **The running version is visible.** The page header and the settings card show the version the host actually loaded,
  which is what makes "did my update land?" answerable.

## 0.1.1

- **Card metadata and locales.** `locale/en.json` and `locale/ru.json` give the Plugins card its short title
  (**Image Studio**) and a description that credits the author; both files carry the same keys.
- **The `credentials` service is declared** in the plugin's `inject`, so the model list, saving the fal key and
  generation all work on a live harness.
- Host coverage grew to exercise the HTTP surface with fake credentials and a fake queue, and the icon SVG was redrawn.
- **Montage** (timeline tab, ffmpeg planning, normalize-then-concat assembly) landed in this line.

## 0.1.0

- First release: an **Images** page for DeepSeek Harness backed by fal.ai — a prompt bar over three text-to-image
  families, the on-disk gallery with favourites, search and filters, the lightbox, **Animate in Kling**
  image-to-video, starter templates, and the loopback HTTP surface that keeps the key and the files on the host side.
