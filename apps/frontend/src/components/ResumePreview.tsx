import { lazy, Suspense, useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { authorizedBlob, API_ORIGIN } from "../lib/api";
import { Button } from "./ui";
import { ProfileText } from "./ProfileText";
import "./resume.css";

const PdfPages = lazy(() => import("./PdfPages"));

export async function guestRequest(
  key: string,
  file: boolean,
  signal: AbortSignal,
) {
  const response = await fetch(
    API_ORIGIN + "/api/v1/candidate-view" + (file ? "/resume" : ""),
    {
      headers: { "X-Candidate-Link": key },
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(file ? 60000 : 30000),
      ]),
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    },
  );
  if (!response.ok) throw Error(String(response.status));
  return response;
}

export function ResumePreview({
  id,
  guest,
  ru = true,
  fallback = "",
}: {
  id: string;
  guest?: string;
  ru?: boolean;
  fallback?: string;
}) {
  const [failed, setFailed] = useState(false);
  const fail = useCallback(() => setFailed(true), []);
  const file = useQuery({
    queryKey: ["cv-preview", guest || "private", id],
    queryFn: async ({ signal }) => {
      const blob = guest
        ? await (await guestRequest(guest, true, signal)).blob()
        : await authorizedBlob("/hr/candidate-files/" + id + "/preview", {
            signal,
          });
      return blob.type.startsWith("text/plain") ? await blob.text() : blob;
    },
    gcTime: 0,
    staleTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const loading = (
    <p className="cv-loading" role="status">
      {ru ? "Открываем резюме…" : "Opening CV…"}
    </p>
  );
  if (file.isError || failed)
    return (
      <div className="cv-fallback">
        <p role="status">
          {ru
            ? "Не удалось показать страницы документа."
            : "Could not display document pages."}
        </p>
        <Button
          onClick={() => {
            setFailed(false);
            void file.refetch();
          }}
        >
          {ru ? "Повторить" : "Retry"}
        </Button>
        {fallback && <ProfileText value={fallback} />}
      </div>
    );
  if (file.isPending) return loading;
  if (typeof file.data === "string") return <ProfileText value={file.data} />;
  return (
    <Suspense fallback={loading}>
      <PdfPages file={file.data} onFail={fail} ru={ru} />
    </Suspense>
  );
}
