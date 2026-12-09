export type CameraProblem =
  | 'insecure_context'
  | 'unsupported'
  | 'permission_denied'
  | 'no_camera'
  | 'in_use'
  | 'constraints'
  | 'unknown';

export interface CameraFailure {
  problem: CameraProblem;
  /** Messaggio in italiano da mostrare così com'è. */
  message: string;
}

const MESSAGES: Record<CameraProblem, string> = {
  insecure_context: 'La fotocamera funziona solo su pagine HTTPS (o localhost). Apri l\'app dal suo indirizzo https://.',
  unsupported: 'Questo browser non supporta l\'accesso alla fotocamera. Usa Chrome o Samsung Internet aggiornati, oppure l\'inserimento manuale.',
  permission_denied:
    'Permesso negato per la fotocamera. Tocca il lucchetto accanto all\'indirizzo, consenti la fotocamera e riprova.',
  no_camera: 'Nessuna fotocamera trovata su questo dispositivo.',
  in_use: 'La fotocamera è occupata da un\'altra app o scheda. Chiudila e riprova.',
  constraints: 'La fotocamera non supporta le impostazioni richieste.',
  unknown: 'Impossibile avviare la fotocamera.',
};

export function failure(problem: CameraProblem, detail?: string): CameraFailure {
  return { problem, message: detail ? `${MESSAGES[problem]} (${detail})` : MESSAGES[problem] };
}

/** Traduce l'errore di getUserMedia in un problema comprensibile. */
export function classifyCameraError(error: unknown): CameraFailure {
  const name = typeof error === 'object' && error !== null && 'name' in error ? String((error as { name: unknown }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
    case 'PermissionDeniedError':
      return failure('permission_denied');
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return failure('no_camera');
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return failure('in_use');
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return failure('constraints');
    default:
      return failure('unknown', name || undefined);
  }
}

/** Controlla i prerequisiti prima di chiedere il permesso. null = tutto ok. */
export function checkCameraSupport(env: { isSecureContext: boolean; mediaDevices?: unknown } = globalThis as never): CameraFailure | null {
  if (!env.isSecureContext) return failure('insecure_context');
  const md = env.mediaDevices as { getUserMedia?: unknown } | undefined;
  if (!md || typeof md.getUserMedia !== 'function') return failure('unsupported');
  return null;
}

export interface CameraSession {
  stream: MediaStream;
  stop(): void;
}

/**
 * Avvia la fotocamera posteriore. Prima tenta `environment` in modo esatto; se il
 * dispositivo non lo permette ripiega su quella predefinita invece di fallire.
 */
export async function startCamera(video: HTMLVideoElement): Promise<CameraSession> {
  const unsupported = checkCameraSupport({ isSecureContext: window.isSecureContext, mediaDevices: navigator.mediaDevices });
  if (unsupported) throw unsupported;
  const base = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  let stream: MediaStream;
  try {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { ...base, facingMode: { exact: 'environment' } }, audio: false });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name !== 'OverconstrainedError' && name !== 'NotFoundError') throw error;
      stream = await navigator.mediaDevices.getUserMedia({ video: { ...base, facingMode: 'environment' }, audio: false });
    }
  } catch (error) {
    throw classifyCameraError(error);
  }
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  try {
    await video.play();
  } catch (error) {
    stream.getTracks().forEach((t) => t.stop());
    throw classifyCameraError(error);
  }
  return {
    stream,
    stop() {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
