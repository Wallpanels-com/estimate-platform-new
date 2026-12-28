import { useRef, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, KeyRound, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { request, post, patch, errorMessage } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import type { User } from "../lib/types";
import {
  ModalPresence,
  Confirm,
  Button,
  Field,
  Modal,
  Loading,
  ErrorNotice,
} from "../components/ui";
import UserAccess from "../components/UserAccess";
import Select from "../components/Select";
import PageAccessOptions from "../components/PageAccessOptions";
import type { PageKey } from "../lib/access";

export default function Users() {
  const { t } = useI18n();
  const { user: me, signOut } = useAuth();
  const client = useQueryClient();
  const preview = !!me?.workspace_preview_enabled;
  const query = useQuery({
    queryKey: ["team-users"],
    queryFn: () => request<User[]>("/users"),
    enabled: !me?.portal_managed,
  });
  const [editing, setEditing] = useState<User | "new" | null>(null);
  const [accessUser, setAccessUser] = useState<User | null>(null);
  const [deletingUser, setDeletingUser] = useState<User | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const deleteLock = useRef(false);
  const [passwordUser, setPasswordUser] = useState<User | null>(null);
  const [mode, setMode] = useState<"create" | "view">("view");
  const [newPages, setNewPages] = useState<PageKey[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function close() {
    if (!busy) {
      setEditing(null);
      setPasswordUser(null);
      setError("");
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      if (passwordUser)
        await post(`/users/${passwordUser.id}/password`, {
          password: form.get("password"),
        });
      else if (editing === "new")
        await post("/users", {
          ...Object.fromEntries(form),
          page_access: newPages,
          ...(newPages.includes("estimates") ? { estimate_mode: mode } : {}),
        });
      else if (editing)
        await patch(`/users/${editing.id}`, {
          email: form.get("email"),
          name: form.get("name"),
          role: form.get("role") || editing.role,
          is_active:
            editing.id === me?.id
              ? editing.is_active
              : form.get("is_active") === "true",
        });
      if (
        passwordUser?.id === me?.id ||
        (editing &&
          editing !== "new" &&
          editing.id === me?.id &&
          String(form.get("email")).trim().toLowerCase() !== me.email)
      ) {
        signOut();
        return;
      }
      await client.invalidateQueries({ queryKey: ["me"] });
      await client.invalidateQueries({ queryKey: ["estimate-managers"] });
      await client.invalidateQueries({ queryKey: ["team-users"] });
      setEditing(null);
      setPasswordUser(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  if (me?.portal_managed)
    return (
      <section className="page-header">
        <div>
          <h1>{t("Access")}</h1>
          <p>
            {t("Manage accounts, passwords and permissions in WALLPANELS OS.")}
          </p>
          <a
            className="button primary"
            href="https://edu.wallpanels.com/admin/users"
          >
            {t("Open WALLPANELS OS")}
          </a>
        </div>
      </section>
    );
  return (
    <div
      className={`team-page${me?.can_manage_access ? "" : " team-readonly"}`}
    >
      <header className="page-heading">
        <div>
          <h1>{t("Access")}</h1>
          <p>
            {t(
              preview
                ? "Accounts and page access"
                : "Page access is assigned individually by the platform owner.",
            )}
          </p>
        </div>
        {me?.can_manage_access ? (
          <Button
            variant="primary"
            onClick={() => {
              setMode("view");
              setNewPages([]);
              setEditing("new");
            }}
          >
            <Plus size={17} />
            {t("Add employee")}
          </Button>
        ) : null}
      </header>
      {query.isLoading ? (
        <Loading layout="users" count={preview ? 3 : 5} />
      ) : query.error ? (
        <ErrorNotice>{errorMessage(query.error)}</ErrorNotice>
      ) : (
        <div className="team-table-wrap">
          <table className="team-table">
            <thead>
              <tr>
                <th>{t("Name")}</th>
                {!preview && (
                  <>
                    <th>{t("Login")}</th>
                    <th>{t("Role")}</th>
                  </>
                )}
                <th>{t("Status")}</th>
                <th>{t("Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {query.data?.map((user) => (
                <tr key={user.id}>
                  <td className={preview ? "team-identity" : undefined}>
                    {preview ? (
                      <>
                        <strong>{user.name || user.email}</strong>
                        <span>{user.email}</span>
                      </>
                    ) : (
                      user.name
                    )}
                  </td>
                  {!preview && (
                    <>
                      <td>{user.email}</td>
                      <td>{t("User")}</td>
                    </>
                  )}
                  <td>
                    {preview ? (
                      <span
                        className={`team-status ${user.is_active ? "is-active" : ""}`}
                      >
                        {t(user.is_active ? "Active" : "Disabled")}
                      </span>
                    ) : (
                      t(user.is_active ? "Active" : "Disabled")
                    )}
                  </td>
                  <td>
                    {me?.can_manage_access ? (
                      <div className="row-actions">
                        <Button onClick={() => setEditing(user)}>
                          <Pencil size={15} />
                          {t("Edit")}
                        </Button>
                        <Button
                          onClick={() => setPasswordUser(user)}
                          aria-label={t("Reset password")}
                        >
                          <KeyRound size={15} />
                          {t(preview ? "Password" : "Reset password")}
                        </Button>
                        <Button
                          className="team-access-action"
                          onClick={() => setAccessUser(user)}
                        >
                          <ShieldCheck size={15} />
                          {t("Access")}
                        </Button>
                        <Button
                          className="team-delete-action"
                          disabled={user.id === me?.id}
                          onClick={() => {
                            setDeleteError("");
                            setDeletingUser(user);
                          }}
                        >
                          <Trash2 size={15} />
                          {t("Delete")}
                        </Button>
                      </div>
                    ) : (
                      <span className="form-hint">{t("View only")}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ModalPresence>
        {deletingUser && (
          <Confirm
            title={t("Delete employee?")}
            action={t("Delete")}
            busy={busy}
            error={deleteError}
            onClose={() => {
              if (!busy) setDeletingUser(null);
            }}
            onConfirm={async () => {
              if (deleteLock.current) return;
              deleteLock.current = true;
              setBusy(true);
              setDeleteError("");
              try {
                await request(`/users/${deletingUser.id}`, {
                  method: "DELETE",
                });
                client.setQueryData<User[]>(["team-users"], (rows) =>
                  rows?.filter((row) => row.id !== deletingUser.id),
                );
                await client.invalidateQueries({
                  queryKey: ["estimate-managers"],
                });
                await client.invalidateQueries({ queryKey: ["team-users"] });
                setDeletingUser(null);
              } catch (err) {
                setDeleteError(errorMessage(err));
              } finally {
                deleteLock.current = false;
                setBusy(false);
              }
            }}
          >
            {t(
              "Delete {0}? They will lose access and disappear from this list. Their estimates and history will be kept.",
              deletingUser.name || deletingUser.email,
            )}
          </Confirm>
        )}
      </ModalPresence>
      <ModalPresence>
        {accessUser ? (
          <UserAccess user={accessUser} onClose={() => setAccessUser(null)} />
        ) : null}
      </ModalPresence>
      <ModalPresence>
        {editing || passwordUser ? (
          <Modal
            className={preview ? "user-editor-preview" : undefined}
            title={t(
              passwordUser
                ? "Reset password"
                : editing === "new"
                  ? "Add employee"
                  : "Edit employee",
            )}
            onClose={close}
          >
            <form onSubmit={submit}>
              <div className="modal-body form-grid">
                {error ? (
                  <div className="span-2">
                    <ErrorNotice>{error}</ErrorNotice>
                  </div>
                ) : null}
                {!passwordUser ? (
                  <>
                    <Field label="Name">
                      <input
                        name="name"
                        defaultValue={
                          editing && editing !== "new" ? editing.name || "" : ""
                        }
                        required
                        maxLength={120}
                      />
                    </Field>
                    <Field
                      label="Login"
                      hint={
                        editing !== "new"
                          ? "Changing a login signs this employee out. Their estimates and history are kept."
                          : undefined
                      }
                    >
                      <input
                        name="email"
                        type="text"
                        autoComplete="off"
                        defaultValue={
                          editing && editing !== "new" ? editing.email : ""
                        }
                        required
                        minLength={3}
                        maxLength={254}
                      />
                    </Field>
                    {editing !== "new" ? (
                      <Field label="Status">
                        <Select
                          name="is_active"
                          defaultValue={String(editing?.is_active)}
                          disabled={editing?.id === me?.id}
                        >
                          <option value="true">{t("Active")}</option>
                          <option value="false">{t("Disabled")}</option>
                        </Select>
                      </Field>
                    ) : null}
                  </>
                ) : (
                  <p className="span-2">
                    <strong>{passwordUser.name}</strong><br />{passwordUser.email}
                  </p>
                )}
                {editing === "new" || passwordUser ? (
                  <Field
                    label="Temporary password"
                    hint="At least 12 characters. Send it to this employee privately."
                  >
                    <input
                      name="password"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={12}
                      maxLength={72}
                    />
                  </Field>
                ) : null}
                {editing === "new" && !passwordUser ? (
                  <section className="span-all access-create">
                    <h3>{t("Page access")}</h3>
                    <PageAccessOptions
                      mode={mode}
                      onMode={setMode}
                      pages={newPages}
                      onChange={setNewPages}
                      disabled={busy}
                    />
                    {!newPages.length && (
                      <p className="form-hint">
                        {t("Only shared tasks will be available.")}
                      </p>
                    )}
                  </section>
                ) : null}
              </div>
              <footer className="modal-footer">
                <Button onClick={close} disabled={busy}>
                  {t("Cancel")}
                </Button>
                <Button type="submit" variant="primary" busy={busy}>
                  {t("Save")}
                </Button>
              </footer>
            </form>
          </Modal>
        ) : null}
      </ModalPresence>
    </div>
  );
}
