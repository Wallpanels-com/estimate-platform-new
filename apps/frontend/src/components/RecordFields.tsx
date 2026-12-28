import type { ReactNode } from "react";
import "./record-fields.css";

type Field = {
  label: string;
  value: ReactNode;
  missing?: boolean;
};

/** Keep labels next to their values when the available space changes. */
export default function RecordFields({ fields }: { fields: Field[] }) {
  return (
    <dl className="record-fields">
      {fields.map(({ label, value, missing }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd data-missing={missing || undefined}>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
