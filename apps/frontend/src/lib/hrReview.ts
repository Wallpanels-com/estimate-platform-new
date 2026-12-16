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
  review: Review | null;
};
export async function loadCandidateReview(
  id: string,
  signal?: AbortSignal,
): Promise<ReviewResult> {
  const path = `/hr/candidates/${id}/ai`;
  const saved = await request<ReviewResult>(path, { signal });
  if (!saved.enabled || (saved.review && !saved.review.stale)) return saved;
  signal?.throwIfAborted();
  try {
    // The backend reuses an unchanged saved review and serializes concurrent requests.
    return await request<ReviewResult>(
      path,
      { method: "POST", body: JSON.stringify({ refresh: false }) },
      45000,
    );
  } catch (error) {
    if (
      !(error instanceof ApiError) ||
      error.status !== 409 ||
      !error.message.includes("already being prepared")
    )
      throw error;
    // Another tab/user already started this candidate. Wait for their result;
    // never issue another generation request while that work is running.
    for (let i = 0; i < 26; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const result = await request<ReviewResult>(path, { signal });
      if (result.review && !result.review.stale) return result;
    }
    throw error;
  }
}
