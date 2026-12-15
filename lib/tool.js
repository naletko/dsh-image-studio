/**
 * The chat-facing half: `image_generate` and `runware_models`.
 *
 * A person should be able to ask for a picture in the conversation and have it
 * land in the same media library the Images page reads. There is deliberately
 * no second generation path here: {@link generateImages} and
 * {@link generateRunwareImages} are the routes from a validated prompt to
 * stored gallery entries; the page's `/generate` route calls the same functions,
 * with the same module clients, gallery records and library root
 * (`resolveLibraryRoot(live)`, handed in as `resolveRoot`).
 *
 * `@deepseek-ai/dsh-tools` is a peer dependency, loaded lazily when the tool is
 * actually attached. A source checkout, and this repository's test suite, have
 * no installed harness packages; a static import would make the plugin — and
 * therefore the whole Images page — unimportable there. Loading it on demand
 * keeps the registry optional: a composition without `ctx.tools` simply offers
 * no chat tool, and the page keeps working.
 *
 * A failed generation throws. The registry turns a thrown error into a failed
 * tool call carrying its message, which is what makes the model read "no key"
 * or "the provider rejected the parameters" as a failure instead of a result
 * it might take for success; the declared `output` shape is therefore only the
 * successful value. No message ever contains a provider key.
 */

import { buildImageInput, clampCount, extractImages, isKnownAspect, resolveModel } from './catalog.js';
import { FalError, falKeyProblem, falWait, fetchBytes } from './fal.js';
import { addEntries, entryPath, extensionForMime, newId, writeEntryFile } from './gallery.js';
import {
	RUNWARE_MODELS,
	RUNWARE_PRICING_AS_OF,
	RUNWARE_PRICING_URL,
	estimateRunwareCost,
	normalizeRunwareFormat,
	resolveRunwareModel,
	resolveRunwareTier,
	runwareDimensions,
} from './runware-catalog.js';
import { RunwareError } from './runware.js';
import { generateRunwareImages } from './runware-generate.js';

/** The model-facing name of the tool. */
export const IMAGE_GENERATE_TOOL_NAME = 'image_generate';

/** The model-facing name of the Runware model/price menu. */
export const RUNWARE_MODELS_TOOL_NAME = 'runware_models';

/** The model-facing name of the clickable Runware model picker. */
export const RUNWARE_CHOOSE_TOOL_NAME = 'runware_choose';

/** The registry package every tool registration is built with. */
export const TOOLS_PACKAGE = '@deepseek-ai/dsh-tools';

/** Fallback image budget when the configuration carries no usable value. */
const DEFAULT_IMAGE_TIMEOUT_MS = 240000;

/** How much of a prompt may appear in a markdown alternative text. */
const MAX_ALT_TEXT = 120;

/**
 * Load `defineTool` from the harness tool registry.
 *
 * Read on demand rather than imported at module load, so a checkout without the
 * installed package can still load the plugin. The failure is silent here and
 * reported by {@link attachImageGenerateTool}, which has a context to log on.
 *
 * @param specifier - package name; the tests point it at a stand-in.
 * @returns the `defineTool` factory, or undefined when the package is absent.
 */
export async function loadDefineTool(specifier = TOOLS_PACKAGE) {
	try {
		const module = await import(specifier);
		return typeof module?.defineTool === 'function' ? module.defineTool : undefined;
	} catch {
		return undefined;
	}
}

/**
 * Build the Runware model menu that answers "which model and what will it
 * cost?" before any credits are spent.
 *
 * @param count - images the person is considering; totals follow it.
 * @param aspect - one of the offered ratios, used for dimensions.
 * @returns the structured menu and a compact text summary.
 */
export function runwareModelMenu(count, aspect) {
	const wantedCount = Math.min(8, Math.max(1, Math.trunc(Number(count) || 1)));
	const wantedAspect = isKnownAspect(aspect) ? aspect : '1:1';
	const models = RUNWARE_MODELS.map((model) => {
		const tiers = model.tiers.map((tier) => {
			const estimate = estimateRunwareCost(model, tier, wantedCount);
			const dimensions = runwareDimensions(model, tier, wantedAspect);
			return {
				id: tier.id,
				label: tier.label,
				pricePerImage: estimate.pricePerImage,
				count: estimate.count,
				estimatedTotal: estimate.estimatedTotal,
				exact: estimate.exact,
				width: dimensions.width,
				height: dimensions.height,
			};
		});
		return {
			id: model.id,
			label: model.label,
			note: model.note,
			bestFor: [...model.bestFor],
			taskType: model.taskType,
			priceBasis: model.priceBasis,
			defaultTier: model.defaultTier,
			formats: [...model.formats],
			supportsCount: model.supportsCount !== false,
			tiers,
		};
	});

	const lines = models.map((model) => {
		const prices = model.tiers.map((tier) => (
			`${tier.label}: $${tier.pricePerImage.toFixed(4)}/img × ${tier.count} = $${tier.estimatedTotal.toFixed(4)}`
			+ (tier.exact ? '' : ' (estimate; billed by tokens or compute)')
		)).join('; ');
		return `- ${model.label} (${model.id}): ${prices}. ${model.note}`;
	});
	const summary = [
		`Runware model menu — USD, ${wantedAspect}, ${wantedCount} image(s) requested, prices checked ${RUNWARE_PRICING_AS_OF}.`,
		...lines,
		'Prices are published estimates, not a guaranteed charge. Prefer a cheap fast model for drafts and 1K for small placements. Vector models return SVG and always make one image per call.',
		'Present 2–4 suitable options with per-image price and total, then ask the person which one to use. After they choose, call image_generate with provider:"runware", that model and tier, and maxUsd equal to the total they approved.',
	].join('\n');

	return {
		summary,
		currency: 'USD',
		pricingAsOf: RUNWARE_PRICING_AS_OF,
		pricingUrl: RUNWARE_PRICING_URL,
		aspect: wantedAspect,
		count: wantedCount,
		models,
	};
}

