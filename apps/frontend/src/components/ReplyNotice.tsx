import { useQuery } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { request, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useNotice } from "./ui";
import Select from "./Select";
import type { Candidate } from "../pages/HR";
export default function ReplyNotice({
  open,
}: {
  open: (c: Candidate) => void;
}) {
  const { language } = useI18n();
  const notice = useNotice();
  const { data = [] } = useQuery({
    queryKey: ["hr-replies"],
    queryFn: () =>
      request<
        { candidate: string; id: string; name: string; vacancy: string }[]
      >("/hr/recruitment/replies"),
    refetchInterval: 30000,
    gcTime: 0,
  });
  const label =
    (language === "ru" ? "Новые ответы" : "New replies") + " · " + data.length;
  if (!data.length) return null;
  return (
    <div className="rc-unread">
      <Mail size={16} />
      <Select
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
        {Array.from(new Set(data.map((x) => x.candidate))).map((key) => (
          <option key={key} value={key}>
            {data.find((x) => x.candidate === key)?.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
