/**
 * The Runware client and catalogue, driven offline: request shaping, the async
 * poll, cost estimates and the failure envelope. No network or real key is used.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
	DEFAULT_RUNWARE_MODEL,
	estimateRunwareCost,
	normalizeRunwareFormat,
	publicRunwareModels,
	resolveRunwareModel,
	resolveRunwareTier,
	runwareDimensions,
} from '../lib/runware-catalog.js';
import { RunwareError, buildRunwareTask, runwareKeyProblem, runwareWait } from '../lib/runware.js';
import { generateRunwareImages } from '../lib/runware-generate.js';
import { readIndex } from '../lib/gallery.js';
import { runwareModelMenu } from '../lib/tool.js';

const KEY = 'rw-test-key';

const json = (body, status = 200) => new Response(JSON.stringify(body), {
	status,
	headers: { 'content-type': 'application/json' },
});

test('the curated Runware catalogue carries published prices and usable tiers', () => {
	const nano = resolveRunwareModel('google:gemini-nano-banana@3');
	assert.equal(DEFAULT_RUNWARE_MODEL, 'google:gemini-nano-banana@3');
	assert.equal(nano.label, 'Nano Banana 3');
	assert.equal(nano.tiers.find((tier) => tier.id === '1K').pricePerImage, 0.0336);
	assert.equal(nano.tiers.find((tier) => tier.id === '2K').pricePerImage, 0.0504);
	assert.equal(nano.tiers.find((tier) => tier.id === '4K').pricePerImage, 0.113);
	assert.equal(nano.formats.includes('SVG'), true);
	assert.equal(nano.supports.transparent, true);
	assert.equal(estimateRunwareCost(nano, resolveRunwareTier(nano, '2K'), 5).estimatedTotal, 0.252,
		'five 2K Nano Banana 3 images cost the published $0.0504 each');
	assert.deepEqual(runwareDimensions(nano, resolveRunwareTier(nano, '2K'), '16:9'), { width: 2720, height: 1530 });
	assert.equal(resolveRunwareModel('nano banana 3').id, nano.id, 'labels resolve as well as AIRs');
	assert.equal(resolveRunwareModel('unknown:model@1'), undefined);
	assert.equal(publicRunwareModels().length >= 8, true);
});

test('the fast and vector models keep their own task shapes and price basis', () => {
	const flux = resolveRunwareModel('bfl:flux@3-image-klein');
	assert.equal(flux.priceBasis, 'measured');
	assert.equal(estimateRunwareCost(flux, resolveRunwareTier(flux, '1024'), 3).exact, false);
	assert.deepEqual(runwareDimensions(flux, resolveRunwareTier(flux, '1024'), '4:3'), { width: 1024, height: 768 });

	const vector = resolveRunwareModel('recraft:v4-pro@vector');
	const { task } = buildRunwareTask({ model: vector, prompt: 'a geometric mark', tier: '2K', aspect: '1:1', count: 4, format: 'SVG' });
	assert.equal(task.taskType, 'vectorize');
	assert.equal(task.outputFormat, 'SVG');
	assert.equal('numberResults' in task, false, 'vectorize does not document numberResults');
	assert.equal(task.width, 2048);
	assert.equal(task.height, 2048);
	assert.equal(normalizeRunwareFormat(vector, 'PNG'), 'SVG', 'unsupported formats fall back to the model default');
});

test('a Nano Banana 3 task carries the documented frame and async envelope', () => {
	const { task, tier } = buildRunwareTask({
		model: 'google:gemini-nano-banana@3',
		prompt: 'A red chair on a blue background',
		tier: '1K',
		aspect: '16:9',
		count: 2,
		format: 'PNG',
		seed: 7,
	});
	assert.equal(task.taskType, 'imageInference');
	assert.equal(task.model, 'google:gemini-nano-banana@3');
	assert.equal(task.positivePrompt, 'A red chair on a blue background');
	assert.equal(task.width, 1344);
	assert.equal(task.height, 756);
	assert.equal(task.numberResults, 2);
	assert.equal(task.outputFormat, 'PNG');
	assert.equal(task.includeCost, true);
	assert.equal(task.deliveryMethod, 'async');
	assert.equal(task.seed, 7);
	assert.equal('resolution' in task, false, 'resolution and width/height must not be combined');
	assert.equal(tier.id, '1K');
});

test('runwareWait submits one array-wrapped task, polls getResponse, and returns images and cost', async () => {
	const calls = [];
	const fetchImpl = async (url, init = {}) => {
		calls.push({ url: String(url), headers: init.headers, body: JSON.parse(String(init.body)) });
		const tasks = JSON.parse(String(init.body));
		if (tasks[0].taskType === 'getResponse') {
			return json({
				data: [{
					taskType: 'getResponse',
					taskUUID: tasks[0].taskUUID,
					status: 'success',
					imageURL: 'https://im.runware.ai/test.png',
					imageUUID: 'image-one',
					width: 1344,
					height: 756,
					cost: 0.0336,
				}],
			});
		}
		return json({
			data: [{ taskType: 'imageInference', taskUUID: tasks[0].taskUUID, status: 'processing', progress: 10 }],
		});
	};

	const result = await runwareWait({
		model: 'google:gemini-nano-banana@3',
		prompt: 'a poster',
		tier: '1K',
		aspect: '16:9',
		count: 1,
		format: 'PNG',
		apiKey: KEY,
		timeoutMs: 10000,
		pollIntervalMs: 1,
		fetchImpl,
	});
	assert.equal(calls.length, 2, 'one submission and one poll');
	assert.equal(calls[0].url, 'https://api.runware.ai/v1');
	assert.equal(calls[0].headers.authorization, `Bearer ${KEY}`);
	assert.equal(Array.isArray(calls[0].body), true);
	assert.equal(calls[0].body[0].taskType, 'imageInference');
	assert.equal(calls[1].body[0].taskType, 'getResponse');
	assert.equal(calls[1].body[0].taskUUID, calls[0].body[0].taskUUID);
	assert.equal(result.images.length, 1);
	assert.equal(result.images[0].url, 'https://im.runware.ai/test.png');
	assert.equal(result.cost, 0.0336);
	assert.equal(result.tier.id, '1K');
});

test('Runware failures are readable, coded, and never echo the key', async () => {
	assert.match(runwareKeyProblem(''), /Runware API key/);
	assert.match(runwareKeyProblem('has space'), /spaces/);
	assert.equal(runwareKeyProblem(KEY), undefined);

	await assert.rejects(
		runwareWait({
			model: 'google:gemini-nano-banana@3',
			prompt: 'a chair',
			tier: '1K',
			aspect: '1:1',
			count: 1,
			format: 'PNG',
			apiKey: KEY,
			timeoutMs: 1000,
			fetchImpl: async () => json({ errors: [{ code: 'invalidApiKey', message: `bad key ${KEY}` }] }, 401),
		}),
		(error) => {
			assert.ok(error instanceof RunwareError);
			assert.match(error.message, /API key is invalid/i);
			assert.equal(error.message.includes(KEY), false);
			return true;
		},
	);

	await assert.rejects(
		runwareWait({
			model: 'google:gemini-nano-banana@3',
			prompt: 'a chair',
			tier: '1K',
			aspect: '1:1',
			count: 1,
			format: 'PNG',
			apiKey: KEY,
			timeoutMs: 1000,
			fetchImpl: async () => json({ errors: [{ code: 'invalidApiKey', message: `secret ${KEY} rejected` }] }),
		}),
		/secret \[redacted\] rejected/,
	);

	await assert.rejects(
		runwareWait({
			model: 'google:gemini-nano-banana@3',
			prompt: 'a chair',
			tier: '1K',
			aspect: '1:1',
			count: 1,
			format: 'PNG',
			apiKey: '',
			timeoutMs: 1000,
			fetchImpl: () => { throw new Error('must not be called'); },
		}),
		/No Runware API key/,
	);
});

test('a Runware generation downloads its image and lands in the gallery with the reported cost', async () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-runware-'));
	const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
	const fetchImpl = async (url, init = {}) => {
		const target = String(url);
		if (target === 'https://api.runware.ai/v1') {
			const tasks = JSON.parse(String(init.body));
			if (tasks[0].taskType === 'getResponse') {
				return json({
					data: [{
						taskType: 'getResponse',
						taskUUID: tasks[0].taskUUID,
						status: 'success',
						imageURL: 'https://im.runware.ai/one.png',
						imageUUID: 'one',
						width: 1024,
						height: 1024,
						cost: 0.0336,
					}],
				});
			}
			return json({
				data: [{ taskType: 'imageInference', taskUUID: tasks[0].taskUUID, status: 'processing' }],
			});
		}
		if (target === 'https://im.runware.ai/one.png') {
			return new Response(png, { status: 200, headers: { 'content-type': 'image/png' } });
		}
		throw new Error(`unexpected fetch ${target}`);
	};

	try {
		const result = await generateRunwareImages({
			live: {
				defaultRunwareModel: 'google:gemini-nano-banana@3',
				defaultRunwareResolution: '1K',
				defaultAspect: '1:1',
				defaultCount: 1,
				imageTimeoutMs: 10000,
				runwareTimeoutMs: 10000,
			},
			resolveRunwareKey: async () => ({ value: KEY, source: 'file' }),
			resolveRoot: () => root,
		}, {
			prompt: 'a small still',
			model: 'google:gemini-nano-banana@3',
			aspect: '1:1',
			count: 1,
			resolution: '1K',
			format: 'PNG',
		}, { fetchImpl, pollIntervalMs: 1 });

		assert.equal(result.entries.length, 1);
		assert.equal(result.reportedCost, 0.0336);
		const stored = readIndex(root).items;
		assert.equal(stored.length, 1);
		assert.equal(stored[0].provider, 'runware');
		assert.equal(stored[0].model, 'google:gemini-nano-banana@3');
		assert.equal(stored[0].tier, '1K');
		assert.deepEqual(fs.readFileSync(path.join(root, 'files', `${stored[0].id}.png`)), png);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});

test('the price menu turns the catalogue into model and tier choices with totals', () => {
	const menu = runwareModelMenu(5, '9:16');
	assert.equal(menu.aspect, '9:16');
	assert.equal(menu.count, 5);
	assert.equal(menu.currency, 'USD');
	const nano = menu.models.find((model) => model.id === 'google:gemini-nano-banana@3');
	assert.equal(nano.tiers.find((tier) => tier.id === '2K').estimatedTotal, 0.252);
	assert.equal(nano.tiers.find((tier) => tier.id === '2K').width, 1530);
	assert.equal(nano.tiers.find((tier) => tier.id === '2K').height, 2720);
	assert.match(menu.summary, /Nano Banana 3/);
	assert.match(menu.summary, /ask the person which one to use/i);
});

test('the GPT Image estimate is marked as an estimate, not a flat rate', () => {
	const gpt = resolveRunwareModel('openai:gpt-image@2.6-flare');
	assert.equal(gpt.priceBasis, 'token');
	const estimate = estimateRunwareCost(gpt, resolveRunwareTier(gpt, 'standard'), 4);
	assert.equal(estimate.exact, false);
	assert.equal(estimate.estimatedTotal, 0.668);
	assert.equal(estimate.priceBasis, 'token');
});
