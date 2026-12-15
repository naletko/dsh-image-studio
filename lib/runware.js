/**
 * A small client for Runware's task API.
 *
 * Runware uses one shape for every model: POST an array of task objects to
 * `https://api.runware.ai/v1`, then either read the finished result or poll
 * `getResponse` with the task's UUID. Images here are always submitted async,
 * because a request may outlive a held-open connection and the studio's job
 * model already polls in the background.
 *
 * Field names and response shapes follow Runware's docs and per-model JSON
 * schemas, checked on 2026-12-15:
 *
 *   https://runware.ai/docs/models-api/task-polling
 *   https://runware.ai/docs/models-api/pricing
 *
 * Every function takes the key explicitly and never logs it. Provider error
 * text is scrubbed of the key before it becomes an exception message.
 */

import { randomUUID } from 'node:crypto';
import {
	normalizeRunwareFormat,
	resolveRunwareModel,
	resolveRunwareTier,
	runwareDimensions,
} from './runware-catalog.js';

/** Runware's single API endpoint. */
export const RUNWARE_API_URL = 'https://api.runware.ai/v1';

/** How long to wait between two result polls. */
export const RUNWARE_POLL_INTERVAL_MS = 2000;

/** Longest provider error text carried into a failure message. */
const MAX_ERROR_TEXT = 400;

/** A Runware failure carrying a stable code. */
export class RunwareError extends Error {
	/**
	 * @param message - human-readable, key-free reason.
	 * @param code - stable machine code, e.g. `runware-unauthorized`.
	 */
	constructor(message, code) {
		super(message);
		this.name = 'RunwareError';
		this.code = code;
	}
}

/**
 * Whether a string can be a Runware API key.
 *
 * Runware does not publish a key shape, so only the obviously unusable values
 * are refused here; the authoritative answer comes from the first request.
 *
 * @param key - candidate key.
 * @returns a human message when the key is unusable, otherwise undefined.
 */
export function runwareKeyProblem(key) {
	const wanted = typeof key === 'string' ? key.trim() : '';
	if (wanted === '') {
		return 'No Runware API key is stored yet. Open Settings → Plugins → Image Studio and paste your key.';
	}
	if (/\s/.test(wanted)) return 'The Runware API key must not contain spaces or line breaks.';
	return undefined;
}

/**
 * Build one Runware image task.
 *
 * The dimensions are expressed as width and height rather than a resolution
 * preset: the four offered ratios have documented frames in each model's price
 * tier, and this is the one shape every model below accepts for a text prompt.
 *
 * @param options.model - curated Runware model or AIR.
 * @param options.prompt - what to draw.
 * @param options.tier - tier id or label (e.g. `1K`, `1024`).
 * @param options.aspect - one of `1:1`, `4:3`, `3:4`, `16:9`, `9:16`.
 * @param options.count - number of images (1–8; one for vector models).
 * @param options.format - requested output format.
 * @param options.seed - optional deterministic seed.
 * @param options.taskUUID - optional task id, for tests and recovery.
 * @returns `{ task, model, tier, format, dimensions }`.
 */
export function buildRunwareTask({
	model,
	prompt,
	tier,
	aspect,
	count,
	format,
	seed,
	taskUUID = randomUUID(),
}) {
	const resolved = typeof model === 'string' ? resolveRunwareModel(model) : model;
	if (resolved === undefined) {
		throw new RunwareError(`"${String(model)}" is not one of the Runware models this studio knows.`, 'runware-unknown-model');
	}
	const text = String(prompt ?? '').trim();
	if (text === '') throw new RunwareError('Write a prompt describing the image first.', 'runware-prompt-missing');

	const resolvedTier = resolveRunwareTier(resolved, tier);
	const outputFormat = normalizeRunwareFormat(resolved, format);
	const { width, height } = runwareDimensions(resolved, resolvedTier, aspect);
	const task = {
		taskType: resolved.taskType,
		taskUUID,
		model: resolved.id,
		positivePrompt: text,
		width,
		height,
		outputFormat,
		includeCost: true,
		// Async works for every model; sync would hold the HTTP call and still
		// need the same poll fallback after 120 seconds.
		deliveryMethod: 'async',
	};
	if (resolved.supportsCount !== false) {
		task.numberResults = Math.min(8, Math.max(1, Math.trunc(Number(count) || 1)));
	}
	if (Number.isInteger(seed)) task.seed = seed;
	return { task, model: resolved, tier: resolvedTier, format: outputFormat, dimensions: { width, height } };
}

