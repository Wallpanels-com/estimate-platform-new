import { env, pipeline } from "@huggingface/transformers";
import type { SpeechEvent, Transcript } from "./speech";

// Public model weights are the only remote assets. The browser caches the
// immutable revision. The ONNX runtime and its WASM asset ship with Vite.
const model = "onnx-community/whisper-tiny.en";
const revision = "794207fec2761281fe63a23a94b7e9f53a4efbc1";
const rate = 16000;
env.allowLocalModels = false;
const wasm = env.backends.onnx.wasm;
if (wasm) {
  wasm.numThreads = 1;
  wasm.proxy = false;
  wasm.wasmPaths = undefined;
}

function notify(message: SpeechEvent) {
  self.postMessage(message);
}

// Pick actual sentences, never infer a commitment, speaker or appointment.
function highlights(segments: Transcript["segments"]) {
  const sentences = segments
    .map((part) => part.text)
    .join(" ")
    .split(/(?<=[.!?])\s+/)
    .filter((text) => text.length >= 18 && text.length <= 220);
  const topic = sentences.find((line) =>
    /\b(?:wall|room|panel|design|project|budget|dimensions?|estimate|quote|price|installation|delivery|payment|deposit|samples?)\b/i.test(
      line,
    ),
  );
  const next = sentences
    .reverse()
    .find((line) =>
      /\b(?:tomorrow|today|next week|call back|send|email|text|follow up|appointment|showroom|visit|schedule|cancel|not interested|don't call)\b/i.test(
        line,
      ),
    );
  return [...new Set([topic, next].filter(Boolean))].join(" ");
}

// Process one window at a time so long calls never allocate spectrograms
// for the entire recording. Break at a quiet 100 ms interval near the end.
function windowEnd(samples: Float32Array, start: number) {
  if (samples.length - start <= 30 * rate) return samples.length;
  let min = Infinity,
    end = start + 27 * rate;
  for (let i = start + 23 * rate; i < start + 28 * rate; i += rate / 10) {
    let power = 0;
    for (let j = i; j < i + rate / 10; j++) power += samples[j] * samples[j];
    if (power <= min) {
      min = power;
      end = i + rate / 20;
    }
  }
  return end;
}

async function transcribe(samples: Float32Array) {
  const asr = await pipeline("automatic-speech-recognition", model, {
    revision,
    device: "wasm",
    dtype: "q8",
  });
  notify({ state: "speech" });
  const segments: Transcript["segments"] = [];
  for (let start = 0; start < samples.length;) {
    const end = windowEnd(samples, start);
    const part = samples.subarray(start, end);
    if (part.some((value) => Math.abs(value) > 0.001)) {
      const result = await asr(part, {
        return_timestamps: true,
        do_sample: false,
      });
      const item = Array.isArray(result) ? result[0] : result;
      for (const chunk of item.chunks?.length
        ? item.chunks
        : [{ text: item.text, timestamp: [0] }]) {
        const text = chunk.text.trim();
        const at = chunk.timestamp?.[0] ?? 0;
        if (!text || at < 0 || at >= part.length / rate) continue;
        segments.push({
          text,
          start_ms: Math.round((start / rate + at) * 1000),
          channel: null,
        });
      }
    }
    start = end;
  }
  notify({
    state: "done",
    result: { segments, summary: highlights(segments) },
  });
}

self.onmessage = ({ data }: MessageEvent<Float32Array>) => {
  transcribe(data).catch(() => notify({ state: "failed" }));
};
