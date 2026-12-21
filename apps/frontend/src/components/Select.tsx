import { useStudio } from "./studioContext";
import { usePopupDismiss } from "./Popup";
import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
} from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { FieldContext } from "../lib/fieldContext";
import { useI18n } from "../lib/i18n";

export type Choice = {
  icon?: ReactNode;
  content?: ReactNode;
  value: string;
  label: string;
  disabled?: boolean;
  keywords?: string;
  count?: number;
  create?: boolean;
  disclosure?: { expanded: boolean; toggle: () => void };
};
const text = (node: ReactNode): string =>
  Children.toArray(node)
    .map((child) =>
      isValidElement<{ children?: ReactNode }>(child)
        ? text(child.props.children)
        : String(child),
    )
    .join("");
function choices(children: ReactNode): Choice[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const element = child as ReactElement<{
      value?: string | number;
      children?: ReactNode;
      disabled?: boolean;
      "data-count"?: number;
    }>;
    if (element.type === Fragment) return choices(element.props.children);
    if (element.type !== "option") return [];
    const label = text(element.props.children);
    return [
      {
        value: String(element.props.value ?? label),
        label,
        disabled: element.props.disabled,
        count: element.props["data-count"],
      },
    ];
  });
}

/** Shared listbox behavior for fixed choices and editable catalogue suggestions. */
export function useChoices(
  items: Choice[],
  selected: string,
  choose: (value: string) => void,
  { minWidth = 240, maxHeight = 340, sideAnchor = "" } = {},
) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement | HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const pointerActive = useRef(false);
  const search = useRef({ text: "", time: 0 });
  const close = useCallback(() => {
    menu.current?.hidePopover();
    setOpen(false);
  }, []);
  const position = useCallback(() => {
    const node = menu.current;
    const rect = trigger.current?.getBoundingClientRect();
    if (!node || !rect) return;
    const below = window.innerHeight - rect.bottom - 14;
    const above = rect.top - 14;
    const upwards = below < 200 && above > below;
    const width = Math.min(
      Math.max(rect.width, minWidth),
      window.innerWidth - 24,
    );
    node.style.width = `${width}px`;
    const anchor =
      sideAnchor &&
      trigger.current?.closest(sideAnchor)?.getBoundingClientRect();
    if (anchor && anchor.left >= 220) {
      node.style.width = Math.min(width, anchor.left - 24) + "px";
      node.style.maxHeight =
        Math.min(maxHeight, window.innerHeight - 24) + "px";
      const size = node.getBoundingClientRect();
      const top = anchor.top + (anchor.height - size.height) / 2;
      node.style.left = anchor.left - size.width - 12 + "px";
      node.style.top =
        Math.max(12, Math.min(top, window.innerHeight - size.height - 12)) +
        "px";
      return;
    }
    node.style.maxHeight = `${Math.min(maxHeight, Math.max(80, upwards ? above : below))}px`;
    node.style.left = `${Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))}px`;
    node.style.top = `${upwards ? Math.max(12, rect.top - node.getBoundingClientRect().height - 6) : rect.bottom + 6}px`;
  }, [minWidth, maxHeight, sideAnchor]);
  useLayoutEffect(() => {
    if (
      !open ||
      !menu.current ||
      (!sideAnchor && !items.some((i) => i.disclosure))
    )
      return;
    const resize = new ResizeObserver(position);
    resize.observe(menu.current);
    return () => resize.disconnect();
  }, [open, position, sideAnchor, items.length]);
  useEffect(() => {
    const node = menu.current!;
    // Native auto light-dismiss can close a list opened by input focus during
    // the same pointer click. Keep the top layer, but own dismissal explicitly.
    node.setAttribute("popover", "manual");
    const toggle = () => setOpen(node.matches(":popover-open"));
    node.addEventListener("toggle", toggle);
    return () => node.removeEventListener("toggle", toggle);
  }, []);
  usePopupDismiss(
    open,
    () => [menu.current, trigger.current?.closest(".choice")],
    (reason) => {
      close();
      if (reason === "escape") trigger.current?.focus();
    },
  );
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (
        event.type === "scroll" &&
        event.target instanceof Node &&
        menu.current?.contains(event.target)
      )
        return;
      const rect = trigger.current?.getBoundingClientRect();
      if (rect && (rect.bottom < 0 || rect.top > window.innerHeight)) close();
      else position();
    };
    window.addEventListener("resize", dismiss);
    document.addEventListener("scroll", dismiss, true);
    return () => {
      window.removeEventListener("resize", dismiss);
      document.removeEventListener("scroll", dismiss, true);
    };
  }, [open, close, position]);
  useLayoutEffect(() => {
    // Scrolling a partially visible row on hover fights the trackpad.
    if (pointerActive.current) return;
    const list =
      menu.current?.querySelector<HTMLElement>('[role="listbox"]') ??
      menu.current;
    const option = list?.querySelector('[data-active="true"]');
    if (!open || !list || !option) return;
    const itemRect = option.getBoundingClientRect();
    const listRect = list.getBoundingClientRect();
    if (itemRect.bottom > listRect.bottom - 6)
      list.scrollTop += itemRect.bottom - listRect.bottom + 6;
    else if (itemRect.top < listRect.top + 6)
      list.scrollTop -= listRect.top + 6 - itemRect.top;
  }, [active, open, items[active]?.value]);
  function show(
    index = items.findIndex(
      (item) => item.value === selected && !item.disabled,
    ),
  ) {
    pointerActive.current = false;
    menu.current!.showPopover();
    position();
    setActive(index >= 0 ? index : items.findIndex((item) => !item.disabled));
    setOpen(true);
  }
  function select(value: string) {
    const index = items.findIndex((item) => item.value === value);
    const folder = items[index]?.disclosure;
    if (folder) {
      setActive(index);
      folder.toggle();
      return;
    }
    choose(value);
    close();
    trigger.current?.focus();
  }
  function onKeyDown(event: KeyboardEvent, editable = false) {
    pointerActive.current = false;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === "Tab") {
      close();
      return;
    }
    const available = items
      .map((item, index) => (item.disabled ? -1 : index))
      .filter((index) => index >= 0);
    const folder = items[active]?.disclosure;
    if (open && folder && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
      event.preventDefault();
      if (folder.expanded !== (event.key === "ArrowRight")) folder.toggle();
      return;
    }
    if (["ArrowDown", "ArrowUp"].includes(event.key)) {
      event.preventDefault();
      if (!open) show();
      else {
        const pos = available.indexOf(active);
        setActive(
          available[
            (pos + (event.key === "ArrowDown" ? 1 : -1) + available.length) %
              available.length
          ] ?? -1,
        );
      }
    } else if (open && ["Home", "End"].includes(event.key)) {
      event.preventDefault();
      setActive(
        event.key === "Home" ? (available[0] ?? -1) : (available.at(-1) ?? -1),
      );
    } else if (event.key === "Enter" || (!editable && event.key === " ")) {
      event.preventDefault();
      if (open && items[active] && !items[active].disabled)
        select(items[active].value);
      else if (open) close();
      else show();
    } else if (
      !editable &&
      event.key.length === 1 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const now = Date.now();
      search.current = {
        text:
          (now - search.current.time < 700 ? search.current.text : "") +
          event.key.toLocaleLowerCase(),
        time: now,
      };
      const match = items.findIndex(
        (item) =>
          !item.disabled &&
          item.label.toLocaleLowerCase().startsWith(search.current.text),
      );
      if (match >= 0) {
        if (!open) show(match);
        else setActive(match);
      }
    }
  }
  return {
    id,
    trigger,
    menu,
    open,
    active,
    setActive,
    hover: (index: number) => {
      pointerActive.current = true;
      setActive(index);
    },
    close,
    show,
    select,
    onKeyDown,
  };
}
export function ChoiceMenu({
  controller: c,
  items,
  selected = "",
  multiple,
  searchField,
  label,
  labelId,
  empty,
}: {
  controller: ReturnType<typeof useChoices>;
  items: Choice[];
  selected?: string;
  searchField?: ReactNode;
  multiple?: {
    values: string[];
    toggle: (value: string) => void;
    header: ReactNode;
    footer: ReactNode;
    className?: string;
  };
  label?: string;
  labelId?: string;
  empty?: string;
}) {
  const { t } = useI18n();
  const checked = (item: Choice) =>
    multiple ? multiple.values.includes(item.value) : item.value === selected;
  const content = (
    <>
      {items.length ? (
        items.map((item, index) => (
          <div
            key={item.value}
            id={`${c.id}-${index}`}
            role="option"
            aria-selected={checked(item)}
            aria-expanded={item.disclosure?.expanded}
            aria-disabled={item.disabled || undefined}
            className={item.create ? "choice-create" : undefined}
            data-active={index === c.active}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() =>
              !item.disabled && index !== c.active && c.hover(index)
            }
            onClick={(event) => {
              // A wrapping label otherwise activates the trigger again after selection.
              event.preventDefault();
              if (!item.disabled) (multiple?.toggle ?? c.select)(item.value);
            }}
          >
            <span>
              {item.create ? <Plus size={15} aria-hidden="true" /> : null}
              {item.icon}
              {item.content ?? item.label}
            </span>
            {item.count !== undefined && (
              <span className="rc-count">{item.count}</span>
            )}
            {checked(item) ? <Check size={15} aria-hidden="true" /> : null}
          </div>
        ))
      ) : (
        <p>
          {empty ?? t("No matching options. You can enter your own value.")}
        </p>
      )}
    </>
  );
  return (
    <div
      id={c.id}
      ref={c.menu}
      className={
        multiple?.className
          ? "choice-menu " + multiple.className
          : "choice-menu"
      }
      role={multiple || searchField ? "dialog" : "listbox"}
      aria-label={label}
      aria-labelledby={labelId}
    >
      {multiple || searchField ? (
        <>
          {multiple?.header ?? searchField}
          <div
            id={c.id + "-items"}
            role="listbox"
            tabIndex={items.length ? 0 : undefined}
            aria-activedescendant={
              items[c.active] ? c.id + "-" + c.active : undefined
            }
            onKeyDown={(event) => {
              if (event.key === "Tab" && (event.shiftKey || multiple)) return;
              if (multiple && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                const item = items[c.active];
                if (item && !item.disabled) multiple.toggle(item.value);
                return;
              }
              c.onKeyDown(event);
              if (event.key === "Escape" || event.key === "Tab")
                c.trigger.current?.focus();
            }}
            aria-label={label}
            aria-labelledby={labelId}
            aria-multiselectable={multiple ? true : undefined}
          >
            {content}
          </div>
          {multiple?.footer}
        </>
      ) : (
        content
      )}
    </div>
  );
}

