// Demo code blocks: a visible "Show code" toggle on each example, and a copy button on every snippet.

const CODE_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const CHEVRON =
  '<svg class="chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // insecure context / denied permission: fall back to a hidden textarea
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

/** Wraps `pre` in a box with a copy button at its top right. */
function addCopyButton(pre: HTMLPreElement): void {
  if (pre.parentElement?.classList.contains("codebox")) return;
  const box = document.createElement("div");
  box.className = "codebox";
  pre.before(box);
  box.append(pre);
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "copy-btn";
  btn.textContent = "Copy";
  btn.setAttribute("aria-label", "Copy code");
  let timer = 0;
  btn.addEventListener("click", async () => {
    const ok = await copyText(pre.textContent ?? "");
    btn.textContent = ok ? "Copied" : "Press ⌘/ctrl+C";
    btn.classList.toggle("done", ok);
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      btn.textContent = "Copy";
      btn.classList.remove("done");
    }, 1600);
  });
  box.append(btn);
}

/** Turns each example's `<details class="code">` summary into a "Show code" button, and adds copy buttons. */
export function setupCodeBlocks(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>("details.code > summary").forEach((s) => {
    s.innerHTML = `${CODE_ICON}<span class="when-closed">Show code</span><span class="when-open">Hide code</span>${CHEVRON}`;
  });
  root.querySelectorAll<HTMLPreElement>("details.code pre, .steps pre, .hero-install pre").forEach(addCopyButton);
}
