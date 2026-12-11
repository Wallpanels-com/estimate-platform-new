/** Verified source ancestry; no employee or candidate records. */
export type HRSourceOrigin = {
  parentTitle: string;
  parentUrl?: string;
  note: string;
  kind: "drive_folder" | "drive_shortcut" | "direct" | "unverified";
};

export const hrSourcePageDescriptions: Record<string, string> = {
  overview:
    "Сводка сотрудников, отсутствий и записей подбора из подключённых реестров.",
  recruitment:
    "Записи подбора из распознанных листов. Архивы и листы без подтверждённой схемы остаются в списке источников.",
  employees:
    "Employees Wall Panels → Main: сотрудники, должности, отделы и исходные статусы.",
  leave:
    "Vacations - Report → 2026: даты и типы отсутствий. Согласования и баланс в источнике не определены.",
  documents:
    "Employees Wall Panels → Main: существующие ссылки на папки документов.",
  onboarding: "Отдельный реестр адаптации пока не подключён.",
  compensation: "Отдельный реестр начислений пока не подключён.",
  analytics:
    "Сводные количества записей из реестров. Конверсии и эффективность найма пока не рассчитываются.",
  settings:
    "Все 34 книги и 148 листов: ссылки, прочтение и состояние обновления.",
};
