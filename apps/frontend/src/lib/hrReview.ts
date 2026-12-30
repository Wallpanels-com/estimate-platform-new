import type { Candidate } from "../pages/HR";
import { ApiError, request } from "./api";
export type Evidence = { text: string; question: string; answer: string };
export type Review = {
  resume?: boolean;
  content: {
    summary: string;
    summary_sources?: Evidence[];
    experience: string;
    strengths: Evidence[];
    gaps: Evidence[];
    message_uk: string;
  };
  message_draft: string;
  message_draft_en?: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  stale: boolean;
};
export type ReviewResult = {
  profile?: Candidate;
  enabled: boolean;
  ready?: boolean;
  review: Review | null;
};
function pause(ms: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal?.reason);
    }
    signal?.addEventListener("abort", cancel, { once: true });
  });
}

function needsReview(data: ReviewResult) {
  return data.enabled && data.ready !== false && (!data.review || data.review.stale);
}

export async function loadCandidateReview(
  id: string,
  signal?: AbortSignal,
): Promise<ReviewResult> {
  const path = `/hr/candidates/${id}/ai`;
  for (let attempt = 0; ; attempt++) {
    // Re-read before retrying. A background job may already have finished.
    const saved = await request<ReviewResult>(path, { signal });
    if (!needsReview(saved)) return saved;
    signal?.throwIfAborted();
    try {
      return await request<ReviewResult>(
        path,
        { method: "POST", body: JSON.stringify({ refresh: false }) },
        45000,
      );
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (
        error.status === 429 &&
        attempt === 0 &&
        error.retryAfter &&
        error.retryAfter <= 15
      ) {
        await pause(error.retryAfter * 1000, signal);
        continue;
      }
      if (error.status !== 409 || !error.message.includes("already being prepared"))
        throw error;
      // Another user started this review. Only check for their result.
      for (let i = 0; i < 26; i++) {
        await pause(1000, signal);
        const result = await request<ReviewResult>(path, { signal });
        if (!needsReview(result)) return result;
      }
      throw error;
    }
  }
}
