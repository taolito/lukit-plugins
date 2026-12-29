const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escHtml(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

export function escapeAttr(value: unknown): string {
  return escHtml(value);
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element: #${id}`);
  }
  return el as T;
}

export function query<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document
): T | null {
  return root.querySelector(selector) as T | null;
}

export function isInputFocused(target: EventTarget | null = document.activeElement): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function renderSvgIcon(
  innerMarkup: string,
  size = 16,
  className = ""
): string {
  const cls = className ? ` class="${escHtml(className)}"` : "";
  return `<svg${cls} width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${innerMarkup}</svg>`;
}

export async function copyTextWithFeedback(
  text: string,
  writeFn: (value: string) => Promise<unknown>,
  button?: HTMLElement | null,
  options?: { copiedClass?: string; durationMs?: number }
): Promise<boolean> {
  let ok = false;
  try {
    await writeFn(text);
    ok = true;
  } catch {
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = false;
    }
  }
  if (ok && button) {
    const cls = options?.copiedClass ?? "is-copied";
    const ms = options?.durationMs ?? 1200;
    button.classList.add(cls);
    window.setTimeout(() => button.classList.remove(cls), ms);
  }
  return ok;
}
