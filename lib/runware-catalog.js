/**
 * The Runware catalogue: image models with their AIR identifier, the sizes
 * each price tier accepts, and the published USD prices used to answer "how
 * much will this cost?" before a request is sent.
 *
 * The numbers and dimension tables below were read from Runware's own model
 * schemas and pricing documentation on 2026-12-15:
 *
 *   https://runware.ai/docs/models/<id>/schema.json  (info["x-pricing"])
 *   https://runware.ai/docs/models-api/pricing
 *
 * Runware changes its catalogue often. This module is the single place to
 * update; the plugin's Git update carries the new snapshot to every machine.
 * Prices are estimates, not a quote: per-token and compute-billed models depend
 * on the prompt and settings, and only a real run reports its final cost.
 */

/** When the prices and dimension tables below were checked against Runware. */
export const RUNWARE_PRICING_AS_OF = '2026-12-15';

/** Human-facing pricing documentation. */
export const RUNWARE_PRICING_URL = 'https://runware.ai/docs/models-api/pricing';

/** The formats the studio can store from Runware. */
export const RUNWARE_FORMATS = ['PNG', 'JPG', 'WEBP', 'SVG'];

/** Aspect choices offered by the page, in the order it lists them. */
const ASPECT_KEYS = ['1:1', '4:3', '3:4', '16:9', '9:16'];

/** Nano Banana's documented dimension table (also used by the flat-price models). */
const NANO_SIZES = {
	'1K': {
		'1:1': [1024, 1024],
		'4:3': [1152, 864],
		'3:4': [864, 1152],
		'16:9': [1344, 756],
		'9:16': [756, 1344],
	},
	'2K': {
		'1:1': [2048, 2048],
		'4:3': [2336, 1752],
		'3:4': [1752, 2336],
		'16:9': [2720, 1530],
		'9:16': [1530, 2720],
	},
	'4K': {
		'1:1': [4096, 4096],
		'4:3': [4672, 3504],
		'3:4': [3504, 4672],
		'16:9': [5440, 3060],
		'9:16': [3060, 5440],
	},
	'8K': {
		'1:1': [8192, 8192],
		'4:3': [9344, 7008],
		'3:4': [7008, 9344],
		'16:9': [10880, 6120],
		'9:16': [6120, 10880],
	},
};

/** Kling IMAGE 4.0's documented dimension table. */
const KLING_SIZES = {
	'2K': {
		'1:1': [2048, 2048],
		'4:3': [2336, 1760],
		'3:4': [1760, 2336],
		'16:9': [2720, 1536],
		'9:16': [1536, 2720],
	},
	'4K': {
		'1:1': [4096, 4096],
		'4:3': [4672, 3520],
		'3:4': [3520, 4672],
		'16:9': [5440, 3072],
		'9:16': [3072, 5440],
	},
	'8K': {
		'1:1': [8192, 8192],
		'4:3': [9344, 7040],
		'3:4': [7040, 9344],
		'16:9': [10880, 6144],
		'9:16': [6144, 10880],
	},
};

/** Recraft V4 Pro Vector's documented 2K dimension table. */
const RECRAFT_SIZES = {
	'2K': {
		'1:1': [2048, 2048],
		'4:3': [2432, 1792],
		'3:4': [1792, 2432],
		'16:9': [2688, 1536],
		'9:16': [1536, 2688],
	},
};

/**
 * A frame with the requested long side and aspect ratio, rounded to a multiple
 * of 16 because every family below accepts that step even when its documentation
 * does not list every ratio.
 *
 * @param longSide - the longer edge in pixels.
 * @param aspect - one of the five offered ratios, e.g. `4:3`.
 * @returns `[width, height]`.
 */
function frameForLongSide(longSide, aspect) {
	const [ratioWidth, ratioHeight] = aspect.split(':').map(Number);
	const landscape = ratioWidth >= ratioHeight;
	const shortSide = Math.max(16, Math.round((longSide * Math.min(ratioWidth, ratioHeight) / Math.max(ratioWidth, ratioHeight)) / 16) * 16);
	return landscape ? [longSide, shortSide] : [shortSide, longSide];
}

