/*
 * Website chat: a chat bubble for the business's own site.
 *
 *   <script src="https://<app>/chat-widget.js" data-workspace="<slug>" defer></script>
 *
 * On a Shopify theme the snippet from Settings → Help desk → Website chat
 * also passes a signed-in customer's name and email, and a signature over
 * the email and the time (data-name, data-email, data-ts, data-sig), made by
 * the theme with the workspace's chat secret. We send those along; the server
 * checks the signature, and only then may the chat talk about their orders.
 *
 * Plain JavaScript on purpose: no build step, no libraries, drawn inside a
 * shadow root so the shop's styles and ours never touch, and loaded after
 * the page so it never slows it. Every word from the server is set with
 * textContent, never as markup. The chat's id and secret are kept in this
 * browser only (sessionStorage), so a shopper picks up where they were while
 * they move around the site, and nobody else can read the chat.
 */
(function () {
  "use strict";
  var script = document.currentScript;
  if (!script || !script.src) return;
  var workspace = script.getAttribute("data-workspace") || "";
  if (!/^[a-z0-9-]{1,64}$/.test(workspace)) return;
  var api = new URL(script.src).origin + "/api/chat/" + workspace;
  var STORE = "mbs-chat-" + workspace;
  var POLL_OPEN_MS = 3000;
  var POLL_CLOSED_MS = 15000;
  var shopper = {
    name: (script.getAttribute("data-name") || "").trim().slice(0, 80),
    email: (script.getAttribute("data-email") || "").trim().slice(0, 254),
  };
  var sig = (script.getAttribute("data-sig") || "").trim();
  var ts = Number(script.getAttribute("data-ts") || "");
  // Signed in on the shop: the theme vouched for the email (checked by our server).
  var identity =
    shopper.email && /^[0-9a-fA-F]{64}$/.test(sig) && ts > 0
      ? { email: shopper.email, ts: ts, sig: sig }
      : null;
  // Password managers stay out of the chat's fields.
  var QUIET = {
    "data-1p-ignore": "",
    "data-lpignore": "true",
    "data-bwignore": "",
    "data-form-type": "other",
  };
  function quiet(props) {
    for (var key in QUIET) props[key] = QUIET[key];
    return props;
  }

  function el(tag, props, children) {
    var node = document.createElement(tag);
    for (var key in props || {}) {
      if (key === "text") node.textContent = props[key];
      else if (props[key] !== null && props[key] !== undefined) node.setAttribute(key, props[key]);
    }
    (children || []).forEach(function (child) {
      if (child) node.appendChild(child);
    });
    return node;
  }

  function saved() {
    try {
      var value = JSON.parse(sessionStorage.getItem(STORE) || "null");
      return value && typeof value.id === "string" && typeof value.token === "string"
        ? value
        : null;
    } catch {
      return null;
    }
  }
  function save(value) {
    try {
      if (value) sessionStorage.setItem(STORE, JSON.stringify(value));
      else sessionStorage.removeItem(STORE);
    } catch {
      /* A browser that won't keep it: the chat lasts while the page is open. */
    }
  }

  function call(path, body, chat) {
    var headers = { "Content-Type": "application/json" };
    if (chat) headers["X-Chat-Token"] = chat.token;
    return fetch(api + path, {
      method: body ? "POST" : "GET",
      headers: headers,
      body: body ? JSON.stringify(body) : undefined,
      credentials: "omit",
      mode: "cors",
    }).then(function (res) {
      return res.json().then(
        function (data) {
          if (!res.ok) {
            var failure = new Error((data && data.error) || "Something went wrong");
            failure.gone = res.status === 410 || res.status === 404;
            throw failure;
          }
          return data;
        },
        function () {
          throw new Error("Something went wrong");
        },
      );
    });
  }

  function css(accent, side) {
    return (
      ":host{all:initial}" +
      "*{box-sizing:border-box;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif}" +
      ".bubble{position:fixed;bottom:20px;" +
      side +
      ":20px;z-index:2147483000;width:56px;height:56px;border-radius:50%;border:0;background:" +
      accent +
      ";color:#fff;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center}" +
      ".bubble:focus-visible,button:focus-visible,textarea:focus-visible,input:focus-visible{outline:2px solid #213838;outline-offset:2px}" +
      ".bubble svg{width:26px;height:26px;fill:#fff}" +
      ".panel{position:fixed;bottom:88px;" +
      side +
      ":20px;z-index:2147483000;width:360px;max-width:calc(100vw - 32px);height:520px;max-height:calc(100vh - 120px);background:#fff;color:#213838;border-radius:12px;box-shadow:0 10px 40px rgba(0,0,0,.25);display:flex;flex-direction:column;overflow:hidden}" +
      "@media (max-width:480px){.panel{bottom:0;" +
      side +
      ":0;width:100vw;max-width:100vw;height:100%;max-height:100%;border-radius:0}}" +
      ".head{background:" +
      accent +
      ";color:#fff;padding:14px 16px;display:flex;align-items:center;gap:8px}" +
      ".head h2{font-size:16px;font-weight:700;margin:0;flex:1}" +
      ".head button{background:none;border:0;color:#fff;font-size:22px;line-height:1;cursor:pointer;padding:4px 8px;min-width:44px;min-height:44px}" +
      ".status{font-size:12px;opacity:.9;margin:2px 0 0}" +
      ".log{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px;background:#f7f5f1}" +
      ".msg{max-width:85%;padding:9px 12px;border-radius:12px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}" +
      ".msg.me{align-self:flex-end;background:" +
      accent +
      ";color:#fff;border-bottom-right-radius:4px}" +
      ".msg.them{align-self:flex-start;background:#fff;border:1px solid rgba(33,56,56,.15);border-bottom-left-radius:4px}" +
      ".who{display:block;font-size:11px;font-weight:700;opacity:.7;margin-bottom:2px}" +
      ".note{align-self:center;font-size:12px;color:#5a6a6a;text-align:center;max-width:90%}" +
      ".typing{font-size:12px;color:#5a6a6a;padding:0 14px 6px;background:#f7f5f1;min-height:18px}" +
      "form{display:flex;flex-direction:column;gap:8px;padding:12px;border-top:1px solid rgba(33,56,56,.12)}" +
      ".row{display:flex;gap:8px;align-items:flex-end}" +
      "input,textarea{width:100%;border:1px solid rgba(33,56,56,.3);border-radius:8px;padding:10px;font-size:16px;color:#213838;background:#fff}" +
      "textarea{resize:none;min-height:44px;max-height:120px}" +
      ".send{border:0;border-radius:8px;background:" +
      accent +
      ";color:#fff;font-weight:700;font-size:15px;padding:0 16px;min-height:44px;cursor:pointer;white-space:nowrap}" +
      ".send[disabled]{opacity:.6;cursor:default}" +
      ".panel[hidden]{display:none}" +
      ".error{color:#a3392b;font-size:13px;margin:0}" +
      ".intro{font-size:14px;line-height:1.45;margin:0 0 4px}" +
      ".signed{font-size:13px;color:#5a6a6a;margin:0}"
    );
  }

  var ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2z"/></svg>';

  function start(settings) {
    var accent = /^#[0-9a-fA-F]{6}$/.test(settings.color || "") ? settings.color : "#1f3b33";
    var side = settings.position === "left" ? "left" : "right";
    var aiName = String(settings.assistant_name || "Assistant").slice(0, 40);
    var host = el("div", { "data-mbs-chat": "" });
    document.body.appendChild(host);
    var root = host.attachShadow({ mode: "open" });
    root.appendChild(el("style", { text: css(accent, side) }));

    var bubble = el("button", {
      class: "bubble",
      type: "button",
      "aria-label": settings.title,
      "aria-expanded": "false",
    });
    bubble.innerHTML = ICON; // our own fixed icon, never server text
    root.appendChild(bubble);

    var panel = null;
    var log = null;
    var typing = null;
    var status = null;
    var chat = saved();
    var after = 0;
    var timer = null;
    var seen = {};
    var lastTyped = 0;

    function addLine(m) {
      // Each line is known by its number; a line without one is always shown.
      if (m.seq != null) {
        if (seen[m.seq]) return;
        seen[m.seq] = true;
      }
      if (m.from === "system") {
        log.appendChild(el("p", { class: "note", text: m.text }));
      } else {
        var mine = m.from === "shopper";
        // Claude's answers always say they are automated, whatever the name.
        var who = mine ? null : m.from === "ai" ? aiName + " · automated" : m.name || null;
        log.appendChild(
          el("div", { class: "msg " + (mine ? "me" : "them") }, [
            who ? el("span", { class: "who", text: who }) : null,
            document.createTextNode(m.text),
          ]),
        );
      }
      log.scrollTop = log.scrollHeight;
    }

    function showState(data) {
      if (!status) return;
      status.textContent =
        data.state === "email"
          ? "We'll carry on by email"
          : data.state === "ended"
            ? "Chat ended"
            : data.open
              ? "We usually reply in a few minutes"
              : "We'll reply by email";
      if (typing) typing.textContent = data.teamTyping ? "Typing…" : "";
    }

    function poll() {
      if (!chat) return;
      call("/poll?id=" + encodeURIComponent(chat.id) + "&after=" + after, null, chat)
        .then(function (data) {
          (data.messages || []).forEach(function (m) {
            addLine(m);
            if (m.seq > after) after = m.seq;
          });
          showState(data);
          var done = data.state === "email" || data.state === "ended";
          if (done) save(null);
          if (!done) timer = setTimeout(poll, document.hidden ? POLL_CLOSED_MS : POLL_OPEN_MS);
        })
        .catch(function () {
          timer = setTimeout(poll, POLL_CLOSED_MS);
        });
    }

    function composer() {
      var form = el("form");
      var error = el("p", { class: "error", role: "alert" });
      var name = null;
      var email = null;
      if (!chat) {
        form.appendChild(
          el("p", {
            class: "intro",
            text: settings.open ? settings.greeting : settings.away_message,
          }),
        );
        if (identity) {
          form.appendChild(
            el("p", { class: "signed", text: "Signed in as " + (shopper.name || shopper.email) }),
          );
        } else {
          name = el(
            "input",
            quiet({
              type: "text",
              placeholder: "Your name",
              autocomplete: "name",
              maxlength: "80",
              "aria-label": "Your name",
            }),
          );
          email = el(
            "input",
            quiet({
              type: "email",
              placeholder: "Your email",
              autocomplete: "email",
              required: "",
              maxlength: "254",
              "aria-label": "Your email",
            }),
          );
          if (shopper.name) name.value = shopper.name;
          if (shopper.email) email.value = shopper.email;
          form.appendChild(name);
          form.appendChild(email);
        }
      }
      var text = el(
        "textarea",
        quiet({
          rows: "1",
          placeholder: "Write a message…",
          "aria-label": "Your message",
          autocomplete: "off",
          maxlength: "4000",
          required: "",
        }),
      );
      var send = el("button", { class: "send", type: "submit", text: "Send" });
      form.appendChild(el("div", { class: "row" }, [text, send]));
      form.appendChild(error);
      text.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          form.requestSubmit();
        }
      });
      text.addEventListener("input", function () {
        if (chat && Date.now() - lastTyped > 4000) {
          lastTyped = Date.now();
          call("/typing", { id: chat.id }, chat).catch(function () {});
        }
      });
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        var words = text.value.trim();
        if (!words) return;
        error.textContent = "";
        send.disabled = true;
        var request = chat
          ? call("/send", { id: chat.id, text: words, after: after, identity: identity }, chat)
          : call("/start", {
              name: identity ? shopper.name : name.value.trim(),
              email: identity ? shopper.email : email.value.trim(),
              text: words,
              page: location.href.slice(0, 500),
              identity: identity,
            });
        request
          .then(function (data) {
            text.value = "";
            if (!chat) {
              chat = { id: data.id, token: data.token };
              save(chat);
              form.replaceWith(composer());
            }
            (data.messages || []).forEach(function (m) {
              addLine(m);
              if (m.seq > after) after = m.seq;
            });
            clearTimeout(timer);
            poll();
          })
          .catch(function (err) {
            if (err.gone && chat) {
              // That chat is over: start a new one, keeping what they wrote.
              chat = null;
              save(null);
              var fresh = composer();
              form.replaceWith(fresh);
              var box = fresh.querySelector("textarea");
              if (box) box.value = words;
              return;
            }
            error.textContent = err.message;
          })
          .then(function () {
            send.disabled = false;
          });
      });
      return form;
    }

    function open() {
      if (panel) {
        panel.hidden = false;
      } else {
        status = el("p", { class: "status" });
        var close = el("button", { type: "button", "aria-label": "Close chat", text: "×" });
        close.addEventListener("click", hide);
        log = el("div", { class: "log", role: "log", "aria-live": "polite" });
        typing = el("div", { class: "typing", "aria-live": "polite" });
        panel = el("section", { class: "panel", role: "dialog", "aria-label": settings.title }, [
          el("div", { class: "head" }, [
            el("div", { style: "flex:1" }, [el("h2", { text: settings.title }), status]),
            close,
          ]),
          log,
          typing,
          composer(),
        ]);
        root.appendChild(panel);
        showState({ state: "ai", open: settings.open });
        if (chat) poll();
      }
      bubble.setAttribute("aria-expanded", "true");
      var field = panel.querySelector("input,textarea");
      if (field) field.focus();
    }

    function hide() {
      if (panel) panel.hidden = true;
      bubble.setAttribute("aria-expanded", "false");
      bubble.focus();
    }

    bubble.addEventListener("click", function () {
      if (panel && !panel.hidden) hide();
      else open();
    });
    root.addEventListener("keydown", function (event) {
      if (event.key === "Escape" && panel && !panel.hidden) hide();
    });
    if (chat) open();
  }

  function boot() {
    call("/settings")
      .then(function (settings) {
        if (settings && settings.on) start(settings);
      })
      .catch(function () {
        /* No chat today: the page carries on as it was. */
      });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
