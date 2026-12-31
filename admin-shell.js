/* Responsive admin navigation. The existing Supabase admin gate remains in admin.html. */
(function (root) {
  let initialized = false, opened = false, mobile, opener;
  const byId = id => document.getElementById(id);
  function setOpen(value, focus = true) {
    opened = Boolean(value && mobile?.matches);
    const nav = byId("adminNav"), main = byId("adminMain"), button = byId("adminMenuButton");
    nav.classList.toggle("drawer-open", opened);
    byId("adminBackdrop").hidden = !opened;
    button.setAttribute("aria-expanded", String(opened));
    byId("adminMoreButton")?.setAttribute("aria-expanded", String(opened));
    document.body.classList.toggle("admin-drawer-open", opened);
    nav.inert = mobile.matches && !opened;
    main.inert = opened;
    if (opened && focus) byId("adminNavClose").focus();
    if (!opened && focus && mobile.matches) (opener || button).focus();
  }
  function filter() {
    const key = byId("adminNavSearch").value.trim().toLowerCase();
    let count = 0;
    document.querySelectorAll(".admin-nav-group").forEach(group => {
      let matches = 0;
      group.querySelectorAll("button[data-tab]").forEach(button => {
        button.hidden = button.dataset?.denied==="true" || !button.textContent.toLowerCase().includes(key);
        if (!button.hidden) matches++;
      });
      group.hidden = matches === 0;
      count += matches;
    });
    byId("adminNavEmpty").hidden = count !== 0;
  }
  function init() {
    if (initialized) return;
    initialized = true;
    mobile = window.matchMedia("(max-width: 900px)");
    byId("adminMenuButton").addEventListener("click", () => { opener = byId("adminMenuButton"); setOpen(!opened); });
    byId("adminMoreButton")?.addEventListener("click", () => { opener = byId("adminMoreButton"); setOpen(!opened); });
    byId("adminNavClose").addEventListener("click", () => setOpen(false));
    byId("adminBackdrop").addEventListener("click", () => setOpen(false));
    byId("adminNavSearch").addEventListener("input", filter);
    mobile.addEventListener("change", () => setOpen(false, false));
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && opened) { event.preventDefault(); setOpen(false); }
      if (event.key !== "Tab" || !opened) return;
      const controls = [...byId("adminNav").querySelectorAll("a[href],button:not([hidden]),input")].filter(e => !e.closest("[hidden]") && !e.disabled);
      if (!controls.length) return;
      const first = controls[0], last = controls.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    setOpen(false, false);
  }
  function navigate() {
    if (!initialized) return;
    const wasOpen = opened;
    setOpen(false, false);
    byId("adminNavSearch").value = "";
    filter();
    if (wasOpen) requestAnimationFrame(() => { byId("pageTitle").focus({preventScroll:true}); window.scrollTo(0,0); });
  }
  root.NexusAdminShell = {init, navigate};
})(window);
