import { useStudio } from "../components/studioContext";
import {
  Phone,
  Eye as ReviewApplication,
  CalendarClock,
  CircleCheck as ApprovedMark,
  Archive as ArchivedMark,
  CircleX as RejectedMark,
  MailCheck,
  Inbox as NewInbox,
} from "./StudioIcons";
import { Settings2 } from "lucide-react";
import Select from "./Select";
import { Button } from "./ui";
import { useI18n } from "../lib/i18n";
import { defaultStatuses, useHRStatuses } from "../lib/hrStatuses";
export default function HRStatusSelect({
  id,
  value,
  onChange,
  onManage,
  disabled = false,
  all = false,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  onManage: () => void;
  disabled?: boolean;
  all?: boolean;
}) {
  const studio = useStudio();
  const { t, language } = useI18n();
  const { data = defaultStatuses } = useHRStatuses();
  return (
    <div className="hr-status-picker">
      <Select
        renderIcon={
          studio
            ? (status) =>
                status ? <CandidateStatusMark status={status} /> : null
            : undefined
        }
        disabled={disabled}
        id={id}
        aria-label={t("Candidate status")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {all && <option value="">{t("All active statuses")}</option>}
        {value && !data.some((s) => s.key === value) && (
          <option value={value}>{value}</option>
        )}
        {data.map((s) => (
          <option key={s.key} value={s.key}>
            {language === "ru" ? s.name_ru : s.name_en}
          </option>
        ))}
      </Select>
      <Button
        variant="ghost"
        aria-label={t("Manage statuses")}
        disabled={disabled}
        onClick={onManage}
      >
        <Settings2 size={17} />
      </Button>
    </div>
  );
}

export function CandidateStatusMark({ status }: { status: string }) {
  const Icon =
    (
      {
        new: NewInbox,
        contacted: Phone,
        interview: CalendarClock,
        review: ReviewApplication,
        hired: ApprovedMark,
        offer: MailCheck,
        rejected: RejectedMark,
        archived: ArchivedMark,
      } as Record<string, typeof NewInbox>
    )[status] || NewInbox;
  return (
    <Icon
      className={"status-glyph glyph-" + status}
      aria-hidden
      size={15}
      strokeWidth={1.8}
    />
  );
}
