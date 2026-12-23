import {
  BellRing,
  CircleCheckBig,
  CircleSlash,
  Flag,
  Lightbulb,
  ListChecks,
  Network,
  Rocket,
  Star,
  Target,
  TriangleAlert,
  Users,
  Zap,
  type LucideIcon,
} from "lucide-react";
import type { Card, T } from "./graph";

const icons: [string, LucideIcon, string, string][] = [
  ["task", Target, "Цель", "Target"],
  ["risk", TriangleAlert, "Внимание", "Warning"],
  ["solve", Lightbulb, "Идея", "Idea"],
  ["action", Zap, "Действие", "Action"],
  ["tell", BellRing, "Уведомление", "Notification"],
  ["test", CircleCheckBig, "Проверка", "Check"],
  ["star", Star, "Важное", "Important"],
  ["flag", Flag, "Этап", "Milestone"],
  ["rocket", Rocket, "Запуск", "Launch"],
  ["team", Users, "Команда", "Team"],
  ["list", ListChecks, "Список", "List"],
  ["network", Network, "Связи", "Network"],
];

export function cardIcon(card: Card) {
  if (card.icon === "none") return null;
  const find = (key?: string) => icons.find(([id]) => id === key)?.[1];
  return find(card.icon) ?? find(card.status) ?? (card.color ? Flag : Network);
}

export function CardIcons({
  card,
  t,
  choose,
}: {
  card: Card;
  t: T;
  choose: (icon?: string) => void;
}) {
  return (
    <div
      className="mb-icon-options"
      role="group"
      aria-label={t("Значок карточки", "Card icon")}
    >
      <button
        type="button"
        aria-pressed={!card.icon}
        onClick={() => choose()}
        title={t("По статусу", "By status")}
      >
        {t("Авто", "Auto")}
      </button>
      {icons.map(([key, Icon, ru, en]) => (
        <button
          type="button"
          key={key}
          aria-label={t(ru, en)}
          title={t(ru, en)}
          aria-pressed={card.icon === key}
          onClick={() => choose(key)}
        >
          <Icon size={19} />
        </button>
      ))}
      <button
        type="button"
        aria-label={t("Без значка", "No icon")}
        title={t("Без значка", "No icon")}
        aria-pressed={card.icon === "none"}
        onClick={() => choose("none")}
      >
        <CircleSlash size={18} />
      </button>
    </div>
  );
}