/** Format a USD amount for a model-choice button. */
function formatUsd(value) {
	return `$${Number(value).toFixed(4)}`;
}

/**
 * Turn a shortlist into the option objects a model question can show.
 *
 * The labels are deliberately numeric (`model · tier · 5 × $0.0504 = $0.252`)
 * so they stay compact in a button and read the same in every interface
 * language. A choice that names a model the catalogue does not know is a hard
 * error: the button must not promise a price for something that cannot run.
 *
 * @param input.choices - `{ model, tier?, why? }` entries, recommended first.
 * @param input.count - images the person is considering.
 * @param input.aspect - one of the offered ratios.
 * @returns `{ aspect, requestedCount, options }`.
 */
export function runwareChoiceOptions({ choices, count, aspect }) {
	const wantedAspect = isKnownAspect(aspect) ? aspect : '1:1';
	const wantedCount = Math.min(8, Math.max(1, Math.trunc(Number(count) || 1)));
	const seen = new Set();
	const options = [];
	for (const choice of Array.isArray(choices) ? choices : []) {
		const model = resolveRunwareModel(typeof choice?.model === 'string' ? choice.model : '');
		if (model === undefined) {
			throw new Error(`"${String(choice?.model)}" is not in this studio's Runware menu. Call runware_models for the available AIR ids.`);
		}
		const tier = resolveRunwareTier(model, choice?.tier);
		const estimate = estimateRunwareCost(model, tier, wantedCount);
		const label = `${model.label} · ${tier.label} · ${estimate.count} × ${formatUsd(estimate.pricePerImage)} = ${formatUsd(estimate.estimatedTotal)}`;
		if (seen.has(label)) continue;
		seen.add(label);
		const why = typeof choice?.why === 'string' ? choice.why.trim() : '';
		const pricing = model.priceBasis === 'fixed'
			? 'published flat price'
			: `estimate; billed by ${model.priceBasis === 'token' ? 'tokens' : 'compute'}`;
		const description = [
			why,
			`${formatUsd(estimate.pricePerImage)}/image × ${estimate.count} = ${formatUsd(estimate.estimatedTotal)} (${pricing})`,
			model.supportsCount === false ? 'one image per call' : '',
		].filter((part) => part !== '').join(' ');
		options.push({ label, description, model, tier, estimate });
	}
	return { aspect: wantedAspect, requestedCount: wantedCount, options };
}

/** Make labels survive any whitespace or recommendation-suffix rewriting by a UI. */
function comparableLabel(value) {
	return String(value)
		.replace(/\s*\((?:recommended|рекомендую)\)\s*$/iu, '')
		.replace(/\s+/g, ' ')
		.trim()
		.toLowerCase();
}

/**
 * Run one text-to-image generation: submit to fal's queue, wait, download what
 * it produced, and append the gallery records.
 *
 * This is the single path shared by the page and the tool. It takes the key
 * resolver and the root resolver rather than reading configuration itself, so
 * the caller decides which credential seam and which library are in play, and
 * every stage below is the same `lib/fal.js` / `lib/gallery.js` code the HTTP
 * surface already used.
 *
 * @param deps.live - the resolved configuration (timeouts, defaults).
 * @param deps.resolveFalKey - async () => `{ value, source }`; `value` is empty
 *   when nothing is configured.
 * @param deps.resolveRoot - () => the absolute library root to write into.
 * @param request - `{ prompt, model?, aspect?, count?, quality?, resolution?, seed? }`.
 * @param options.onStart - called once the request is validated and about to be
 *   submitted; the page uses it for its `queued` → `running` transition.
 * @param options.onProgress - observer called with `{ status, queuePosition, requestId }`.
 * @param options.signal - cooperative cancellation.
 * @returns `{ model, aspect, count, entries }`, entries newest-first as stored.
 * @throws {FalError} for a missing key, a fal failure, or an empty result;
 *   `Error` for a model that is not a fal slug at all.
 */
