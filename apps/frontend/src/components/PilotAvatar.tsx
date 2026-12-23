import { Loading } from "./PulseLoading";
import { ModalPresence } from "./ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Check, Search } from "lucide-react";
import { hrQuery } from "../lib/hrQuery";
import { useAuth } from "../lib/auth";
import { useEmployeePilot } from "../lib/useEmployeePilot";
import {
  previewText,
  type HRPreviewData,
  type PreviewRow,
} from "../lib/hrPreview";
import EmployeeAvatar, { telegramHandle } from "./EmployeeAvatar";
import { Dialog } from "./EmployeeRequestDialog";

type Entry = { handle: string; row: PreviewRow; name: string };

// A row number can change on every sort in Google Sheets. Resolve a confirmed
// handle against the current register and never guess from a name.
function choices(data: HRPreviewData): Entry[] {
  const byHandle = new Map<string, Entry | null>();
  for (const row of data.rows) {
    const handle = telegramHandle(row.telegram || row.phone)?.toLowerCase();
    if (row.source_tab !== "Main" || !handle) continue;
    byHandle.set(
      handle,
      byHandle.has(handle)
        ? null
        : { handle, row, name: previewText(row.name) },
    );
  }
  return [...byHandle.values()].filter((entry): entry is Entry => !!entry);
}

function useEmployees(needed: boolean) {
  const { user } = useAuth();
  const allowed = !!(
    user?.id && user.hr_preview_sections?.includes("employees")
  );
  const query = useQuery({
    ...hrQuery(user?.id, "employees"),
    enabled: allowed && needed,
    select: choices,
  });
  return {
    allowed,
    query,
    entries: allowed && !query.isError ? query.data || [] : [],
  };
}

export default function PilotAvatar({
  size = 36,
  person,
}: {
  size?: number;
  person?: import("../lib/useHRTeam").TeamPerson;
}) {
  return person ? (
    <PersonAvatar name={person.name} handle={person.handle} size={size} />
  ) : (
    <SelfAvatar size={size} />
  );
}
function SelfAvatar({ size }: { size: number }) {
  const { user } = useAuth();
  const { state } = useEmployeePilot();
  const profile = state?.profile;
  const handle = profile?.avatar_handle;
  return (
    <PersonAvatar
      size={size}
      handle={handle}
      name={profile?.display_name?.trim() || user?.name || user?.email}
    />
  );
}
function PersonAvatar({
  name,
  handle,
  size,
}: {
  name?: string;
  handle?: string;
  size: number;
}) {
  const { entries } = useEmployees(!!handle);
  const row = entries.find((entry) => entry.handle === handle)?.row;

  return (
    <EmployeeAvatar
      size={size}
      className="pilot-avatar"
      row={{ ...row, name }}
    />
  );
}

export function PilotAvatarPicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (handle: string) => Promise<boolean>;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [term, setTerm] = useState("");
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(8);
  const { allowed, query, entries } = useEmployees(open);
  const { user } = useAuth();
  if (!allowed || !user?.hr_design_enabled) return null;
  const normalized = term.trim().toLocaleLowerCase();
  const matches = entries
    .filter((entry) =>
      (entry.name + " @" + entry.handle)
        .toLocaleLowerCase()
        .includes(normalized),
    )
    .sort(
      (a, b) =>
        Number(b.handle === value) - Number(a.handle === value) ||
        a.name.localeCompare(b.name, "ru"),
    );
  const close = () => {
    setOpen(false);
    setError("");
    setLimit(8);
    setTerm("");
  };
  const choose = async (handle: string) => {
    if (handle === value || (await onChange(handle))) close();
    else setError("Не удалось обновить фото. Проверьте выбор и повторите.");
  };
  return (
    <>
      <button
        type="button"
        className="ep-button pilot-photo-trigger"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        {value ? "Изменить фото" : "Выбрать фото"}
      </button>
      <ModalPresence>
        {open &&
          createPortal(
            <Dialog
              title="Фото из списка сотрудников"
              busy={disabled}
              close={close}
              error={error}
            >
              <label className="pilot-photo-search">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="Имя или Telegram"
                  placeholder="Имя или @ник в Telegram"
                  value={term}
                  disabled={disabled}
                  onChange={(e) => {
                    setTerm(e.target.value);
                    setLimit(8);
                  }}
                />
              </label>
              <div className="pilot-photo-list" key={normalized}>
                {query.isPending ? (
                  <Loading layout="responses" />
                ) : query.isError ? (
                  <button
                    type="button"
                    className="ep-text-button"
                    onClick={() => void query.refetch()}
                  >
                    Загрузить список ещё раз
                  </button>
                ) : matches.length === 0 ? (
                  <p role="status">
                    Сотрудник с таким именем или ником не найден
                  </p>
                ) : (
                  matches.slice(0, limit).map(({ handle, name, row }) => (
                    <button
                      key={handle}
                      type="button"
                      disabled={disabled}
                      className="pilot-photo-choice"
                      aria-pressed={handle === value}
                      onClick={() => void choose(handle)}
                    >
                      <EmployeeAvatar row={row} size={38} />
                      <span>
                        {name}
                        <small>@{handle}</small>
                      </span>
                      {handle === value && <Check size={17} />}
                    </button>
                  ))
                )}
                {matches.length > limit && (
                  <button
                    type="button"
                    className="ep-text-button"
                    onClick={() => setLimit(limit + 8)}
                  >
                    Показать ещё
                  </button>
                )}
              </div>
              {value && (
                <button
                  type="button"
                  className="ep-text-button pilot-photo-remove"
                  disabled={disabled}
                  onClick={() => void choose("")}
                >
                  Убрать фото
                </button>
              )}
            </Dialog>,
            document.body,
          )}
      </ModalPresence>
    </>
  );
}
