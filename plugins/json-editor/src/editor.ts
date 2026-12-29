import { escHtml } from "@lukit-plugins/shared";
import type { JsonValue, ParseErrorInfo } from "./json-utils";

export interface FoldRange {
  startLine: number;
  endLine: number;
  openChar: "{" | "[";
  closeChar: "}" | "]";
  openCol: number;
  closeCol: number;
  hiddenLines: number;
}

interface FoldStackEntry {
  openChar: "{" | "[";
  closeChar: "}" | "]";
  startLine: number;
  openCol: number;
}

export interface CodeViewElements {
  lineGutter: HTMLElement;
  editorStage: HTMLElement;
  editorHighlight: HTMLPreElement;
  editorTextarea: HTMLTextAreaElement;
  btnFoldToggleAll: HTMLButtonElement;
  diagnosticBar: HTMLElement;
  diagnosticText: HTMLElement;
}

export interface CodeViewState {
  rawText: string;
  searchQuery: string;
  error: ParseErrorInfo | null;
  foldRanges: Map<number, FoldRange>;
  foldedLines: Set<number>;
}

/** String & comment aware brace/bracket folding scanner. */
export function computeFoldRanges(text: string): Map<number, FoldRange> {
  const ranges = new Map<number, FoldRange>();
  const stack: FoldStackEntry[] = [];
  let line = 1;
  let col = 0;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (ch === "\n") {
      line++;
      col = 0;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      i += 2;
      col += 2;
      while (i < len && text[i] !== "\n") {
        i++;
        col++;
      }
      i--;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      col += 2;
      while (i < len && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] === "\n") {
          line++;
          col = 0;
        } else {
          col++;
        }
        i++;
      }
      if (i < len) {
        i += 1;
        col += 2;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      col++;
      while (i < len) {
        if (text[i] === "\\") {
          i += 2;
          col += 2;
          continue;
        }
        if (text[i] === q) {
          col++;
          break;
        }
        if (text[i] === "\n") {
          line++;
          col = 0;
        } else {
          col++;
        }
        i++;
      }
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push({
        openChar: ch,
        closeChar: ch === "{" ? "}" : "]",
        startLine: line,
        openCol: col,
      });
    } else if (ch === "}" || ch === "]") {
      const top = stack[stack.length - 1];
      if (top && top.closeChar === ch) {
        stack.pop();
        if (line > top.startLine && !ranges.has(top.startLine)) {
          ranges.set(top.startLine, {
            startLine: top.startLine,
            endLine: line,
            openChar: top.openChar,
            closeChar: ch,
            openCol: top.openCol,
            closeCol: col,
            hiddenLines: line - top.startLine,
          });
        }
      }
    }
    col++;
  }
  return ranges;
}

function applySearchHighlight(rawText: string, query: string): string {
  if (!query || query.startsWith("$")) return escHtml(rawText);
  const safeQ = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!safeQ) return escHtml(rawText);
  const re = new RegExp(safeQ, "gi");
  let out = "";
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(rawText)) !== null) {
    if (match[0].length === 0) break;
    out += escHtml(rawText.slice(last, match.index));
    out += `<span class="tok-match">${escHtml(match[0])}</span>`;
    last = re.lastIndex;
  }
  out += escHtml(rawText.slice(last));
  return out;
}

export function highlightJSON5(text: string, searchQuery: string): string {
  let out = "";
  let i = 0;
  const len = text.length;

  function nextNonSpaceChar(pos: number): string {
    while (pos < len) {
      const c = text[pos];
      if (c === " " || c === "\t" || c === "\r" || c === "\n") {
        pos++;
        continue;
      }
      if (c === "/" && text[pos + 1] === "/") {
        pos += 2;
        while (pos < len && text[pos] !== "\n") pos++;
        continue;
      }
      if (c === "/" && text[pos + 1] === "*") {
        pos += 2;
        while (pos < len && !(text[pos] === "*" && text[pos + 1] === "/")) pos++;
        pos += 2;
        continue;
      }
      return c;
    }
    return "";
  }

  while (i < len) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") {
      let end = i + 2;
      while (end < len && text[end] !== "\n") end++;
      out += `<span class="tok-comment">${applySearchHighlight(text.slice(i, end), searchQuery)}</span>`;
      i = end;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      let end = i + 2;
      while (end < len && !(text[end] === "*" && text[end + 1] === "/")) end++;
      if (end < len) end += 2;
      out += `<span class="tok-comment">${applySearchHighlight(text.slice(i, end), searchQuery)}</span>`;
      i = end;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      let end = i + 1;
      while (end < len) {
        if (text[end] === "\\") {
          end += 2;
          continue;
        }
        if (text[end] === q) {
          end++;
          break;
        }
        if (text[end] === "\n") break;
        end++;
      }
      const cls = nextNonSpaceChar(end) === ":" ? "tok-key" : "tok-str";
      out += `<span class="${cls}">${applySearchHighlight(text.slice(i, end), searchQuery)}</span>`;
      i = end;
      continue;
    }
    if (
      (ch >= "0" && ch <= "9") ||
      ((ch === "-" || ch === "+" || ch === ".") && /[0-9.]/.test(text[i + 1] || ""))
    ) {
      let end = i + 1;
      if (ch === "0" && (text[end] === "x" || text[end] === "X")) {
        end++;
        while (end < len && /[0-9a-fA-F]/.test(text[end])) end++;
      } else {
        while (end < len && /[0-9eE.+\-]/.test(text[end])) end++;
      }
      out += `<span class="tok-num">${applySearchHighlight(text.slice(i, end), searchQuery)}</span>`;
      i = end;
      continue;
    }
    if (/[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) > 127) {
      let end = i + 1;
      while (end < len && (/[A-Za-z0-9_$]/.test(text[end]) || text[end].charCodeAt(0) > 127)) {
        end++;
      }
      const word = text.slice(i, end);
      let cls = "tok-punct";
      if (nextNonSpaceChar(end) === ":") cls = "tok-key";
      else if (word === "true" || word === "false") cls = "tok-bool";
      else if (word === "null") cls = "tok-null";
      else if (word === "Infinity" || word === "NaN") cls = "tok-num";
      out += `<span class="${cls}">${applySearchHighlight(word, searchQuery)}</span>`;
      i = end;
      continue;
    }
    if ("{}[]:,".includes(ch)) {
      out += `<span class="tok-punct">${ch}</span>`;
      i++;
      continue;
    }
    out += escHtml(ch);
    i++;
  }
  if (text.endsWith("\n")) out += " ";
  return out;
}

