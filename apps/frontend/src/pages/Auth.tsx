import { Loading } from "../components/PulseLoading";
import { LanguageSwitch, useI18n } from "../lib/i18n";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { post, errorMessage, ApiError, request } from "../lib/api";
import { useAuth } from "../lib/auth";
import {
  ArrowRight,
  Eye,
  EyeOff,
  LockKeyhole,
  UserRound,
  LoaderCircle,
} from "lucide-react";
import "@fontsource-variable/onest";
import "@fontsource-variable/manrope";
import "./auth.css";
import { useQuery } from "@tanstack/react-query";

export default function Auth({ register = false }: { register?: boolean }) {
  const { t, language } = useI18n();
  const ru = language === "ru";
  const [visible, setVisible] = useState(false);

  const { token, signIn } = useAuth();
  const settings = useQuery({
    queryKey: ["auth-settings"],
    queryFn: () => request<{ self_registration: boolean }>("/auth/settings"),
  });
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password") || "");
    if (
      register &&
      ([...password].length < 12 ||
        new TextEncoder().encode(password).length > 72)
    ) {
      setError(
        ru
          ? "Пароль должен содержать минимум 12 символов и занимать до 72 байт."
          : "Use at least 12 characters and no more than 72 bytes.",
      );
      return;
    }
    setBusy(true);
    setError("");
    try {
      const data = await post<{ access_token: string }>(
        register ? "/auth/register" : "/auth/login",
        Object.fromEntries(form),
      );
      signIn(data.access_token);
      navigate(register ? "/onboarding" : "/", { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 401
          ? ru
            ? "Проверьте логин и пароль."
            : "Check your login and password."
          : err instanceof ApiError && err.status === 429
            ? ru
              ? "Слишком много попыток. Повторите через пять минут."
              : "Too many attempts. Try again in five minutes."
            : errorMessage(err),
      );
    } finally {
      setBusy(false);
    }
  }
  if (token) return <Navigate to="/" replace />;
  if (register && settings.isPending)
    return <Loading layout="auth" />;
  if (register && !settings.data?.self_registration)
    return <Navigate to="/login" replace />;
  return (
    <main className="entry">
      <div className="entry-wall">
        <img
          src="/brand/wallpanels-verona-transparent.png"
          width="2172"
          height="724"
          alt="WallPanels.com by Verona Home"
        />
      </div>
      <section className="entry-panel" aria-labelledby="entry-heading">
        <LanguageSwitch />
        <form onSubmit={submit} aria-busy={busy} key={String(register)}>
          <h1 id="entry-heading">
            {register
              ? t("Create your account")
              : ru
                ? "Вход в Estimate"
                : "Sign in to Estimate"}
          </h1>
          {register && (
            <div>
              <label htmlFor="entry-name">{t("Name")}</label>
              <input
                id="entry-name"
                name="name"
                autoComplete="name"
                required
                maxLength={120}
              />
            </div>
          )}
          <div>
            <label htmlFor="entry-login">
              {register ? t("Email") : t("Login")}
            </label>
            <div className="entry-input">
              <UserRound size={19} aria-hidden />
              <input
                id="entry-login"
                name="email"
                type={register ? "email" : "text"}
                autoComplete="username"
                spellCheck={false}
                autoCapitalize="none"
                required
                maxLength={254}
              />
            </div>
          </div>
          <div>
            <label htmlFor="entry-password">{t("Password")}</label>
            <div className="entry-input">
              <LockKeyhole size={18} aria-hidden />
              <input
                id="entry-password"
                name="password"
                type={visible ? "text" : "password"}
                autoComplete={register ? "new-password" : "current-password"}
                required
                minLength={register ? 12 : 1}
              />
              <button
                type="button"
                aria-controls="entry-password"
                aria-label={
                  visible
                    ? ru
                      ? "Скрыть пароль"
                      : "Hide password"
                    : ru
                      ? "Показать пароль"
                      : "Show password"
                }
                onClick={() => setVisible((v) => !v)}
              >
                {visible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
          </div>
          {error && <div role="alert">{error}</div>}
          <button type="submit" disabled={busy}>
            {register ? t("Create account") : t("Sign in")}
            {busy ? (
              <LoaderCircle size={20} aria-hidden />
            ) : (
              <ArrowRight size={20} aria-hidden />
            )}
          </button>
          {settings.data?.self_registration && (
            <p>
              {register
                ? t("Already have an account?")
                : t("New to WallPanels?")}{" "}
              <Link to={register ? "/login" : "/register"}>
                {register ? t("Sign in") : t("Create account")}
              </Link>
            </p>
          )}
        </form>
      </section>
    </main>
  );
}
