import {
  PhoneOutgoingIcon,
  PhoneCallIcon,
  ChatTextIcon,
  UserPlusIcon,
  UserCheckIcon,
  CalendarCheckIcon,
  ClipboardTextIcon,
  CheckCircleIcon,
  MinusCircleIcon,
  WarningCircleIcon,
  ChatsCircleIcon,
  EnvelopeIcon,
  ClockIcon,
  PhoneIncomingIcon,
  CompassToolIcon,
  FolderSimpleIcon,
  TrendDownIcon,
  KanbanIcon,
  ListChecksIcon,
  HourglassMediumIcon,
  StackIcon,
  ClockCountdownIcon,
} from "@phosphor-icons/react";

const marks: Record<string, typeof PhoneCallIcon> = {
  leads: UserPlusIcon,
  calls: PhoneOutgoingIcon,
  reached: PhoneCallIcon,
  qualified: UserCheckIcon,
  booked: CalendarCheckIcon,
  messages: ChatTextIcon,
  cards: StackIcon,
  checked: CheckCircleIcon,
  missing: ClipboardTextIcon,
  skipped: MinusCircleIcon,
  issues: WarningCircleIcon,
  dialogs: ChatsCircleIcon,
  incoming: EnvelopeIcon,
  waiting: ClockIcon,
  callback: PhoneIncomingIcon,
  design: CompassToolIcon,
  project: FolderSimpleIcon,
  lost: TrendDownIcon,
  open: KanbanIcon,
  won: CheckCircleIcon,
  pending: HourglassMediumIcon,
  approved: CalendarCheckIcon,
  requests: ListChecksIcon,
  overdue: ClockCountdownIcon,
};
export default function MetricIcon({ metric }: { metric: string }) {
  const Icon = marks[metric] || StackIcon;
  return (
    <Icon
      weight="duotone"
      className="studio-metric-mark"
      size={26}
      aria-hidden
    />
  );
}
