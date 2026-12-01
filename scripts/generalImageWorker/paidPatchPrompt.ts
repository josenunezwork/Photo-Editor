const PAID_PATCH_PROMPT_LIMIT = 400;
const SURROUND = 'Continue the adjacent surface, grain, and crossing edges through the marked area. Match the lighting and colour. Keep the crop framing, unmarked pixels, and existing labels and hardware in place. Add no new text or objects.';

export function paidPatchPrompt(prompt: string): string {
  const instruction = prompt.replace(/\s+/gu, ' ').trim();
  if (!instruction) return SURROUND;
  const available = PAID_PATCH_PROMPT_LIMIT - SURROUND.length - 1;
  const bounded = instruction.slice(0, available).replace(/[\uD800-\uDBFF]$/u, '');
  return `${SURROUND} ${bounded}`;
}
