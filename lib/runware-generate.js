/**
 * The Runware generation path shared by the Images page and the chat tools.
 *
 * It validates a request against the curated Runware catalogue, submits one
 * task, waits for its images, downloads them, and appends the gallery records.
 * The provider client lives in `lib/runware.js`; storage lives in
 * `lib/gallery.js`, so the page and the agent always write the same library.
 */

import { clampCount } from './catalog.js';
import { addEntries, extensionForMime, newId, writeEntryFile } from './gallery.js';
import {
	estimateRunwareCost,
	normalizeRunwareFormat,
	resolveRunwareModel,
	resolveRunwareTier,
} from './runware-catalog.js';
import { RunwareError, runwareKeyProblem, runwareWait } from './runware.js';

/** Ratios the studio offers. Kept local so this module stays provider-only. */
const ASPECTS = ['1:1', '4:3', '3:4', '16:9', '9:16'];

/** Largest media file accepted from Runware. */
const MAX_MEDIA_BYTES = 64 * 1024 * 1024;

/**
 * Run one Runware text-to-image generation and store every returned image.
 *
 * @param deps.live - resolved plugin configuration.
 * @param deps.resolveRunwareKey - async () => `{ value, source }`.
 * @param deps.resolveRoot - () => absolute media library root.
 * @param request - `{ prompt, model?, aspect?, count?, resolution?, format?, seed? }`.
 * @param options.onStart - called once the request is validated.
 * @param options.onProgress - provider progress observer.
 * @param options.signal - cooperative cancellation.
 * @param options.fetchImpl - fetch to use; tests inject a fake.
 * @param options.pollIntervalMs - delay between provider polls; tests shorten it.
 * @returns `{ model, tier, format, aspect, count, root, entries, reportedCost }`.
 */
export async function generateRunwareImages(deps, request, options = {}) {
	const { live, resolveRunwareKey, resolveRoot } = deps;

	const key = await resolveRunwareKey();
	const problem = runwareKeyProblem(key.value);
	if (problem !== undefined) throw new RunwareError(problem, 'runware-key-missing');

	const wanted = request?.model ?? live.defaultRunwareModel;
	const model = resolveRunwareModel(wanted);
	if (model === undefined) {
		throw new RunwareError(
			`"${String(wanted)}" is not one of the Runware models this studio knows. Ask for the model menu first.`,
			'runware-unknown-model',
		);
	}
	const aspect = ASPECTS.includes(request?.aspect) ? request.aspect : live.defaultAspect;
	const tier = resolveRunwareTier(model, request?.resolution ?? live.defaultRunwareResolution);
	const format = normalizeRunwareFormat(model, request?.format);
	const count = model.supportsCount === false ? 1 : clampCount(request?.count, model.defaultCount ?? live.defaultCount);

	options.onStart?.();
	const result = await runwareWait({
		model,
		prompt: request.prompt,
		tier: tier.id,
		aspect,
		count,
		format,
		seed: request?.seed,
		apiKey: key.value,
		timeoutMs: Number.isFinite(live.runwareTimeoutMs) ? live.runwareTimeoutMs : live.imageTimeoutMs,
		pollIntervalMs: options.pollIntervalMs,
		signal: options.signal,
		onProgress: options.onProgress,
		fetchImpl: options.fetchImpl,
	});

	// Resolve the root after the provider answered, so a failed generation does
	// not leave an empty library behind.
	const root = resolveRoot();
	const entries = [];
	for (const [index, image] of result.images.entries()) {
		const fetched = await fetchRunwareBytes(image, {
			signal: options.signal,
			deadline: Date.now() + (Number.isFinite(live.runwareTimeoutMs) ? live.runwareTimeoutMs : live.imageTimeoutMs),
			fetchImpl: options.fetchImpl,
		});
		const fallbackExt = format === 'SVG' ? 'svg' : format === 'JPG' ? 'jpg' : format === 'WEBP' ? 'webp' : 'png';
		entries.push(writeEntryFile(root, {
			id: newId(),
			bytes: fetched.bytes,
			ext: extensionForMime(fetched.contentType ?? image.contentType, fallbackExt),
			meta: {
				createdAt: Date.now(),
				index,
				kind: 'image',
				provider: 'runware',
				prompt: request.prompt,
				model: model.id,
				modelLabel: model.label,
				aspect,
				tier: tier.id,
				tierLabel: tier.label,
				format,
				width: image.width,
				height: image.height,
				sourceUrl: image.url,
			},
		}));
	}
	addEntries(root, entries);
	return {
		model,
		tier,
		format,
		aspect,
		count: entries.length,
		root,
		entries,
		reportedCost: result.cost,
	};
}

