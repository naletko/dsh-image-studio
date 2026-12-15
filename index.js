/**
 * dsh-image-studio — host half.
 *
 * The plugin turns Runware and fal.ai into one studio inside DeepSeek Harness:
 * one HTTP surface the Images page talks to, one on-disk gallery, and one place
 * where the provider keys live — the harness credential store, never a config
 * file and never a response body. Runware is the default provider.
 *
 * Surface (all under `/api/image-studio`, all loopback-only):
 *
 *   GET  /state                          catalogue, defaults, credential status, counts, library
 *   GET  /gallery?kind=&q=&favorite=     the index the page renders
 *   GET  /file?id=                       media bytes for one entry
 *   GET  /workspaces                     the projects the page may point the library at
 *   POST /credentials                    store or clear a configured provider key (write-only)
 *   POST /config                         non-secret defaults, including the library source
 *   POST /gitignore                      add `dsh-media/` to the chosen project's .gitignore
 *   GET  /local/status                   whether the configured ComfyUI answers
 *   POST /generate                       queue a text-to-image job (Runware, fal or local)
 *   POST /video                          queue an image-to-video (Kling) job
 *   GET  /job?id=                        job progress and results
 *   POST /favorite, POST /delete         gallery housekeeping
 *
 * The media root is resolved on every request rather than captured at mount, so
 * the library can be the shared studio or a folder inside a project without a
 * restart (see `lib/library.js`).
 *
 * A generation is submitted to the selected provider and polled by a background
 * task, so a request never blocks on rendering and the page can be closed and
 * reopened while the images are still coming.
 *
 * `POST /generate` also accepts `provider: "local"`, which runs the person's own
 * already-running ComfyUI instead of fal. That path downloads nothing, needs no
 * key, and talks only to the loopback address validated in `pickConfig` — the
 * client for it lives in `lib/local.js`.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
	ASPECTS,
	DEFAULT_IMAGE_MODEL,
	DEFAULT_VIDEO_MODEL,
	IMAGE_MODELS,
	TEMPLATES,
	VIDEO_DURATIONS,
	VIDEO_MODELS,
	buildVideoInput,
	clampCount,
	extractVideo,
	isKnownAspect,
	resolveModel,
} from './lib/catalog.js';
import { FalError, falKeyProblem, falWait, fetchBytes } from './lib/fal.js';
import {
	DEFAULT_RUNWARE_MODEL,
	RUNWARE_FORMATS,
	RUNWARE_PRICING_AS_OF,
	RUNWARE_PRICING_URL,
	estimateRunwareCost,
	normalizeRunwareFormat,
	publicRunwareModels,
	resolveRunwareModel,
	resolveRunwareTier,
} from './lib/runware-catalog.js';
import { RunwareError, runwareKeyProblem } from './lib/runware.js';
import { generateRunwareImages } from './lib/runware-generate.js';
import { IMAGE_DIRECTOR_SKILL } from './lib/director-skill.js';
import {
	UPDATE_CHECK_TTL_MS,
	describeUpdate,
	updateSpec,
} from './lib/update.js';
import {
	MONTAGE_ASPECTS,
	cleanup as cleanupMontage,
	newMontageId,
	planMontage,
	probeFfmpeg,
	resolveFfmpeg,
	runMontage,
	workDirectory as montageWorkDirectory,
} from './lib/montage.js';
import {
	addEntries,
	entryPath,
	extensionForMime,
	isSafeId,
	newId,
	pruneMissing,
	readIndex,
	removeEntry,
	setFavorite,
	studioRoot,
	writeEntryFile,
} from './lib/gallery.js';
import {
	LIBRARY_SOURCES,
	addGitignoreLine,
	isUsableWorkspace,
	listWorkspaces,
	resolveLibraryRoot,
	sanitizeLibrarySubdir,
	workspaceGitState,
} from './lib/library.js';
import {
	DEFAULT_LOCAL_STEPS,
	DEFAULT_LOCAL_URL,
	checkServer,
	generateLocalImages,
	isLocalComfyUrl,
	isWorkflowFile,
	localModelId,
	normalizeLocalUrl,
} from './lib/local.js';
import { attachImageGenerateTool, generateImages } from './lib/tool.js';

// The plan is deliberately narrow: `webServer` for the HTTP surface, and
// `credentials` because the provider keys are read and written through the
// harness credential seam. Declaring a service here is what makes reading it
// legal — Cordis throws `cannot get property "credentials" without inject`
// otherwise, which is exactly how the live desktop taught this plugin its lesson.
export const inject = ['webServer', 'credentials'];

/** Default credential reference holding the fal key. */
const DEFAULT_FAL_KEY_REF = 'FAL_API_KEY';

/** Default credential reference holding the Runware key. */
const DEFAULT_RUNWARE_KEY_REF = 'RUNWARE_API_KEY';

/** Credential references a caller may write through this plugin. */
const WRITABLE_REFS = new Set([DEFAULT_FAL_KEY_REF, DEFAULT_RUNWARE_KEY_REF]);

/** Largest request body accepted on the JSON routes. */
const MAX_BODY_BYTES = 256 * 1024;

/** Job records kept in memory; the media itself is on disk. */
const MAX_JOBS = 100;

/** How many endpoints of the user's own the model picker remembers. */
const MAX_CUSTOM_MODELS = 40;

/**
 * The workflow template shipped with the plugin.
 *
 * It is an API-format ComfyUI graph whose model file names are placeholders, so
 * the plugin never claims a weight file it does not ship — see `lib/local.js`.
 */
const SHIPPED_WORKFLOW = fileURLToPath(new URL('./workflow/qwen-image.json', import.meta.url));

/** Defaults for everything the profile patch may override. */
const DEFAULTS = {
	falKeyRef: DEFAULT_FAL_KEY_REF,
	runwareKeyRef: DEFAULT_RUNWARE_KEY_REF,
	defaultModel: DEFAULT_IMAGE_MODEL,
	defaultRunwareModel: DEFAULT_RUNWARE_MODEL,
	defaultRunwareResolution: '1K',
	defaultRunwareFormat: 'PNG',
	customModels: [],
	defaultAspect: '1:1',
	defaultCount: 1,
	imageTimeoutMs: 240000,
	runwareTimeoutMs: 300000,
	videoTimeoutMs: 900000,
	ffmpegPath: '',
	updateRepo: 'naletko/dsh-image-studio',
	updateCheck: true,
	librarySource: 'studio',
	libraryWorkspace: '',
	librarySubdir: '',
	// The local provider: where the person's ComfyUI listens, which graph to run,
	// and which weight files the graph's placeholders stand for. Nothing here is
	// downloaded, and nothing leaves loopback.
	provider: 'runware',
	localUrl: DEFAULT_LOCAL_URL,
	localWorkflow: SHIPPED_WORKFLOW,
	localModel: '',
	localClip: '',
	localVae: '',
	localSteps: DEFAULT_LOCAL_STEPS,
	localTimeoutMs: 300000,
};