/**
 * Send one batch and decode Runware's envelope.
 *
 * @param tasks - one-element task array.
 * @param options.apiKey - RUNWARE_API_KEY.
 * @param options.signal - cooperative cancellation.
 * @param options.deadline - absolute epoch-ms deadline.
 * @param options.fetchImpl - fetch to use; the tests inject a fake.
 * @returns `{ data, errors }`, both arrays.
 */
async function sendTasks(tasks, { apiKey, signal, deadline, fetchImpl = fetch }) {
	const problem = runwareKeyProblem(apiKey);
	if (problem !== undefined) throw new RunwareError(problem, 'runware-key-missing');

	const remaining = deadline === undefined ? undefined : deadline - Date.now();
	if (remaining !== undefined && remaining <= 0) throw new RunwareError('The Runware request ran out of time.', 'runware-timeout');
	const signals = [];
	if (remaining !== undefined) signals.push(AbortSignal.timeout(Math.max(1, remaining)));
	if (signal !== undefined) signals.push(signal);

	let response;
	try {
		response = await fetchImpl(RUNWARE_API_URL, {
			method: 'POST',
			headers: {
				authorization: `Bearer ${String(apiKey).trim()}`,
				'content-type': 'application/json',
			},
			body: JSON.stringify(tasks),
			redirect: 'error',
			...(signals.length > 0 ? { signal: AbortSignal.any(signals) } : {}),
		});
	} catch (error) {
		const cancelled = signal?.aborted === true;
		const timedOut = error?.name === 'AbortError' || error?.name === 'TimeoutError';
		if (timedOut || cancelled) {
			throw new RunwareError(
				cancelled ? 'The Runware call was cancelled.' : 'The Runware call ran out of time; it may still finish and be billed.',
				cancelled ? 'runware-aborted' : 'runware-timeout',
			);
		}
		throw new RunwareError(`Runware could not be reached: ${scrub(String(error?.message ?? error), apiKey)}`, 'runware-network');
	}

	const text = await response.text();
	let body;
	try {
		body = text === '' ? {} : JSON.parse(text);
	} catch {
		if (!response.ok) failForStatus(response.status, text, apiKey);
		throw new RunwareError('Runware answered with something that is not JSON.', 'runware-bad-response');
	}

	if (!response.ok) failForStatus(response.status, text, apiKey, body);
	const errors = Array.isArray(body?.errors) ? body.errors : [];
	if (errors.length > 0) {
		const first = errors[0];
		const message = scrub(
			typeof first?.message === 'string' && first.message.trim() !== ''
				? first.message
				: `Runware reported ${String(first?.code ?? 'an error')}.`,
			apiKey,
		);
		throw new RunwareError(`Runware rejected the request: ${clip(message)}`, `runware-${String(first?.code ?? 'error')}`);
	}
	return { data: Array.isArray(body?.data) ? body.data : [], errors };
}

/**
 * Turn an HTTP failure into a short, useful explanation.
 *
 * @param status - HTTP status.
 * @param text - response body as text.
 * @param apiKey - key, only for scrubbing.
 * @param body - parsed error body, when it was JSON.
 * @throws always.
 */
