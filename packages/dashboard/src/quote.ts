type Mode = "visual" | "source";
export interface Quote {
  mode: Mode;
  text: string;
  before: string;
  after: string;
}

const selectors = {
  source: ".page-source",
  visual: ".ProseMirror",
};

export function selection(root: HTMLElement, target: Element | null): Quote | undefined {
  const mode = (Object.keys(selectors) as Mode[]).find(key => target?.closest(selectors[key]));
  if (!mode) return;
  const element = root.querySelector(selectors[mode]);
  if (!element) return;
  let content, start, end;
  if (element instanceof HTMLTextAreaElement) {
    content = element.value;
    start = element.selectionStart ?? 0;
    end = element.selectionEnd ?? 0;
  } else {
    const selected = window.getSelection();
    if (!selected?.rangeCount || selected.isCollapsed) return;
    const range = selected.getRangeAt(0);
    if (!element.contains(range.commonAncestorContainer)) return;
    const preceding = document.createRange();
    preceding.selectNodeContents(element);
    preceding.setEnd(range.startContainer, range.startOffset);
    content = element.textContent ?? "";
    start = preceding.toString().length;
    end = start + range.toString().length;
  }
  const text = content.slice(start, end);
  if (!text.trim()) return;
  return { mode, text, before: content.slice(Math.max(0, start - 40), start), after: content.slice(end, end + 40) };
}

// Never jump to an arbitrary occurrence of repeated text.
export function locate(content: string, quote: Quote) {
  const { text, before, after } = quote;
  if (!text) return -1;
  const left = before.slice(-12);
  const right = after.slice(0, 12);
  let match = -1;
  for (let start = content.indexOf(text); start >= 0; start = content.indexOf(text, start + 1)) {
    const end = start + text.length;
    const matchesLeft = content.endsWith(left, start);
    const matchesRight = content.startsWith(right, end);
    // On short pages require all available context, including the page edges.
    const fits = left.length < 12 && right.length < 12
      ? matchesLeft && matchesRight && (left || start === 0) && (right || end === content.length)
      : (left.length === 12 && matchesLeft) || (right.length === 12 && matchesRight);
    if (!fits) continue;
    if (match !== -1) return -1;
    match = start;
  }
  return match;
}

export function highlight(root: HTMLElement, quote: Quote) {
  const element = root.querySelector<HTMLElement>(selectors[quote.mode]);
  if (!element) return false;
  const start = locate(element instanceof HTMLTextAreaElement ? element.value : element.textContent ?? "", quote);
  if (start < 0) return false;
  const end = start + quote.text.length;
  element.focus({ preventScroll: true });
  if (element instanceof HTMLTextAreaElement) {
    element.setSelectionRange(start, end);
    // Measure wrapped lines without changing the value or sending input events.
    const mirror = element.cloneNode() as HTMLTextAreaElement;
    mirror.style.cssText = `position:absolute;visibility:hidden;height:0;min-height:0;width:${element.offsetWidth}px`;
    mirror.value = element.value.slice(0, start);
    element.after(mirror);
    element.scrollTop = mirror.scrollHeight - element.clientHeight / 2;
    mirror.remove();
    element.scrollIntoView({ block: "center" });
    return true;
  }
  const range = document.createRange();
  const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let offset = 0;
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const next = offset + (node.textContent?.length ?? 0);
    if (start >= offset && start < next) range.setStart(node, start - offset);
    if (end <= next) {
      range.setEnd(node, end - offset);
      const selected = window.getSelection();
      selected?.removeAllRanges();
      selected?.addRange(range);
      const rect = range.getBoundingClientRect();
      window.scrollBy(0, rect.top - window.innerHeight / 2);
      return true;
    }
    offset = next;
  }
  return false;
}
