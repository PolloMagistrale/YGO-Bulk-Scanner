/** Immagine in scala di grigi a bassa risoluzione (es. 64×90), una per fotogramma. */
export interface GrayFrame {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

/** Differenza media assoluta per pixel, 0..255. Fotogrammi di dimensioni diverse sono un errore. */
export function meanAbsDiff(a: GrayFrame, b: GrayFrame): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Fotogrammi di dimensioni diverse.');
  let sum = 0;
  const n = a.data.length;
  for (let i = 0; i < n; i++) sum += Math.abs((a.data[i] as number) - (b.data[i] as number));
  return n === 0 ? 0 : sum / n;
}

export type TrackerState =
  /** Nessuna carta davanti alla fotocamera. */
  | 'empty'
  /** Qualcosa è entrato nell'inquadratura ma si muove ancora. */
  | 'settling'
  /** Acquisita: si aspetta che la carta venga tolta prima di scansionare la successiva. */
  | 'await_removal';

export interface TrackerConfig {
  /** Differenza dallo sfondo oltre la quale si considera presente una carta. */
  presenceThreshold: number;
  /** Differenza tra fotogrammi consecutivi sotto la quale si considera ferma. */
  motionThreshold: number;
  /** Fotogrammi fermi consecutivi necessari per acquisire. */
  stableFrames: number;
  /** Fotogrammi di inquadratura vuota consecutivi necessari per considerare la carta rimossa. */
  emptyFrames: number;
}

export const DEFAULT_TRACKER_CONFIG: TrackerConfig = {
  presenceThreshold: 10,
  motionThreshold: 3,
  stableFrames: 6,
  emptyFrames: 8,
};

export interface TrackerOutput {
  state: TrackerState;
  /** true su UN SOLO fotogramma: quello in cui va scattata la foto per l'OCR. */
  capture: boolean;
  /** Differenza dallo sfondo e dal fotogramma precedente, per mostrarli a schermo. */
  diffFromBackground: number;
  motion: number;
  /** 0..1 di avanzamento verso l'acquisizione. */
  progress: number;
}

/**
 * Decide quando scattare. Una carta alla volta: dopo l'acquisizione non ne arriva un'altra
 * finché l'inquadratura non è tornata vuota per `emptyFrames` fotogrammi. Lo sfondo
 * "vuoto" si aggiorna lentamente quando non c'è nulla, per assorbire variazioni di luce.
 */
export class ScanTracker {
  private readonly cfg: TrackerConfig;
  private background: Float32Array | null = null;
  private previous: GrayFrame | null = null;
  private state: TrackerState = 'empty';
  private stable = 0;
  private empties = 0;

  constructor(config: Partial<TrackerConfig> = {}) {
    this.cfg = { ...DEFAULT_TRACKER_CONFIG, ...config };
  }

  getState(): TrackerState {
    return this.state;
  }

  /** Dimentica lo sfondo (es. dopo un cambio di inquadratura) e riparte da vuoto. */
  reset(): void {
    this.background = null;
    this.previous = null;
    this.state = 'empty';
    this.stable = 0;
    this.empties = 0;
  }

  private diffFromBackground(frame: GrayFrame): number {
    const bg = this.background as Float32Array;
    let sum = 0;
    for (let i = 0; i < frame.data.length; i++) sum += Math.abs((frame.data[i] as number) - (bg[i] as number));
    return frame.data.length === 0 ? 0 : sum / frame.data.length;
  }

  private blendBackground(frame: GrayFrame, weight: number): void {
    const bg = this.background as Float32Array;
    for (let i = 0; i < frame.data.length; i++) bg[i] = (bg[i] as number) + ((frame.data[i] as number) - (bg[i] as number)) * weight;
  }

  push(frame: GrayFrame): TrackerOutput {
    if (this.background === null || this.background.length !== frame.data.length) {
      this.background = Float32Array.from(frame.data);
      this.previous = frame;
      this.state = 'empty';
      this.stable = 0;
      this.empties = 0;
      return { state: 'empty', capture: false, diffFromBackground: 0, motion: 0, progress: 0 };
    }
    const prev = this.previous as GrayFrame;
    const motion = prev.width === frame.width && prev.height === frame.height ? meanAbsDiff(prev, frame) : 0;
    this.previous = frame;
    const fromBg = this.diffFromBackground(frame);
    const present = fromBg > this.cfg.presenceThreshold;
    let capture = false;

    switch (this.state) {
      case 'empty':
        if (present) {
          this.state = 'settling';
          this.stable = 0;
        } else {
          this.blendBackground(frame, 0.05);
        }
        break;
      case 'settling':
        if (!present) {
          this.state = 'empty';
          this.stable = 0;
        } else if (motion < this.cfg.motionThreshold) {
          this.stable++;
          if (this.stable >= this.cfg.stableFrames) {
            this.state = 'await_removal';
            this.empties = 0;
            capture = true;
          }
        } else {
          this.stable = 0;
        }
        break;
      case 'await_removal':
        if (!present) {
          this.empties++;
          if (this.empties >= this.cfg.emptyFrames) {
            this.state = 'empty';
            this.stable = 0;
            this.blendBackground(frame, 0.5);
          }
        } else {
          this.empties = 0;
        }
        break;
    }

    const progress =
      this.state === 'settling'
        ? Math.min(1, this.stable / this.cfg.stableFrames)
        : this.state === 'await_removal'
          ? 1
          : 0;
    return { state: this.state, capture, diffFromBackground: fromBg, motion, progress };
  }
}
