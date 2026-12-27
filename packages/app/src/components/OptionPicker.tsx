import { useLayoutEffect, useRef, useState } from "react";
import { formatActivityLabel, formatResortName, getSnowDisplay, getWeatherDisplay } from "@skinalyzer/core";
import { moveOption, optionActions, optionId, removalImpact, usageCount, type OptionField } from "../data/options";
import { FIELD_LABELS } from "../data/model";

type Props = {
  options: string[];
  onOptionsChange: (options: string[]) => void;
  aliases?: Record<string, string>;
} & ({
  manageOnly: true;
  field: OptionField;
  value?: never;
} | {
  manageOnly?: false;
  field: "activity" | "gear" | "boots" | "resort";
  value: string;
  onChange: (value: string) => void;
} | {
  manageOnly?: false;
  field: "snow" | "weather";
  value: string[];
  onChange: (value: string[], optionEdited?: boolean) => void;
});

const paths = {
  up: "M6 15l6-6 6 6",
  down: "M6 9l6 6 6-6",
  plus: "M5 12h14M12 5v14",
  close: "M6 6l12 12M6 18L18 6",
  check: "M4 12l5 5L20 6",
  edit: "M4 16L16 4a2.83 2.83 0 014 4L8 20l-5 1zM14 6l4 4",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
};

function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name]} />
    </svg>
  );
}

type Edit = { action: "add" } | { action: "rename" | "remove"; id: string };