/**
 * The plugin's own version, read once when the row mounts.
 *
 * A plugin installed from Git has no registry to ask, and "did my update land?"
 * is otherwise answered by reading files on disk — so the page shows the version
 * it is actually running.
 *
 * @returns the version string, or `0.0.0` when the manifest cannot be read.
 */
function readOwnVersion() {
	try {
		const manifest = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
		return typeof manifest.version === 'string' && manifest.version !== '' ? manifest.version : '0.0.0';
	} catch {
		return '0.0.0';
	}
}

/**
 * Mount the studio.
 *
 * @param ctx - the harness context.
 * @param config - the row's configuration from the profile patch.
 */
export function apply(ctx, config) {
	// The settings file lives in the shared studio and keeps living there: the
	// library may point into a project, but the switch that points it must not
	// travel with the project, or a person could never point it back.
	const settingsRoot = studioRoot();
	const version = readOwnVersion();
	const live = { ...DEFAULTS, ...pickConfig(loadStoredConfig(settingsRoot)), ...pickConfig(config) };

	/** In-memory job table: the page polls it, nothing else reads it. */
	const jobs = new Map();

	const sendJson = (res, status, body) => {
		const json = JSON.stringify(body);
		res.writeHead(status, {
			'Content-Type': 'application/json; charset=utf-8',
			'Content-Length': Buffer.byteLength(json),
			'Cache-Control': 'no-store',
		});
		res.end(json);
	};

	const readBody = (req) => new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on('data', (chunk) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				reject(new Error('Request body is too large'));
				req.destroy();
				return;
			}
			chunks.push(chunk);
		});
		req.on('end', () => {
			if (chunks.length === 0) {
				resolve({});
				return;
			}
			try {
				resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
			} catch (error) {
				reject(new Error(`Invalid JSON payload: ${error.message}`));
			}
		});
		req.on('error', reject);
	});

	/**
	 * The credential service, when this deployment mounts one.
	 *
	 * Reading an undeclared service throws in Cordis, and a deployment without a
	 * credential store should still get the gallery and the montage, so the read
	 * is guarded: an absent seam degrades to "no key configured here" instead of
	 * failing every route.
	 */
	const credentials = () => {
		try {
			return ctx.credentials;
		} catch {
			return undefined;
		}
	};

	/**
	 * Whether ffmpeg is usable, probed once per process: the montage action is
	 * hidden rather than offered when the machine cannot run it.
	 */
	let ffmpegProbe;
	const ffmpegInfo = async () => {
		if (ffmpegProbe === undefined) {
			ffmpegProbe = probeFfmpeg({ executable: resolveFfmpeg({ override: live.ffmpegPath }) })
				.catch((error) => ({ ok: false, version: undefined, message: error instanceof Error ? error.message : String(error) }));
		}
		return ffmpegProbe;
	};

	/**
	 * The harness plugin manager, when this deployment mounts one.
	 *
	 * The upgrade is handed to it rather than run here: the manager owns pnpm,
	 * the profile lock, and the rollback of a failed install, and a plugin that
	 * replaced its own files would be guessing at all three.
	 */
	let pluginManager;
	ctx.inject(['pluginManager'], (scope) => {
		pluginManager = scope.pluginManager;
		return () => {
			pluginManager = undefined;
		};
	});

	/**
	 * The workspace registry, when this deployment mounts one.
	 *
	 * It is optional for the same reason the plugin manager is: a composition
	 * without projects still gets the shared studio, and `/workspaces` answers
	 * `supported: false` rather than failing.
	 */
	let workspaceRegistry;
	ctx.inject(['workspaceRegistry'], (scope) => {
		workspaceRegistry = scope.workspaceRegistry;
		return () => {
			workspaceRegistry = undefined;
		};
	});

	/**
	 * The media root for the configuration as it stands right now.
	 *
	 * Resolved per call, never once at mount: `POST /config` can switch the
	 * source between two requests, and a route that captured a root would keep
	 * writing into the folder the person just left.
	 *
	 * @returns the absolute library directory.
	 */
	const libraryRoot = () => resolveLibraryRoot(live);

	/**
	 * What the page needs to explain where media is going.
	 *
	 * @param root - the library root already resolved for this request.
	 * @returns the `library` block of `/state`.
	 */
	const libraryBlock = (root) => {
		const { supported, workspaces } = listWorkspaces(workspaceRegistry);
		const workspace = typeof live.libraryWorkspace === 'string' ? live.libraryWorkspace : '';
		const subdir = typeof live.librarySubdir === 'string' ? live.librarySubdir : '';
		const { git, ignored } = workspaceGitState(workspace);
		return { supported, source: live.librarySource, workspaces, workspace, subdir, root, git, ignored };
	};

	/** Last check result, kept so a page reopen does not re-ask GitHub. */
	let updateCache;
	/** The upgrade this process started, if any. */
	let lastUpdate;

	/**
	 * Ask GitHub what the branch holds.
	 *
	 * @param options.force - ignore the cache.
	 * @returns the payload the page renders.
	 */
	const checkForUpdate = async ({ force = false } = {}) => {
		if (!force && updateCache !== undefined && Date.now() - updateCache.at < UPDATE_CHECK_TTL_MS) return updateCache.payload;
		const repository = live.updateRepo;
		const manifestResponse = await fetch(`https://raw.githubusercontent.com/${repository}/main/package.json`, {
			headers: { 'user-agent': `dsh-image-studio/${version}` },
			signal: AbortSignal.timeout(10000),
		});
		if (!manifestResponse.ok) throw new Error(`Cannot reach ${repository} on GitHub (HTTP ${manifestResponse.status})`);
		const manifest = await manifestResponse.json();

		let commits;
		try {
			const commitsResponse = await fetch(`https://api.github.com/repos/${repository}/commits?per_page=6`, {
				headers: { accept: 'application/vnd.github+json', 'user-agent': `dsh-image-studio/${version}` },
				signal: AbortSignal.timeout(10000),
			});
			if (commitsResponse.ok) commits = await commitsResponse.json();
		} catch {
			// The note is a convenience: a rate-limited API still leaves a usable check.
		}

		const payload = describeUpdate({ repository, current: version, latest: manifest?.version, commits });
		updateCache = { at: Date.now(), payload };
		return payload;
	};

	/**
	 * Resolve a key: the credential store first, the launch environment last.
	 * The value is read per call, so rotating the key needs no restart.
	 *
	 * @param ref - credential reference name.
	 * @returns `{ value, source }`; value is empty when nothing is configured.
	 */
	const resolveCredential = async (ref) => {
		const service = credentials();
		if (service !== undefined && typeof service.resolve === 'function') {
			try {
				const hit = await service.resolve(ref);
				if (hit !== undefined && typeof hit.value === 'string' && hit.value !== '') {
					return { value: hit.value, source: hit.source ?? 'store' };
				}
			} catch {
				// A broken store falls through to the environment rather than
				// failing a call that only needed a key.
			}
		}
		const fromEnv = typeof process.env[ref] === 'string' ? process.env[ref].trim() : '';
		return { value: fromEnv, source: fromEnv === '' ? undefined : 'env' };
	};
	const resolveFalKey = () => resolveCredential(live.falKeyRef);
	const resolveRunwareKey = () => resolveCredential(live.runwareKeyRef);

	/**
	 * Report whether a key is set, where it came from, and whether this plugin
	 * may write it — never the value itself.
	 *
	 * @param ref - credential reference name.
	 * @returns `{ configured, source, writable }`.
	 */
	const describeKey = async (ref) => {
		const service = credentials();
		if (service !== undefined && typeof service.describe === 'function') {
			try {
				const info = await service.describe(ref);
				if (info !== undefined && info.configured === true) {
					return { configured: true, source: info.source ?? 'store', writable: info.writable === true };
				}
			} catch {
				// Reported as unconfigured below, which is what the page acts on.
			}
		}
		const fromEnv = typeof process.env[ref] === 'string' && process.env[ref].trim() !== '';
		return { configured: fromEnv, source: fromEnv ? 'env' : undefined, writable: fromEnv ? false : service !== undefined };
	};

	/** Both credential statuses the page and the tools need. */
	const credentialSummary = async () => ({
		fal: await describeKey(live.falKeyRef),
		runware: await describeKey(live.runwareKeyRef),
	});

	// The in-chat model picker is only useful when this composition mounts the
	// Harness's interactive question surface. Keep it optional: a profile
	// without it still gets the page, the tools and the plain-text fallback.
	let userQuestions;
	ctx.inject(['userQuestions'], (scope) => {
		userQuestions = scope.userQuestions;
		return () => {
			userQuestions = undefined;
		};
	});

	// The model-facing half: a person asks for a picture in the conversation and
	// it lands in the library the page reads. The tool registry is optional, so
	// the attachment goes through `ctx.inject`: a composition without `tools`
	// registers no tool and the page keeps working.
	attachImageGenerateTool(ctx, {
		live,
		resolveFalKey,
		resolveRunwareKey,
		resolveRoot: libraryRoot,
		resolveUserQuestions: () => userQuestions,
	});

	// The art-director workflow is an embedded skill, so a plugin update brings
	// it to every machine without a separate filesystem install.
	ctx.inject(['skills'], (scope) => {
		scope.effect(
			() => scope.skills.register(IMAGE_DIRECTOR_SKILL),
			'image-studio: skill image-studio-director',
		);
	});

	/**
	 * Store or clear one key through the credential seam.
	 *
	 * @param ref - credential reference; only the two configured refs are writable.
	 * @param value - the key, or an empty string to clear it.
	 */
	const writeKey = async (ref, value) => {
		if (ref !== live.falKeyRef && ref !== live.runwareKeyRef) {
			throw new Error('This plugin does not write that credential reference');
		}
		const service = credentials();
		if (service === undefined || typeof service.set !== 'function') {
			throw new Error('This deployment has no credential store, so the key cannot be saved from here');
		}
		const trimmed = String(value ?? '').trim();
		if (trimmed === '') await service.unset(ref);
		else await service.set(ref, trimmed);
		return credentialSummary();
	};

	/** Add one job and keep the table bounded. */
	const createJob = (job) => {
		jobs.set(job.id, job);
		while (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value);
		return job;
	};

	/**
	 * Store one downloaded medium under a fresh id.
	 *
	 * @param root - the library root the request resolved.
	 * @param meta - gallery fields except the id, extension, mime, and byte count.
	 * @param bytes - the media itself.
	 * @param contentType - type reported by the provider or the download.
	 * @param fallbackExt - extension used when the type is unknown.
	 * @returns the stored entry.
	 */
	const storeMedia = (root, meta, bytes, contentType, fallbackExt) => writeEntryFile(root, {
		id: newId(),
		bytes,
		ext: extensionForMime(contentType, fallbackExt),
		meta,
	});

	/**
	 * Run one text-to-image job: submit, poll, download every produced image,
	 * append them to the gallery, and report progress as the queue moves.
	 *
	 * The work itself lives in `lib/tool.js` — the same function the
	 * `image_generate` chat tool calls — so the page and the tool can never
	 * drift into two generation paths. This wrapper only keeps the job record
	 * the page polls up to date.
	 *
	 * @param job - the job record.
	 * @param root - the library root the request resolved; the job keeps writing
	 *   there even if the configuration changes while it runs.
	 */
	const runImageJob = async (job, root) => {
		try {
			const result = await generateImages({ live, resolveFalKey, resolveRoot: () => root }, {
				prompt: job.request.prompt,
				model: job.request.model,
				aspect: job.request.aspect,
				count: job.request.count,
				quality: job.request.quality,
				resolution: job.request.resolution,
				seed: job.request.seed,
			}, {
				onStart: () => { job.status = 'running'; },
				onProgress: (progress) => {
					job.queuePosition = progress.queuePosition;
					job.providerStatus = progress.status;
					job.requestId = progress.requestId;
				},
			});

			job.request.model = result.model.id;
			job.request.aspect = result.aspect;
			job.request.count = result.count;
			job.items = result.entries;
			job.status = 'done';
		} catch (error) {
			job.status = 'error';
			job.error = describeError(error);
		}
	};

	/**
	 * Run one Runware text-to-image job.
	 *
	 * The Runware client and gallery writer live in `lib/runware-generate.js`,
	 * the same function the chat tools call, so the page and the agent cannot
	 * drift into two request shapes or two libraries.
	 *
	 * @param job - the job record.
	 * @param root - the library root the request resolved.
	 */
	const runRunwareImageJob = async (job, root) => {
		try {
			const result = await generateRunwareImages({ live, resolveRunwareKey, resolveRoot: () => root }, job.request, {
				onStart: () => { job.status = 'running'; },
				onProgress: (progress) => {
					job.providerStatus = progress.status;
					job.requestId = progress.requestId;
					if (Number.isFinite(progress.progress)) job.progress = progress.progress;
				},
			});

			job.request.model = result.model.id;
			job.request.resolution = result.tier.id;
			job.request.format = result.format;
			job.request.aspect = result.aspect;
			job.request.count = result.count;
			job.items = result.entries;
			job.costUsd = result.reportedCost;
			job.status = 'done';
		} catch (error) {
			job.status = 'error';
			job.error = describeError(error);
		}
	};

	/**
	 * Run one local text-to-image job against the person's own ComfyUI.
	 *
	 * The whole path lives in `lib/local.js` — template, queue, history, `/view` —
	 * and the bytes land in the same gallery through the same `lib/gallery.js`
	 * calls the fal path uses, so a local result is browsable, favouritable and
	 * deletable exactly like any other. No key is read here: a local server has
	 * no such thing.
	 *
	 * @param job - the job record.
	 * @param root - the library root the request resolved.
	 */
	const runLocalImageJob = async (job, root) => {
		try {
			const result = await generateLocalImages({ live, resolveRoot: () => root }, {
				prompt: job.request.prompt,
				aspect: job.request.aspect,
				count: job.request.count,
				seed: job.request.seed,
			}, {
				onStart: () => { job.status = 'running'; },
				onProgress: (progress) => {
					job.providerStatus = progress.status;
					job.requestId = progress.requestId;
				},
			});

			job.request.model = result.model.id;
			job.request.count = result.count;
			job.items = result.entries;
			job.status = 'done';
		} catch (error) {
			job.status = 'error';
			job.error = describeError(error);
		}
	};

	/**
	 * Run one video job. An image-to-video endpoint receives the chosen still as
	 * a data URI, which is how fal accepts a local file without an upload step.
	 *
	 * @param job - the job record.
	 * @param root - the library root the request resolved.
	 */
	const runVideoJob = async (job, root) => {
		try {
			const key = await resolveFalKey();
			const problem = falKeyProblem(key.value);
			if (problem !== undefined) throw new FalError(problem, 'fal-key-missing');

			const model = resolveModel(job.request.model, 'video');
			let dataUri;
			if (model.needsImage) {
				const entry = readIndex(root).items.find((item) => item.id === job.request.id);
				if (entry === undefined) throw new Error('That image is no longer in the gallery');
				const bytes = fs.readFileSync(entryPath(root, entry));
				dataUri = `data:${entry.mime};base64,${bytes.toString('base64')}`;
			}

			const input = buildVideoInput({
				model,
				prompt: job.request.prompt,
				aspect: job.request.aspect,
				duration: job.request.duration,
				imageDataUri: dataUri,
			});

			job.status = 'running';
			const result = await falWait({
				slug: model.id,
				input,
				apiKey: key.value,
				timeoutMs: live.videoTimeoutMs,
				pollIntervalMs: 4000,
				onProgress: (progress) => {
					job.queuePosition = progress.queuePosition;
					job.providerStatus = progress.status;
					job.requestId = progress.requestId;
				},
			});

			const video = extractVideo(result);
			if (video === undefined) throw new FalError('fal finished without returning a video.', 'fal-empty-result');

			const fetched = await fetchBytes(video.url);
			const entry = storeMedia(root, {
				createdAt: Date.now(),
				index: 0,
				kind: 'video',
				prompt: job.request.prompt ?? '',
				model: model.id,
				modelLabel: model.label,
				aspect: job.request.aspect,
				duration: job.request.duration,
				sourceImageId: job.request.id,
				sourceUrl: video.url,
			}, fetched.bytes, video.contentType ?? fetched.contentType, 'mp4');
			addEntries(root, [entry]);
			job.items = [entry];
			job.status = 'done';
		} catch (error) {
			job.status = 'error';
			job.error = describeError(error);
		}
	};

	/**
	 * Run one montage: normalize every chosen entry into a uniform clip, join
	 * them, and store the result in the gallery like any other video.
	 *
	 * @param job - the job record.
	 * @param root - the library root the request resolved.
	 */
	const runMontageJob = async (job, root) => {
		const workDir = montageWorkDirectory(root, job.id);
		try {
			const executable = resolveFfmpeg({ override: live.ffmpegPath });
			const probe = await ffmpegInfo();
			if (probe.ok !== true) {
				throw new Error(`ffmpeg is not available on this machine${probe.message ? `: ${probe.message}` : ''}`);
			}

			const index = readIndex(root);
			const chosen = job.request.ids
				.map((id) => index.items.find((item) => item.id === id))
				.filter((entry) => entry !== undefined);
			if (chosen.length === 0) throw new Error('Pick at least one clip or still to assemble');

			fs.mkdirSync(workDir, { recursive: true });
			const plan = planMontage({
				segments: chosen.map((entry) => ({
					file: entryPath(root, entry),
					kind: entry.kind === 'image' ? 'image' : 'video',
					duration: entry.kind === 'image' ? job.request.stillSeconds : undefined,
				})),
				aspect: job.request.aspect,
				output: path.join(workDir, `montage-${job.id}.mp4`),
				workDir,
			});

			job.status = 'running';
			job.totalSteps = plan.steps.length;
			const result = await runMontage({
				plan,
				executable,
				onProgress: (progress) => {
					job.step = progress.step;
					job.totalSteps = progress.total;
					job.stepLabel = progress.label;
				},
			});

			const entry = storeMedia(root, {
				createdAt: Date.now(),
				index: 0,
				kind: 'video',
				prompt: job.request.ids.length > 0 ? (chosen[0].prompt ?? '') : '',
				model: 'ffmpeg-montage',
				modelLabel: 'Montage',
				aspect: job.request.aspect,
				sourceImageId: chosen[0].id,
				segmentIds: chosen.map((item) => item.id),
			}, fs.readFileSync(result.output), 'video/mp4', 'mp4');
			addEntries(root, [entry]);
			job.items = [entry];
			job.status = 'done';
		} catch (error) {
			job.status = 'error';
			job.error = describeError(error);
		} finally {
			cleanupMontage(workDir);
		}
	};

	ctx.effect(() => ctx.webServer.register({
		kind: 'prefix',
		path: '/api/image-studio',
		handler: async (req, res) => {
			const url = new URL(req.url, 'http://127.0.0.1');
			const route = url.pathname.slice('/api/image-studio'.length) || '/';
			const method = req.method ?? 'GET';

			// Every route here can read a person's media or spend their credits,
			// so the whole surface answers loopback callers only.
			if (!isLocalRequest(req)) {
				sendJson(res, 403, { ok: false, error: 'This endpoint only answers requests from this machine' });
				return;
			}

			try {
				// Resolved once per request from the configuration as it stands now,
				// so switching the library source needs no restart.
				const root = libraryRoot();

				if (route === '/state' && method === 'GET') {
					const index = pruneMissing(root);
					sendJson(res, 200, {
						ok: true,
						version,
						config: {
							falKeyRef: live.falKeyRef,
							runwareKeyRef: live.runwareKeyRef,
							defaultModel: live.defaultModel,
							defaultRunwareModel: live.defaultRunwareModel,
							defaultRunwareResolution: live.defaultRunwareResolution,
							defaultRunwareFormat: live.defaultRunwareFormat,
							defaultAspect: live.defaultAspect,
							defaultCount: live.defaultCount,
							customModels: Array.isArray(live.customModels) ? live.customModels : [],
							provider: live.provider,
							localUrl: live.localUrl,
							localWorkflow: live.localWorkflow,
							localModel: live.localModel,
							localClip: live.localClip,
							localVae: live.localVae,
							localSteps: live.localSteps,
							localTimeoutMs: live.localTimeoutMs,
							runwareTimeoutMs: live.runwareTimeoutMs,
						},
						catalog: {
							imageModels: [...IMAGE_MODELS, ...customModelEntries(live)],
							builtinImageModels: IMAGE_MODELS,
							runwareModels: publicRunwareModels(),
							videoModels: VIDEO_MODELS,
							aspects: ASPECTS,
							durations: VIDEO_DURATIONS,
							templates: TEMPLATES,
							montageAspects: Object.keys(MONTAGE_ASPECTS),
							defaultImageModel: DEFAULT_IMAGE_MODEL,
							defaultRunwareModel: DEFAULT_RUNWARE_MODEL,
							defaultVideoModel: DEFAULT_VIDEO_MODEL,
							runwarePricingAsOf: RUNWARE_PRICING_AS_OF,
							runwarePricingUrl: RUNWARE_PRICING_URL,
						},
						credentials: await credentialSummary(),
						storage: { root },
						library: libraryBlock(root),
						tools: { ffmpeg: await ffmpegInfo() },
						stats: summarize(index.items),
					});
					return;
				}

				if (route === '/local/status' && method === 'GET') {
					// The probe never throws and never blocks for long: a machine
					// with ComfyUI switched off answers `reachable: false` with a
					// reason, and the page keeps its fal path untouched. `ok` here
					// means "this route answered", not "the server is up".
					const status = await checkServer(live.localUrl);
					sendJson(res, 200, { ok: true, ...status });
					return;
				}

				if (route === '/workspaces' && method === 'GET') {
					// The registry is optional; an absent one answers a valid
					// "not supported" rather than failing the page.
					const { supported, workspaces } = listWorkspaces(workspaceRegistry);
					sendJson(res, 200, {
						ok: true,
						supported,
						workspaces,
						source: live.librarySource,
						workspace: typeof live.libraryWorkspace === 'string' ? live.libraryWorkspace : '',
						subdir: typeof live.librarySubdir === 'string' ? live.librarySubdir : '',
						root,
					});
					return;
				}

				if (route === '/gallery' && method === 'GET') {
					const index = pruneMissing(root);
					const kind = url.searchParams.get('kind') ?? '';
					const favorite = url.searchParams.get('favorite') === 'true';
					const query = (url.searchParams.get('q') ?? '').trim().toLowerCase();
					const items = index.items.filter((item) => {
						if ((kind === 'image' || kind === 'video') && item.kind !== kind) return false;
						if (favorite && item.favorite !== true) return false;
						if (query !== '') {
							const haystack = `${item.prompt ?? ''} ${item.modelLabel ?? ''} ${item.model ?? ''}`.toLowerCase();
							if (!haystack.includes(query)) return false;
						}
						return true;
					});
					sendJson(res, 200, { ok: true, items: items.map(publicEntry) });
					return;
				}

				if (route === '/file' && method === 'GET') {
					const id = url.searchParams.get('id') ?? '';
					const entry = readIndex(root).items.find((item) => item.id === id);
					if (entry === undefined) {
						sendJson(res, 404, { ok: false, error: 'No such media' });
						return;
					}
					const file = entryPath(root, entry);
					if (!fs.existsSync(file)) {
						sendJson(res, 404, { ok: false, error: 'That file is missing from disk' });
						return;
					}
					const stat = fs.statSync(file);
					// Generated SVG is active content. It is served as an image from a
					// sandboxed origin (the browser's <img> does not run scripts), and
					// a CSP header keeps a direct visit to this URL inert as well.
					const svg = entry.mime === 'image/svg+xml';
					res.writeHead(200, {
						'Content-Type': entry.mime,
						'Content-Length': stat.size,
						'Cache-Control': 'private, max-age=60',
						'X-Content-Type-Options': 'nosniff',
						...(svg ? {
							'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
							'Content-Disposition': 'inline',
						} : {}),
					});
					fs.createReadStream(file).pipe(res);
					return;
				}

				if (route === '/credentials' && method === 'POST') {
					const body = await readBody(req);
					const requested = typeof body.ref === 'string' && body.ref.trim() !== '' ? body.ref.trim() : live.falKeyRef;
					if (requested !== live.falKeyRef && requested !== live.runwareKeyRef) {
						sendJson(res, 400, {
							ok: false,
							error: `This plugin only stores its configured key refs (${live.falKeyRef}, ${live.runwareKeyRef}); defaults are ${[...WRITABLE_REFS].join(', ')}`,
						});
						return;
					}
					const summary = await writeKey(requested, body.value);
					sendJson(res, 200, { ok: true, ref: requested, credentials: summary });
					return;
				}

				if (route === '/config' && method === 'POST') {
					const body = await readBody(req);
					if (typeof body.defaultModel === 'string' && resolveModel(body.defaultModel, 'image') !== undefined) {
						live.defaultModel = body.defaultModel;
					}
					if (typeof body.defaultRunwareModel === 'string') {
						const preferred = resolveRunwareModel(body.defaultRunwareModel);
						if (preferred !== undefined) {
							live.defaultRunwareModel = preferred.id;
							if (!preferred.tiers.some((tier) => tier.id === live.defaultRunwareResolution)) {
								live.defaultRunwareResolution = preferred.defaultTier;
							}
							if (!preferred.formats.includes(live.defaultRunwareFormat)) {
								live.defaultRunwareFormat = preferred.defaultFormat;
							}
						}
					}
					if (typeof body.defaultRunwareResolution === 'string') {
						const preferred = resolveRunwareModel(live.defaultRunwareModel);
						if (preferred?.tiers.some((tier) => tier.id === body.defaultRunwareResolution)) {
							live.defaultRunwareResolution = body.defaultRunwareResolution;
						}
					}
					if (typeof body.defaultRunwareFormat === 'string') {
						const preferred = resolveRunwareModel(live.defaultRunwareModel);
						const format = body.defaultRunwareFormat.trim().toUpperCase();
						if (preferred?.formats.includes(format)) live.defaultRunwareFormat = format;
					}
					if (typeof body.defaultAspect === 'string' && isKnownAspect(body.defaultAspect)) live.defaultAspect = body.defaultAspect;
					if (body.defaultCount !== undefined) live.defaultCount = clampCount(body.defaultCount, live.defaultCount);
					// The list is replaced wholesale: the page sends what should remain,
					// so adding and removing a model are the same request.
					if (body.customModels !== undefined) live.customModels = sanitizeCustomModels(body.customModels);
					if (typeof body.defaultModel === 'string' && live.customModels.includes(body.defaultModel) === false && resolveModel(body.defaultModel, 'image')?.custom === true) {
						live.customModels = sanitizeCustomModels([...live.customModels, body.defaultModel]);
					}
					// The library keys go through the same validation as the profile
					// patch: an invalid source, project, or subdirectory is dropped
					// and the previous value stands, so a bad request can never move
					// the gallery somewhere unexpected.
					Object.assign(live, pickConfig({
						librarySource: body.librarySource,
						libraryWorkspace: body.libraryWorkspace,
						librarySubdir: body.librarySubdir,
					}));
					// The local provider's keys are validated the same way. An address
					// that is not http(s) on loopback is dropped rather than stored,
					// and the answer below shows the value that actually stands — which
					// is how the page can tell the person their URL was refused.
					Object.assign(live, pickConfig({
						provider: body.provider,
						localUrl: body.localUrl,
						localWorkflow: body.localWorkflow,
						localModel: body.localModel,
						localClip: body.localClip,
						localVae: body.localVae,
						localSteps: body.localSteps,
						localTimeoutMs: body.localTimeoutMs,
					}));
					writeStoredConfig(settingsRoot, pickConfig(live));
					sendJson(res, 200, {
						ok: true,
						config: {
							falKeyRef: live.falKeyRef,
							runwareKeyRef: live.runwareKeyRef,
							defaultModel: live.defaultModel,
							defaultRunwareModel: live.defaultRunwareModel,
							defaultRunwareResolution: live.defaultRunwareResolution,
							defaultRunwareFormat: live.defaultRunwareFormat,
							defaultAspect: live.defaultAspect,
							defaultCount: live.defaultCount,
							customModels: Array.isArray(live.customModels) ? live.customModels : [],
							librarySource: live.librarySource,
							libraryWorkspace: live.libraryWorkspace,
							librarySubdir: live.librarySubdir,
							provider: live.provider,
							localUrl: live.localUrl,
							localWorkflow: live.localWorkflow,
							localModel: live.localModel,
							localClip: live.localClip,
							localVae: live.localVae,
							localSteps: live.localSteps,
							localTimeoutMs: live.localTimeoutMs,
							runwareTimeoutMs: live.runwareTimeoutMs,
						},
					});
					return;
				}

				if (route === '/gitignore' && method === 'POST') {
					// Only a project the person explicitly points the library at is
					// ever touched, and only when it is already a git repository.
					const workspace = typeof live.libraryWorkspace === 'string' ? live.libraryWorkspace : '';
					if (workspace === '') {
						sendJson(res, 200, { ok: true, changed: false, reason: 'no-workspace-selected' });
						return;
					}
					const result = addGitignoreLine(workspace);
					sendJson(res, result.ok ? 200 : 400, result);
					return;
				}

				if (route === '/update' && method === 'GET') {
					if (live.updateCheck !== true) {
						sendJson(res, 200, { ok: true, enabled: false, current: version, repository: live.updateRepo });
						return;
					}
					const payload = await checkForUpdate({ force: url.searchParams.get('force') === '1' });
					sendJson(res, 200, {
						ok: true,
						enabled: true,
						...payload,
						manager: pluginManager !== undefined,
						progress: lastUpdate,
					});
					return;
				}

				if (route === '/update/apply' && method === 'POST') {
					const payload = await checkForUpdate({ force: true });
					if (typeof payload.sha !== 'string' || payload.sha === '') {
						sendJson(res, 409, { ok: false, error: 'GitHub did not report a revision to install' });
						return;
					}
					if (pluginManager === undefined || typeof pluginManager.installBundle !== 'function') {
						sendJson(res, 409, {
							ok: false,
							error: 'This deployment has no plugin manager, so update from Plugins → Add plugin',
							spec: payload.spec,
						});
						return;
					}

					// The spec is built from the configured repository and a validated
					// hash — never from the request — so a caller cannot ask pnpm for
					// something else.
					const spec = updateSpec(live.updateRepo, payload.sha);
					lastUpdate = { at: Date.now(), spec, status: 'running' };
					void Promise.resolve()
						.then(() => pluginManager.installBundle(spec, { requestId: `image-studio-update-${Date.now().toString(36)}` }))
						.then((outcome) => {
							lastUpdate = { at: Date.now(), spec, status: 'done', outcome: summarizeOutcome(outcome) };
						})
						.catch((error) => {
							lastUpdate = { at: Date.now(), spec, status: 'error', error: describeError(error) };
						});
					sendJson(res, 202, { ok: true, started: true, spec });
					return;
				}

				if (route === '/generate' && method === 'POST') {
					const body = await readBody(req);
					const prompt = String(body.prompt ?? '').trim();
					if (prompt === '') {
						sendJson(res, 400, { ok: false, error: 'Write a prompt first' });
						return;
					}
					const aspect = isKnownAspect(body.aspect) ? body.aspect : live.defaultAspect;
					const seed = Number.isInteger(body.seed) ? body.seed : undefined;
					const provider = typeof body.provider === 'string' && body.provider !== '' ? body.provider : live.provider;

					// The local provider runs the person's own graph on the person's
					// own server: there is no fal endpoint to resolve, no key to read,
					// and the model file comes from the row configuration. Anything
					// other than an explicit `local` stays on the fal path.
					if (provider === 'local') {
						const job = createJob({
							id: newJobId(),
							kind: 'image',
							status: 'queued',
							createdAt: Date.now(),
							request: {
								provider: 'local',
								prompt,
								model: localModelId(live.localModel),
								aspect,
								count: clampCount(body.count, 1),
								seed,
							},
							items: [],
						});
						void runLocalImageJob(job, root);
						sendJson(res, 202, { ok: true, job: publicJob(job) });
						return;
					}

					if (provider === 'runware') {
						const model = resolveRunwareModel(body.model ?? live.defaultRunwareModel);
						if (model === undefined) {
							sendJson(res, 400, { ok: false, error: 'Unknown Runware model. Ask for the Runware model menu first.' });
							return;
						}
						const tier = resolveRunwareTier(model, body.resolution ?? live.defaultRunwareResolution);
						const format = normalizeRunwareFormat(model, body.format ?? live.defaultRunwareFormat);
						const count = model.supportsCount === false
							? 1
							: clampCount(body.count, model.defaultCount ?? live.defaultCount);
						const estimate = estimateRunwareCost(model, tier, count);
						const job = createJob({
							id: newJobId(),
							kind: 'image',
							status: 'queued',
							createdAt: Date.now(),
							request: {
								provider: 'runware',
								prompt,
								model: model.id,
								aspect,
								count,
								resolution: tier.id,
								format,
								seed,
							},
							estimate,
							items: [],
						});
						void runRunwareImageJob(job, root);
						sendJson(res, 202, { ok: true, job: publicJob(job) });
						return;
					}

					if (provider !== 'fal') {
						sendJson(res, 400, { ok: false, error: 'Unknown image provider' });
						return;
					}

					const model = resolveModel(body.model ?? live.defaultModel, 'image');
					if (model === undefined) {
						sendJson(res, 400, { ok: false, error: 'Unknown image model' });
						return;
					}
					const job = createJob({
						id: newJobId(),
						kind: 'image',
						status: 'queued',
						createdAt: Date.now(),
						request: {
							provider: 'fal',
							prompt,
							model: model.id,
							aspect,
							count: clampCount(body.count, model.defaultCount ?? live.defaultCount),
							quality: typeof body.quality === 'string' ? body.quality : undefined,
							resolution: typeof body.resolution === 'string' ? body.resolution : undefined,
							seed,
						},
						items: [],
					});
					void runImageJob(job, root);
					sendJson(res, 202, { ok: true, job: publicJob(job) });
					return;
				}

				if (route === '/video' && method === 'POST') {
					const body = await readBody(req);
					const model = resolveModel(body.model ?? DEFAULT_VIDEO_MODEL, 'video');
					if (model === undefined) {
						sendJson(res, 400, { ok: false, error: 'Unknown video model' });
						return;
					}
					const sourceId = String(body.id ?? '');
					if (model.needsImage && !isSafeId(sourceId)) {
						sendJson(res, 400, { ok: false, error: 'Pick an image from the gallery first' });
						return;
					}
					const job = createJob({
						id: newJobId(),
						kind: 'video',
						status: 'queued',
						createdAt: Date.now(),
						request: {
							id: model.needsImage ? sourceId : undefined,
							prompt: String(body.prompt ?? '').trim(),
							model: model.id,
							aspect: isKnownAspect(body.aspect) ? body.aspect : live.defaultAspect,
							duration: VIDEO_DURATIONS.includes(String(body.duration)) ? String(body.duration) : '5',
						},
						items: [],
					});
					void runVideoJob(job, root);
					sendJson(res, 202, { ok: true, job: publicJob(job) });
					return;
				}

				if (route === '/montage' && method === 'POST') {
					const body = await readBody(req);
					const ids = Array.isArray(body.ids)
						? body.ids.filter((id) => typeof id === 'string' && isSafeId(id))
						: [];
					if (ids.length === 0) {
						sendJson(res, 400, { ok: false, error: 'Pick at least one clip or still to assemble' });
						return;
					}
					if (ids.length > 40) {
						sendJson(res, 400, { ok: false, error: 'A montage takes at most 40 segments' });
						return;
					}
					const aspect = typeof body.aspect === 'string' && MONTAGE_ASPECTS[body.aspect] !== undefined
						? body.aspect
						: '9:16';
					const job = createJob({
						id: newJobId(),
						kind: 'montage',
						status: 'queued',
						createdAt: Date.now(),
						request: {
							ids,
							aspect,
							stillSeconds: Number.isFinite(body.stillSeconds) ? body.stillSeconds : undefined,
						},
						items: [],
					});
					void runMontageJob(job, root);
					sendJson(res, 202, { ok: true, job: publicJob(job) });
					return;
				}

				if (route === '/job' && method === 'GET') {
					const job = jobs.get(url.searchParams.get('id') ?? '');
					if (job === undefined) {
						sendJson(res, 404, { ok: false, error: 'No such job' });
						return;
					}
					sendJson(res, 200, { ok: true, job: publicJob(job) });
					return;
				}

				if (route === '/favorite' && method === 'POST') {
					const body = await readBody(req);
					const updated = setFavorite(root, String(body.id ?? ''), body.favorite === true);
					if (updated === undefined) {
						sendJson(res, 404, { ok: false, error: 'No such entry' });
						return;
					}
					sendJson(res, 200, { ok: true, item: publicEntry(updated) });
					return;
				}

				if (route === '/delete' && method === 'POST') {
					const body = await readBody(req);
					const removed = removeEntry(root, String(body.id ?? ''));
					sendJson(res, 200, { ok: true, removed });
					return;
				}

				if (route === '/import' && method === 'POST') {
					const body = await readBody(req);
					const url = String(body.url ?? '').trim();
					try {
						assertPublicMediaUrl(url);
					} catch (error) {
						sendJson(res, 400, { ok: false, error: describeError(error) });
						return;
					}
					const fetched = await fetchBytes(url);
					const looksVideo = String(fetched.contentType ?? '').startsWith('video/')
						|| /\.(mp4|webm|mov)(\?|$)/i.test(url);
					const entry = storeMedia(root, {
						createdAt: Date.now(),
						index: 0,
						kind: looksVideo ? 'video' : 'image',
						prompt: url,
						model: 'import',
						modelLabel: 'Import',
						sourceUrl: url,
					}, fetched.bytes, fetched.contentType, looksVideo ? 'mp4' : 'png');
					addEntries(root, [entry]);
					sendJson(res, 200, { ok: true, item: publicEntry(entry) });
					return;
				}

				sendJson(res, 404, { ok: false, error: `Unknown route ${route}` });
			} catch (error) {
				sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
			}
		},
	}), 'image-studio: http surface');
}