function failForStatus(status, text, apiKey, body) {
	const provider = Array.isArray(body?.errors) && body.errors.length > 0 ? body.errors[0] : undefined;
	const detail = provider?.message ?? (typeof body?.message === 'string' ? body.message : text);
	const suffix = detail ? `: ${clip(scrub(String(detail), apiKey))}` : '';
	if (status === 401 || status === 403) {
		throw new RunwareError('Runware rejected the request: the API key is invalid or has no access to this model.', 'runware-unauthorized');
	}
	if (status === 402) {
		throw new RunwareError('Runware reported insufficient balance on this account.', 'runware-no-credit');
	}
	if (status === 429) {
		throw new RunwareError('Runware is rate limiting this account; wait a little before retrying.', 'runware-rate-limited');
	}
	if (status === 400 || status === 422) {
		throw new RunwareError(`Runware rejected the parameters (HTTP ${status})${suffix}`, 'runware-bad-request');
	}
	if (status >= 500) {
		throw new RunwareError(`Runware failed on its side (HTTP ${status})${suffix}`, 'runware-server-error');
	}
	throw new RunwareError(`Runware answered with HTTP ${status}${suffix}`, 'runware-http-error');
}

/**
 * Sleep that wakes early when the caller cancels.
 *
 * @param ms - milliseconds to wait.
 * @param signal - optional cancellation.
 */
function sleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new RunwareError('The Runware call was cancelled.', 'runware-aborted'));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener?.('abort', onAbort);
			resolve();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(new RunwareError('The Runware call was cancelled.', 'runware-aborted'));
		};
		signal?.addEventListener?.('abort', onAbort, { once: true });
	});
}

/**
 * Read every finished image out of a Runware data array.
 *
 * Rows with `status: "processing"` carry no image yet. A result can arrive as
 * a URL, a data URI, or base64 data, and the same image can be listed again on
 * later polls, so rows are keyed by Runware's image id when one is present.
 *
 * @param data - Runware's `data` array.
 * @param fallback - dimensions to record when the response omits them.
 * @returns image descriptors in arrival order.
 */