/** The generic tier map, used by models whose docs do not print a ratio table. */
function flatSizes(label) {
	const sizes = {};
	for (const aspect of ASPECT_KEYS) sizes[aspect] = NANO_SIZES[label][aspect];
	return sizes;
}

const MODEL_LIST = [
	{
		id: 'google:gemini-nano-banana@3',
		label: 'Nano Banana 3',
		note: 'Gemini flagship. Strong prompt following and typography, 1K–8K, transparent PNG and SVG output.',
		bestFor: ['hero', 'text', 'photo', 'transparent', 'vector'],
		taskType: 'imageInference',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '1K',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'WEBP', 'SVG'],
		defaultFormat: 'PNG',
		supports: { transparent: true, vector: true, edit: true },
		tiers: [
			{ id: '1K', label: '1K', pricePerImage: 0.0336, dimensions: NANO_SIZES['1K'] },
			{ id: '2K', label: '2K', pricePerImage: 0.0504, dimensions: NANO_SIZES['2K'] },
			{ id: '4K', label: '4K', pricePerImage: 0.113, dimensions: NANO_SIZES['4K'] },
			{ id: '8K', label: '8K', pricePerImage: 0.34, dimensions: NANO_SIZES['8K'] },
		],
	},
	{
		id: 'google:nano-banana@2.1',
		label: 'Nano Banana 2.1',
		note: 'Previous Gemini generation. Cheaper 4K than Nano Banana 3 and a good everyday still.',
		bestFor: ['hero', 'photo', 'product', 'edit'],
		taskType: 'imageInference',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '1K',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP'],
		defaultFormat: 'PNG',
		supports: { transparent: false, vector: false, edit: true },
		tiers: [
			{ id: '1K', label: '1K', pricePerImage: 0.0336, dimensions: NANO_SIZES['1K'] },
			{ id: '2K', label: '2K', pricePerImage: 0.0504, dimensions: NANO_SIZES['2K'] },
			{ id: '4K', label: '4K', pricePerImage: 0.0756, dimensions: NANO_SIZES['4K'] },
		],
	},
	{
		id: 'google:nano-banana@2-lite',
		label: 'Nano Banana 2 Lite',
		note: 'The least expensive Gemini image tier. 1K only, good for quick drafts and variations.',
		bestFor: ['draft', 'variations'],
		taskType: 'imageInference',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '1K',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP'],
		defaultFormat: 'PNG',
		supports: { transparent: false, vector: false, edit: true },
		tiers: [{ id: '1K', label: '1K', pricePerImage: 0.0336, dimensions: NANO_SIZES['1K'] }],
	},
	{
		id: 'openai:gpt-image@2.6-flare',
		label: 'GPT Image 2.6 Flare',
		note: 'Fast OpenAI image model for iteration. Typography, transparent PNG and SVG; billed by tokens, ~$0.17 typical.',
		bestFor: ['text', 'web', 'transparent', 'vector', 'draft'],
		taskType: 'imageInference',
		priceBasis: 'token',
		currency: 'USD',
		defaultTier: 'standard',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP', 'SVG'],
		defaultFormat: 'PNG',
		supports: { transparent: true, vector: true, edit: true },
		tiers: [{ id: 'standard', label: 'Standard', pricePerImage: 0.167, dimensions: flatSizes('1K') }],
	},
	{
		id: 'openai:gpt-image@2.6-sunburst',
		label: 'GPT Image 2.6 Sunburst',
		note: 'The slower, more precise GPT Image 2.6 variant. Typography, transparent PNG and SVG; billed by tokens, ~$0.17 typical.',
		bestFor: ['text', 'web', 'transparent', 'vector', 'hero'],
		taskType: 'imageInference',
		priceBasis: 'token',
		currency: 'USD',
		defaultTier: 'standard',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP', 'SVG'],
		defaultFormat: 'PNG',
		supports: { transparent: true, vector: true, edit: true },
		tiers: [{ id: 'standard', label: 'Standard', pricePerImage: 0.167, dimensions: flatSizes('1K') }],
	},
	{
		id: 'klingai:kling-image@4.0',
		label: 'Kling IMAGE 4.0',
		note: 'Kling\'s newest still model. 2K/4K/8K frames; priced per generated image.',
		bestFor: ['hero', 'photo', 'product', 'cinematic'],
		taskType: 'imageInference',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '2K',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP'],
		defaultFormat: 'PNG',
		supports: { transparent: false, vector: false, edit: true },
		tiers: [
			{ id: '2K', label: '2K', pricePerImage: 0.063, dimensions: KLING_SIZES['2K'] },
			{ id: '4K', label: '4K', pricePerImage: 0.094, dimensions: KLING_SIZES['4K'] },
			{ id: '8K', label: '8K', pricePerImage: 0.157, dimensions: KLING_SIZES['8K'] },
		],
	},
	{
		id: 'klingai:kling-image@3',
		label: 'Kling IMAGE 3.0',
		note: 'Cheaper Kling stills. A good second opinion when Kling\'s look fits the brief.',
		bestFor: ['photo', 'cinematic', 'draft'],
		taskType: 'imageInference',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '1K',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP'],
		defaultFormat: 'PNG',
		supports: { transparent: false, vector: false, edit: true },
		tiers: [{ id: '1K', label: '1K', pricePerImage: 0.028, dimensions: flatSizes('1K') }],
	},
	{
		id: 'bfl:flux@3-image-klein',
		label: 'FLUX 3 Image Klein',
		note: 'Very cheap, fast FLUX. Best first pass for drafts and many variations; measured runs, price depends on size and compute.',
		bestFor: ['draft', 'variations', 'photo'],
		taskType: 'imageInference',
		priceBasis: 'measured',
		currency: 'USD',
		defaultTier: '1024',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP'],
		defaultFormat: 'PNG',
		supports: { transparent: false, vector: false, edit: true },
		tiers: [
			{ id: '512', label: '512 px', pricePerImage: 0.0012, dimensions: Object.fromEntries(ASPECT_KEYS.map((aspect) => [aspect, frameForLongSide(512, aspect)])) },
			{ id: '1024', label: '1024 px', pricePerImage: 0.0024, dimensions: Object.fromEntries(ASPECT_KEYS.map((aspect) => [aspect, frameForLongSide(1024, aspect)])) },
			{ id: '2048', label: '2048 px', pricePerImage: 0.0132, dimensions: Object.fromEntries(ASPECT_KEYS.map((aspect) => [aspect, frameForLongSide(2048, aspect)])) },
			{ id: '4096', label: '4096 px', pricePerImage: 0.0971, dimensions: Object.fromEntries(ASPECT_KEYS.map((aspect) => [aspect, frameForLongSide(4096, aspect)])) },
		],
	},
	{
		id: 'bytedance:seedream@5.0-flash',
		label: 'Seedream 5.0 Flash',
		note: 'Fast ByteDance model. Flat price per image, good for product and lifestyle frames.',
		bestFor: ['product', 'lifestyle', 'photo'],
		taskType: 'imageInference',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '1K',
		defaultCount: 1,
		supportsCount: true,
		formats: ['PNG', 'JPG', 'WEBP'],
		defaultFormat: 'PNG',
		supports: { transparent: true, vector: false, edit: true },
		tiers: [
			{ id: '1K', label: '1K', pricePerImage: 0.0193, dimensions: flatSizes('1K') },
			{ id: '2K', label: '2K', pricePerImage: 0.0193, dimensions: flatSizes('2K') },
		],
	},
	{
		id: 'recraft:v4-pro@vector',
		label: 'Recraft V4 Pro Vector',
		note: 'Produces a real editable SVG (paths, not an embedded bitmap). One image per call; 2K canvas.',
		bestFor: ['vector', 'logo', 'icon', 'illustration'],
		taskType: 'vectorize',
		priceBasis: 'fixed',
		currency: 'USD',
		defaultTier: '2K',
		defaultCount: 1,
		supportsCount: false,
		formats: ['SVG'],
		defaultFormat: 'SVG',
		supports: { transparent: true, vector: true, edit: false },
		tiers: [{ id: '2K', label: '2K', pricePerImage: 0.30, dimensions: RECRAFT_SIZES['2K'] }],
	},
];