export async function generateImages(deps, request, options = {}) {
	const { live, resolveFalKey, resolveRoot } = deps;

	const key = await resolveFalKey();
	const problem = falKeyProblem(key.value);
	if (problem !== undefined) throw new FalError(problem, 'fal-key-missing');

	const wanted = request?.model ?? live.defaultModel;
	const model = resolveModel(wanted, 'image');
	if (model === undefined) {
		throw new Error(`"${String(wanted)}" is not a fal model. Use an endpoint slug like "fal-ai/flux-2/klein/9b".`);
	}
	const aspect = isKnownAspect(request?.aspect) ? request.aspect : live.defaultAspect;
	const count = clampCount(request?.count, model.defaultCount ?? live.defaultCount);
	const input = buildImageInput({
		model,
		prompt: request.prompt,
		aspect,
		count,
		quality: request?.quality,
		resolution: request?.resolution,
		seed: request?.seed,
	});

	options.onStart?.();
	const result = await falWait({
		slug: model.id,
		input,
		apiKey: key.value,
		timeoutMs: live.imageTimeoutMs,
		signal: options.signal,
		onProgress: options.onProgress,
	});

	const produced = extractImages(result);
	if (produced.length === 0) throw new FalError('fal finished without returning an image.', 'fal-empty-result');

	// Resolved once, after the provider answered: a failed generation must not
	// create a media folder, and one call must not write half its images into a
	// library the configuration moved mid-flight.
	const root = resolveRoot();
	const entries = [];
	for (const [index, item] of produced.entries()) {
		const fetched = await fetchBytes(item.url);
		entries.push(writeEntryFile(root, {
			id: newId(),
			bytes: fetched.bytes,
			ext: extensionForMime(item.contentType ?? fetched.contentType, 'png'),
			meta: {
				createdAt: Date.now(),
				index,
				kind: 'image',
				prompt: request.prompt,
				model: model.id,
				modelLabel: model.label,
				aspect,
				width: item.width,
				height: item.height,
				sourceUrl: item.url,
			},
		}));
	}
	addEntries(root, entries);
	return { model, aspect, count, root, entries };
}

/**
 * Build the `image_generate` definition.
 *
 * `parameters` is the author-facing spec `defineTool` compiles into JSON Schema
 * for the model; `output.schema` is the canonical shape of the value `execute`
 * returns, and `output.render` is what the model reads. Both are declared here
 * rather than inferred, because the registry validates the returned value
 * against the schema and throws `INVALID_TOOL_OUTPUT` on a drift.
 *
 * The declared output shape is the *successful* result only: a generation that
 * fails throws, so the registry marks the call as failed and the model reads
 * the reason as an error rather than as a value it might mistake for success.
 *
 * @param defineTool - the factory from `@deepseek-ai/dsh-tools`.
 * @param deps - see {@link attachImageGenerateTool}; `defineTool` is separate.
 * @returns the registry-ready definition.
 */