function imagesFromData(data, fallback) {
	const seen = new Set();
	const out = [];
	for (const row of Array.isArray(data) ? data : []) {
		if (row === null || typeof row !== 'object') continue;
		if (row.status === 'processing' || row.status === 'error') continue;
		const url = typeof row.imageURL === 'string' ? row.imageURL : '';
		const dataUri = typeof row.imageDataURI === 'string' ? row.imageDataURI : '';
		const base64Data = typeof row.imageBase64Data === 'string' ? row.imageBase64Data : '';
		if (url === '' && dataUri === '' && base64Data === '') continue;
		const key = typeof row.imageUUID === 'string' && row.imageUUID !== ''
			? `uuid:${row.imageUUID}`
			: `url:${url || dataUri || base64Data.slice(0, 40)}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			url: url !== '' ? url : undefined,
			dataUri: dataUri !== '' ? dataUri : undefined,
			base64Data: base64Data !== '' ? base64Data : undefined,
			contentType: typeof row.imageMimeType === 'string' ? row.imageMimeType : undefined,
			width: Number.isFinite(row.width) ? row.width : fallback.width,
			height: Number.isFinite(row.height) ? row.height : fallback.height,
			cost: Number.isFinite(row.cost) ? row.cost : undefined,
		});
	}
	return out;
}

/**
 * Whether at least one row still says the task is in progress.
 *
 * @param data - Runware's `data` array.
 * @returns true while the task has not finished.
 */
function isProcessing(data) {
	return (Array.isArray(data) ? data : []).some((row) => {
		if (row === null || typeof row !== 'object') return false;
		if (row.status === 'processing') return true;
		return row.status === undefined && typeof row.imageURL !== 'string' && typeof row.imageBase64Data !== 'string' && typeof row.imageDataURI !== 'string';
	});
}

/**
 * Sum the per-image costs Runware reports, when it reports any.
 *
 * @param images - finished image descriptors.
 * @returns USD amount, or undefined.
 */
function reportedCost(images) {
	const costs = images.map((image) => image.cost).filter((cost) => Number.isFinite(cost));
	if (costs.length === 0) return undefined;
	return Math.round(costs.reduce((sum, cost) => sum + cost, 0) * 1e6) / 1e6;
}

/**
 * Submit one image task and wait for its results.
 *
 * @param options.model - curated model or AIR.
 * @param options.prompt - what to draw.
 * @param options.tier - tier id or label.
 * @param options.aspect - one of the offered ratios.
 * @param options.count - images requested.
 * @param options.format - requested format.
 * @param options.seed - optional seed.
 * @param options.apiKey - RUNWARE_API_KEY.
 * @param options.timeoutMs - total wall-clock budget.
 * @param options.pollIntervalMs - delay between polls; defaults to two seconds.
 * @param options.signal - cooperative cancellation.
 * @param options.onProgress - observer receiving `{ status, requestId, progress, queuePosition }`.
 * @param options.fetchImpl - fetch to use; tests inject a fake.
 * @returns `{ images, cost, taskUUID, model, tier, format, dimensions }`.
 */
export async function runwareWait({
	model,
	prompt,
	tier,
	aspect,
	count,
	format,
	seed,
	apiKey,
	timeoutMs,
	pollIntervalMs = RUNWARE_POLL_INTERVAL_MS,
	signal,
	onProgress,
	fetchImpl = fetch,
}) {
	const { task, model: resolved, tier: resolvedTier, format: outputFormat, dimensions } = buildRunwareTask({
		model,
		prompt,
		tier,
		aspect,
		count,
		format,
		seed,
	});
	const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 240000;
	const deadline = Date.now() + timeout;
	const requestId = task.taskUUID;
	onProgress?.({ status: 'submitting', requestId });

	const submitted = await sendTasks([task], { apiKey, signal, deadline, fetchImpl });
	let data = submitted.data;
	let images = imagesFromData(data, dimensions);

	// Poll until the task's rows stop reporting processing, or the budget ends.
	while (isProcessing(data) || images.length === 0) {
		const status = data.find((row) => row?.status === 'processing');
		onProgress?.({
			status: 'processing',
			requestId,
			progress: Number.isFinite(status?.progress) ? status.progress : undefined,
			queuePosition: Number.isFinite(status?.queuePosition) ? status.queuePosition : undefined,
		});
		if (Date.now() >= deadline) {
			throw new RunwareError(
				'Runware did not finish within the allotted time; the task may still complete and be billed. Check Runware before starting another.',
				'runware-timeout',
			);
		}
		await sleep(Math.min(pollIntervalMs, Math.max(1, deadline - Date.now())), signal);
		const polled = await sendTasks(
			[{ taskType: 'getResponse', taskUUID: requestId }],
			{ apiKey, signal, deadline, fetchImpl },
		);
		data = polled.data;
		images = imagesFromData(data, dimensions);
	}

	if (images.length === 0) throw new RunwareError('Runware finished without returning an image.', 'runware-empty-result');
	const cost = reportedCost(images);
	onProgress?.({ status: 'done', requestId, cost });
	return {
		images,
		cost,
		taskUUID: requestId,
		model: resolved,
		tier: resolvedTier,
		format: outputFormat,
		dimensions,
	};
}

/** Keep provider text readable and bounded. */
function clip(text) {
	const clean = String(text).replace(/\s+/g, ' ').trim();
	return clean.length > MAX_ERROR_TEXT ? `${clean.slice(0, MAX_ERROR_TEXT - 1)}…` : clean;
}

/** Never let a provider message echo the credential back. */
function scrub(text, key) {
	const secret = typeof key === 'string' ? key.trim() : '';
	return secret === '' ? String(text) : String(text).split(secret).join('[redacted]');
}
