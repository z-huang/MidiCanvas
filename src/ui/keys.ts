/** Named keys that `KeyboardEvent.code` spells like `key` (so they can stand in for an IME's "Process"). */
const NAMED_CODES = new Set(["Enter", "Escape", "Home", "End", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab", "Backspace", "Delete"]);
const PUNCT_CODES: Record<string, string> = {
  Space: " ",
  Minus: "-",
  Equal: "=",
  NumpadAdd: "+",
  NumpadSubtract: "-",
  NumpadEnter: "Enter",
};

/**
 * The key a shortcut should match: `ev.key` when it is a plain ASCII character or a named key (so AZERTY, Dvorak, …
 * keep their letters), otherwise the physical key from `ev.code`. With an input method on (Chinese, Japanese, Korean,
 * …) `key` is "Process" or the IME's own character, and with a non-Latin layout (Cyrillic, Greek, …) a letter of that
 * script; shortcuts then still work by position: KeyF → "f", Digit1 → "1", Space → " ", Equal → "=". Letters come back
 * lowercase in that case.
 */
export function shortcutKey(ev: KeyboardEvent): string {
  const k = ev.key ?? "";
  if (k.length === 1 && k.charCodeAt(0) < 128) return k;
  if (k.length > 1 && k !== "Process" && k !== "Unidentified" && k !== "Dead") return k;
  const c = ev.code ?? "";
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase();
  if (/^(Digit|Numpad)\d$/.test(c)) return c.slice(-1);
  if (c in PUNCT_CODES) return PUNCT_CODES[c];
  if (NAMED_CODES.has(c)) return c;
  return k;
}