/** The curated Runware models, in the order the picker lists them. */
export const RUNWARE_MODELS = MODEL_LIST;

/** The Runware model used when the caller names nothing. */
export const DEFAULT_RUNWARE_MODEL = RUNWARE_MODELS[0].id;

/** The Runware model used when the caller names nothing. */
export const DEFAULT_RUNWARE_TIER = RUNWARE_MODELS[0].defaultTier;

/**
 * Find a curated Runware model by AIR or display label.
 *
 * @param value - AIR such as `google:gemini-nano-banana@3`, or a label.
 * @returns the model, or undefined when it is not in the curated list.
 */
export function resolveRunwareModel(value) {
	const wanted = typeof value === 'string' ? value.trim().toLowerCase() : '';
	if (wanted === '') return undefined;
	return RUNWARE_MODELS.find((model) => model.id.toLowerCase() === wanted || model.label.toLowerCase() === wanted);
}

/**
 * Resolve one price tier of a model.
 *
 * @param model - a curated model.
 * @param value - tier id or label, e.g. `1K`, `1024`, `standard`.
 * @returns the tier; the model's default when `value` is unknown.
 */
export function resolveRunwareTier(model, value) {
	if (model === undefined || model === null) return undefined;
	const wanted = typeof value === 'string' ? value.trim().toLowerCase() : '';
	const found = model.tiers.find((tier) => tier.id.toLowerCase() === wanted || tier.label.toLowerCase() === wanted);
	if (found !== undefined) return found;
	return model.tiers.find((tier) => tier.id === model.defaultTier) ?? model.tiers[0];
}