export function createImageGenerateTool(defineTool, deps) {
	const { live, resolveFalKey, resolveRunwareKey, resolveRoot } = deps;

	return defineTool({
		name: IMAGE_GENERATE_TOOL_NAME,
		description: 'Generate an image from a text prompt with Runware or fal.ai and save it to the media library the Images page shows. Give a complete visual prompt: subject, composition, style, lighting, and any exact text to render. For Runware, call runware_models first, then runware_choose so the person picks from clickable buttons; generate only after the person explicitly chooses a model. Pass the approved total as maxUsd; it is required for Runware and the call fails if the estimate exceeds it. For fal, pass a full endpoint slug. A generation that fails throws an error explaining why. Do not call other tools to look for or verify the result.',
		parameters: {
			prompt: {
				type: 'string',
				required: true,
				description: 'What to draw: subject, composition, style, lighting, and any exact text to render.',
			},
			aspect: {
				type: 'string',
				enum: ['1:1', '4:3', '3:4', '16:9', '9:16'],
				description: 'Frame to ask for. Defaults to the Images page setting.',
			},
			count: {
				type: 'integer',
				description: 'How many variations to request, 1 to 8. Defaults to the model\'s or the page\'s own count.',
			},
			model: {
				type: 'string',
				description: 'Runware AIR from runware_models, e.g. "google:gemini-nano-banana@3", or a fal endpoint slug such as "fal-ai/flux-2/klein/9b". Defaults to the configured provider\'s model.',
			},
			provider: {
				type: 'string',
				enum: ['runware', 'fal'],
				description: 'Which provider to use. Defaults to the configured default provider. The local ComfyUI path is only available on the Images page.',
			},
			resolution: {
				type: 'string',
				description: 'Runware price tier from runware_models, e.g. "1K", "2K", "1024", or "standard". Defaults to the model\'s default tier. For fal this is passed to the endpoint when it documents resolution.',
			},
			format: {
				type: 'string',
				enum: ['PNG', 'JPG', 'WEBP', 'SVG'],
				description: 'Runware output format. Must be one the chosen model supports; SVG is available on Nano Banana 3, GPT Image 2.6 and the Recraft vector model.',
			},
			quality: {
				type: 'string',
				description: 'fal quality tier for endpoints that document one (auto, low, medium, high).',
			},
			maxUsd: {
				type: 'number',
				description: 'Required for Runware. The total USD the person approved for this request. The tool refuses to send the task when the published estimate is above this amount.',
			},
		},
		output: {
			// The successful result. A failure throws instead of returning a value,
			// so there is no ok/error pair here to be mistaken for one.
			schema: {
				type: 'object',
				additionalProperties: false,
				properties: {
					summary: { type: 'string', required: true, description: 'One-line result for the person, with the markdown links.' },
					prompt: { type: 'string', required: true, description: 'The prompt that produced the images.' },
					model: { type: 'string', required: true, description: 'The Runware AIR or fal endpoint that ran.' },
					modelLabel: { type: 'string', required: true, description: 'The model\'s display name.' },
					provider: { type: 'string', description: 'The provider that ran: "runware" or "fal".' },
					tier: { type: 'string', description: 'Runware price tier id that ran, e.g. "1K".' },
					tierLabel: { type: 'string', description: 'Runware price tier label, e.g. "1K".' },
					format: { type: 'string', description: 'Output format requested from Runware.' },
					estimatedUsd: { type: 'number', description: 'Published cost estimate for this Runware request.' },
					costUsd: { type: 'number', description: 'Actual cost Runware reported in the response, when it supplied one.' },
					aspect: { type: 'string', required: true, description: 'The frame that was requested.' },
					count: { type: 'integer', required: true, description: 'How many images were stored.' },
					root: { type: 'string', required: true, description: 'The media library directory the images were written to.' },
					markdown: { type: 'string', required: true, description: 'Markdown image references, one per stored image.' },
					images: {
						type: 'array',
						required: true,
						items: {
							type: 'object',
							additionalProperties: false,
							properties: {
								id: { type: 'string', required: true, description: 'Gallery entry id.' },
								file: { type: 'string', required: true, description: 'Absolute path of the stored image.' },
								markdown: { type: 'string', required: true, description: 'Markdown image reference to that file.' },
								mime: { type: 'string', required: true, description: 'Media type as stored.' },
								bytes: { type: 'integer', required: true, description: 'Stored file size.' },
								url: { type: 'string', required: true, description: 'The Images page URL for this entry.' },
								width: { type: 'integer' },
								height: { type: 'integer' },
							},
						},
					},
				},
			},
			render: (_args, value) => [{ type: 'text', text: value.summary }],
		},
		// A generation spends credits and appends to one index file, so two
		// overlapping calls must not run concurrently.
		isConcurrencySafe: () => false,
		timeoutMs: Math.max(
			Number.isFinite(live.imageTimeoutMs) ? live.imageTimeoutMs : DEFAULT_IMAGE_TIMEOUT_MS,
			Number.isFinite(live.runwareTimeoutMs) ? live.runwareTimeoutMs : DEFAULT_IMAGE_TIMEOUT_MS,
		) + 30000,
		async execute(args, exec) {
			const prompt = String(args?.prompt ?? '').trim();
			if (prompt === '') throw new Error('Write a prompt describing the image first.');

			const configured = live.provider === 'runware' || live.provider === 'fal' ? live.provider : undefined;
			const provider = args?.provider === 'runware' || args?.provider === 'fal' ? args.provider : configured;
			if (provider === undefined) {
				throw new Error('The configured default is a local ComfyUI. Choose provider "runware" or "fal" for this call, or generate from the Images page.');
			}

			if (provider === 'runware') {
				const wantedModel = typeof args?.model === 'string' && args.model.trim() !== ''
					? args.model.trim()
					: live.defaultRunwareModel;
				const model = resolveRunwareModel(wantedModel);
				if (model === undefined) {
					throw new Error(`"${wantedModel}" is not in this studio's Runware menu. Call runware_models for the available AIR ids.`);
				}
				const tier = resolveRunwareTier(model, typeof args?.resolution === 'string' ? args.resolution : live.defaultRunwareResolution);
				const aspect = isKnownAspect(args?.aspect) ? args.aspect : live.defaultAspect;
				const count = model.supportsCount === false
					? 1
					: clampCount(args?.count, model.defaultCount ?? live.defaultCount);
				const format = normalizeRunwareFormat(model, typeof args?.format === 'string' ? args.format : live.defaultRunwareFormat);
				const estimate = estimateRunwareCost(model, tier, count);
				const approved = Number(args?.maxUsd);
				if (!Number.isFinite(approved) || approved <= 0) {
					throw new Error('Runware generation needs an approved budget. Show the person the options from runware_models, let them choose, then pass maxUsd equal to the total they approved.');
				}
				if (estimate.estimatedTotal > approved + 1e-9) {
					throw new Error(
						`The published estimate for ${model.label} (${tier.label}) is $${estimate.estimatedTotal.toFixed(4)}, above the approved $${approved.toFixed(2)}. Do not generate until the person approves the higher amount.`,
					);
				}

				let result;
				try {
					result = await generateRunwareImages({ live, resolveRunwareKey, resolveRoot }, {
						prompt,
						model: model.id,
						aspect,
						count,
						resolution: tier.id,
						format,
					}, { signal: exec?.signal });
				} catch (error) {
					throw readableFailure(error);
				}

				const root = result.root;
				const images = result.entries.map((entry) => {
					const file = entryPath(root, entry);
					const markdown = markdownFor(prompt, file);
					return {
						id: entry.id,
						file,
						markdown,
						mime: entry.mime,
						bytes: entry.bytes,
						url: `/api/image-studio/file?id=${entry.id}`,
						...(Number.isFinite(entry.width) ? { width: entry.width } : {}),
						...(Number.isFinite(entry.height) ? { height: entry.height } : {}),
					};
				});
				const costNote = Number.isFinite(result.reportedCost)
					? `; Runware reported $${result.reportedCost.toFixed(4)}`
					: '';
				const headline = `Generated ${images.length} image${images.length === 1 ? '' : 's'} (${result.aspect}, ${result.tier.label}) with ${result.model.label} into ${root} (estimate $${estimate.estimatedTotal.toFixed(4)}${costNote}):`;
				const markdown = images.map((image) => image.markdown).join('\n');
				return {
					summary: `${headline}\n${markdown}`,
					prompt,
					model: result.model.id,
					modelLabel: result.model.label,
					provider: 'runware',
					tier: result.tier.id,
					tierLabel: result.tier.label,
					format: result.format,
					estimatedUsd: estimate.estimatedTotal,
					...(Number.isFinite(result.reportedCost) ? { costUsd: result.reportedCost } : {}),
					aspect: result.aspect,
					count: images.length,
					root,
					markdown,
					images,
				};
			}

			const wanted = typeof args?.model === 'string' && args.model.trim() !== '' ? args.model.trim() : live.defaultModel;
			const model = resolveModel(wanted, 'image');
			if (model === undefined) {
				throw new Error(`"${wanted}" is not a fal endpoint. Pass a slug such as "fal-ai/flux-2/klein/9b".`);
			}

			let result;
			try {
				result = await generateImages({ live, resolveFalKey, resolveRoot }, {
					prompt,
					model: wanted,
					aspect: args?.aspect,
					count: args?.count,
					quality: args?.quality,
					resolution: args?.resolution,
				}, { signal: exec?.signal });
			} catch (error) {
				throw readableFailure(error);
			}

			const root = result.root;
			const images = result.entries.map((entry) => {
				const file = entryPath(root, entry);
				const markdown = markdownFor(prompt, file);
				return {
					id: entry.id,
					file,
					markdown,
					mime: entry.mime,
					bytes: entry.bytes,
					url: `/api/image-studio/file?id=${entry.id}`,
					...(Number.isFinite(entry.width) ? { width: entry.width } : {}),
					...(Number.isFinite(entry.height) ? { height: entry.height } : {}),
				};
			});
			const headline = `Generated ${images.length} image${images.length === 1 ? '' : 's'} (${result.aspect}) with ${result.model.label} into ${root}:`;
			const markdown = images.map((image) => image.markdown).join('\n');
			return {
				summary: `${headline}\n${markdown}`,
				prompt,
				model: result.model.id,
				modelLabel: result.model.label,
				provider: 'fal',
				aspect: result.aspect,
				count: images.length,
				root,
				markdown,
				images,
			};
		},
	});
}

