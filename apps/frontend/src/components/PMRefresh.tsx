import { useRef, useState } from "react";
import { request, errorMessage } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Button, useNotice } from "./ui";

export default function PMRefresh({ refresh }: { refresh: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { language } = useI18n();
  const ru = language === "ru";
  const notify = useNotice();
  async function reconcile(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      const payload = new FormData();
      payload.append("file", file);
      const submit = (confirm: boolean) =>
        request<{
          rows: number;
          added: number;
          numbers: number[];
          changed: number[];
        }>("/hr/recruitment/pm-2026?confirm=" + confirm, {
          method: "POST",
          body: payload,
        });
      const preview = await submit(false);
      const kept = preview.changed.length
        ? (ru
            ? " Уже есть в реестре, отличаются данные в строках "
            : " Existing profiles preserved for changed rows ") +
          preview.changed.join(", ")
        : "";
      if (!preview.added) {
        notify(
          (ru ? "Все записи уже в Estimate." : "All rows already imported.") +
            kept,
        );
        return;
      }
      if (
        !window.confirm(
          ru
            ? "ПМ · 2026. В файле " +
                preview.rows +
                " записей. Добавить " +
                preview.added +
                " новых и дополнить пустые строки из таблицы? Новые строки " +
                preview.numbers.slice(0, 20).join(", ") +
                kept
            : "PM 2026. Append " +
                preview.added +
                " new records and complete blank source entries?",
        )
      )
        return;
      const result = await submit(true);
      refresh();
      notify((ru ? "Добавлено · " : "Added · ") + result.added);
    } catch (e) {
      notify(errorMessage(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <small>
      <input
        ref={input}
        type="file"
        hidden
        accept=".xlsx"
        onChange={(e) => void reconcile(e.target.files?.[0])}
      />
      <Button busy={busy} onClick={() => input.current?.click()}>
        {ru ? "Сверить ПМ с Excel" : "Compare PM with Excel"}
      </Button>
    </small>
  );
}
