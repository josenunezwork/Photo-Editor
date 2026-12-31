import { expect, it } from 'vitest';

import { isOneSimpleChange } from './oneSimpleChange';

it('takes a sentence for one simple change only when nothing of it is left over', () => {
  for (const words of ['Could you make this photo a little lighter, please?', 'crop to 4:5', 'resize to 1200 wide', 'white background', 'cut out the product', 'add a soft shadow under the product', "it's too yellow", 'warmer than before', 'even warmer', 'not so warm', 'as warm as before', 'cooler instead']) expect(isOneSimpleChange(words), words).toBe(true);
  for (const words of ['brighten only the label', "make it brighter but don't touch the background", 'crop to 4:5 and leave 10% space', 'white background and remove the dust', 'brighter, warmer', 'warm up the wood', 'make the background #F4F1EC']) expect(isOneSimpleChange(words), words).toBe(false);
});
