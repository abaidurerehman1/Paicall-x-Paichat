/*
 * Website chat widget loader: ChatbotWidget.init({ chatbot_id, position?, color?, base_url?, api_url? }).
 * A launcher button and the chat (an iframe of widget-chat.html).
 *
 * CHT-08:
 *   - Proactive message: after N seconds on the page and/or on exit intent, only on pages matching the owner's rules,
 *     once per browser session; clicking it opens the chat with that message.
 *   - Accessibility: the launcher says whether the chat is open (aria-expanded), Escape closes it (also from inside the
 *     chat), focus moves into the chat when it opens and back to the launcher when it closes; a closed chat is hidden
 *     from keyboard and screen readers; motion is reduced when the visitor asks for it.
 *   - Language: the browser's language is passed to the chat (English / Arabic UI, the AI answers in the visitor's).
 */
(function () {
  "use strict";

  var ICON_CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';
  var TEXT = {
    en: { open: "Open chat", close: "Close chat", dismiss: "Dismiss message", title: "Chat" },
    ar: { open: "افتح المحادثة", close: "أغلق المحادثة", dismiss: "إخفاء الرسالة", title: "المحادثة" },
  };

  /** Same rules as shared/chat-widget.ts matchesUrl. */
  function matchesUrl(rules, href) {
    if (!rules || !rules.length) return true;
    var url = String(href).toLowerCase();
    for (var i = 0; i < rules.length; i++) {
      var v = String(rules[i].value || "").toLowerCase();
      if (!v) continue;
      if (rules[i].type === "equals" ? url.replace(/\/$/, "") === v.replace(/\/$/, "") : rules[i].type === "starts_with" ? url.indexOf(v) === 0 : url.indexOf(v) !== -1) return true;
    }
    return false;
  }

  /** Black or white text, whichever is readable on the colour (WCAG contrast). */
  function readableOn(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(String(hex || "").trim());
    if (!m) return "#ffffff";
    var c = [0, 2, 4].map(function (i) { var v = parseInt(m[1].slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    var L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? "#000000" : "#ffffff";
  }

  var ChatbotWidget = {
    init: function (config) {
      if (!config || !config.chatbot_id) {
        console.error("ChatbotWidget: chatbot_id is required");
        return;
      }

      var chatbotId = config.chatbot_id;
      var position = config.position || "bottom-right";
      var color = config.color || "#0f766e";
      var currentScript = document.currentScript;
      var scriptSrc = currentScript && currentScript.src ? currentScript.src : "";
      var inferredBaseUrl = scriptSrc ? scriptSrc.replace(/\/widget\.js(?:\?.*)?$/, "") : "";
      var baseUrl = (config.base_url || inferredBaseUrl || window.location.origin).replace(/\/$/, "");
      var apiUrl = (config.api_url || "").replace(/\/$/, "");
      var apiBase = apiUrl || baseUrl;
      var browserLang = (navigator.language || "en").slice(0, 20);
      var t = TEXT[/^ar\b/i.test(browserLang) ? "ar" : "en"];

      var isRight = position.indexOf("right") !== -1;
      var isTop = position.indexOf("top") !== -1;
      var isOpen = false;

      var style = document.createElement("style");
      style.textContent = [
        ".cw-btn{position:fixed;z-index:99999;width:60px;height:60px;border-radius:50%;border:none;cursor:pointer;box-shadow:0 4px 20px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;transition:transform .2s,box-shadow .2s;}",
        ".cw-btn:hover{transform:scale(1.08);box-shadow:0 6px 28px rgba(0,0,0,0.35);}",
        ".cw-btn:focus-visible,.cw-proactive button:focus-visible{outline:3px solid #2563eb;outline-offset:3px;}",
        ".cw-btn svg{width:26px;height:26px;fill:currentColor;}",
        ".cw-badge{position:absolute;top:-2px;right:-2px;width:14px;height:14px;background:#22c55e;border-radius:50%;border:2px solid white;}",
        ".cw-iframe-wrap{position:fixed;z-index:99998;width:400px;height:600px;max-width:calc(100vw - 24px);max-height:calc(100vh - 100px);border-radius:16px;box-shadow:0 8px 40px rgba(0,0,0,0.25);overflow:hidden;transition:opacity .3s,transform .3s,visibility .3s;background:#0f0f14;}",
        // Hidden = invisible to sight, keyboard and screen readers (not just transparent).
        ".cw-iframe-wrap.hidden{opacity:0;visibility:hidden;transform:translateY(20px) scale(0.95);pointer-events:none;}",
        ".cw-iframe-wrap iframe{width:100%;height:100%;border:none;border-radius:16px;}",
        ".cw-proactive{position:fixed;z-index:99999;max-width:280px;background:#fff;color:#111827;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.2);padding:12px 36px 12px 14px;font:14px/1.45 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;cursor:pointer;}",
        ".cw-proactive p{margin:0;}",
        ".cw-proactive .cw-x{position:absolute;top:6px;right:6px;width:28px;height:28px;border:none;background:transparent;color:#374151;font-size:18px;line-height:1;cursor:pointer;border-radius:6px;}",
        "@media(max-width:480px){.cw-iframe-wrap{width:100vw;height:100vh;max-width:100vw;max-height:100vh;border-radius:0;top:0!important;left:0!important;right:0!important;bottom:0!important;} .cw-iframe-wrap iframe{border-radius:0;} .cw-btn{bottom:16px!important;right:16px!important;} .cw-proactive{max-width:calc(100vw - 100px);}}",
        "@media(prefers-reduced-motion:reduce){.cw-btn,.cw-iframe-wrap{transition:none;} .cw-btn:hover{transform:none;}}",
        // Phones: the chat fills the screen, so the launcher would cover its message box; the chat's own close button is used.
        "@media(max-width:480px){.cw-btn[aria-expanded=true]{display:none;}}",
      ].join("\n");
      document.head.appendChild(style);

      var wrapId = "cw-chat-" + String(chatbotId).replace(/[^\w-]/g, "").slice(0, 40);
      var btn = document.createElement("button");
      btn.className = "cw-btn";
      btn.type = "button";
      btn.style.backgroundColor = color;
      btn.style.color = readableOn(color);
      btn.style[isRight ? "right" : "left"] = "20px";
      btn.style[isTop ? "top" : "bottom"] = "20px";
      btn.innerHTML = ICON_CHAT + '<span class="cw-badge" aria-hidden="true"></span>';
      btn.setAttribute("aria-label", t.open);
      btn.setAttribute("aria-expanded", "false");
      btn.setAttribute("aria-controls", wrapId);
      btn.setAttribute("data-testid", "cw-launcher");

      var wrap = document.createElement("div");
      wrap.id = wrapId;
      wrap.className = "cw-iframe-wrap hidden";
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-label", t.title);
      wrap.setAttribute("aria-hidden", "true");
      wrap.style[isRight ? "right" : "left"] = "20px";
      wrap.style[isTop ? "top" : "bottom"] = "86px";

      var iframeSrc = baseUrl + "/widget-chat.html?id=" + encodeURIComponent(chatbotId) + "&color=" + encodeURIComponent(color) + "&lang=" + encodeURIComponent(browserLang);
      if (apiUrl) iframeSrc += "&api=" + encodeURIComponent(apiUrl);
      var iframe = document.createElement("iframe");
      iframe.setAttribute("allow", "microphone *; autoplay *; clipboard-write *");
      iframe.setAttribute("title", t.title);
      iframe.setAttribute("loading", "lazy");
      var loaded = false;
      function loadChat(greet) {
        if (loaded) return;
        loaded = true;
        iframe.src = iframeSrc + (greet ? "&greet=" + encodeURIComponent(greet) : "");
        wrap.appendChild(iframe);
      }

      var proactiveEl = null;
      function hideProactive() {
        if (proactiveEl && proactiveEl.parentNode) proactiveEl.parentNode.removeChild(proactiveEl);
        proactiveEl = null;
      }

      function setOpen(open, greet) {
        isOpen = open;
        if (open) {
          loadChat(greet);
          hideProactive();
          wrap.classList.remove("hidden");
          wrap.setAttribute("aria-hidden", "false");
          btn.innerHTML = ICON_CLOSE;
          btn.setAttribute("aria-label", t.close);
          btn.setAttribute("aria-expanded", "true");
          // Focus into the chat (the iframe focuses its message box when it gets focus).
          setTimeout(function () { try { iframe.focus(); iframe.contentWindow && iframe.contentWindow.postMessage({ type: "cw:focus" }, "*"); } catch (e) {} }, 60);
        } else {
          wrap.classList.add("hidden");
          wrap.setAttribute("aria-hidden", "true");
          btn.innerHTML = ICON_CHAT + '<span class="cw-badge" aria-hidden="true"></span>';
          btn.setAttribute("aria-label", t.open);
          btn.setAttribute("aria-expanded", "false");
          btn.focus();
        }
      }

      document.body.appendChild(wrap);
      document.body.appendChild(btn);
      btn.addEventListener("click", function () { setOpen(!isOpen); });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape" && isOpen) setOpen(false); });
      // The chat asks to close (Escape pressed inside it).
      window.addEventListener("message", function (e) {
        if (e.source === iframe.contentWindow && e.data && e.data.type === "cw:close" && isOpen) setOpen(false);
      });

      // ── Proactive message ──
      function showProactive(message) {
        var key = "cw_proactive_" + chatbotId;
        try { if (sessionStorage.getItem(key)) return; sessionStorage.setItem(key, "1"); } catch (e) {}
        if (isOpen || proactiveEl) return;
        proactiveEl = document.createElement("div");
        proactiveEl.className = "cw-proactive";
        proactiveEl.setAttribute("role", "status");
        proactiveEl.setAttribute("aria-live", "polite");
        proactiveEl.setAttribute("data-testid", "cw-proactive");
        proactiveEl.style[isRight ? "right" : "left"] = "20px";
        proactiveEl.style[isTop ? "top" : "bottom"] = "92px";
        var open = document.createElement("button");
        open.type = "button";
        open.textContent = message;
        open.setAttribute("style", "all:unset;cursor:pointer;display:block");
        open.setAttribute("data-testid", "cw-proactive-open");
        open.addEventListener("click", function () { setOpen(true, message); });
        var x = document.createElement("button");
        x.type = "button";
        x.className = "cw-x";
        x.setAttribute("aria-label", t.dismiss);
        x.textContent = "×";
        x.addEventListener("click", function (e) { e.stopPropagation(); hideProactive(); });
        proactiveEl.appendChild(open);
        proactiveEl.appendChild(x);
        document.body.appendChild(proactiveEl);
      }

      var xhr = new XMLHttpRequest();
      xhr.open("GET", apiBase + "/api/chatbots/" + encodeURIComponent(chatbotId));
      xhr.onload = function () {
        if (xhr.status !== 200) return;
        var w;
        try { w = (JSON.parse(xhr.responseText).settings || {}).widget || {}; } catch (e) { return; }
        var pro = w.proactive || {};
        if (!pro.enabled || !pro.message || !matchesUrl(pro.urlRules, window.location.href)) return;
        if (pro.delaySeconds > 0) setTimeout(function () { showProactive(pro.message); }, pro.delaySeconds * 1000);
        if (pro.exitIntent) {
          var onLeave = function (e) {
            if (e.clientY <= 0 && !e.relatedTarget) { document.removeEventListener("mouseout", onLeave); showProactive(pro.message); }
          };
          document.addEventListener("mouseout", onLeave);
        }
      };
      xhr.send();
    },
  };

  window.ChatbotWidget = ChatbotWidget;
})();