/**
 * Register the tool on a context that already carries `tools`.
 *
 * @param ctx - a context (or injected scope) exposing `tools` and `effect`.
 * @param deps.defineTool - the factory from `@deepseek-ai/dsh-tools`.
 * @param deps.live - the resolved configuration.
 * @param deps.resolveFalKey - async () => `{ value, source }`.
 * @param deps.resolveRoot - () => the absolute library root.
 * @returns the disposer that unregisters the tool.
 */
export function registerImageGenerateTool(ctx, deps) {
	return ctx.effect(
		() => ctx.tools.register(createImageGenerateTool(deps.defineTool, deps)),
		'image-studio: tool image_generate',
	);
}

/**
 * Build the `runware_models` definition: the price menu the model reads before
 * asking a person to choose a Runware model.
 *
 * @param defineTool - the factory from `@deepseek-ai/dsh-tools`.
 * @returns the registry-ready definition.
 */
export function createRunwareModelsTool(defineTool) {
	return defineTool({
		name: RUNWARE_MODELS_TOOL_NAME,
		description: 'List the curated Runware image models with published USD prices per image and estimated totals for a batch. Call this before any Runware image request to build the shortlist. Then call runware_choose with 2–4 suitable choices so the person picks from clickable buttons in the chat. Do not generate until that pick returns status "selected". After the choice, call image_generate with provider:"runware", that model and resolution tier, and maxUsd equal to the approved total.',
		parameters: {
			count: {
				type: 'integer',
				description: 'How many images the person is considering, 1 to 8. Used for the totals; defaults to 1.',
			},
			aspect: {
				type: 'string',
				enum: ['1:1', '4:3', '3:4', '16:9', '9:16'],
				description: 'Frame to estimate dimensions for. Defaults to 1:1.',
			},
		},
		output: {
			schema: {
				type: 'object',
				additionalProperties: false,
				properties: {
					summary: { type: 'string', required: true, description: 'The menu as readable text, including prices.' },
					currency: { type: 'string', required: true, description: 'Pricing currency; USD.' },
					pricingAsOf: { type: 'string', required: true, description: 'Date the published prices were checked.' },
					pricingUrl: { type: 'string', required: true, description: 'Runware pricing documentation.' },
					aspect: { type: 'string', required: true, description: 'Aspect the dimensions were calculated for.' },
					count: { type: 'integer', required: true, description: 'Image count used for the totals.' },
					models: {
						type: 'array',
						required: true,
						items: {
							type: 'object',
							additionalProperties: false,
							properties: {
								id: { type: 'string', required: true, description: 'Runware AIR.' },
								label: { type: 'string', required: true, description: 'Display name.' },
								note: { type: 'string', required: true, description: 'What the model is good at.' },
								bestFor: { type: 'array', required: true, items: { type: 'string' }, description: 'Outcome tags.' },
								taskType: { type: 'string', required: true, description: 'Runware task type.' },
								priceBasis: { type: 'string', required: true, description: 'fixed, token or measured.' },
								defaultTier: { type: 'string', required: true, description: 'Default tier id.' },
								formats: { type: 'array', required: true, items: { type: 'string' }, description: 'Supported output formats.' },
								supportsCount: { type: 'boolean', required: true, description: 'Whether more than one image can be requested.' },
								tiers: {
									type: 'array',
									required: true,
									items: {
										type: 'object',
										additionalProperties: false,
										properties: {
											id: { type: 'string', required: true, description: 'Tier id to pass as resolution.' },
											label: { type: 'string', required: true, description: 'Readable tier label.' },
											pricePerImage: { type: 'number', required: true, description: 'Published USD price per image.' },
											count: { type: 'integer', required: true, description: 'Count this estimate uses.' },
											estimatedTotal: { type: 'number', required: true, description: 'Estimated USD total.' },
											exact: { type: 'boolean', required: true, description: 'Whether the price is a flat published rate.' },
											width: { type: 'integer', required: true, description: 'Width for the chosen aspect.' },
											height: { type: 'integer', required: true, description: 'Height for the chosen aspect.' },
										},
									},
								},
							},
						},
					},
				},
			},
			render: (_args, value) => [{ type: 'text', text: value.summary }],
		},
		isConcurrencySafe: () => true,
		async execute(args) {
			return runwareModelMenu(args?.count, args?.aspect);
		},
	});
}

