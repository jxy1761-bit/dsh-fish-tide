/* Dashboard-only utilities. No network access outside the host bridge. */
const search = document.getElementById("searchView");
const navigator = document.getElementById("navigatorBox");
const input = navigator.querySelector("input");
const menu = navigator.querySelector("[data-nav-list]");
const toast = document.createElement("div");
toast.id = "bayToast";
toast.setAttribute("role", "status");
let hideToast;
window.bayNotice = (text) => {
  clearTimeout(hideToast);
  (document.querySelector("dialog[open]") || document.body).append(toast);
  toast.textContent = text;
  hideToast = setTimeout(() => toast.remove(), 2500);
};

const select = (row) => {
  const current = menu.querySelector("[data-selected=true]");
  if (current) current.dataset.selected = "false";
  if (!row) return;
  row.dataset.selected = "true";
  row.scrollIntoView({ block: "nearest" });
};
function list() {
  const term = input.value.trim().toLowerCase();
  menu.replaceChildren();
  const choices = [...document.querySelectorAll("[data-card], [data-slot], [data-jump], #theme, #refresh")];
  for (const item of choices) {
    if (item.disabled || !item.getClientRects().length || item.closest("[hidden]")) continue;
    const prefix = item.closest(".twin")?.querySelector(".twinHead strong")?.textContent;
    const title = [prefix, item.dataset.jump || item.title || item.firstElementChild?.textContent]
      .filter(Boolean)
      .join(" · ");
    if (!title || !title.toLowerCase().includes(term)) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = title;
    button.setAttribute("data-nav-item", "");
    button.onpointerenter = () => select(button);
    button.onclick = () => {
      navigator.close();
      if (item.dataset.jump) {
        if (item instanceof HTMLDetailsElement) item.open = true;
        item.scrollIntoView({ block: "center" });
        (item.querySelector("input") || item.querySelector("summary") || item).focus({ preventScroll: true });
      } else item.click();
    };
    menu.append(button);
  }
  if (!menu.childElementCount) {
    const empty = document.createElement("div");
    empty.setAttribute("data-nav-empty", "");
    empty.textContent = "暂无匹配的功能";
    menu.append(empty);
  }
  select(menu.querySelector("button"));
}
search.onclick = () => {
  if (document.querySelector("dialog[open]")) return;
  navigator.showModal();
  input.value = "";
  list();
  input.focus();
};
navigator.querySelector(".queryBar button").onclick = () => navigator.close();
input.oninput = list;
input.onkeydown = (event) => {
  const row = menu.querySelector("[data-selected=true]");
  if (!row) return;
  if (event.key === "Enter") row.click();
  else if (event.key === "ArrowUp") select(row.previousElementSibling || menu.lastElementChild);
  else if (event.key === "ArrowDown") select(row.nextElementSibling || menu.firstElementChild);
  else return;
  event.preventDefault();
};
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (navigator.open) navigator.close();
    else search.click();
  }
});

const help = document.createElement("div");
help.id = "helpPopover";
help.setAttribute("role", "tooltip");
let tip;
function closeTip() {
  tip?.setAttribute("aria-expanded", "false");
  tip = null;
  help.remove();
}
document.addEventListener("click", (event) => {
  const next = event.target.closest("[data-tip]");
  const hide = !next || next === tip;
  closeTip();
  if (hide) return;
  tip = next;
  tip.setAttribute("aria-expanded", "true");
  help.textContent = tip.dataset.tip;
  (tip.closest("dialog") || document.body).append(help);
  const bounds = tip.getBoundingClientRect();
  const origin = help.offsetParent?.getBoundingClientRect() || { left: 0, top: 0 };
  help.style.left =
    Math.max(10, Math.min(bounds.left, innerWidth - help.offsetWidth - 10)) - origin.left + "px";
  help.style.top =
    Math.max(10, Math.min(bounds.bottom + 8, innerHeight - help.offsetHeight - 10)) - origin.top + "px";
});
document.addEventListener("scroll", closeTip, true);
window.addEventListener("resize", closeTip);
document.addEventListener("close", closeTip, true);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeTip();
});
document.querySelector("#setup button").onclick = () => document.getElementById("refresh").click();
