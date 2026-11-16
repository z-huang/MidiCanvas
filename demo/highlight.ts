// Tiny TS/JS syntax highlighter for the demo's code blocks (no dependencies).

const TOKEN =
  /(\/\/[^\n]*)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)|\b(\d+(?:\.\d+)?)\b|\b(const|let|var|for|of|in|if|else|new|return|function|import|export|from|await|async|type)\b|\b(true|false|null|undefined)\b|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)(?=\s*\??:(?!:))|(=>)/g;

const CLASSES = ["c", "s", "n", "k", "b", "f", "p", "k"];

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Returns highlighted HTML for `code` (plain text). */
export function highlight(code: string): string {
  let out = "";
  let last = 0;
  for (const m of code.matchAll(TOKEN)) {
    out += esc(code.slice(last, m.index));
    const group = m.findIndex((g, i) => i > 0 && g !== undefined);
    out += `<span class="hl-${CLASSES[group - 1]}">${esc(m[0])}</span>`;
    last = m.index! + m[0].length;
  }
  return out + esc(code.slice(last));
}

/** Highlight every `<pre><code>` under `root` in place. */
export function highlightAll(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("pre code").forEach((el) => (el.innerHTML = highlight(el.textContent ?? "")));
}
