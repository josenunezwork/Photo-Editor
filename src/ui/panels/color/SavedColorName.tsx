import { useEffect, useRef, useState } from 'react';

import { colorName } from '@/lib/shell/colorName';
import { MAX_COLOR_NAME_LENGTH, nameSavedColor, useSavedColorNames } from '@/lib/shell/savedColorNames';
import { TEXT_FIELD_CLASS } from '@/ui/primitives/textFieldClass';

/** The name of the Palette color in use, under the swatches. Mount it with `key={color}`: a draft belongs to one color. */
export function SavedColorName({ color, onUnsaved }: { color: string; onUnsaved: () => void }) {
  const saved = useSavedColorNames()[color] ?? '';
  const [draft, setDraft] = useState(saved);
  const draftRef = useRef(saved);
  const change = (text: string) => { draftRef.current = text; setDraft(text); };
  useEffect(() => { change(saved); }, [saved]);
  const commit = () => {
    if (draftRef.current.trim() === saved) { change(saved); return; }
    if (!nameSavedColor(color, draftRef.current)) onUnsaved();
  };
  // Another swatch takes this field away without a blur; what was typed is still meant for this color.
  const commitRef = useRef(commit);
  commitRef.current = commit;
  useEffect(() => () => { commitRef.current(); }, []);

  return (
    <input
      aria-label={'Name of saved color ' + color.toUpperCase()}
      autoComplete="off"
      className={TEXT_FIELD_CLASS.panel + ' mt-2 w-full'}
      data-saved-color-name=""
      maxLength={MAX_COLOR_NAME_LENGTH}
      onBlur={commit}
      onChange={(event) => change(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape' && draftRef.current !== saved) {
          event.preventDefault();
          event.stopPropagation();
          change(saved);
        }
      }}
      placeholder={'Name this ' + colorName(color).toLowerCase()}
      spellCheck={false}
      value={draft}
    />
  );
}
