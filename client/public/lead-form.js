/*
 * INB-02: website lead forms. Add to any page:
 *
 *   <script src="https://YOUR-APP/lead-form.js" async></script>
 *
 *   1. A ready-made form (fields from Lead sources → website form):
 *        <div data-paicall-form="FORM_TOKEN"></div>
 *   2. Or keep your own form and capture it:
 *        <form data-paicall-capture="FORM_TOKEN"> … <input name="name"> <input name="phone"> … </form>
 *      (optional: data-paicall-success="Thanks!" data-paicall-redirect="https://…")
 *
 * Sends the fields plus the page URL, referrer and UTM tags. Spam protection: a hidden honeypot field and the
 * time taken to fill the form; a captcha (Cloudflare Turnstile) when the form has one. No other scripts, no cookies.
 */
(function () {
  "use strict";
  var script = document.currentScript || document.querySelector('script[src*="lead-form.js"]');
  var BASE = script ? new URL(script.src, location.href).origin : location.origin;
  var HONEYPOT = "_hp_website";
  var STARTED = "_started";

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) if (attrs[k] != null) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }

  function context() {
    var p = new URLSearchParams(location.search);
    var out = { page_url: location.href, referrer: document.referrer || undefined };
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"].forEach(function (k) { if (p.get(k)) out[k] = p.get(k); });
    return out;
  }

  function honeypot(form) {
    if (form.querySelector('[name="' + HONEYPOT + '"]')) return;
    var wrap = el("div", { "aria-hidden": "true", style: "position:absolute;left:-10000px;top:auto;width:1px;height:1px;overflow:hidden" });
    wrap.appendChild(el("input", { type: "text", name: HONEYPOT, tabindex: "-1", autocomplete: "off" }));
    form.appendChild(wrap);
    form.appendChild(el("input", { type: "hidden", name: STARTED, value: String(Date.now()) }));
  }

  function loadTurnstile(cb) {
    if (window.turnstile) return cb();
    var s = el("script", { src: "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit", async: "" });
    s.onload = cb;
    document.head.appendChild(s);
  }

  function send(token, form, status, done) {
    var data = {};
    new FormData(form).forEach(function (v, k) { if (typeof v === "string") data[k] = v; });
    var ctx = context();
    for (var k in ctx) if (ctx[k] !== undefined && data[k] === undefined) data[k] = ctx[k];
    status.textContent = "Sending…";
    status.style.color = "";
    fetch(BASE + "/api/public/lead-forms/" + encodeURIComponent(token), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error((res.body && res.body.error) || "Could not send. Please try again.");
        done(res.body.data || {});
      })
      .catch(function (e) {
        status.textContent = e.message || "Could not send. Please try again.";
        status.style.color = "#b91c1c";
        if (window.turnstile) try { window.turnstile.reset(); } catch (_) {}
      });
  }

  function render(host) {
    var token = host.getAttribute("data-paicall-form");
    fetch(BASE + "/api/public/lead-forms/" + encodeURIComponent(token))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.success || !j.data.form) throw new Error("Form not found");
        var cfg = j.data.form;
        var form = el("form", { novalidate: "" });
        form.style.cssText = "display:grid;gap:10px;font-family:inherit;max-width:480px";
        if (cfg.title) form.appendChild(el("h3", { style: "margin:0 0 4px" }, cfg.title));
        cfg.fields.forEach(function (f) {
          var id = "pc-" + token.slice(0, 6) + "-" + f.name;
          var label = el("label", { for: id, style: "display:grid;gap:4px;font-size:14px" }, f.label + (f.required ? " *" : ""));
          var input;
          if (f.type === "textarea") input = el("textarea", { id: id, name: f.name, rows: "3" });
          else if (f.type === "select") {
            input = el("select", { id: id, name: f.name });
            input.appendChild(el("option", { value: "" }, "—"));
            (f.options || []).forEach(function (o) { input.appendChild(el("option", { value: o }, o)); });
          } else input = el("input", { id: id, name: f.name, type: f.type, autocomplete: f.type === "email" ? "email" : f.type === "tel" ? "tel" : f.name === "name" ? "name" : "on" });
          if (f.required) input.setAttribute("required", "");
          input.style.cssText = "padding:8px 10px;border:1px solid #ccc;border-radius:6px;font:inherit";
          label.appendChild(input);
          form.appendChild(label);
        });
        var captchaBox = null;
        if (j.data.captchaSiteKey) {
          captchaBox = el("div");
          form.appendChild(captchaBox);
          loadTurnstile(function () { window.turnstile.render(captchaBox, { sitekey: j.data.captchaSiteKey }); });
        }
        var button = el("button", { type: "submit", style: "padding:10px 14px;border:0;border-radius:6px;background:#111;color:#fff;font:inherit;cursor:pointer" }, cfg.submitLabel || "Send");
        var status = el("p", { role: "status", "aria-live": "polite", style: "margin:0;font-size:14px" });
        form.appendChild(button);
        form.appendChild(status);
        honeypot(form);
        form.addEventListener("submit", function (ev) {
          ev.preventDefault();
          if (!form.checkValidity()) { form.reportValidity(); return; }
          button.disabled = true;
          send(token, form, status, function (data) {
            if (data.redirectUrl) { location.href = data.redirectUrl; return; }
            form.replaceChildren(el("p", { style: "margin:0;font-size:16px" }, data.message || cfg.successMessage || "Thanks!"));
          });
          setTimeout(function () { button.disabled = false; }, 1500);
        });
        host.replaceChildren(form);
      })
      .catch(function () { host.textContent = ""; });
  }

  function capture(form) {
    var token = form.getAttribute("data-paicall-capture");
    honeypot(form);
    var status = el("p", { role: "status", "aria-live": "polite", style: "margin:8px 0 0;font-size:14px" });
    form.appendChild(status);
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      send(token, form, status, function (data) {
        form.dispatchEvent(new CustomEvent("paicall:lead", { bubbles: true, detail: data }));
        var redirect = form.getAttribute("data-paicall-redirect") || data.redirectUrl;
        if (redirect) { location.href = redirect; return; }
        form.reset();
        status.textContent = form.getAttribute("data-paicall-success") || data.message || "Thanks!";
      });
    });
  }

  function init() {
    document.querySelectorAll("[data-paicall-form]").forEach(render);
    document.querySelectorAll("form[data-paicall-capture]").forEach(capture);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