/** Register the Runware price menu on a context with `tools`. */
export function registerRunwareModelsTool(ctx, deps) {
	return ctx.effect(
		() => ctx.tools.register(createRunwareModelsTool(deps.defineTool)),
		'image-studio: tool runware_models',
	);
}

/**
 * Build the clickable Runware model picker.
 *
 * It goes through the Harness's `userQuestions` seam, which is the same card
 * the built-in ask_user_question tool uses. The model supplies 2–4 priced
 * shortlist entries; the person clicks one in the chat; the tool returns the
 * exact model, tier and total so the next call can spend only what was chosen.
 *
 * @param defineTool - the factory from `@deepseek-ai/dsh-tools`.
 * @param deps - the shared tool dependencies plus `resolveUserQuestions`.
 * @returns the registry-ready definition.
 */
export function createRunwareChooseTool(defineTool, deps) {
	const live = deps.live ?? {};
	return defineTool({
		name: RUNWARE_CHOOSE_TOOL_NAME,
		host: 'independent',
		description: 'Show 2–4 priced Runware model/tier choices as clickable buttons in the chat and return the person\'s pick. Call after runware_models when the person has not explicitly named a model. Put the recommended choice first. Write the question and header in the person\'s language. This tool never generates an image.',
		guidance: {
			order: 'TOOLS_SDK',
			text: 'When the person needs new images for motion design, web design, or another visual scene, act as an art director: ask only the essential scene/placement questions first (use clickable choices where the harness offers them), then quote prices with runware_models and let the person pick via runware_choose. Prefer cheap 1K models for drafts and stronger 2K/4K models for final frames. Never start a paid generation before the person clicks a choice and approves the total.',
		},
		parameters: {
			question: {
				type: 'string',
				required: true,
				description: 'The question above the buttons, in the person\'s language. Keep it short.',
			},
			header: {
				type: 'string',
				description: 'Short heading for the question card, in the person\'s language, e.g. "Model".',
			},
			useCase: {
				type: 'string',
				description: 'One short sentence of context: what the images are for. Optional.',
			},
			count: {
				type: 'integer',
				description: 'How many images the person is considering, 1–8. Used for each button\'s total. Defaults to the page count.',
			},
			aspect: {
				type: 'string',
				enum: ['1:1', '4:3', '3:4', '16:9', '9:16'],
				description: 'Frame the images will use. Defaults to the page aspect.',
			},
			choices: {
				type: 'array',
				required: true,
				description: '2–4 shortlisted choices from runware_models, recommended first. Each entry is { model, tier?, why? }.',
				items: {
					type: 'object',
					additionalProperties: true,
					properties: {
						model: { type: 'string', required: true, description: 'Runware AIR from runware_models.' },
						tier: { type: 'string', description: 'Tier id from that model, e.g. "1K", "2K", "1024".' },
						why: { type: 'string', description: 'One short sentence why this option fits, in the person\'s language.' },
					},
				},
			},
		},
		output: {
			schema: {
				type: 'object',
				additionalProperties: false,
				properties: {
					status: { type: 'string', required: true, enum: ['selected', 'custom', 'skipped'], description: 'Whether the person clicked an option, typed a custom answer, or skipped.' },
					summary: { type: 'string', required: true, description: 'What happened, and the next call when an option was picked.' },
					question: { type: 'string', required: true, description: 'The question that was shown.' },
					header: { type: 'string', description: 'The card heading that was shown.' },
					aspect: { type: 'string', required: true, description: 'Aspect used for the options.' },
					count: { type: 'integer', required: true, description: 'Image count the person was considering.' },
					selectedLabel: { type: 'string', description: 'The label of the clicked option.' },
					model: { type: 'string', description: 'Selected Runware AIR, when an option was clicked.' },
					modelLabel: { type: 'string', description: 'Selected model display name.' },
					tier: { type: 'string', description: 'Selected tier id.' },
					tierLabel: { type: 'string', description: 'Selected tier display name.' },
					currency: { type: 'string', description: 'Price currency; USD.' },
					pricePerImage: { type: 'number', description: 'Published or typical USD price per image.' },
					estimatedTotal: { type: 'number', description: 'Estimated USD total for the chosen count.' },
					exact: { type: 'boolean', description: 'Whether the price is a flat published rate.' },
					perCallCount: { type: 'integer', description: 'Images one generation call returns for this model.' },
					custom: { type: 'string', description: 'Free text the person typed instead of clicking.' },
				},
			},
			render: (_args, value) => [{ type: 'text', text: value.summary }],
		},
		isConcurrencySafe: () => false,
		async execute(args, exec) {
			const question = typeof args?.question === 'string' ? args.question.trim() : '';
			if (question === '') throw new Error('Write the question to show above the model choices first.');

			const built = runwareChoiceOptions({
				choices: args?.choices,
				count: args?.count ?? live.defaultCount,
				aspect: args?.aspect ?? live.defaultAspect,
			});
			if (built.options.length < 2) throw new Error('Offer at least two distinct Runware choices so the person can pick one.');
			if (built.options.length > 4) throw new Error('Offer 2–4 choices; a longer list is not a quick pick.');

			const service = typeof deps.resolveUserQuestions === 'function' ? deps.resolveUserQuestions() : undefined;
			if (service === undefined || typeof service.ask !== 'function') {
				throw new Error('This harness has no interactive question surface, so the model choice cannot be shown as buttons. Present the same choices in plain text and wait for the person to reply.');
			}

			const header = typeof args?.header === 'string' ? args.header.trim() : '';
			const useCase = typeof args?.useCase === 'string' ? args.useCase.trim() : '';
			const result = await service.ask({
				questions: [{
					id: 'runware-model',
					question,
					...(header !== '' ? { header } : {}),
					...(useCase !== '' ? { detail: useCase } : {}),
					options: built.options.map((option) => ({ label: option.label, description: option.description })),
					multiSelect: false,
				}],
				...(exec?.agent !== undefined ? { agent: exec.agent } : {}),
				...(exec?.signal !== undefined ? { signal: exec.signal } : {}),
			});

			const answer = Array.isArray(result?.answers)
				? result.answers.find((item) => item?.id === 'runware-model')
				: undefined;
			const custom = typeof answer?.custom === 'string' ? answer.custom.trim() : '';
			const selectedValue = Array.isArray(answer?.selected) ? String(answer.selected[0] ?? '').trim() : '';
			const selected = selectedValue === ''
				? undefined
				: (built.options.find((option) => option.label === selectedValue)
					?? built.options.find((option) => comparableLabel(option.label) === comparableLabel(selectedValue)));
			const base = {
				question,
				...(header !== '' ? { header } : {}),
				aspect: built.aspect,
				count: built.requestedCount,
			};

			if (custom !== '') {
				return {
					...base,
					status: 'custom',
					summary: `The person did not click an option and typed: "${custom}". Treat this as no approval; clarify and offer the choices again if needed.`,
					custom,
				};
			}
			if (selected !== undefined) {
				const { model, tier, estimate } = selected;
				const multi = model.supportsCount === false && built.requestedCount > 1
					? ` This model returns one image per call; repeat the call if all ${built.requestedCount} images were approved.`
					: '';
				return {
					...base,
					status: 'selected',
					summary: `The person clicked "${selected.label}". Use image_generate with provider:"runware", model:"${model.id}", resolution:"${tier.id}", count:${estimate.count}, and maxUsd:${estimate.estimatedTotal}.${multi}`,
					selectedLabel: selected.label,
					model: model.id,
					modelLabel: model.label,
					tier: tier.id,
					tierLabel: tier.label,
					currency: model.currency ?? 'USD',
					pricePerImage: estimate.pricePerImage,
					estimatedTotal: estimate.estimatedTotal,
					exact: estimate.exact,
					perCallCount: estimate.count,
				};
			}
			return {
				...base,
				status: 'skipped',
				summary: 'The person skipped the model question. Treat this as no approval; ask a short clarifying question before generating.',
			};
		},
	});
}

