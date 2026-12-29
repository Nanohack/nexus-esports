/* Nexus Esports ads: sponsor banners + optional Google AdSense. */
(function () {
  "use strict";
  const safeHttps = value => {
    try { const url = new URL(String(value || "").trim()); return url.protocol === "https:" ? url.href : ""; }
    catch { return ""; }
  };
  function makeSponsor(ad) {
    const href = safeHttps(ad.href);
    if (!href || !ad.title) return null;
    const link = document.createElement("a");
    link.className = "nexus-sponsor-ad";
    link.href = href;
    link.target = "_blank";
    link.rel = "sponsored noopener noreferrer";
    link.setAttribute("aria-label", "Sponsored: " + String(ad.title).slice(0, 100));
    const image = safeHttps(ad.image);
    if (image) {
      const img = document.createElement("img");
      img.src = image; img.alt = String(ad.title).slice(0, 100); img.loading = "lazy";
      link.appendChild(img);
    }
    const copy = document.createElement("span");
    const tag = document.createElement("small"); tag.textContent = "SPONSORED";
    const title = document.createElement("strong"); title.textContent = String(ad.title).slice(0, 100);
    copy.append(tag, title);
    if (ad.label) { const description = document.createElement("span"); description.textContent = String(ad.label).slice(0, 180); copy.appendChild(description); }
    link.appendChild(copy);
    return link;
  }
  function mountAdSense(container, client, slot) {
    if (!/^ca-pub-\d{8,20}$/.test(client || "") || !/^\d{5,20}$/.test(slot || "")) return;
    const existing = document.querySelector('script[src*="pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"]');
    if (existing && !existing.src.includes("client=" + encodeURIComponent(client))) return;
    if (!existing) {
      const script = document.createElement("script");
      script.async = true;
      script.crossOrigin = "anonymous";
      script.dataset.nexusAdsense = "true";
      script.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(client);
      document.head.appendChild(script);
    }
    const wrap = document.createElement("div"); wrap.className = "nexus-ad-wrap";
    const label = document.createElement("small"); label.textContent = "ADVERTISEMENT";
    const unit = document.createElement("ins"); unit.className = "adsbygoogle";
    unit.style.display = "block"; unit.style.minHeight = "90px";
    unit.setAttribute("data-ad-client", client); unit.setAttribute("data-ad-slot", slot);
    unit.setAttribute("data-ad-format", "auto"); unit.setAttribute("data-full-width-responsive", "true");
    wrap.append(label, unit); container.appendChild(wrap);
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (error) { console.warn("AdSense is not ready", error); }
  }
  function mount(settings) {
    const sponsors = (() => { try { const value = JSON.parse(settings.sponsor_ads || "[]"); return Array.isArray(value) ? value.filter(x => x && x.enabled !== false).slice(0, 5) : []; } catch { return []; } })();
    const placements = [];
    const login = document.querySelector("#loginPage .login-box");
    const dashboardHeader = document.querySelector("#dashboard header");
    if (login) placements.push(login);
    if (dashboardHeader) placements.push(dashboardHeader);
    placements.forEach((target, index) => {
      const host = document.createElement("section");
      host.className = "nexus-ads-area";
      host.setAttribute("aria-label", "Sponsored content");
      const items = sponsors.map(makeSponsor).filter(Boolean);
      items.forEach(item => host.appendChild(item));
      if (settings.adsense_enabled === "true") mountAdSense(host, settings.adsense_client, settings.adsense_slot);
      if (host.childElementCount) {
        if (index === 0) target.appendChild(host);
        else target.insertAdjacentElement("afterend", host);
      }
    });
  }
  async function init() {
    try {
      if (typeof db === "undefined") return;
      const { data, error } = await db.from("settings").select("key,value").in("key", ["sponsor_ads", "adsense_client", "adsense_slot", "adsense_enabled"]);
      if (error) throw error;
      const settings = Object.fromEntries((data || []).map(row => [row.key, row.value]));
      mount(settings);
    } catch (error) { console.warn("Nexus ads settings could not be loaded", error); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
