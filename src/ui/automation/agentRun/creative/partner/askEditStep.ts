import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

const LEADING_EDIT = /^(?:(?:gently|slightly) )?(?:add|adjust|align|apply|balance|blend|blur|boost|brighten|bring|center|centre|change|clean|clear|clone|convert|cool|copy|correct|crop|cut|darken|decrease|deepen|denoise|desaturate|dim|enlarge|enhance|erase|extend|fill|fit|fix|flip|frame|get rid|give|ground|heal|increase|inpaint|insert|keep|leave|level|lift|lighten|lower|make|mask|match|move|neutralize|normalise|normalize|outpaint|paint|place|preserve|put|raise|recolou?r|recover|reduce|remove|replace|resize|restore|retouch|rotate|saturate|scale|set|sharpen|smooth|soften|straighten|swap|take|tighten|tint|trim|turn|uncrop|upscale|warm|whiten|widen|wipe|zoom)\b/u;

/** An edit can own following list items. A bare subject such as “the corner logo” cannot start an edit. */
export function isAskEditStep(text: string): boolean {
  return LEADING_EDIT.test(stripConversationalEdgesV1(text));
}