/**
 * Whether a request came from this machine.
 *
 * The page is served from the same loopback host, so the origin check only has
 * to reject a browser page that was loaded from somewhere else.
 *
 * @param req - the incoming request.
 * @returns true when the caller is local.
 */
export function isLocalRequest(req) {
	const address = req?.socket?.remoteAddress ?? '';
	const local = address === '' || address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
	if (!local) return false;
	const origin = req?.headers?.origin;
	if (typeof origin === 'string' && origin !== '') {
		if (!/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(origin)) return false;
	}
	return true;
}

/**
 * The public shape of one gallery entry. The stored `sourceUrl` stays private:
 * the page reads media through `/file`, which is what keeps a browser from
 * calling a provider directly.
 *
 * @param entry - a stored entry.
 * @returns the entry as the page receives it.
 */
export function publicEntry(entry) {
	return {
		id: entry.id,
		kind: entry.kind,
		mime: entry.mime,
		url: `/api/image-studio/file?id=${entry.id}`,
		prompt: entry.prompt ?? '',
		model: entry.model ?? '',
		modelLabel: entry.modelLabel ?? entry.model ?? '',
		provider: entry.provider,
		aspect: entry.aspect ?? '',
		tier: entry.tier,
		tierLabel: entry.tierLabel,
		format: entry.format,
		width: entry.width,
		height: entry.height,
		duration: entry.duration,
		bytes: entry.bytes,
		createdAt: entry.createdAt ?? 0,
		favorite: entry.favorite === true,
		sourceImageId: entry.sourceImageId,
	};
}

