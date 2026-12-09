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

/** Differenza media tra due fotogrammi dopo aver tolto a ciascuno la propria luminosità media: insensibile ai cambi di luce (torcia, esposizione). */
export function meanAbsDiffNormalized(a: GrayFrame, b: GrayFrame): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Fotogrammi di dimensioni diverse.');
  const n = a.data.length;
  if (n === 0) return 0;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    sa += a.data[i] as number;
    sb += b.data[i] as number;
  }
  const shift = (sa - sb) / n;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += Math.abs((a.data[i] as number) - (b.data[i] as number) - shift);
  return sum / n;
}

export type TrackerState =
  /** Nessuna carta davanti alla fotocamera. */
  | 'empty'
  /** Qualcosa è entrato nell'inquadratura ma si muove ancora. */
  | 'settling'
  /** Modalità «singola»: acquisita, si aspetta che la carta venga tolta prima della successiva. */
  | 'await_removal'
  /** Modalità «pila»: acquisita e ancora lì; una carta messa sopra viene riconosciuta come nuova. */
  | 'held';

/**
 * 'single' = una carta alla volta, bisogna toglierla.
 * 'stack'  = la carta già letta può restare sul tavolo: si scatta di nuovo solo quando
 *            l'immagine cambia davvero (un'altra carta messa sopra o al suo posto).
 */
export type TrackerMode = 'single' | 'stack';

export interface TrackerConfig {
  /** Differenza dallo sfondo oltre la quale si considera presente una carta. */
  presenceThreshold: number;
  /** Differenza tra fotogrammi consecutivi sotto la quale si considera ferma. */
  motionThreshold: number;
  /** Fotogrammi fermi consecutivi necessari per acquisire. */
  stableFrames: number;
  /** Fotogrammi di inquadratura vuota consecutivi necessari per considerare la carta rimossa. */
  emptyFrames: number;
  mode: TrackerMode;
  /** Modalità pila: differenza dall'ultima carta letta oltre la quale l'immagine è «cambiata». */
  changeThreshold: number;
  /** Modalità pila: sotto questa differenza, dopo un movimento, l'immagine è di nuovo la stessa carta. */
  sameThreshold: number;
  /** Modalità pila: se true, una carta fatta scivolare dentro (movimento netto e poi fermo) conta come nuova anche se l'immagine finale è quasi identica, cioè una copia della stessa carta. */
  captureOnSlide: boolean;
  /** Movimento medio tra fotogrammi consecutivi oltre il quale si considera che qualcosa scivoli. */
  slideMotion: number;
  /** Fotogrammi consecutivi di movimento netto necessari per contare uno scivolamento. */
  slideFrames: number;
}

export const DEFAULT_TRACKER_CONFIG: TrackerConfig = {
  presenceThreshold: 10,
  motionThreshold: 3,
  stableFrames: 6,
  emptyFrames: 8,
  mode: 'single',
  changeThreshold: 14,
  sameThreshold: 10,
  captureOnSlide: false,
  slideMotion: 5,
  slideFrames: 2,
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
  /** Modalità pila: il fotogramma dell'ultima carta acquisita. */
  private reference: GrayFrame | null = null;
  private rebase = false;
  private slideRun = 0;
  private slid = false;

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
    this.reference = null;
    this.rebase = false;
    this.slideRun = 0;
    this.slid = false;
  }

  /**
   * Da chiamare quando cambia la luce (torcia accesa/spenta): al prossimo fotogramma lo
   * sfondo o la carta di riferimento vengono ripresi con la nuova luce, senza scattare.
   */
  rebaseline(): void {
    this.rebase = true;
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
    if (this.rebase) {
      // Cambio di luce: lo sfondo si sposta della stessa quantità, la carta di riferimento si riprende.
      this.rebase = false;
      const prevFrame = this.previous as GrayFrame;
      const mean = (f: GrayFrame): number => {
        let t = 0;
        for (let i = 0; i < f.data.length; i++) t += f.data[i] as number;
        return f.data.length === 0 ? 0 : t / f.data.length;
      };
      if (prevFrame.data.length === frame.data.length) {
        const shift = mean(frame) - mean(prevFrame);
        const bg = this.background as Float32Array;
        for (let i = 0; i < bg.length; i++) bg[i] = Math.min(255, Math.max(0, (bg[i] as number) + shift));
      }
      if (this.state === 'held') this.reference = frame;
      this.previous = frame;
      return { state: this.state, capture: false, diffFromBackground: 0, motion: 0, progress: this.state === 'held' ? 1 : 0 };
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
        // Movimento netto e ripetuto = una carta che scivola dentro (anche se alla fine l'immagine è la stessa).
        this.slideRun = motion > this.cfg.slideMotion ? this.slideRun + 1 : 0;
        if (this.slideRun >= this.cfg.slideFrames) this.slid = true;
        if (!present) {
          this.state = 'empty';
          this.stable = 0;
          this.reference = null;
        } else if (motion < this.cfg.motionThreshold) {
          this.stable++;
          if (this.stable >= this.cfg.stableFrames) {
            if (this.cfg.mode === 'stack') {
              const same = this.reference !== null && meanAbsDiffNormalized(this.reference, frame) < this.cfg.sameThreshold;
              const slid = this.slid && this.cfg.captureOnSlide;
              this.state = 'held';
              this.empties = 0;
              this.slid = false;
              this.slideRun = 0;
              // Il riferimento si aggiorna sempre: una lenta deriva (messa a fuoco, esposizione) non diventa una «carta nuova».
              this.reference = frame;
              if (!same || slid) capture = true;
            } else {
              this.state = 'await_removal';
              this.empties = 0;
              capture = true;
            }
          }
        } else {
          this.stable = 0;
        }
        break;
      case 'held':
        if (!present) {
          this.empties++;
          if (this.empties >= this.cfg.emptyFrames) {
            this.state = 'empty';
            this.stable = 0;
            this.reference = null;
            this.blendBackground(frame, 0.5);
          }
        } else {
          this.empties = 0;
          const ref = this.reference;
          this.slideRun = motion > this.cfg.slideMotion ? this.slideRun + 1 : 0;
          const slideNow = this.cfg.captureOnSlide && this.slideRun >= this.cfg.slideFrames;
          if (slideNow || (ref && ref.width === frame.width && ref.height === frame.height && meanAbsDiffNormalized(ref, frame) > this.cfg.changeThreshold)) {
            this.slid = this.slid || slideNow;
            this.state = 'settling';
            this.stable = 0;
          }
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
        : this.state === 'await_removal' || this.state === 'held'
          ? 1
          : 0;
    return { state: this.state, capture, diffFromBackground: fromBg, motion, progress };
  }
}
