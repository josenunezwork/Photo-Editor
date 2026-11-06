export const COPY = {
  usage: 'studio:camera normalize --input FOLDER --out NEW [--assume-srgb] [--allow-held]\nstudio:camera verify --out NEW',
  title: 'Camera Intake Proof',
  note: 'Local preview of normalized originals. Only deliverables contain production images. Keep operator.json and original rights records private. No original JPEGs are included.',
  held: 'Held: no preview or output is generated from unqualified pixels.',
  incomplete: 'Incomplete unless COMPLETE.json exists and fresh verification passes.',
  refused: 'Camera intake refused: ',
} as const;