/** The public shape of one job. */
function publicJob(job) {
	return {
		id: job.id,
		kind: job.kind,
		status: job.status,
		providerStatus: job.providerStatus,
		queuePosition: job.queuePosition,
		progress: job.progress,
		step: job.step,
		totalSteps: job.totalSteps,
		stepLabel: job.stepLabel,
		createdAt: job.createdAt,
		error: job.error,
		estimatedUsd: job.estimate?.estimatedTotal,
		costUsd: job.costUsd,
		items: (job.items ?? []).map(publicEntry),
		request: { ...job.request },
	};
}

/** Counts for the page header. */
function summarize(items) {
	return {
		total: items.length,
		images: items.filter((item) => item.kind === 'image').length,
		videos: items.filter((item) => item.kind === 'video').length,
		favorites: items.filter((item) => item.favorite === true).length,
	};
}

/**
 * Keep only usable custom endpoints from an untrusted list.
 *
 * A custom model is any fal endpoint slug (`owner/name`), so the user can
 * generate with models this plugin has never heard of. Anything else — a bare
 * word, a URL, a duplicate of a built-in, or a very long list — is dropped
 * rather than rejected, so one bad entry never costs the whole list.
 *
 * @param value - candidate list from a request or the stored file.
 * @returns a deduplicated list of at most {@link MAX_CUSTOM_MODELS} slugs.
 */