/** Register the clickable Runware picker on a context with `tools`. */
export function registerRunwareChooseTool(ctx, deps) {
	return ctx.effect(
		() => ctx.tools.register(createRunwareChooseTool(deps.defineTool, deps)),
		'image-studio: tool runware_choose',
	);
}

/**
 * Attach the three image tools to a plugin context, if this composition has a
 * tool registry and the registry package can be loaded.
 *
 * Registration is deliberately one `ctx.inject(['tools'], …)` call, so it
 * happens exactly once per mount and never runs in a composition without the
 * registry. The registry package is loaded lazily (see the module docstring);
 * when it is missing the tool is simply not offered, and the reason is logged
 * instead of failing the mount.
 *
 * @param ctx - the plugin context.
 * @param deps.live - the resolved configuration.
 * @param deps.resolveFalKey - async () => `{ value, source }`.
 * @param deps.resolveRunwareKey - async () => `{ value, source }`.
 * @param deps.resolveRoot - () => the absolute library root.
 * @param deps.resolveUserQuestions - () => the optional interactive question service.
 * @returns a disposer that cancels a not-yet-finished attachment.
 */
export function attachImageGenerateTool(ctx, deps) {
	const disposers = [];
	let closed = false;
	ctx.inject(['tools'], (scope) => {
		void loadDefineTool()
			.then((defineTool) => {
				if (closed) return;
				if (defineTool === undefined) {
					warn(ctx, `the ${TOOLS_PACKAGE} package is not installed, so the ${IMAGE_GENERATE_TOOL_NAME} tool is not offered`);
					return;
				}
				disposers.push(registerImageGenerateTool(scope, { ...deps, defineTool }));
				disposers.push(registerRunwareModelsTool(scope, { ...deps, defineTool }));
				disposers.push(registerRunwareChooseTool(scope, { ...deps, defineTool }));
			})
			.catch((error) => warn(ctx, `${IMAGE_GENERATE_TOOL_NAME} could not be registered: ${message(error)}`));
		return () => {
			closed = true;
			for (const dispose of disposers.splice(0)) {
				if (typeof dispose === 'function') dispose();
			}
		};
	});
}

