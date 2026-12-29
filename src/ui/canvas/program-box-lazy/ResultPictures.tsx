import { useEffect, useRef } from 'react';

import type { ProgramBoxResult } from '@/lib/automation/generalImage/capability/programBox';

import { PROGRAM_BOX_COPY as COPY } from './programBoxCopy';
import { isPhotoFile } from './programBoxResults';

type PictureResult = Extract<ProgramBoxResult, { readonly kind: 'picture' }>;
const EDGE = 320, MOST = 6;

const stem = (name: string): string => name.split('/').at(-1)!.replace(/\.[^.]*$/u, '').toLowerCase();
/** The photo a result was made from: the longest given name that the new name repeats. */
const sourceOf = ({ name }: PictureResult, files: readonly File[]): File | undefined => files.filter(file => isPhotoFile(file) && stem(name).includes(stem(file.name))).sort((a, b) => b.name.length - a.name.length)[0];

function Small({ label, load }: { readonly label: string; readonly load: () => Promise<ImageBitmap> }) {
  const ref = useRef<HTMLCanvasElement>(null), loadRef = useRef(load);
  useEffect(() => {
    let live = true;
    void loadRef.current().then((bitmap) => {
      const canvas = ref.current, scale = Math.min(1, EDGE / Math.max(bitmap.width, bitmap.height));
      if (live && canvas) {
        canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const at = canvas.getContext('2d');
        if (at) { at.imageSmoothingQuality = 'high'; at.drawImage(bitmap, 0, 0, canvas.width, canvas.height); }
      }
      bitmap.close();
    }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return <canvas aria-label={label} className="h-28 w-full min-w-0 rounded bg-inset object-contain" height={1} ref={ref} role="img" width={1} />;
}

/** The first pictures a program made, each beside the photo it came from. Mount it anew for each run. */
export function ResultPictures({ files, results }: { readonly files: readonly File[]; readonly results: readonly ProgramBoxResult[] }) {
  const pictures = results.filter((one): one is PictureResult => one.kind === 'picture').slice(0, MOST);
  if (pictures.length === 0) return null;
  return (
    <ul className="grid gap-2">
      {pictures.map((picture) => {
        const source = sourceOf(picture, files), { bytes, height, name, width } = picture;
        return (
          <li className="grid min-w-0 gap-1" key={name}>
            <div className={source ? 'grid grid-cols-2 gap-1' : 'grid'}>
              {source ? <Small label={`${COPY.before}: ${source.name}`} load={() => createImageBitmap(source, { imageOrientation: 'from-image' })} /> : null}
              <Small label={`${COPY.after}: ${name}`} load={() => createImageBitmap(new ImageData(new Uint8ClampedArray(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength), width, height))} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
