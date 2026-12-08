import { t } from "../shared/i18n.js";
import { getDisplayHost, getTabFaviconUrl } from "../shared/url.js";

export function createSitePicker({ onSelect }) {
  const summary = document.querySelector(".site-summary");
  const title = summary.querySelector(".site-title");
  const container = summary.querySelector(".site-switch");
  const search = document.querySelector("#siteSelect");
  const selectedIcon = document.querySelector("#siteSelectIcon");
  const picker = document.querySelector("#sitePicker");
  const list = document.querySelector("#siteOptions");
  const empty = document.querySelector("#sitePickerEmpty");

  let groups = [];
  let selectedKey = "";
  let selectedLabel = "";
  let selectedIconKey = "";
  let query = "";
  let activeOption = null;
  let canSelect = false;
  const isOpen = () => picker.matches(":popover-open");

  function render({ siteGroups, key, visible, disabled }) {
    groups = siteGroups;
    selectedKey = key;
    const selected = groups.flat().find(site => site.key === key);
    selectedLabel = selected ? getSiteLabel(selected.tab) : "";
    renderSelectedIcon(visible ? selected?.tab : null);
    canSelect = !disabled && visible && groups.some(group => group.length);
    search.disabled = !visible || (!canSelect && !isOpen());
    title.hidden = visible;
    summary.setAttribute("aria-label", visible ? t("Browse site data") : t("Current page"));
    container.hidden = !visible;
    if (!visible) closePicker();
    else if (isOpen()) renderOptions(activeOption?.dataset.value);
    else search.value = selectedLabel;
  }

  function renderSelectedIcon(tab) {
    const key = tab ? `${getDisplayHost(tab.url)}\n${getTabFaviconUrl(tab)}` : "";
    if (key === selectedIconKey) return;
    selectedIconKey = key;
    selectedIcon.replaceChildren(...(tab ? [createSiteIcon(tab)] : []));
    selectedIcon.hidden = !tab;
  }

  function renderOptions(activeKey) {
    const headings = [t("Current page"), t("Open tabs"), t("Other domains with cookies")];
    let optionIndex = 0;
    const fragment = document.createDocumentFragment();
    groups.forEach((sites, index) => {
      const group = document.createElement("div");
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", headings[index]);
      const heading = document.createElement("div");
      heading.className = "site-picker-heading";
      heading.setAttribute("aria-hidden", "true");
      heading.textContent = headings[index];
      group.append(heading);

      for (const { tab, key } of sites) {
        const text = getSiteLabel(tab);
        if (!text.toLowerCase().includes(query)) continue;
        const option = document.createElement("div");
        option.id = `siteOption-${optionIndex++}`;
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", String(key === selectedKey));
        if (!canSelect) option.setAttribute("aria-disabled", "true");
        option.dataset.value = key;
        option.title = text;
        const name = document.createElement("span");
        name.className = "site-picker-option-label";
        name.textContent = text;
        if (!tab.cookieDomain) option.append(createSiteIcon(tab));
        option.append(name);
        group.append(option);
      }
      if (group.childElementCount > 1) fragment.append(group);
    });

    list.replaceChildren(fragment);
    empty.hidden = optionIndex > 0;
    const options = Array.from(list.querySelectorAll('[role="option"]'));
    const option = options.find(item => item.dataset.value === activeKey) || options[0];
    setActiveOption(option);
  }

  function setActiveOption(option) {
    activeOption?.classList.remove("is-active");
    activeOption = option || null;
    if (activeOption) {
      activeOption.classList.add("is-active");
      search.setAttribute("aria-activedescendant", activeOption.id);
      if (isOpen()) activeOption.scrollIntoView({ block: "nearest" });
    } else {
      search.removeAttribute("aria-activedescendant");
    }
  }

  function position() {
    const rect = search.getBoundingClientRect();
    const gutter = 8;
    const width = Math.min(Math.max(rect.width, 300), window.innerWidth - 2 * gutter);
    const spaceBelow = window.innerHeight - rect.bottom - 2 * gutter;
    const openAbove = spaceBelow < 160 && rect.top > spaceBelow;
    picker.style.width = `${width}px`;
    picker.style.left = `${Math.min(rect.left, window.innerWidth - width - gutter)}px`;
    picker.style.top = openAbove ? "auto" : `${rect.bottom + gutter}px`;
    picker.style.bottom = openAbove ? `${window.innerHeight - rect.top + gutter}px` : "auto";
    picker.style.maxHeight = `${openAbove ? rect.top - 2 * gutter : spaceBelow}px`;
  }

  function openPicker() {
    position();
    picker.showPopover();
    search.setAttribute("aria-expanded", "true");
    renderOptions(query ? "" : selectedKey);
  }

  function closePicker() {
    if (isOpen()) picker.hidePopover();
    search.setAttribute("aria-expanded", "false");
    search.disabled = !canSelect;
    setActiveOption(null);
    list.replaceChildren();
    query = "";
    search.value = selectedLabel;
  }

  function choose(option) {
    if (!option || !canSelect) return;
    const site = groups.flat().find(item => item.key === option.dataset.value);
    if (!site) return;
    closePicker();
    if (site.key !== selectedKey) onSelect(site);
  }

  search.addEventListener("focus", () => search.select());
  search.addEventListener("click", () => {
    if (!isOpen()) {
      openPicker();
      requestAnimationFrame(() => {
        if (isOpen() && document.activeElement === search && !query) search.select();
      });
    }
  });
  search.addEventListener("input", () => {
    query = search.value.trim().toLowerCase();
    if (isOpen()) renderOptions();
    else openPicker();
  });
  search.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "Escape" && isOpen()) {
      event.preventDefault();
      event.stopPropagation();
      closePicker();
      search.select();
    } else if (event.key === "Enter" && isOpen()) {
      event.preventDefault();
      choose(activeOption);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen()) {
        search.select();
        openPicker();
        return;
      }
      const options = Array.from(list.querySelectorAll('[role="option"]'));
      const index = options.indexOf(activeOption) + (event.key === "ArrowDown" ? 1 : -1);
      setActiveOption(options[Math.max(0, Math.min(index, options.length - 1))]);
    }
  });
  list.addEventListener("mousedown", event => {
    if (event.target.closest('[role="option"]')) event.preventDefault();
  });
  list.addEventListener("click", event => choose(event.target.closest('[role="option"]')));
  const dismissOutside = (event) => {
    if (isOpen() && !container.contains(event.target)) closePicker();
  };
  document.addEventListener("pointerdown", dismissOutside);
  document.addEventListener("focusin", dismissOutside);
  window.addEventListener("resize", () => {
    if (isOpen()) position();
  });

  return { render };
}

function getSiteLabel(tab) {
  const host = getDisplayHost(tab.url);
  return tab.title ? `${host} - ${tab.title}` : host;
}

function createSiteIcon(tab) {
  const icon = document.createElement("span");
  icon.className = "site-picker-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.dataset.initial = getDisplayHost(tab.url).charAt(0).toUpperCase();

  const url = getTabFaviconUrl(tab);
  if (url) {
    const image = document.createElement("img");
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("load", () => icon.classList.add("has-image"), { once: true });
    image.src = url;
    icon.append(image);
  }
  return icon;
}
