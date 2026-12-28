import {
  ArrowDownLeft,
  ArrowUpRight,
  Phone,
  StickyNote,
  Mail,
  MessageCircle,
} from "lucide-react";
import {
  date,
  stamp,
  elapsed,
  label,
  type Item,
  type Report,
  type Text,
} from "./model";

export function activityName(h: Item, s: Text) {
  switch (h.kind) {
    case "CALL":
      return h.direction === "inbound"
        ? s("Входящий звонок", "Inbound call")
        : h.direction === "outbound"
          ? s("Исходящий звонок", "Outbound call")
          : s("Звонок", "Call");
    case "VOICEMAIL":
      return s("Голосовая почта", "Voicemail");
    case "INTERNAL_COMMENT":
      return s("Внутренняя заметка", "Internal note");
    case "REACTION":
      return s("Реакция", "Reaction");
    default:
      return (
        (
          {
            EMAIL: "Email",
            FACEBOOK: "Facebook",
            FB: "Facebook",
            INSTAGRAM: "Instagram",
            IG: "Instagram",
            WHATSAPP: "WhatsApp",
            TIKTOK: "TikTok",
            LIVE_CHAT: "Live chat",
          } as Record<string, string>
        )[h.kind] || h.kind
      );
  }
}

export function Initials({ name }: { name: string }) {
  const color = ["#f6ddc9", "#e4ebf4", "#e7e2ee", "#e9e8df", "#f4e7cd"][
    name.charCodeAt(0) % 5
  ];
  return (
    <i
      aria-hidden="true"
      className="cr-initials"
      style={{ backgroundColor: color }}
    >
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => Array.from(part)[0])
        .join("")
        .toUpperCase()}
    </i>
  );
}
export function InboxRow({
  h,
  r,
  s,
  metric,
  selected,
  choose,
}: {
  h: Item;
  r: Report;
  s: Text;
  metric: string;
  selected: boolean;
  choose: () => void;
}) {
  const dialog = metric === "dialogs";
  const call = ["CALL", "VOICEMAIL"].includes(h.kind);
  const note = h.kind === "INTERNAL_COMMENT";
  const duration =
    h.seconds > 0 || ["waiting", "longest", "replies"].includes(metric);
  const event = dialog
    ? activityName(h, s)
    : label(h.kind === "current" ? metric : h.kind, s, r);
  const Icon = call
    ? Phone
    : note
      ? StickyNote
      : h.kind === "EMAIL"
        ? Mail
        : MessageCircle;
  const Direction = h.direction === "inbound" ? ArrowDownLeft : ArrowUpRight;
  const deal = h.deals.length === 1 ? h.deals[0] : undefined;
  const detail = dialog
    ? (note || call ? "" : h.text) || deal?.pipeline || ""
    : deal?.name !== h.name
      ? deal?.name
      : "";
  return (
    <button type="button" onClick={choose} aria-pressed={selected}>
      <Initials name={h.name} />
      <strong>{h.name}</strong>
      <time dateTime={h.at} title={date(h.at, s)}>
        {stamp(h.at, s)}
      </time>
      <span className="cr-event">
        {dialog && <Icon size={14} aria-hidden />}
        {dialog && !call && !note && h.direction && (
          <Direction
            size={14}
            aria-label={
              h.direction === "inbound"
                ? s("Входящее", "Incoming")
                : s("Исходящее", "Outgoing")
            }
          />
        )}
        {event}
        {duration && <span className="cr-event-detail">{elapsed(h.seconds, s)}</span>}
        {dialog &&
          h.basis === "system" &&
          <span className="cr-event-detail">{s("Автоматизация", "Automation")}</span>}
        {dialog &&
          h.delivery &&
          ["failed", "undelivered"].includes(h.delivery) &&
          <span className="cr-event-detail cr-delivery-error">{s("Не доставлено", "Not delivered")}</span>}
      </span>
      {detail && <span className="cr-preview">{detail}</span>}
    </button>
  );
}
