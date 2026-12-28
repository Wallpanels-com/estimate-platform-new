import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { errorMessage, post, request } from "../lib/api";
import { useAuth } from "../lib/auth";
import type { TeamPerson } from "../lib/useHRTeam";
import { Button, Modal, ModalPresence, useNotice } from "./ui";
import Select from "./Select";

type Material = {
  id: string;
  title: string;
  material?: boolean;
  revision: number;
  family: string;
};

export default function AssignOnboarding({ people }: { people: TeamPerson[] }) {
  const [key, start] = useState("");
  return (
    <>
      <div className="hs-plan-bar">
        <Button variant="primary" onClick={() => start(crypto.randomUUID())}>
          <Plus size={16} />
          Назначить адаптацию
        </Button>
      </div>
      <ModalPresence>
        {key && (
          <Plan
            key={key}
            planId={key}
            people={people.filter((p) => p.steps)}
            close={() => start("")}
          />
        )}
      </ModalPresence>
    </>
  );
}

function Plan({
  people,
  planId,
  close,
}: {
  people: TeamPerson[];
  planId: string;
  close: () => void;
}) {
  const [account, choose] = useState("");
  const [steps, set] = useState([""]);
  const [material, attach] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const { user } = useAuth();
  const client = useQueryClient();
  const notice = useNotice();
  const docs = useQuery({
    queryKey: ["corporate", user?.id, false],
    enabled: user?.hr_preview_sections?.includes("documents") === true,
    queryFn: () => request<{ items: Material[] }>("/corporate/hr/list"),
    retry: 1,
  });
  const files =
    docs.data?.items.filter(
      (f) =>
        f.material &&
        !docs.data.items.some(
          (t) => t.family === f.family && t.material && t.revision > f.revision,
        ),
    ) || [];
  const selected = people.find((p) => p.id === account);
  async function submit() {
    if (!selected || busy) return;
    wait(true);
    fail("");
    try {
      await post("/employee-pilot/onboarding", {
        account,
        key: planId,
        steps: steps.map((s) => s.trim()),
        material: material || null,
      });
      for (const k of [
        "hr-team",
        "employee-pilot",
        "corporate",
        "corporate-badge",
      ])
        void client.invalidateQueries({ queryKey: [k] });
      notice("Адаптация назначена для " + selected.name);
      close();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  return (
    <Modal title="Назначить адаптацию" onClose={close} dismissible={!busy}>
      <div className="modal-body hs-plan">
        <label>
          Сотрудник
          <Select
            value={account}
            onChange={(e) => {
              choose(e.target.value);
              attach("");
            }}
          >
            <option value="">Выберите сотрудника</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </label>
        {selected && !!selected.steps?.length && (
          <details>
            <summary>Уже назначено ({selected.steps.length})</summary>
            <ul>
              {selected.steps.map((t) => (
                <li key={t.id}>
                  {t.title}
                  {t.completed ? " ✓" : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
        {steps.map((value, i) => (
          <div className="hs-plan-step" key={i}>
            <span>{i + 1}</span>
            <input
              aria-label={"Шаг " + (i + 1)}
              value={value}
              maxLength={180}
              placeholder="Что нужно сделать"
              onChange={(e) =>
                set(steps.map((x, j) => (i === j ? e.target.value : x)))
              }
            />
            {steps.length > 1 && (
              <Button
                variant="ghost"
                aria-label={"Убрать шаг " + (i + 1)}
                onClick={() => set(steps.filter((_, j) => j !== i))}
              >
                <Trash2 size={16} />
              </Button>
            )}
          </div>
        ))}
        {steps.length < 20 && (
          <Button onClick={() => set([...steps, ""])}>
            <Plus size={15} />
            Добавить шаг
          </Button>
        )}
        {selected?.documents && !!files.length && (
          <label>
            Материал к прочтению
            <Select value={material} onChange={(e) => attach(e.target.value)}>
              <option value="">Без документа</option>
              {files.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.title}
                </option>
              ))}
            </Select>
          </label>
        )}
        {docs.isError && (
          <p role="alert">
            Не удалось загрузить материалы.{" "}
            <button onClick={() => void docs.refetch()}>Повторить</button>
          </p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer className="modal-footer">
        <Button disabled={busy} onClick={close}>
          Отмена
        </Button>
        <Button
          busy={busy}
          disabled={!selected || steps.some((s) => !s.trim())}
          variant="primary"
          onClick={() => void submit()}
        >
          Назначить
        </Button>
      </footer>
    </Modal>
  );
}