/**
 * The estimated total for one Runware request, used by the budget guard.
 *
 * @param model - curated model.
 * @param tier - resolved tier.
 * @param count - requested count.
 * @returns the estimate from {@link estimateRunwareCost}.
 */
export function estimateRunwareRequest(model, tier, count) {
	return estimateRunwareCost(model, tier, count);
}

/**
 * Download one image result as bytes.
 *
 * @param image - descriptor returned by {@link runwareWait}.
 * @param options.signal - cooperative cancellation.
 * @param options.deadline - absolute epoch-ms deadline.
 * @param options.fetchImpl - fetch to use; tests inject a fake.
 * @returns `{ bytes, contentType }`.
 */
async function fetchRunwareBytes(image, { signal, deadline, fetchImpl = fetch }) {
	if (typeof image.dataUri === 'string' && image.dataUri !== '') {
		return decodeDataUri(image.dataUri);
	}
	if (typeof image.base64Data === 'string' && image.base64Data !== '') {
		return { bytes: Buffer.from(image.base64Data, 'base64'), contentType: image.contentType };
	}
	if (typeof image.url !== 'string' || image.url === '') {
		throw new RunwareError('Runware returned an image without bytes or a URL.', 'runware-media-missing');
	}

	let parsed;
	try {
		parsed = new URL(image.url);
	} catch {
		throw new RunwareError('Runware returned a malformed media URL.', 'runware-media-invalid');
	}
	if (parsed.protocol !== 'https:') {
		throw new RunwareError('Runware returned a media URL that is not HTTPS.', 'runware-media-invalid');
	}

	const remaining = deadline - Date.now();
	if (remaining <= 0) throw new RunwareError('Downloading the Runware image ran out of time.', 'runware-timeout');
	const signals = [AbortSignal.timeout(Math.max(1, remaining))];
	if (signal !== undefined) signals.push(signal);

	let response;
	try {
		response = await fetchImpl(parsed.href, {
			method: 'GET',
			redirect: 'error',
			signal: AbortSignal.any(signals),
		});
	} catch {
		throw new RunwareError('The generated image could not be downloaded.', 'runware-media-download-failed');
	}
	if (!response.ok) {
		throw new RunwareError(`Downloading the generated image failed (HTTP ${response.status}).`, 'runware-media-download-failed');
	}
	const bytes = Buffer.from(await response.arrayBuffer());
	if (bytes.length === 0) throw new RunwareError('Runware returned an empty image.', 'runware-media-empty');
	if (bytes.length > MAX_MEDIA_BYTES) throw new RunwareError('The generated image is too large to store.', 'runware-media-too-large');
	return {
		bytes,
		contentType: response.headers.get('content-type')?.split(';')[0]?.trim() || image.contentType,
	};
}

/**
 * Decode a `data:` URI into bytes.
 *
 * @param uri - the data URI.
 * @returns `{ bytes, contentType }`.
 */
function decodeDataUri(uri) {
	const comma = uri.indexOf(',');
	if (comma < 0) throw new RunwareError('Runware returned a malformed data URI.', 'runware-media-invalid');
	const header = uri.slice(5, comma);
	const payload = uri.slice(comma + 1);
	const bytes = header.includes(';base64')
		? Buffer.from(payload, 'base64')
		: Buffer.from(decodeURIComponent(payload));
	if (bytes.length === 0) throw new RunwareError('Runware returned an empty image.', 'runware-media-empty');
	if (bytes.length > MAX_MEDIA_BYTES) throw new RunwareError('The generated image is too large to store.', 'runware-media-too-large');
	return { bytes, contentType: header.split(';')[0] || undefined };
}
