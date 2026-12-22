import { fdCreateDiv, fdCreateEl, fdCreateSpan } from "./dom.js";
import type { MemoryPanelEntry } from "./memory-panel.js";

type Policy = MemoryPanelEntry["policy"];

export const policyLabels = {
  core: "核心必读",
  scenario: "场景偏好",
  specialist: "专项记忆",
  required: "必读",
  optional: "按需",
};

let pickerId = 0;

export function memoryPolicyPicker(toolbar: HTMLElement, custom: boolean, onChange: (value: Policy) => void) {
  const doc = toolbar.ownerDocument;
  const win = doc.defaultView;
  const keys = Object.keys(policyLabels) as Array<keyof typeof policyLabels>;
  const label = (key: Policy) => key ? policyLabels[key] : "全部策略";
  const choices = (available: Set<Policy>) => [undefined, ...keys.filter(key => available.has(key))];
  if (!custom || !win?.AbortController || !win.addEventListener || !doc.addEventListener ||
      !toolbar.getBoundingClientRect || !toolbar.classList.toggle) {
    const select = fdCreateEl(toolbar, "select", { attr: { "aria-label": "加载策略" } });
    select.addEventListener("change", () => onChange(keys.find(key => key === select.value)));
    return {
      update(available: Set<Policy>, selected: Policy, hidden: boolean) {
        select.replaceChildren();
        for (const key of choices(available)) {
          fdCreateEl(select, "option", { text: label(key), attr: { value: key ?? "" } });
        }
        select.value = selected ?? "";
        select.hidden = hidden;
      },
      dispose() {},
    };
  }

  const id = "memory-policy-options-" + ++pickerId;
  const slot = fdCreateDiv(toolbar, "policy-picker");
  const trigger = fdCreateEl(slot, "button", { cls: "policy-trigger", attr: {
    type: "button", role: "combobox", "aria-label": "加载策略", "aria-haspopup": "listbox",
    "aria-expanded": false, "aria-controls": id,
  } });
  const caption = fdCreateSpan(trigger, "policy-caption");
  const menu = fdCreateDiv(slot, { cls: "policy-menu", attr: { id, role: "listbox", "aria-label": "加载策略" } });
  menu.hidden = true;
  let options: Policy[] = [];
  let selected: Policy;
  let cursor = 0;
  let listeners: AbortController | undefined;
  let disposed = false;

  function close(): void {
    listeners?.abort();
    listeners = undefined;
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
  }

  function place(): void {
    const anchor = trigger.getBoundingClientRect();
    const edge = 8;
    const gap = 5;
    const { clientWidth, clientHeight } = doc.documentElement;
    const below = clientHeight - anchor.bottom - gap - edge;
    const above = anchor.top - gap - edge;
    const up = below < menu.scrollHeight + 2 && above > below;
    menu.style.maxHeight = Math.max(0, Math.min(252, up ? above : below)) + "px";
    menu.style.left = Math.max(edge, Math.min(clientWidth - edge, anchor.right) - menu.offsetWidth) + "px";
    menu.style.top = (up ? anchor.top - menu.offsetHeight - gap : anchor.bottom + gap) + "px";
  }

  function highlight(index: number): void {
    cursor = Math.max(0, Math.min(options.length - 1, index));
    const rows = Array.from(menu.children);
    rows.forEach((row, i) => row.classList.toggle("pointed", i === cursor));
    const row = rows[cursor] as HTMLElement;
    trigger.setAttribute("aria-activedescendant", row.id);
    if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
    if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
    }
  }

  function setValue(value: Policy): void {
    selected = value;
    caption.textContent = label(value);
    trigger.classList.toggle("filtered", !!value);
  }

  function choose(index: number): void {
    const value = options[index];
    close();
    trigger.focus({ preventScroll: true });
    if (value === selected) return;
    setValue(value);
    onChange(value);
  }

  function open(): void {
    if (disposed || slot.hidden || !win) return;
    menu.replaceChildren();
    options.forEach((value, index) => {
      const row = fdCreateDiv(menu, { cls: "policy-option", attr: {
        role: "option", id: id + "-" + index, "aria-selected": value === selected,
      } });
      fdCreateSpan(row, { text: label(value) });
      fdCreateSpan(row, { cls: "policy-mark", attr: { "aria-hidden": true } });
      row.addEventListener("pointerenter", () => highlight(index));
      row.addEventListener("mousedown", event => event.preventDefault());
      row.addEventListener("click", () => choose(index));
    });
    trigger.focus({ preventScroll: true });
    trigger.setAttribute("aria-expanded", "true");
    menu.hidden = false;
    place();
    highlight(options.indexOf(selected));
    listeners = new win.AbortController();
    const { signal } = listeners;
    const outside = (event: Event) => { if (!slot.contains(event.target as Node)) close(); };
    doc.addEventListener("pointerdown", outside, { capture: true, signal });
    doc.addEventListener("focusin", outside, { signal });
    doc.addEventListener("scroll", event => {
      if (!menu.contains(event.target as Node)) close();
    }, { capture: true, signal });
    win.addEventListener("blur", close, { signal });
    win.addEventListener("resize", place, { signal });
  }

  trigger.addEventListener("click", () => menu.hidden ? open() : close());
  trigger.addEventListener("keydown", event => {
    const key = event.key;
    if (key === "Tab") { close(); return; }
    if (key === "Escape" && menu.hidden) return;
    if (!["ArrowDown", "ArrowUp", "Enter", " ", "Home", "End", "Escape"].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === "Escape") close();
    else if (menu.hidden) open();
    else if (key === "Enter" || key === " ") choose(cursor);
    else if (key === "Home") highlight(0);
    else if (key === "End") highlight(options.length - 1);
    else highlight(cursor + (key === "ArrowDown" ? 1 : -1));
  });

  return {
    update(available: Set<Policy>, value: Policy, hidden: boolean) {
      close();
      options = choices(available);
      setValue(value);
      slot.hidden = hidden;
    },
    dispose() {
      disposed = true;
      close();
    },
  };
}
