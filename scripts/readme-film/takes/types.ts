import type { Segment } from '../cut';
import type { Stage } from '../stage';

export interface Take {
  readonly scheme: 'dark' | 'light';
  readonly models: boolean;
  readonly off?: string | undefined;
  readonly prepare: (stage: Stage) => Promise<void>;
  readonly play: (stage: Stage) => Promise<void>;
}

export interface Still {
  readonly file: string;
  readonly models: boolean;
  readonly prepare: (stage: Stage) => Promise<void>;
}

export interface Clip {
  readonly file: string;
  readonly width: number;
  readonly shape?: number;
  readonly fps: number;
  readonly quality?: number;
  readonly backdrop?: boolean;
  readonly travels?: boolean;
  readonly segments: readonly Segment[];
}