export function sanitizeCustomModels(value) {
	if (!Array.isArray(value)) return [];
	const seen = new Set(IMAGE_MODELS.map((entry) => entry.id));
	const out = [];
	for (const candidate of value) {
		const id = typeof candidate === 'string' ? candidate.trim() : '';
		if (!/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w.-]*$/.test(id)) continue;
		if (seen.has(id)) continue;
		seen.add(id);
		out.push(id);
		if (out.length >= MAX_CUSTOM_MODELS) break;
	}
	return out;
}

/**
 * The catalogue entries for the user's own endpoints.
 *
 * They are built through `resolveModel`, so a custom model carries exactly the
 * flags a built-in one does and flows through generation and the picker
 * unchanged.
 *
 * @param live - the resolved configuration.
 * @returns catalogue entries, in the order the user added them.
 */
function customModelEntries(live) {
	const list = live !== null && typeof live === 'object' && Array.isArray(live.customModels) ? live.customModels : [];
	return list.map((id) => resolveModel(id, 'image')).filter((entry) => entry !== undefined);
}

/**
 * Keep only the configuration keys this plugin owns, and only when they are
 * well formed. A profile patch is edited by hand, so nothing here is trusted. *
 * @param source - a config object, or anything else.
 * @returns the accepted subset.
 */
