import { formatPrimitiveHtml } from "./editor";
import { isJsonObject, toChildPath, type IndentValue, type JsonValue, type ParseErrorInfo } from "./json-utils";

export interface TreeViewElements {
  treeBreadcrumb: HTMLElement;
  treeScroll: HTMLElement;
}

export interface TreeViewState {
  parsedOk: boolean;
  parsedValue: JsonValue;
  error: ParseErrorInfo | null;
  searchQuery: string;
  selectedPath: string;
  selectedValue: JsonValue;
  collapsedPaths: Set<string>;
  indent: IndentValue;
}

export interface TreeViewCallbacks {
  onCopyText: (text: string) => Promise<boolean>;
}

const CHEVRON_SVG =
  '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>';

function buildTreeNode(
  keyLabel: string | number | null,
  value: JsonValue,
  path: string,
  queryLower: string,
  els: TreeViewElements,
  state: TreeViewState,
  callbacks: TreeViewCallbacks
): HTMLDivElement {
  const isArr = Array.isArray(value);
  const isObj = isJsonObject(value);
  const isContainer = isArr || isObj;
  const container = document.createElement("div");

  const row = document.createElement("div");
  row.className = "tree-row";
  if (state.selectedPath === path) row.classList.add("selected");

  const valPreviewText = isContainer ? "" : String(value);
  const matched =
    Boolean(queryLower) &&
    !queryLower.startsWith("$") &&
    ((keyLabel !== null && String(keyLabel).toLowerCase().includes(queryLower)) ||
      (!isContainer && valPreviewText.toLowerCase().includes(queryLower)));
  if (matched) row.classList.add("is-match");

  const collapsed = state.collapsedPaths.has(path);

  const toggle = document.createElement("span");
  toggle.className = `tree-toggle${isContainer ? (collapsed ? " collapsed" : "") : " leaf"}`;
  toggle.innerHTML = CHEVRON_SVG;
  row.appendChild(toggle);

  if (keyLabel !== null) {
    const kSpan = document.createElement("span");
    kSpan.className = "tree-key";
    kSpan.textContent = typeof keyLabel === "number" ? `[${keyLabel}]` : keyLabel;
    row.appendChild(kSpan);

    const cSpan = document.createElement("span");
    cSpan.className = "tree-colon";
    cSpan.textContent = ":";
    row.appendChild(cSpan);
  }

  const vSpan = document.createElement("span");
  if (isArr) {
    vSpan.innerHTML = `<span class="tok-punct">[ ]</span><span class="tree-meta">${value.length} 项</span>`;
  } else if (isObj) {
    vSpan.innerHTML = `<span class="tok-punct">{ }</span><span class="tree-meta">${Object.keys(value).length} 键</span>`;
  } else {
    vSpan.innerHTML = formatPrimitiveHtml(value);
  }
  row.appendChild(vSpan);

  const copyBtn = document.createElement("button");
  copyBtn.className = "tree-row-copy";
  copyBtn.type = "button";
  copyBtn.textContent = "复制";
  copyBtn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const serialized =
      typeof value === "string" ? value : JSON.stringify(value, null, state.indent);
    void callbacks.onCopyText(serialized);
  });
  row.appendChild(copyBtn);

  row.addEventListener("click", () => {
    state.selectedPath = path;
    state.selectedValue = value;
    els.treeBreadcrumb.textContent = path;
    if (isContainer) {
      if (state.collapsedPaths.has(path)) state.collapsedPaths.delete(path);
      else state.collapsedPaths.add(path);
      renderTreeView(els, state, callbacks);
    } else {
      els.treeScroll
        .querySelectorAll(".tree-row.selected")
        .forEach((n) => n.classList.remove("selected"));
      row.classList.add("selected");
    }
  });

  container.appendChild(row);

  if (isContainer) {
    const childrenEl = document.createElement("div");
    childrenEl.className = `tree-children${collapsed ? " collapsed" : ""}`;
    if (isArr) {
      value.forEach((item, idx) => {
        childrenEl.appendChild(
          buildTreeNode(idx, item, `${path}[${idx}]`, queryLower, els, state, callbacks)
        );
      });
    } else {
      Object.keys(value).forEach((k) => {
        childrenEl.appendChild(
          buildTreeNode(k, value[k], toChildPath(path, k), queryLower, els, state, callbacks)
        );
      });
    }
    container.appendChild(childrenEl);
  }

  return container;
}

export function renderTreeView(
  els: TreeViewElements,
  state: TreeViewState,
  callbacks: TreeViewCallbacks
): void {
  els.treeScroll.innerHTML = "";
  if (!state.parsedOk) {
    const empty = document.createElement("div");
    empty.style.padding = "24px";
    empty.style.color = "var(--text-tertiary)";
    empty.style.fontFamily = "var(--font-sans)";
    empty.textContent = state.error
      ? `当前内容存在语法错误（第 ${state.error.line} 行），请切回「源码」视图修正后查看树形结构。`
      : "编辑器为空，请粘贴 JSON / JSON5 内容。";
    els.treeScroll.appendChild(empty);
    return;
  }
  els.treeBreadcrumb.textContent = state.selectedPath || "$";
  els.treeScroll.appendChild(
    buildTreeNode(
      null,
      state.parsedValue,
      "$",
      state.searchQuery.trim().toLowerCase(),
      els,
      state,
      callbacks
    )
  );
}

export function collectCollapsePaths(val: JsonValue, path: string, target: Set<string>): void {
  if (Array.isArray(val)) {
    if (path !== "$") target.add(path);
    val.forEach((item, idx) => collectCollapsePaths(item, `${path}[${idx}]`, target));
  } else if (isJsonObject(val)) {
    if (path !== "$") target.add(path);
    Object.keys(val).forEach((k) => {
      collectCollapsePaths(val[k], toChildPath(path, k), target);
    });
  }
}
