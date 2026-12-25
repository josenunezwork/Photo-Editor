import { useEffect, useState } from 'react';

const SIDE = 48;
/** The preview is itself compressed, so its white is near 255, not at it. */
const WHITE = 250;

/** Whether most of the picture's border is white or empty, from its RGBA pixels. */
function edgeIsWhite(data: Uint8ClampedArray, side: number): boolean {
  let white = 0, count = 0;
  for (let y = 0; y < side; y += 1) {
    for (let x = 0; x < side; x += y === 0 || y === side - 1 ? 1 : side - 1) {
      const at = (y * side + x) * 4;
      count += 1;
      if (data[at + 3]! < 8 || Math.min(data[at]!, data[at + 1]!, data[at + 2]!) >= WHITE) white += 1;
    }
  }
  return white * 2 >= count;
}

/** Null until the picture was looked at; while the next one is made the last answer stands. */
export function useWhiteEdge(url: string | null): boolean | null {
  const [white, setWhite] = useState<boolean | null>(null);
  useEffect(() => {
    if (url === null) return;
    let live = true;
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = SIDE;
      canvas.height = SIDE;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!live || !context) return;
      context.drawImage(image, 0, 0, SIDE, SIDE);
      setWhite(edgeIsWhite(context.getImageData(0, 0, SIDE, SIDE).data, SIDE));
    };
    image.src = url;
    return () => { live = false; };
  }, [url]);
  return white;
}