export function OptionPicker(props: Props) {
  const { field, options, aliases } = props;
  const title = FIELD_LABELS[field];
  const fieldLabel = title.toLowerCase();
  const tag = field === "weather" || field === "snow";
  const noun = tag ? `${fieldLabel} tag` : fieldLabel;
  const multiple = Array.isArray(props.value);
  const values = Array.isArray(props.value) ? props.value : props.value ? [props.value] : [];
  const [open, setOpen] = useState(false);
  const [managing, setManaging] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  function display(id: string): { label: string; icon?: string } {
    if (field === "weather") return getWeatherDisplay(id);
    if (field === "snow") return getSnowDisplay(id);
    if (field === "activity") return { label: formatActivityLabel(id) };
    if (field === "resort") return { label: formatResortName(id, aliases) };
    return { label: id };
  }

  function fullLabel(id: string) {
    const { icon, label } = display(id);
    return icon ? `${icon} ${label}` : label;
  }

  function content(id: string) {
    const { icon, label } = display(id);
    return <>{icon && <span aria-hidden="true">{icon}</span>}<span className="picker-label">{label}</span></>;
  }

  const items = [...new Set([...options, ...values])];
  const selected = items.filter((id) => values.includes(id));
  const visible = items.filter((id) =>
    (managing || !multiple || !selected.includes(id)) &&
    fullLabel(id).toLowerCase().includes(query.trim().toLowerCase()),
  );

  // A modal dialog keeps focus inside and escapes the scroll containers around the form.
  useLayoutEffect(() => {
    const panel = dialog.current;
    const anchor = trigger.current;
    if (!open || !panel || !anchor) return;
    const position = () => {
      const rect = anchor.getBoundingClientRect();
      const below = window.innerHeight - rect.bottom;
      const above = rect.top;
      const flip = below < 360 && above > below;
      panel.style.setProperty("--picker-x", Math.max(12, Math.min(rect.left, window.innerWidth - 356)) + "px");
      panel.style.setProperty("--picker-space", Math.max(0, (flip ? above : below) - 20) + "px");
      panel.style.setProperty("--picker-top", flip ? "auto" : rect.bottom + 6 + "px");
      panel.style.setProperty("--picker-bottom", flip ? window.innerHeight - rect.top + 6 + "px" : "auto");
    };
    position();
    panel.showModal();
    window.addEventListener("resize", position);
    return () => {
      panel.close();
      window.removeEventListener("resize", position);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = dialog.current;
    if (!panel) return;
    const target = edit
      ? panel.querySelector<HTMLElement>("input, .picker-cancel")
      : panel.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        panel.querySelector<HTMLElement>(".picker-list button:not(:disabled), .picker-new");
    target?.focus();
    if (target instanceof HTMLInputElement) target.select();
  }, [open, edit, managing]);

  function begin(next: Edit | null) {
    setError("");
    setDraft(next?.action === "rename" ? (tag ? fullLabel(next.id) : next.id) : query.trim());
    setEdit(next);
  }

  function dismiss() {
    if (busy) return;
    if (edit) begin(null);
    else setOpen(false);
  }

  async function change(next: string[], optionEdited = false) {
    if (props.manageOnly) return;
    if (props.field === "activity" || props.field === "gear" || props.field === "boots" || props.field === "resort") {
      await props.onChange(next[0] ?? "");
    } else if (props.field === "weather" || props.field === "snow") {
      await props.onChange(next, optionEdited);
    }
  }

  async function choose(id: string) {
    await change(multiple ? [...selected, id] : [id]);
    setOpen(false);
  }

  const candidate = optionId(field, draft);
  const duplicate = !!candidate && items.some((id) =>
    (edit?.action !== "rename" || id !== edit.id) &&
    (id.toLowerCase() === candidate.toLowerCase() ||
      fullLabel(id).toLowerCase() === fullLabel(candidate).toLowerCase()),
  );

  async function move(index: number, offset: number) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      props.onOptionsChange(await moveOption(field, items, index, offset));
    } catch {
      setError("Couldn't save the new order.");
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!edit || busy) return;
    if (edit.action !== "remove" && (!candidate || duplicate || (edit.action === "rename" && candidate === edit.id))) return;
    setBusy(true);
    setError("");
    try {
      const actions = optionActions[field];
      if (edit.action === "add") {
        props.onOptionsChange(await actions.add(candidate));
        if (managing) {
          setQuery("");
          begin(null);
        } else {
          await choose(candidate);
        }
      } else {
        const updated = edit.action === "remove"
          ? await actions.remove(edit.id)
          : await actions.rename(edit.id, candidate);
        props.onOptionsChange(updated);
        if (selected.includes(edit.id)) {
          const replacement = edit.action === "rename" ? candidate : field === "activity" ? updated[0] : "";
          await change(selected.map((v) => v === edit.id ? replacement : v).filter(Boolean), true);
        }
        setQuery("");
        begin(null);
      }
    } catch {
      setError("Couldn't save changes. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const editingId = edit && edit.action !== "add" ? edit.id : "";
  const count = edit?.action === "rename" ? usageCount(field, edit.id) : 0;
  const deleting = edit?.action === "remove";
  const heading = !edit ? title : deleting ? `Delete “${fullLabel(editingId)}”?`
    : edit.action === "add" ? `New ${noun}` : `Rename ${noun}`;

  return (
    <div className="picker-field">
      {multiple && selected.map((id) => (
        <button type="button" key={id} className="picker-pill" aria-label={`Remove ${display(id).label} from this ski day`}
          onClick={() => void change(selected.filter((v) => v !== id))}>
          {content(id)}<Icon name="close" />
        </button>
      ))}
      <button type="button" ref={trigger} className="picker-trigger" aria-haspopup="dialog"
        aria-label={props.manageOnly ? `Manage ${fieldLabel}` : `${title}, ${selected.map((id) => display(id).label).join(", ") || "none selected"}`}
        aria-expanded={open} onClick={() => { setQuery(""); setManaging(!!props.manageOnly); setError(""); setEdit(null); setOpen(true); }}>
        {props.manageOnly ? <>{title}<span className="picker-total">{items.length}</span></> : multiple ? <><Icon name="plus" />{selected.length ? "Add" : `Add ${fieldLabel}`}</>
          : selected.length ? content(selected[0]) : <span className="picker-placeholder">Select {fieldLabel}</span>}
        <Icon name="down" />
      </button>
      {open && (
        <dialog className="picker-panel" ref={dialog} aria-label={heading}
          onCancel={(event) => { event.preventDefault(); dismiss(); }}
          onClick={(event) => { if (event.target === event.currentTarget && !edit) dismiss(); }}>
          <div className="picker-body">
            <div className="picker-header">
              <strong>{heading}</strong>
              {!edit && !props.manageOnly && <button type="button" className="picker-manage"
                onClick={() => { setQuery(""); setManaging(!managing); }}>
                {!managing && <Icon name="edit" />}{managing ? "Done" : "Manage"}
              </button>}
              <button type="button" aria-label="Close" onClick={dismiss}><Icon name="close" /></button>
            </div>
            {edit ? (
              <form className="picker-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
                {deleting ? <p>{removalImpact(field, editingId, options)}</p> : (
                  <>
                    <input aria-label={`${title} name`} placeholder={`${title} name`} value={draft}
                      onChange={(event) => setDraft(event.target.value)} />
                    {duplicate ? <p role="alert">That option already exists.</p>
                      : count > 0 && <p>Renames this option on {count} saved ski {count === 1 ? "day" : "days"}.</p>}
                  </>
                )}
                {error && <p role="alert">{error}</p>}
                <div className="picker-actions">
                  <button type="button" className="picker-cancel" onClick={dismiss}>Cancel</button>
                  <button type="submit" className={deleting ? "picker-delete" : "picker-save"}
                    disabled={busy || (!deleting && (!candidate || duplicate || candidate === editingId))}>
                    {deleting ? "Delete" : edit.action === "add" ? "Add" : "Save"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {items.length > 6 && <input className="picker-search" type="search" placeholder={`Search ${fieldLabel}`}
                  aria-label={`Search ${fieldLabel}`} value={query} onChange={(e) => setQuery(e.target.value)} />}
                {error && <p role="alert">{error}</p>}
                <div className="picker-list" onKeyDown={(event) => {
                  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                  event.preventDefault();
                  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
                  const current = rows.indexOf(event.target as HTMLButtonElement);
                  rows[(current + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
                }}>
                  {!managing && !multiple && field !== "activity" && !query &&
                    <button type="button" aria-pressed={!selected.length} onClick={() => void choose("")}>
                      No {fieldLabel}{!selected.length && <Icon name="check" />}
                    </button>}
                  {visible.map((id, index) => managing ? (
                    <div className="picker-row" key={id}>
                      {content(id)}
                      {!query && <>
                        <button type="button" aria-label={`Move ${display(id).label} up`}
                          disabled={index === 0 || busy} onClick={() => void move(index, -1)}><Icon name="up" /></button>
                        <button type="button" aria-label={`Move ${display(id).label} down`}
                          disabled={index === items.length - 1 || busy} onClick={() => void move(index, 1)}><Icon name="down" /></button>
                      </>}
                      <button type="button" aria-label={`Rename ${display(id).label}`}
                        onClick={() => begin({ action: "rename", id })}><Icon name="edit" /></button>
                      <button type="button" className="picker-danger" aria-label={`Delete ${display(id).label}`}
                        disabled={field === "activity" && items.length === 1}
                        onClick={() => begin({ action: "remove", id })}><Icon name="trash" /></button>
                    </div>
                  ) : (
                    <button key={id} type="button" aria-pressed={selected.includes(id)} onClick={() => void choose(id)}>
                      {content(id)}{selected.includes(id) && <Icon name="check" />}
                    </button>
                  ))}
                  {!visible.length && <p>{query ? "No matches" : items.length ? "All selected" : "No options yet"}</p>}
                </div>
                <button type="button" className="picker-new" onClick={() => begin({ action: "add" })}>
                  <Icon name="plus" />New {noun}
                </button>
              </>
            )}
          </div>
        </dialog>
      )}
    </div>
  );
}
