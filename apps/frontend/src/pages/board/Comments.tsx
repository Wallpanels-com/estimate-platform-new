import { useLayoutEffect, useRef, useState } from "react";
import {
  autoUpdate,
  computePosition,
  flip,
  hide,
  offset,
  shift,
} from "@floating-ui/dom";
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { ArrowUp, MessageCircle, X } from "lucide-react";
import { usePopupDismiss } from "../../components/Popup";
import { post, request } from "../../lib/api";
import type { Card, T } from "./graph";
import { endpoint } from "./useBoard";
import { Tool } from "./Parts";

type Entry = { id: string; created: string; author: string; body: string };

export function Comments({
  mapId,
  card,
  count,
  anchor,
  t,
  drafts,
  refresh,
  close,
}: {
  mapId: string;
  card: Card;
  count: number;
  anchor: HTMLButtonElement;
  t: T;
  drafts: Map<string, string>;
  refresh: () => void;
  close: () => void;
}) {
  const url = endpoint + "/maps/" + mapId + "/comments/" + card.id;
  const popup = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const present = useIsPresent();
  const reduce = useReducedMotion();
  const [positioned, show] = useState(false);
  const [text, write] = useState(() => drafts.get(url) ?? "");
  // A send can finish after the thread has been closed and opened again.
  const message = drafts.has(url) ? text : "";
  const queryKey = ["board-comments", url];
  const client = useQueryClient();
  const comments = useQuery({
    queryKey: [...queryKey, count],
    queryFn: ({ signal }) =>
      request<Entry[]>(url, { signal, cache: "no-store" }),
    placeholderData: (old) => old,
    gcTime: 0,
    retry: false,
    enabled: present,
  });
  const rows = comments.data ?? [];
  const busy = useIsMutating({ mutationKey: queryKey }) > 0;
  const send = useMutation({
    mutationKey: queryKey,
    mutationFn: (body: string) => post(url, { body }),
    onSuccess() {
      drafts.delete(url);
      write("");
      refresh();
      void client.invalidateQueries({ queryKey });
    },
  });
  function submit() {
    if (!busy && message.trim()) {
      pinned.current = true;
      send.mutate(message.trim());
    }
  }
  function dismiss() {
    close();
    anchor.focus({ preventScroll: true });
  }
  usePopupDismiss(
    present,
    () => [popup.current, anchor],
    (reason) => {
      if (reason === "escape") dismiss();
      else close();
    },
  );

  // A top-layer element keeps text at normal size at any canvas zoom. Only the
  // inner surface scales, so measuring the anchor during animation stays stable.
  const latestClose = useRef(close);
  latestClose.current = close;
  useLayoutEffect(() => {
    const el = popup.current!;
    el.setAttribute("popover", "manual");
    el.showPopover();
    let version = 0;
    const stop = autoUpdate(
      anchor,
      el,
      async () => {
        const step = ++version;
        el.style.setProperty(
          "--screen",
          (window.visualViewport?.height ?? window.innerHeight) + "px",
        );
        const { x, y, middlewareData } = await computePosition(anchor, el, {
          strategy: "fixed",
          placement: "right-start",
          middleware: [
            offset(12),
            flip({
              padding: 10,
              fallbackAxisSideDirection: "end",
              crossAxis: false,
            }),
            shift({ padding: 10, crossAxis: true }),
            hide(),
          ],
        });
        if (step !== version) return;
        if (
          middlewareData.hide?.referenceHidden &&
          document.activeElement !== input.current
        ) {
          latestClose.current();
          return;
        }
        const rect = anchor.getBoundingClientRect();
        el.style.left = x + "px";
        el.style.top = y + "px";
        el.style.setProperty(
          "--origin",
          rect.left +
            rect.width / 2 -
            x +
            "px " +
            (rect.top + rect.height / 2 - y) +
            "px",
        );
        show(true);
      },
      { animationFrame: true },
    );
    return () => {
      version++;
      stop();
      if (el.matches(":popover-open")) el.hidePopover();
    };
  }, [anchor]);
  useLayoutEffect(() => {
    if (positioned && present) popup.current?.focus({ preventScroll: true });
  }, [positioned, present]);
  const pinned = useRef(true);
  useLayoutEffect(() => {
    const el = list.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [rows.length, positioned]);
  return (
    <div
      ref={popup}
      className="mb-thread"
      role="dialog"
      tabIndex={-1}
      aria-label={t("Комментарии", "Comments") + " · " + card.title}
      style={{
        visibility: positioned ? "visible" : "hidden",
        pointerEvents: present ? "auto" : "none",
      }}
    >
      <motion.div
        className="mb-thread-surface"
        initial={{ opacity: 0, scale: 0.055 }}
        animate={positioned ? { opacity: 1, scale: 1 } : undefined}
        exit={{
          opacity: 0,
          scale: 0.055,
          transition: {
            duration: reduce ? 0 : 0.17,
            ease: [0.42, 0, 0.65, 1],
            opacity: { delay: reduce ? 0 : 0.08, duration: reduce ? 0 : 0.09 },
          },
        }}
        transition={{
          duration: reduce ? 0 : 0.27,
          ease: [0.19, 1, 0.28, 1],
          opacity: { duration: reduce ? 0 : 0.1 },
        }}
      >
        <div className="mb-thread-heading">
          <MessageCircle size={18} />
          <strong>{card.title}</strong>
          <Tool label={t("Закрыть", "Close")} click={dismiss}>
            <X />
          </Tool>
        </div>
        <div
          className="mb-thread-list"
          ref={list}
          role="log"
          aria-label={t("Комментарии", "Comments")}
          onScroll={(e) => {
            const el = e.currentTarget;
            pinned.current =
              el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {comments.isPending && (
            <div className="mb-thread-pending" aria-busy="true" />
          )}
          {comments.isSuccess && !rows.length && (
            <p className="mb-thread-empty">
              {t("Оставьте первый комментарий", "Leave the first comment")}
            </p>
          )}
          {rows.map((row) => (
            <article key={row.id}>
              <span className="mb-initial" aria-hidden>
                {row.author
                  .trim()
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((w) => Array.from(w)[0])
                  .join("")
                  .toUpperCase()}
              </span>
              <div>
                <div className="mb-byline">
                  <b>{row.author}</b>
                  <time
                    dateTime={row.created}
                    title={new Date(row.created).toLocaleString(t("ru", "en"))}
                  >
                    {new Date(row.created).toLocaleString(t("ru", "en"), {
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </div>
                <p>{row.body}</p>
              </div>
            </article>
          ))}
          {comments.isError && (
            <button type="button" onClick={() => void comments.refetch()}>
              {t("Не удалось загрузить. Повторить", "Could not load. Retry")}
            </button>
          )}
        </div>
        {send.isError && (
          <p role="alert">
            {t(
              "Не отправлено. Попробуйте ещё раз.",
              "Not sent. Please try again.",
            )}
          </p>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <textarea
            ref={input}
            rows={1}
            maxLength={3000}
            readOnly={busy}
            placeholder={t("Ваш комментарий", "Your comment")}
            aria-label={t("Ваш комментарий", "Your comment")}
            value={message}
            onChange={(e) => {
              write(e.target.value);
              if (e.target.value) drafts.set(url, e.target.value);
              else drafts.delete(url);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                (e.metaKey || e.ctrlKey) &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          <button
            type="submit"
            className="mb-submit"
            aria-label={t("Отправить", "Send")}
            disabled={busy || !message.trim()}
          >
            <ArrowUp size={19} />
          </button>
        </form>
      </motion.div>
    </div>
  );
}
