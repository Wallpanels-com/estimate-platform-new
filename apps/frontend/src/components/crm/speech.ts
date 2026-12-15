export type Transcript = {
  segments: { text: string; start_ms: number | null; channel: null }[];
  summary: string;
};

export type SpeechEvent =
  | { state: "speech" }
  | { state: "done"; result: Transcript }
  | { state: "failed" };

// Web Audio decodes both MP3 and WAV at the context's target sample rate.
// Use an offline context to avoid opening an output device or playing the call.
async function decode(blob: Blob, signal: AbortSignal) {
  const bytes = await blob.arrayBuffer();
  signal.throwIfAborted();
  const ctx = new OfflineAudioContext(1, 1, 16000);
  const audio = await ctx.decodeAudioData(bytes);
  signal.throwIfAborted();
  const pcm = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; ++c) {
    const input = audio.getChannelData(c);
    for (let i = 0; i < pcm.length; ++i)
      pcm[i] += input[i] / audio.numberOfChannels;
  }
  return pcm;
}

export async function recognize(
  blob: Blob,
  signal: AbortSignal,
  progress: (state: "model" | "speech") => void,
): Promise<Transcript> {
  signal.throwIfAborted();
  progress("model");
  const pcm = await decode(blob, signal);
  signal.throwIfAborted();
  const worker = new Worker(new URL("./speech.worker.ts", import.meta.url), {
    type: "module",
  });
  let cleanup = () => {};
  try {
    return await new Promise<Transcript>((resolve, reject) => {
      const fail = () => reject(new Error("Local transcription unavailable"));
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }: MessageEvent<SpeechEvent>) => {
        if (data.state === "speech") progress("speech");
        else if (data.state === "done") resolve(data.result);
        else fail();
      };
      cleanup = () => signal.removeEventListener("abort", cancel);
      signal.addEventListener("abort", cancel, { once: true });
      function cancel() {
        reject(signal.reason);
      }
      worker.postMessage(pcm, [pcm.buffer]);
    });
  } finally {
    cleanup();
    worker.terminate();
  }
}