/**
 * Turn a generation failure into the short, human error the model reads.
 *
 * `lib/fal.js` already writes messages that carry no credential and no local
 * path, so those travel unchanged and the model can act on them (a bad key, an
 * unknown endpoint, a parameter fal rejected). Anything else is a storage-side
 * failure whose own message contains this machine's filesystem layout, so the
 * model gets the reason and the errno code instead of the path.
 *
 * @param error - whatever `generateImages` threw.
 * @returns the error to throw out of `execute`.
 */
function readableFailure(error) {
	if (error instanceof FalError || error instanceof RunwareError) return error;
	const code = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(error.code) ? ` (${error.code})` : '';
	return new Error(`The images could not be saved to the media library${code}.`);
}

/**
 * A markdown image reference to the stored file.
 *
 * The destination sits in angle brackets so a Windows path with spaces survives
 * as one link, and backslashes become forward slashes because markdown treats a
 * backslash as an escape.
 *
 * @param prompt - the prompt, used as the alternative text.
 * @param file - absolute path of the stored media.
 * @returns a markdown image reference.
 */
function markdownFor(prompt, file) {
	const alt = String(prompt).replace(/\s+/g, ' ').replace(/[[\]()<>]/g, ' ').trim().slice(0, MAX_ALT_TEXT);
	return `![${alt}](<${String(file).replace(/\\/g, '/')}>)`;
}

/** Human-readable text of a thrown value, for a model-facing message. */
function message(error) {
	return error instanceof Error ? error.message : String(error);
}

/** Report a degraded capability without letting a missing logger break the mount. */
function warn(ctx, text) {
	try {
		ctx?.logger?.warn?.(`image-studio: ${text}`);
	} catch {
		// A logger is a convenience; the tool being absent is the real state.
	}
}