/** A styled listbox backed by a native select for unchanged FormData/change events. */
export default function Select({
  children,
  className = "",
  renderIcon,
  renderOption,
  actionLabel,
  menuWidth,
  sideAnchor,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & {
  actionLabel?: string;
  menuWidth?: number;
  sideAnchor?: string;
  renderOption?: (value: string) => ReactNode;
  renderIcon?: (value: string, label: string) => ReactNode;
}) {
  const field = useContext(FieldContext);
  const uid = useId();
  const native = useRef<HTMLSelectElement>(null);
  const items = useMemo(
    () =>
      choices(children)
        .filter((item) => !actionLabel || item.value !== "")
        .map((item) => ({
          content: renderOption?.(item.value),
          ...item,
          icon: renderIcon?.(item.value, item.label),
        })),
    [children, renderIcon, renderOption, actionLabel],
  );
  const [current, setCurrent] = useState(
    String(props.value ?? props.defaultValue ?? items[0]?.value ?? ""),
  );
  const selected = String(props.value ?? current);
  const selectedItem = items.find((item) => item.value === selected);
  const searchable = useStudio() && items.length > 8;
  const { language } = useI18n();
  const [query, setQuery] = useState("");
  const searchBox = useRef<HTMLInputElement>(null);
  const filtered = (value: string) =>
    searchable && value.trim()
      ? items.filter((item) =>
          item.label
            .toLocaleLowerCase()
            .includes(value.trim().toLocaleLowerCase()),
        )
      : items;
  const shown = filtered(query);
  const c = useChoices(
    shown,
    selected,
    (value) => {
      const node = native.current!;
      node.value = value;
      node.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { minWidth: menuWidth, sideAnchor },
  );
  useLayoutEffect(() => {
    if (c.open && searchable) searchBox.current?.focus({ preventScroll: true });
    else setQuery("");
  }, [c.open, searchable]);
  useLayoutEffect(() => {
    setCurrent(native.current!.value);
  });
  useEffect(() => {
    const form = native.current?.form;
    const reset = () =>
      queueMicrotask(() => setCurrent(native.current?.value ?? ""));
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  const labelId =
    props["aria-labelledby"] ||
    (!props["aria-label"] ? field?.labelId : undefined);
  return (
    <div className={`choice ${className}`}>
      <button
        ref={c.trigger as RefObject<HTMLButtonElement>}
        id={props.id || field?.id || uid}
        type="button"
        className="choice-trigger"
        role="combobox"
        disabled={props.disabled}
        aria-label={props["aria-label"]}
        aria-labelledby={labelId}
        aria-describedby={props["aria-describedby"] || field?.hintId}
        aria-expanded={c.open}
        aria-controls={c.id}
        aria-haspopup={searchable ? "dialog" : "listbox"}
        aria-required={props.required || undefined}
        aria-invalid={props["aria-invalid"]}
        aria-activedescendant={
          c.open && shown[c.active] ? `${c.id}-${c.active}` : undefined
        }
        onKeyDown={(event) => c.onKeyDown(event)}
        onClick={() => (c.open ? c.close() : c.show())}
      >
        <span>
          {selectedItem?.icon}
          {actionLabel ?? (selectedItem?.label || "—")}
        </span>
        {selectedItem?.count !== undefined && (
          <span className="rc-count">{selectedItem.count}</span>
        )}
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <select
        {...props}
        id={undefined}
        className="choice-native"
        hidden
        ref={native}
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => {
          setCurrent(event.currentTarget.value);
          props.onChange?.(event);
        }}
        onInvalid={(event) => {
          event.preventDefault();
          c.trigger.current?.focus();
          props.onInvalid?.(event);
        }}
      >
        {children}
      </select>
      <ChoiceMenu
        controller={c}
        items={shown}
        empty={
          searchable
            ? language === "ru"
              ? "Ничего не найдено"
              : "No matches"
            : undefined
        }
        searchField={
          searchable ? (
            <input
              type="search"
              ref={searchBox}
              className="studio-choice-search"
              autoComplete="off"
              aria-label={
                language === "ru" ? "Поиск по списку" : "Search options"
              }
              placeholder={language === "ru" ? "Поиск" : "Search"}
              value={query}
              aria-controls={c.id + "-items"}
              aria-activedescendant={
                shown[c.active] ? c.id + "-" + c.active : undefined
              }
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => {
                setQuery(e.target.value);
                c.setActive(
                  filtered(e.target.value).findIndex((item) => !item.disabled),
                );
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                if (e.key === "Tab" && !e.shiftKey && shown.length) return;
                if (
                  e.key === "Enter" &&
                  (!shown[c.active] || shown[c.active].disabled)
                ) {
                  e.preventDefault();
                  return;
                }
                if (e.key === "Escape" || e.key === "Tab") {
                  c.close();
                  c.trigger.current?.focus();
                  if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                  }
                } else if (["ArrowUp", "ArrowDown", "Enter"].includes(e.key))
                  c.onKeyDown(e, true);
              }}
            />
          ) : undefined
        }
        selected={selected}
        label={props["aria-label"]}
        labelId={labelId}
      />
    </div>
  );
}

/** Editable suggestions retain free entry and original catalogue values in the form. */
export function Combobox({
  options,
  onValueChange,
  defaultValue = "",
  hideEmptyMenu = false,
  ...props
}: Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "onChange" | "value" | "defaultValue" | "list"
> & {
  options: Choice[];
  onValueChange?: (value: string) => void;
  defaultValue?: string;
  hideEmptyMenu?: boolean;
}) {
  const field = useContext(FieldContext);
  const uid = useId();
  const [value, setValue] = useState(defaultValue);
  const [query, setQuery] = useState("");
  const items = options.filter((item) =>
    `${item.label} ${item.value}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  const c = useChoices(items, value, (chosen) => {
    setValue(chosen);
    setQuery("");
    onValueChange?.(chosen);
  });
  useEffect(() => {
    if (hideEmptyMenu && !items.length && c.open) c.close();
  }, [hideEmptyMenu, items.length, c.open, c.close]);
  return (
    <div className="choice editable-choice">
      <input
        {...props}
        ref={c.trigger as RefObject<HTMLInputElement>}
        id={props.id || field?.id || uid}
        value={value}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={c.open}
        aria-controls={c.id}
        aria-labelledby={
          props["aria-labelledby"] ||
          (!props["aria-label"] ? field?.labelId : undefined)
        }
        aria-describedby={props["aria-describedby"] || field?.hintId}
        aria-activedescendant={
          c.open && c.active >= 0 && items[c.active]
            ? `${c.id}-${c.active}`
            : undefined
        }
        onKeyDown={(event) => c.onKeyDown(event, true)}
        onChange={(event) => {
          setValue(event.target.value);
          setQuery(event.target.value);
          onValueChange?.(event.target.value);
          c.setActive(0);
          if (!c.open) c.show(0);
        }}
        onClick={() => {
          setQuery("");
          if (!c.open) c.show();
        }}
      />
      <button
        type="button"
        className="choice-toggle"
        tabIndex={-1}
        aria-labelledby={field?.labelId}
        aria-label={props["aria-label"]}
        disabled={props.disabled}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setQuery("");
          c.trigger.current?.focus();
          c.open ? c.close() : c.show();
        }}
      >
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <ChoiceMenu
        controller={c}
        items={items}
        selected={value}
        label={props["aria-label"]}
        labelId={field?.labelId}
      />
    </div>
  );
}