export function pickConfig(source) {
	const out = {};
	if (source === null || typeof source !== 'object') return out;
	if (typeof source.falKeyRef === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(source.falKeyRef)) out.falKeyRef = source.falKeyRef;
	if (typeof source.runwareKeyRef === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(source.runwareKeyRef)) out.runwareKeyRef = source.runwareKeyRef;
	if (typeof source.defaultModel === 'string') out.defaultModel = source.defaultModel;
	if (typeof source.defaultRunwareModel === 'string') {
		const model = resolveRunwareModel(source.defaultRunwareModel);
		if (model !== undefined) out.defaultRunwareModel = model.id;
	}
	if (typeof source.defaultRunwareResolution === 'string') {
		const model = resolveRunwareModel(source.defaultRunwareModel ?? out.defaultRunwareModel ?? DEFAULT_RUNWARE_MODEL);
		if (model?.tiers.some((tier) => tier.id === source.defaultRunwareResolution)) {
			out.defaultRunwareResolution = source.defaultRunwareResolution;
		}
	}
	if (typeof source.defaultRunwareFormat === 'string') {
		const format = source.defaultRunwareFormat.trim().toUpperCase();
		if (RUNWARE_FORMATS.includes(format)) out.defaultRunwareFormat = format;
	}
	if (source.customModels !== undefined) out.customModels = sanitizeCustomModels(source.customModels);
	if (typeof source.defaultAspect === 'string' && IS_ASPECT(source.defaultAspect)) out.defaultAspect = source.defaultAspect;
	if (source.defaultCount !== undefined) out.defaultCount = clampCount(source.defaultCount, DEFAULTS.defaultCount);
	if (Number.isFinite(source.imageTimeoutMs)) out.imageTimeoutMs = source.imageTimeoutMs;
	if (Number.isFinite(source.runwareTimeoutMs) && source.runwareTimeoutMs > 0) out.runwareTimeoutMs = source.runwareTimeoutMs;
	if (Number.isFinite(source.videoTimeoutMs)) out.videoTimeoutMs = source.videoTimeoutMs;
	if (typeof source.ffmpegPath === 'string') out.ffmpegPath = source.ffmpegPath;
	if (typeof source.updateRepo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(source.updateRepo)) out.updateRepo = source.updateRepo;
	if (typeof source.updateCheck === 'boolean') out.updateCheck = source.updateCheck;
	if (LIBRARY_SOURCES.includes(source.librarySource)) out.librarySource = source.librarySource;
	if (isUsableWorkspace(source.libraryWorkspace)) out.libraryWorkspace = path.resolve(source.libraryWorkspace.trim());
	const subdir = sanitizeLibrarySubdir(source.librarySubdir);
	if (subdir !== undefined) out.librarySubdir = subdir;
	// The local provider is validated as strictly as the key reference: an address
	// that is not http(s) on loopback, or a template that is not an existing file,
	// is refused outright instead of being stored and tried later.
	if (source.provider === 'fal' || source.provider === 'local' || source.provider === 'runware') out.provider = source.provider;
	if (isLocalComfyUrl(source.localUrl)) out.localUrl = normalizeLocalUrl(source.localUrl);
	if (isWorkflowFile(source.localWorkflow)) out.localWorkflow = path.resolve(source.localWorkflow.trim());
	if (typeof source.localModel === 'string') out.localModel = source.localModel.trim();
	if (typeof source.localClip === 'string') out.localClip = source.localClip.trim();
	if (typeof source.localVae === 'string') out.localVae = source.localVae.trim();
	if (Number.isFinite(source.localSteps) && source.localSteps > 0) out.localSteps = Math.min(150, Math.round(source.localSteps));
	if (Number.isFinite(source.localTimeoutMs) && source.localTimeoutMs > 0) out.localTimeoutMs = source.localTimeoutMs;
	return out;
}

