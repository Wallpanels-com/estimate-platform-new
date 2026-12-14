import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { request } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  previewInitials,
  previewText,
  type PreviewRow,
  type HRPreviewData,
} from "../lib/hrPreview";
import "./employee-avatar.css";

const excluded =
  /^(?:[0-9]+|share|login|joinchat|proxy|socks|contact|addstickers|addemoji|addlist|invoice)$/i;

export function telegramHandle(value: unknown) {
  const contact = previewText(value);
  if (contact.split("@").length !== 2) return;
  const handle = /(?:^|[\s,;])@([a-zA-Z0-9_]{3,32})(?=$|[\s,;+])/.exec(
    contact,
  )?.[1];
  return handle && !excluded.test(handle) ? handle : undefined;
}

export function telegramLabel(value: unknown) {
  const contact = previewText(value).trim();
  const handle = telegramHandle(contact);
  if (handle && contact === "@" + handle) return "Telegram";
  return contact.includes("@") ? "Контакт" : "Телефон";
}

export function EmployeeContact({ value }: { value: unknown }) {
  const text = previewText(value).trim();
  const handle = telegramHandle(text);
  if (!handle) return <>{text || "—"}</>;
  const rest = text.replace("@" + handle, "").replace(/^[\s,;]+|[\s,;]+$/g, "");
  return (
    <span className="employee-contact">
      {rest && <span>{rest}</span>}
      <a
        href={"https://t.me/" + handle}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
      >
        @{handle}
      </a>
    </span>
  );
}

type Photo = { handle: string; image: string };
type Entry = { row: number; finish: (photo: Photo | undefined) => void };
const pending = new Map<string, Entry[]>();

// Group a page of visible employees into small independent requests.
// No names, phone numbers or Telegram handles go in our access logs.
function lookup(owner: string, row: number) {
  return new Promise<Photo | undefined>((finish) => {
    const queue = pending.get(owner);
    if (queue) {
      queue.push({ row, finish });
      return;
    }
    const entries: Entry[] = [{ row, finish }];
    pending.set(owner, entries);
    queueMicrotask(() => {
      pending.delete(owner);
      for (let i = 0; i < entries.length; i += 8) {
        const batch = entries.slice(i, i + 8);
        const numbers = batch.map((item) => item.row).join(",");
        void request<Record<string, Photo>>(
          "/hr-avatars?rows=" + numbers,
          {},
          12_000,
        )
          .then((photos) =>
            batch.forEach((entry) => entry.finish(photos[entry.row])),
          )
          .catch(() => batch.forEach((entry) => entry.finish(undefined)));
      }
    });
  });
}

export default function EmployeeAvatar({
  row,
  className = "",
  size,
}: {
  row: PreviewRow;
  className?: string;
  size?: number;
}) {
  const { user } = useAuth();
  const handle = telegramHandle(row.telegram || row.phone)?.toLowerCase();
  const number = Number(row.source_row);
  const enabled = !!(
    user?.id &&
    (user.hr_design_enabled ||
      user.hr_preview_sections?.includes("employees")) &&
    handle &&
    Number.isSafeInteger(number) &&
    number > 0 &&
    row.source_tab === "Main"
  );
  const client = useQueryClient();
  const rosterKey = ["hr-preview", user?.id, "employees"] as const;
  const { data } = useQuery<string | null>({
    queryKey: ["hr-avatars", user?.id, number, handle],
    enabled,
    // Seed synchronously before first paint. Never pair a thumbnail with a
    // different contact when a row was sorted or the active account changed.
    initialData: () => {
      if (!enabled) return;
      const roster = client.getQueryData<HRPreviewData>(rosterKey);
      const ready = roster?.portraits?.[number];
      if (
        ready?.handle === handle &&
        ready?.image.startsWith("data:image/jpeg;base64,")
      )
        return ready.image;
      if (roster?.missing_portraits?.includes(String(number))) {
        const contact = roster.rows.find(
          (r) => r.source_row === number && r.source_tab === "Main",
        );
        if (
          contact &&
          telegramHandle(contact.telegram || contact.phone)?.toLowerCase() ===
            handle
        )
          return null;
      }
    },
    initialDataUpdatedAt: () => client.getQueryState(rosterKey)?.dataUpdatedAt,
    queryFn: async () => {
      const photo = await lookup(user!.id, number);
      // A sort or a refresh may have moved a different employee to this row.
      return photo?.handle === handle &&
        photo?.image.startsWith("data:image/jpeg;base64,")
        ? photo.image
        : null;
    },
    staleTime: (query) => (query.state.data ? 30 * 60_000 : 60_000),
    retry: false,
  });
  const [broken, setBroken] = useState<string>();
  return (
    <span
      className={"employee-avatar " + className}
      style={
        size
          ? { width: size, height: size, fontSize: Math.round(size * 0.34) }
          : undefined
      }
      aria-hidden="true"
    >
      {enabled && data && broken !== data ? (
        <img
          src={data}
          alt=""
          width={size || 32}
          height={size || 32}
          decoding="async"
          onError={() => setBroken(data)}
        />
      ) : (
        previewInitials(row.name)
      )}
    </span>
  );
}