export function formatPrimitiveHtml(val: JsonValue): string {
  if (typeof val === "string") return `<span class="tok-str">"${escHtml(val)}"</span>`;
  if (typeof val === "number") return `<span class="tok-num">${String(val)}</span>`;
  if (typeof val === "boolean") return `<span class="tok-bool">${String(val)}</span>`;
  if (val === null) return '<span class="tok-null">null</span>';
  return escHtml(String(val));
}

function getActiveFoldedLines(state: CodeViewState): Set<number> {
  const hidden = new Set<number>();
  const sortedStarts = Array.from(state.foldedLines).sort((a, b) => a - b);
  for (const startLine of sortedStarts) {
    if (hidden.has(startLine)) continue;
    const range = state.foldRanges.get(startLine);
    if (!range) continue;
    for (let ln = range.startLine + 1; ln <= range.endLine; ln++) {
      hidden.add(ln);
    }
  }
  return hidden;
}

export function renderCodeView(els: CodeViewElements, state: CodeViewState): void {
  const lines = state.rawText.split("\n");
  const totalLines = lines.length;
  const errLine = state.error ? state.error.line : -1;
  const hiddenLines = getActiveFoldedLines(state);
  const hasFolds = state.foldedLines.size > 0;

  els.editorStage.classList.toggle("has-folds", hasFolds);
  els.btnFoldToggleAll.textContent = hasFolds ? "全部展开" : "折叠节点";
  els.btnFoldToggleAll.classList.toggle("active", hasFolds);

  let gutterHtml = "";
  for (let ln = 1; ln <= totalLines; ln++) {
    if (hiddenLines.has(ln)) continue;
    const range = state.foldRanges.get(ln);
    const isFolded = state.foldedLines.has(ln);
    const errCls = ln === errLine ? " is-err" : "";

    let foldCtrl = '<span class="fold-gutter-spacer"></span>';
    if (range) {
      foldCtrl =
        `<button class="fold-gutter-btn${isFolded ? " is-folded" : ""}" type="button" data-fold-line="${ln}" title="${isFolded ? "展开代码块" : "收起代码块"}">` +
        '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>' +
        "</button>";
    }
    gutterHtml += `<div class="ln-row${errCls}"><span class="ln-num">${ln}</span>${foldCtrl}</div>`;
  }
  els.lineGutter.innerHTML = gutterHtml;

  if (!hasFolds) {
    els.editorHighlight.innerHTML = highlightJSON5(state.rawText, state.searchQuery);
    els.lineGutter.scrollTop = els.editorTextarea.scrollTop;
  } else {
    const renderedLines: string[] = [];
    for (let ln = 1; ln <= totalLines; ln++) {
      if (hiddenLines.has(ln)) continue;
      const lineText = lines[ln - 1];
      const range = state.foldRanges.get(ln);
      if (range && state.foldedLines.has(ln)) {
        const prefixRaw = lineText.slice(0, range.openCol + 1);
        const endLineText = lines[range.endLine - 1] || "";
        const suffixRaw = endLineText.slice(range.closeCol);
        const pillHtml = `<button class="fold-inline-pill" type="button" data-unfold-line="${ln}" title="点击展开 ${range.hiddenLines} 行">… ${range.hiddenLines} 行</button>`;
        renderedLines.push(
          highlightJSON5(prefixRaw, state.searchQuery) +
            pillHtml +
            highlightJSON5(suffixRaw, state.searchQuery)
        );
      } else {
        renderedLines.push(highlightJSON5(lineText, state.searchQuery));
      }
    }
    els.editorHighlight.innerHTML = renderedLines.join("\n");
    els.lineGutter.scrollTop = els.editorHighlight.scrollTop;
  }

  if (state.error) {
    els.diagnosticBar.classList.add("visible");
    els.diagnosticText.textContent =
      `第 ${state.error.line} 行，第 ${state.error.column} 列：${state.error.message}`;
  } else {
    els.diagnosticBar.classList.remove("visible");
  }
}
