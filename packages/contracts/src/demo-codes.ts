/**
 * Prepared demo tasks. The interface holds their prompts in both languages, and the simulated
 * engine holds their results. `insufficient_credits` ends with that error.
 */
export const DEMO_SAMPLES = [
  'study_plan',
  'sales_report',
  'cost_comparison',
  'earlier_opening',
  'coffee_habits',
  'tasting_poster',
  'event_form',
  'monday_summary',
  'insufficient_credits',
] as const;
export type DemoSample = (typeof DEMO_SAMPLES)[number];

/**
 * Codes the demo sends in `tool.progress` and `tool.approval_required`. The interface needs a
 * text for each one in both languages. It must still accept a code that is not listed.
 */
export const DEMO_STAGES = [
  'planning',
  'outlining',
  'writing',
  'building_file',
  'checking_file',
  'collecting_sources',
  'reading_sources',
  'rendering',
  'opening_page',
  'reading_page',
  'submitting_form',
  'running_checks',
  'transcribing',
  'speaking',
  'running_step',
] as const;
export type DemoStage = (typeof DEMO_STAGES)[number];

export const DEMO_ACTIONS = ['submit_sample_form'] as const;
export type DemoAction = (typeof DEMO_ACTIONS)[number];
