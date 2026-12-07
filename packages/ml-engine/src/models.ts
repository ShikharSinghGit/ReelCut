/**
 * On-device models. Each is downloaded from Hugging Face only after the user
 * agrees, cached by the browser, and run locally in a worker. Media never
 * leaves the device; only these model files are fetched.
 */
export type ModelTask = 'speech' | 'detection';

export interface ModelInfo {
  id: string;
  task: ModelTask;
  /** Hugging Face repository. */
  repo: string;
  label: string;
  description: string;
  /** Download size of the files used, in MB, measured from the repository. */
  approxMB: number;
  licence: string;
  /** Per-file quantisation passed to Transformers.js. */
  dtype: string | Record<string, string>;
  multilingual: boolean;
}

export const MODELS: readonly ModelInfo[] = [
  {
    id: 'whisper-tiny-en',
    task: 'speech',
    repo: 'onnx-community/whisper-tiny.en_timestamped',
    label: 'Whisper Tiny (English)',
    description: 'Fast English captions with word timings. Good for clear speech.',
    approxMB: 42,
    licence: 'Apache-2.0 (model card; weights by OpenAI)',
    dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
    multilingual: false,
  },
  {
    id: 'whisper-base',
    task: 'speech',
    repo: 'onnx-community/whisper-base_timestamped',
    label: 'Whisper Base (multilingual)',
    description: 'More accurate, about 100 languages, roughly twice as slow.',
    approxMB: 78,
    licence: 'Apache-2.0 (model card; weights by OpenAI)',
    dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
    multilingual: true,
  },
  {
    id: 'yolos-tiny',
    task: 'detection',
    repo: 'Xenova/yolos-tiny',
    label: 'YOLOS Tiny (subject detection)',
    description: 'Finds people, animals, vehicles and other objects (80 everyday classes). It does not detect faces as such.',
    approxMB: 10,
    licence: 'Apache-2.0',
    dtype: 'q8',
    multilingual: false,
  },
];

export function modelInfo(id: string): ModelInfo {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model ${id}`);
  return m;
}