/**
 * Choose a format the model actually documents.
 *
 * @param model - a curated model.
 * @param value - requested format.
 * @returns a supported uppercase format, or the model's default.
 */
export function normalizeRunwareFormat(model, value) {
	const wanted = typeof value === 'string' ? value.trim().toUpperCase() : '';
	if (model !== undefined && model.formats.includes(wanted)) return wanted;
	return model?.defaultFormat ?? 'PNG';
}

/**
 * Frame dimensions for an aspect at a given tier.
 *
 * @param model - curated model.
 * @param tier - resolved price tier.
 * @param aspect - one of the offered ratios.
 * @returns `{ width, height }`.
 */
export function runwareDimensions(model, tier, aspect) {
	const wanted = tier?.dimensions?.[aspect] ?? tier?.dimensions?.['1:1'] ?? [1024, 1024];
	return { width: wanted[0], height: wanted[1] };
}

/**
 * Price estimate for one request.
 *
 * @param model - curated model.
 * @param tier - resolved price tier.
 * @param count - number of images, clamped to the model's ability.
 * @returns `{ currency, pricePerImage, count, estimatedTotal, priceBasis, exact }`.
 */
export function estimateRunwareCost(model, tier, count) {
	const wanted = model.supportsCount === false ? 1 : Math.min(8, Math.max(1, Math.trunc(Number(count) || 1)));
	const unit = Number(tier?.pricePerImage) || 0;
	return {
		currency: model.currency ?? 'USD',
		pricePerImage: unit,
		count: wanted,
		estimatedTotal: Math.round(unit * wanted * 1e6) / 1e6,
		priceBasis: model.priceBasis,
		exact: model.priceBasis === 'fixed',
	};
}

/**
 * A compact, JSON-safe description of the curated models for the page and the
 * agent's price menu.
 *
 * @returns the catalogue as plain objects.
 */
export function publicRunwareModels() {
	return RUNWARE_MODELS.map((model) => ({
		id: model.id,
		provider: 'runware',
		label: model.label,
		note: model.note,
		bestFor: [...model.bestFor],
		taskType: model.taskType,
		priceBasis: model.priceBasis,
		currency: model.currency,
		defaultTier: model.defaultTier,
		defaultCount: model.defaultCount,
		supportsCount: model.supportsCount !== false,
		formats: [...model.formats],
		defaultFormat: model.defaultFormat,
		supports: { ...model.supports },
		tiers: model.tiers.map((tier) => ({
			id: tier.id,
			label: tier.label,
			pricePerImage: tier.pricePerImage,
			dimensions: Object.fromEntries(Object.entries(tier.dimensions).map(([aspect, size]) => [aspect, [...size]])),
		})),
	}));
}
