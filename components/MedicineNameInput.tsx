"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";

import type { MedicineSuggestion } from "@/lib/types";

/**
 * Brand-name field with fuzzy type-ahead suggestions.
 *
 * Two bugs this component exists to fix:
 *
 *  1. **The input lost focus after one character.** The old field was
 *     rendered inside a list that re-rendered on every keystroke, and the
 *     DOM node was replaced, so the caret jumped back to the start and the
 *     doctor had to re-select the box to type the next letter. Here the
 *     input is a stable node (fixed `key`, never unmounted) and the
 *     suggestions are rendered in a sibling, so typing never disturbs it.
 *
 *  2. **No medicine names while typing.** Suggestions are fetched from
 *     `/api/suggest-medicines`, which matches the offline formulary with
 *     prefix + substring + fuzzy + phonetic scoring.
 *
 * Keyboard: Up/Down move the highlight, Enter picks it, Escape closes the
 * list. The list is a proper ARIA listbox so a screen reader announces it.
 */

/** Props for {@link MedicineNameInput}. */
export interface MedicineNameInputProps {
  /** The current brand name. */
  value: string;
  /** Called on every keystroke. */
  onChange: (value: string) => void;
  /** Called when a suggestion is picked (or the field is committed). */
  onPick?: (suggestion: MedicineSuggestion) => void;
  /** Accessible label for the field. */
  label?: string;
  /** Placeholder text. */
  placeholder?: string;
  /** Debounce for the suggestion fetch, in milliseconds. */
  debounceMs?: number;
  /** Disable the field. */
  disabled?: boolean;
}

/** The component. */
export function MedicineNameInput({
  value,
  onChange,
  onPick,
  label = "Brand name",
  placeholder = "Start typing a brand…",
  debounceMs = 120,
  disabled = false,
}: MedicineNameInputProps) {
  const [suggestions, setSuggestions] = useState<MedicineSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const requestRef = useRef<number>(0);
  const listId = useId();

  /**
   * Fetches suggestions for the current query.
   *
   * The request counter discards out-of-order responses, so a slow request
   * for "dol" cannot overwrite the results for "dolo".
   */
  const fetchSuggestions = useCallback(async (query: string) => {
    const trimmed = query.trim();
    if (trimmed.length < 1) {
      setSuggestions([]);
      setOpen(false);
      return;
    }

    const ticket = ++requestRef.current;
    setLoading(true);

    try {
      const res = await fetch(
        `/api/suggest-medicines?q=${encodeURIComponent(trimmed)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;

      const data = (await res.json()) as { suggestions?: MedicineSuggestion[] };
      // A newer request has superseded this one — drop the stale answer.
      if (ticket !== requestRef.current) return;

      const list = data.suggestions ?? [];
      setSuggestions(list);
      setActive(0);
      setOpen(list.length > 0);
    } catch {
      if (ticket === requestRef.current) {
        setSuggestions([]);
        setOpen(false);
      }
    } finally {
      if (ticket === requestRef.current) setLoading(false);
    }
  }, []);

  // Debounced fetch on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => void fetchSuggestions(value), debounceMs);
    return () => clearTimeout(timer);
  }, [value, debounceMs, fetchSuggestions]);

  // Close the list when the doctor clicks away from the whole widget.
  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (inputRef.current?.contains(target)) return;
      if (listRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  /** Applies a suggestion to the field. */
  const pick = useCallback(
    (suggestion: MedicineSuggestion) => {
      onChange(suggestion.brand_name);
      onPick?.(suggestion);
      setOpen(false);
      setSuggestions([]);
      // Keep the caret in the field so the doctor can keep typing.
      inputRef.current?.focus();
    },
    [onChange, onPick],
  );

  /** Keyboard navigation for the suggestion list. */
  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLInputElement>) => {
      if (!open || suggestions.length === 0) {
        if (event.key === "ArrowDown" && suggestions.length > 0) {
          setOpen(true);
        }
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((i) => (i + 1) % suggestions.length);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((i) => (i - 1 + suggestions.length) % suggestions.length);
      } else if (event.key === "Enter") {
        // Only intercept Enter when a suggestion is highlighted, so the
        // doctor can still submit the form with the typed text as-is.
        event.preventDefault();
        const chosen = suggestions[active];
        if (chosen) pick(chosen);
      } else if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    },
    [open, suggestions, active, pick],
  );

  // Scroll the highlighted row into view.
  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.children[active] as HTMLElement | undefined;
    row?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  return (
    <div className="relative">
      <label className="block text-xs text-slate-600">
        {label}
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open ? `${listId}-${active}` : undefined}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          className="touch-target mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm outline-none focus:border-clinical-600 focus:ring-2 focus:ring-clinical-100 disabled:bg-slate-100"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
        />
      </label>

      {/* Suggestions */}
      {open && suggestions.length > 0 && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Medicine suggestions"
          className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg scroll-thin"
        >
          {suggestions.map((s, i) => (
            <li
              key={`${s.brand_name}-${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                // mousedown (not click) so the input never loses focus first.
                e.preventDefault();
                pick(s);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 text-sm ${
                i === active ? "bg-clinical-50" : "hover:bg-slate-50"
              }`}
            >
              <span className="font-semibold text-slate-900">{s.brand_name}</span>
              <span className="ml-1 text-xs text-slate-500">
                {s.generic_name} {s.strength}
              </span>
              {s.schedule_class === "Schedule X" && (
                <span className="ml-1 rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  X
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {loading && !open && (
        <p className="mt-1 text-[11px] text-slate-400">Searching…</p>
      )}
    </div>
  );
}
