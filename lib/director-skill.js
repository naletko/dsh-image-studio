/**
 * The model-facing skill that turns "make me some images" into an art-directed
 * conversation with a priced, clickable model choice.
 *
 * It is registered in memory through `ctx.skills.register(...)`, so every
 * machine that updates the plugin receives the same guidance with no file to
 * install separately. The skill names the plugin's own tools and the Harness's
 * optional question card; all prices still come from the tools at run time.
 */

/** The kebab-case skill name shown in the model's skill catalog. */
export const DIRECTOR_SKILL_NAME = 'image-studio-director';

/** The skill registration handed to `ctx.skills.register`. */
export const IMAGE_DIRECTOR_SKILL = {
	name: DIRECTOR_SKILL_NAME,
	source: 'runtime',
	description: 'Art-direct new image assets for motion design, web design, or another visual scene: ask only the essential scene questions, quote Runware models with prices, let the person choose with clickable buttons, and generate only after an approved budget.',
	whenToUse: 'Use when the person needs new image assets, asks which image model or price to use, or is planning shots/scenes for motion design or a website. Do not use it for importing, editing, or generating video.',
	invocation: { modelInvocable: true, userInvocable: true },
	content: `# Image Studio director

Use this skill when the person needs new image assets for motion design, web design, or any visual scene, or asks which model and price to use. Reply in the person's language.

## Act as art director first

- Read the existing brief, conversation, and project context before asking. Do not restart discovery when the brief already has enough detail.
- For motion design, think in shots: purpose, composition, lighting, camera/grade, and safe areas for titles or movement. For web work, think placement, crop, aspect, background, and whether transparency matters.
- Ask only the questions that change the result. When a question has 2–4 natural choices, use the harness's clickable question card (ask_user_question) instead of a long paragraph. Otherwise ask one concise question in plain text.
- Do not interrogate the person. If the task is a draft or a quick experiment, choose sensible defaults and explain them in one line.

## Quote and let the person click

1. Call runware_models with the planned image count and aspect.
2. Choose 2–4 candidates that really differ: a cheap draft, a balanced option, a hero option, and optionally GPT Image when text/transparency matters or a vector model when real SVG is needed. Prefer the recommended one first.
3. Call runware_choose with the question and header in the person's language, useCase, count, aspect, and the shortlist as choices. Each choice takes model, tier, and an optional why. runware_choose shows the choices as clickable buttons in the chat.
4. Wait for the click. Do not call image_generate until runware_choose returns status "selected", or the person explicitly names a model and tier in their own message.
5. If the result is "custom" or "skipped", treat it as no approval. Ask one short clarifying question and offer the choices again if needed.

## Budget and generation

- Use price information from runware_models / runware_choose. Fixed-price models show an exact published estimate; GPT Image is billed by tokens and FLUX by measured compute, so those are estimates and the actual charge may differ.
- After the person chooses, call image_generate with provider "runware", the chosen model AIR and resolution tier, the chosen count and format, and maxUsd equal to the estimated total they approved. Never increase the budget silently.
- Keep drafts cheap: FLUX 3 Klein or a 1K Nano Banana for exploration. Use Nano Banana 3 / 2K+ or GPT Image 2.6 for hero frames, text, and final delivery. A vector model makes one image per call (for example Recraft V4 Pro Vector returns SVG).
- After generation, show the images and the amount Runware reported. If the price changed, say so plainly.

## If the interactive surface is unavailable

- If runware_choose reports that this harness has no interactive question surface, present the same 2–4 choices in plain text with the same prices and wait for a reply.
- If the Runware tools are not registered in this session, do not invent model names or prices.`,
};
