import { createContext } from "react";
import { useQuery } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { request, errorMessage, retryHRRead } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useNotice } from "./ui";
import Select from "./Select";
import type { Candidate } from "../pages/HR";
import { BellRingingIcon } from "@phosphor-icons/react";
type Counts = {
  candidate: string;
  name: string;
  vacancy: string;
  count: number;
}[];
export const HRCounts = createContext({ mail: 0, leave: 0 });
export function useReplyCounts(owner?: string, poll = false) {
  return useQuery({
    queryKey: ["hr-replies", "counts", owner],
    queryFn: ({ signal }) =>
      request<Counts>("/hr/recruitment/reply-counts", { signal }),
    enabled: !!owner,
    retry: retryHRRead,
    refetchInterval: poll ? 30000 : false,
    staleTime: 15000,
    gcTime: 0,
  });
}
export default function ReplyNotice({
  counts,
  vacancies,
  open,
}: {
  counts?: Counts;
  vacancies: { id: string; name: string }[];
  open: (c: Candidate) => void;
}) {
  const { language } = useI18n();
  const notice = useNotice();
  const { data: messages = [] } = useQuery({
    queryKey: ["hr-replies"],
    enabled: !counts,
    queryFn: () =>
      request<
        { candidate: string; id: string; name: string; vacancy: string }[]
      >("/hr/recruitment/replies"),
    refetchInterval: 30000,
    gcTime: 0,
  });
  const jobNames = new Map(vacancies.map((v) => [v.id, v.name]));
  const data = counts ?? messages;
  const total = counts?.reduce((sum, c) => sum + c.count, 0) ?? messages.length;
  const label =
    (language === "ru" ? "Новые ответы" : "New replies") + " (" + total + ")";
  if (!data.length) return null;
  return (
    <div className="rc-unread">
      {counts ? <BellRingingIcon aria-hidden size={18} /> : <Mail size={16} />}
      <Select
        className={counts ? "studio-notifications" : undefined}
        actionLabel={label}
        menuWidth={390}
        renderOption={(value) => {
          const item = data.find((entry) => entry.candidate === value);
          return (
            item && (
              <span className="reply-person">
                <strong>{item.name}</strong>
                <small>{jobNames.get(item.vacancy)}</small>
              </span>
            )
          );
        }}
        value=""
        aria-label={label}
        onChange={(e) => {
          const id = e.target.value;
          if (id)
            void request<Candidate>("/hr/recruitment/replies/" + id)
              .then(open)
              .catch((err) => notice(errorMessage(err)));
        }}
      >
        <option value="">{label}</option>
        {counts
          ? counts.map((c) => (
              <option
                key={c.candidate}
                value={c.candidate}
                data-count={c.count}
              >
                {c.name}
                {jobNames.has(c.vacancy) ? " — " + jobNames.get(c.vacancy) : ""}
              </option>
            ))
          : Array.from(new Set(data.map((x) => x.candidate))).map((key) => (
              <option key={key} value={key}>
                {data.find((x) => x.candidate === key)?.name}
              </option>
            ))}
      </Select>
    </div>
  );
}