function IS_ASPECT(value) {
	return ASPECTS.includes(value);
}

/** Non-secret settings file, beside the gallery it governs. */
function configPath(root) {
	return path.join(root, 'config.json');
}

function loadStoredConfig(root) {
	try {
		return JSON.parse(fs.readFileSync(configPath(root), 'utf8'));
	} catch {
		return {};
	}
}

function writeStoredConfig(root, config) {
	try {
		fs.mkdirSync(root, { recursive: true });
		const target = configPath(root);
		const temporary = `${target}.${process.pid}.tmp`;
		fs.writeFileSync(temporary, JSON.stringify(config, null, 2), 'utf8');
		fs.renameSync(temporary, target);
	} catch {
		// Settings that cannot be persisted still apply to this process.
	}
}

function newJobId() {
	return `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function describeError(error) {
	if (error instanceof FalError) return error.message;
	return error instanceof Error ? error.message : String(error);
}

/**
 * Whether a URL may be fetched on the user's behalf.
 *
 * The import route downloads a link server-side, so it must not be usable as a
 * probe into the local network: only http(s), and only hosts that are not
 * loopback, private, link-local, or otherwise local.
 *
 * @param value - the URL a caller pasted.
 * @throws when the URL is not one a plugin should fetch.
 */
export function assertPublicMediaUrl(value) {
	let parsed;
	try {
		parsed = new URL(String(value));
	} catch {
		throw new Error('That does not look like a link');
	}
	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		throw new Error('Only http and https links can be imported');
	}
	const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
	const isIpv4 = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
	const blockedName = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal');
	const blockedIpv6 = host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80');
	let blockedIpv4 = false;
	if (isIpv4) {
		const [a, b] = host.split('.').map((part) => Number.parseInt(part, 10));
		blockedIpv4 = a === 0 || a === 10 || a === 127 || (a === 169 && b === 254)
			|| (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
	}
	if (blockedName || blockedIpv6 || blockedIpv4) {
		throw new Error('Only links from the public internet can be imported');
	}
	return parsed;
}

/**
 * Keep the readable part of a plugin-manager result. *
 * The manager's own object is large and may hold references the HTTP layer
 * cannot serialize; the page only needs to know how the attempt ended.
 *
 * @param outcome - what `installBundle` resolved with.
 * @returns a small plain object, or undefined.
 */
export function summarizeOutcome(outcome) {
	if (outcome === null || typeof outcome !== 'object') return undefined;
	const summary = {};
	for (const key of ['stage', 'status', 'enabled', 'warnings', 'reason']) {
		if (outcome[key] !== undefined) summary[key] = outcome[key];
	}
	return summary;
}
