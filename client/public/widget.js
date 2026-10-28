(function () {
  "use strict";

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
      var inferredBaseUrl = scriptSrc
        ? scriptSrc.replace(/\/widget\.js(?:\?.*)?$/, "")
        : "";
      var baseUrl = (config.base_url || inferredBaseUrl || window.location.origin).replace(/\/$/, "");
      var apiUrl = (config.api_url || "").replace(/\/$/, "");

      var isRight = position.indexOf("right") !== -1;
      var isTop = position.indexOf("top") !== -1;
      var isOpen = false;

      var style = document.createElement("style");
      style.textContent = [
        ".cw-btn{position:fixed;z-index:99999;width:60px;height:60px;border-radius:50%;border:none;cursor:pointer;box-shadow:0 4px 20px rgba(0,0,0,0.25);display:flex;align-items:center;justify-content:center;transition:transform .2s,box-shadow .2s;}",
        ".cw-btn:hover{transform:scale(1.08);box-shadow:0 6px 28px rgba(0,0,0,0.35);}",
        ".cw-btn svg{width:26px;height:26px;fill:white;}",
        ".cw-badge{position:absolute;top:-2px;right:-2px;width:14px;height:14px;background:#22c55e;border-radius:50%;border:2px solid white;}",
        ".cw-iframe-wrap{position:fixed;z-index:99998;width:400px;height:600px;max-width:calc(100vw - 24px);max-height:calc(100vh - 100px);border-radius:16px;box-shadow:0 8px 40px rgba(0,0,0,0.25);overflow:hidden;transition:opacity .3s,transform .3s;background:#0f0f14;}",
        ".cw-iframe-wrap.hidden{opacity:0;transform:translateY(20px) scale(0.95);pointer-events:none;}",
        ".cw-iframe-wrap iframe{width:100%;height:100%;border:none;border-radius:16px;}",
        "@media(max-width:480px){.cw-iframe-wrap{width:100vw;height:100vh;max-width:100vw;max-height:100vh;border-radius:0;top:0!important;left:0!important;right:0!important;bottom:0!important;} .cw-iframe-wrap iframe{border-radius:0;} .cw-btn{bottom:16px!important;right:16px!important;}}"
      ].join("\n");
      document.head.appendChild(style);

      var btn = document.createElement("button");
      btn.className = "cw-btn";
      btn.style.backgroundColor = color;
      btn.style[isRight ? "right" : "left"] = "20px";
      btn.style[isTop ? "top" : "bottom"] = "20px";
      btn.innerHTML =
        '<svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg><span class="cw-badge"></span>';
      btn.setAttribute("aria-label", "Open chat");
      btn.type = "button";

      var wrap = document.createElement("div");
      wrap.className = "cw-iframe-wrap hidden";
      wrap.style[isRight ? "right" : "left"] = "20px";
      wrap.style[isTop ? "top" : "bottom"] = "86px";

      var iframeSrc =
        baseUrl +
        "/widget-chat.html?id=" +
        encodeURIComponent(chatbotId) +
        "&color=" +
        encodeURIComponent(color);
      if (apiUrl) iframeSrc += "&api=" + encodeURIComponent(apiUrl);

      var iframe = document.createElement("iframe");
      iframe.src = iframeSrc;
      iframe.setAttribute("allow", "microphone *; autoplay *; clipboard-write *");
      iframe.setAttribute("title", "Chat");
      iframe.setAttribute("loading", "lazy");
      wrap.appendChild(iframe);

      function toggle() {
        isOpen = !isOpen;
        if (isOpen) {
          wrap.classList.remove("hidden");
          btn.innerHTML =
            '<svg viewBox="0 0 24 24"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg>';
          btn.setAttribute("aria-label", "Close chat");
        } else {
          wrap.classList.add("hidden");
          btn.innerHTML =
            '<svg viewBox="0 0 24 24"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z"/></svg>';
          btn.setAttribute("aria-label", "Open chat");
        }
      }

      document.body.appendChild(wrap);
      document.body.appendChild(btn);
      btn.addEventListener("click", toggle);
    },
  };

  window.ChatbotWidget = ChatbotWidget;
})();
