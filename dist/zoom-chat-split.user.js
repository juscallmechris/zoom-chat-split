// ==UserScript==
// @name         Zoom Chat Split
// @version      1.2.0
// @description  Splits Zoom web meeting chat into Everyone and one conversation per person for direct messages.
// @match        https://app.zoom.us/wc/*
// @match        https://*.zoom.us/wc/*
// @run-at       document-idle
// @inject-into  content
// @grant        none
// @updateURL    https://raw.githubusercontent.com/juscallmechris/zoom-chat-split/main/dist/zoom-chat-split.meta.js
// @downloadURL  https://raw.githubusercontent.com/juscallmechris/zoom-chat-split/main/dist/zoom-chat-split.user.js
// ==/UserScript==

// Zoom Chat Split — runs inside Zoom's web meeting page.
// Reads the meeting chat as Zoom shows it and sorts it into "Everyone" and one
// conversation per person you're direct-messaging. Replies go through Zoom's own
// chat box, after checking that Zoom's "to:" is set to the right person.
// Nothing is sent anywhere else.
(function () {
  if (window.__zcsLoaded) return;
  window.__zcsLoaded = true;
  var D = document;
  var VERSION = "1.2.0";

  var S = {
    msgs: {},        // id -> message
    order: [],       // ids in chat order
    myId: null,
    open: null,      // null = conversation list, "all" or "u:<id>"
    seen: {},        // conv -> highest seq read
    on: true,
    seq: 0,
    sending: false,
    reply: null,     // { conv, id } while replying to one message
    pick: null       // { id, choices } while the reaction picker is open
  };
  var KEY = "zcs:" + location.pathname.split("/").slice(0, 3).join("/");
  try {
    var saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
    if (saved) { S.msgs = saved.msgs || {}; S.order = saved.order || []; S.seen = saved.seen || {}; S.myId = saved.myId || null; S.seq = saved.seq || 0; S.on = saved.on !== false; }
  } catch (e) {}
  var saveT;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(function () {
      try {
        if (S.order.length > 3000) { S.order.slice(0, S.order.length - 3000).forEach(function (id) { delete S.msgs[id]; }); S.order = S.order.slice(-3000); }
        sessionStorage.setItem(KEY, JSON.stringify({ msgs: S.msgs, order: S.order, seen: S.seen, myId: S.myId, seq: S.seq, on: S.on }));
      } catch (e) {}
    }, 400);
  }

  function txt(el) { return el ? (el.innerText || el.textContent || "").trim() : ""; }
  function isMeName(n) { return n === "You" || n === "Me" || /\((me|you)\)$/i.test(n || ""); }

  // ---------- reading Zoom's chat ----------
  // Zoom's rendered chat rows, top to bottom. Its open reply boxes sit in this list
  // too, and have no data-id of their own.
  function rows() {
    return Array.prototype.map.call(D.querySelectorAll(".chat-item-container"), function (el) {
      var w = el.closest("[data-index]");
      return { el: el, idx: +(w && w.getAttribute("data-index")) || 0, id: el.getAttribute("data-id") || "" };
    }).sort(function (a, b) { return a.idx - b.idx; });
  }
  function isReplyRow(el) { return el.classList.contains("chat-item-container--reply"); }

  function readReactions(el) {
    return Array.prototype.map.call(el.querySelectorAll(".new-chat-bottom-emojis__button"), function (b) {
      var img = b.querySelector("img");
      return {
        src: img ? img.src : "", name: b.title || (img && img.alt) || "",
        n: +txt(b.querySelector(".new-chat-bottom-emojis__count")) || 1,
        me: b.classList.contains("new-chat-bottom-emojis__button--self")
      };
    });
  }

  function scan() {
    var items = rows();
    if (!items.length) return false;
    var changed = false;
    items.forEach(function (o, i) {
      var el = o.el, id = o.id;
      if (!id) return;
      var known = S.msgs[id];
      if (known) {
        var now = readReactions(el);
        if (JSON.stringify(now) !== JSON.stringify(known.reacts || [])) { known.reacts = now; changed = true; }
        return;
      }
      // The message just above, if Zoom has it rendered. Row numbers shift when a
      // reply is added mid-list, so nothing is remembered by row number.
      var above = i && items[i - 1].idx === o.idx - 1 ? S.msgs[items[i - 1].id] : null;
      var hs = el.querySelector(".chat-item__sender"), hr = el.querySelector(".chat-item__receiver");
      var head;
      if (hs) {
        head = {
          fromId: hs.getAttribute("data-userid") || "", from: hs.getAttribute("data-name") || txt(hs),
          toId: hr ? hr.getAttribute("data-userid") || "" : "0", to: hr ? hr.getAttribute("data-name") || txt(hr) : "Everyone",
          dm: !!el.querySelector(".chat-privately") || !!(hr && hr.getAttribute("data-userid") && hr.getAttribute("data-userid") !== "0"),
          time: txt(el.querySelector(".new-chat-item__chat-info-time-stamp"))
        };
      } else if (above) head = { fromId: above.fromId, from: above.from, toId: above.toId, to: above.to, dm: above.dm, time: above.time };
      if (!head) return;
      if (isMeName(head.to) && head.toId) S.myId = head.toId;
      if (isMeName(head.from) && head.fromId) S.myId = head.fromId;
      // Zoom doesn't show who a threaded reply went to, so take that from the
      // message that started the thread. Otherwise private replies look public.
      var rootId = null;
      if (isReplyRow(el)) {
        var start = above && S.msgs[above.root || above.id];
        if (start) {
          rootId = start.id;
          head.dm = start.dm;
          if (!start.dm) { head.toId = "0"; head.to = "Everyone"; }
          else if (mine(head)) { head.toId = mine(start) ? start.toId : start.fromId; head.to = partnerName(start); }
        } else if (!hr && head.dm && mine(head)) return; // read it once the thread's start is in view
      }
      var box = el.querySelector(".new-chat-message__text-box") || el.querySelector(".new-chat-message__content");
      var body = txt(box);
      if (!body) { var f = el.querySelector("a[download], .chat-file, [class*=file]"); body = f ? "[File] " + txt(f) : "[Attachment]"; }
      S.msgs[id] = { id: id, seq: ++S.seq, fromId: head.fromId, from: head.from, toId: head.toId, to: head.to, dm: head.dm, time: head.time, text: body, root: rootId, reacts: readReactions(el) };
      S.order.push(id);
      added++;
      changed = true;
    });
    if (changed) { save(); render(); }
    noticeGaps(items[items.length - 1].idx);
    return true;
  }

  // A threaded reply lands next to the message it answers, often out of view. The
  // list then grows by more rows than were read, so go through it again.
  var added = 0, lastIdx = null, gap = false;
  function noticeGaps(idx) {
    var sc = scroller();
    if (!sc || sc.scrollTop + sc.clientHeight < sc.scrollHeight - 5) return;
    if (lastIdx !== null && idx - lastIdx > added) gap = true;
    lastIdx = idx; added = 0;
    fillGaps();
  }
  function fillGaps() {
    if (!gap || !S.on || S.sending || sweep.busy) return; // don't scroll Zoom's list while they're using it
    gap = false;
    job(function () { sweep(); return until(function () { return !sweep.busy; }, 30000); });
  }

  function mine(m) { return (S.myId && m.fromId === S.myId) || isMeName(m.from); }
  function convOf(m) {
    if (!m.dm) return "all";
    if (mine(m)) return "u:" + m.toId;
    return "u:" + m.fromId;
  }
  function partnerName(m) { return mine(m) ? m.to : m.from; }

  function scroller() { return D.querySelector(".chat-container [data-virtuoso-scroller]") || D.querySelector("[data-virtuoso-scroller]"); }
  // Zoom only renders new messages while its list is at the bottom.
  function toBottom() { var sc = scroller(); if (sc) sc.scrollTop = sc.scrollHeight; }

  // Walks Zoom's chat list top to bottom once so earlier messages get read too.
  function sweep() {
    var sc = scroller();
    if (!sc || sweep.busy) return;
    sweep.busy = true;
    var y = 0;
    sc.scrollTop = 0;
    (function step() {
      setTimeout(function () {
        scan();
        y += Math.max(80, sc.clientHeight * 0.8);
        if (y < sc.scrollHeight) { sc.scrollTop = y; step(); }
        else { sc.scrollTop = sc.scrollHeight; setTimeout(function () { scan(); sweep.busy = false; }, 200); }
      }, 120);
    })();
  }

  // ---------- keeping Zoom's chat panel open underneath ----------
  function zoomChat() { return D.querySelector(".chat-container"); }
  function openZoomChat() {
    if (zoomChat()) return;
    var b = D.querySelector(".footer-chat-button button:not(.footer-chat-button__settings-toggle-button)");
    if (b) b.click();
  }

  // ---------- sending through Zoom's own box ----------
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  // Checks fn until it returns something, for up to ms.
  function until(fn, ms) {
    var end = Date.now() + ms;
    return (function look() {
      var v = fn();
      if (v || Date.now() > end) return Promise.resolve(v || null);
      return wait(50).then(look);
    })();
  }
  // Anything that scrolls or clicks in Zoom's chat runs one at a time, and leaves
  // Zoom's list at the bottom.
  var jobs = Promise.resolve();
  function job(fn) {
    var p = jobs.then(function () { return until(function () { return !sweep.busy; }, 30000); }).then(fn);
    jobs = p.then(toBottom, toBottom);
    return p;
  }

  function receiverNow() { return txt(D.querySelector(".chat-receiver-list__receiverName") || D.querySelector(".chat-receiver-list__read-only-receiver")); }
  // Hosts see "Everyone in Meeting" in the menu; it reads "Everyone" once picked.
  function isAll(name) { return name === "Everyone" || name === "Meeting Group Chat"; }
  function receiverIs(name) { return isAll(name) ? isAll(receiverNow()) : receiverNow() === name; }

  function pickReceiver(name) {
    if (receiverIs(name)) return Promise.resolve();
    var btn = D.querySelector("#chatReceiverMenu");
    if (!btn) return Promise.reject(new Error(receiverNow() ? "Zoom only lets you message " + receiverNow() + " here. Nothing was sent." : "Zoom's chat box isn't open."));
    if (btn.getAttribute("aria-expanded") !== "true") btn.click();
    function hits() {
      return Array.prototype.filter.call(D.querySelectorAll("a.chat-receiver-list__menu-item"), function (a) {
        var t = txt(a.querySelector(".chat-receiver-list__label"));
        return isAll(name) ? isAll(t) || /^(Everyone|Meeting Group Chat) in Meeting$/.test(t) : t === name;
      });
    }
    return until(function () { return hits().length; }, 1000).then(function () {
      var h = hits();
      if (h.length !== 1) {
        if (btn.getAttribute("aria-expanded") === "true") btn.click();
        throw new Error(h.length ? "Two people are named \"" + name + "\". Use Zoom's chat to pick the right one." : name + " isn't in the meeting anymore, so you can't message them.");
      }
      h[0].click();
      return until(function () { return receiverIs(name); }, 1000);
    }).then(function (ok) {
      if (!ok) throw new Error("Couldn't set Zoom's chat to " + name + ". Nothing was sent.");
    });
  }

  // Zoom's main chat box, not a reply or edit box inside the message list.
  function mainEditor() {
    return Array.prototype.filter.call(D.querySelectorAll(".chat-rtf-box__editor-wrapper [contenteditable=true]"), function (e) {
      return !e.closest(".chat-item-container");
    })[0] || null;
  }

  // Types into one of Zoom's boxes and presses its Send button. getEd returns the
  // box only while it still goes to the right place, and is asked again right
  // before sending.
  function typeAndSend(getEd, text) {
    var ed = getEd();
    if (!ed) return Promise.reject(new Error("Zoom's chat box isn't available."));
    ed.focus();
    D.execCommand("selectAll", false, null);
    D.execCommand("insertText", false, text.replace(/\s*\n\s*/g, " "));
    function sendBtn() { var w = ed.closest(".chat-rtf-box__chat-textarea-wrapper"); return w && w.querySelector(".chat-rtf-box__send"); }
    return until(function () { var b = sendBtn(); return txt(ed) && b && !b.disabled; }, 1000).then(function () {
      if (getEd() !== ed) throw new Error("Zoom's chat changed recipient. Nothing was sent.");
      if (!txt(ed)) throw new Error("Couldn't put the message into Zoom's chat box.");
      // Zoom's own Send button is the most reliable; Enter is the fallback.
      var b = sendBtn();
      if (b && !b.disabled) b.click();
      else ed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
      return until(function () { return !ed.isConnected || !txt(ed); }, 2000);
    }).then(function (ok) {
      if (!ok) throw new Error("Zoom didn't take the message. It's still in Zoom's chat box (Zoom view).");
    });
  }

  function send(conv, text) {
    var target;
    if (conv === "all") target = "Everyone";
    else {
      var last = list(conv).slice(-1)[0];
      target = last ? partnerName(last) : "";
    }
    if (!target) return Promise.reject(new Error("No one to send to."));
    openZoomChat();
    return until(mainEditor, 1500).then(function () { return pickReceiver(target); }).then(function () {
      return typeAndSend(function () { return receiverIs(target) ? mainEditor() : null; }, text);
    });
  }

  // ---------- replying and reacting, using Zoom's own buttons on the message ----------
  function rowOf(id) { return rows().filter(function (o) { return o.id === id; }).map(function (o) { return o.el; })[0] || null; }

  // Finds a message in Zoom's list, scrolling through it if it isn't rendered.
  function locate(id) {
    var el = rowOf(id), sc = scroller();
    if (el) return Promise.resolve(el);
    var y = 0;
    function step() {
      if (!sc || y >= sc.scrollHeight) throw new Error("Couldn't find that message in Zoom's chat.");
      sc.scrollTop = y;
      y += Math.max(80, sc.clientHeight * 0.8);
      return wait(100).then(function () { scan(); return rowOf(id) || step(); });
    }
    return Promise.resolve().then(step);
  }

  // Zoom's open reply box for the thread that starts at rootId.
  function replyEditor(rootId) {
    var rs = rows();
    for (var i = 0; i < rs.length; i++) {
      var box = rs[i].el.querySelector(".new-chat-item--input");
      if (!box) continue;
      for (var j = i - 1; j >= 0 && !rs[j].id; j--);
      var m = j >= 0 && S.msgs[rs[j].id];
      if (m && (m.root || m.id) === rootId) return box.querySelector("[contenteditable=true]");
    }
    return null;
  }

  function sendReply(id, text) {
    var m = S.msgs[id], rootId = m.root || m.id;
    return locate(id).then(function (el) {
      var b = el.querySelector(".new-chat-message__options button[aria-label=Reply]");
      if (!b) throw new Error("Zoom doesn't offer Reply on this message.");
      b.click();
      return until(function () { return replyEditor(rootId); }, 2000);
    }).then(function (ed) {
      if (!ed) throw new Error("Zoom didn't open a reply box for this message. Nothing was sent.");
      return typeAndSend(function () { return replyEditor(rootId); }, text);
    }).then(function () {
      // Read the new reply while Zoom still has it on screen.
      var n = S.order.length;
      return until(function () { scan(); return S.order.length > n; }, 1500);
    });
  }

  function voteButtons(el) {
    return Array.prototype.filter.call(el.querySelectorAll(".chat-vote-row__button"), function (b) { return b.querySelector("img"); });
  }
  function openPicker(id) {
    if (S.pick && S.pick.id === id) { S.pick = null; render(); return; }
    job(function () {
      return locate(id).then(function (el) {
        var choices = voteButtons(el).map(function (b) { var i = b.querySelector("img"); return { name: i.alt, src: i.src }; });
        if (!choices.length) throw new Error("Zoom isn't offering reactions on this message. The host may have turned them off.");
        S.pick = { id: id, choices: choices, more: !!el.querySelector(".chat-vote-row__more") };
        render();
      });
    }).catch(function (x) { toast(x.message, true); });
  }
  // find(el) returns the Zoom button to press on that message.
  function pressReaction(id, find) {
    S.pick = null; render();
    job(function () {
      return locate(id).then(function (el) {
        var b = find(el);
        if (!b) throw new Error("Zoom didn't offer that reaction. Nothing was changed.");
        var before = JSON.stringify(readReactions(el));
        b.click();
        return until(function () { var r = rowOf(id); return r && JSON.stringify(readReactions(r)) !== before; }, 2000);
      }).then(function (ok) {
        scan();
        if (!ok) throw new Error("Zoom didn't confirm the reaction. Check it in Zoom view.");
      });
    }).catch(function (x) { toast(x.message, true); });
  }
  function react(id, choice) {
    pressReaction(id, function (el) { return voteButtons(el).filter(function (b) { return b.querySelector("img").src === choice.src; })[0]; });
  }
  function toggleReaction(id, r) {
    pressReaction(id, function (el) {
      return Array.prototype.filter.call(el.querySelectorAll(".new-chat-bottom-emojis__button"), function (b) {
        var i = b.querySelector("img"); return i && i.src === r.src;
      })[0];
    });
  }
  // Zoom's full emoji picker opens in Zoom's own view, on the same message.
  function moreReactions(id) {
    S.pick = null;
    // Not a job(): the list has to stay on this message while the picker is open.
    jobs.then(function () { return locate(id); }).then(function (el) {
      S.on = false; save(); render();
      var b = el.querySelector(".chat-vote-row__more");
      if (b) b.click();
    }).catch(function (x) { toast(x.message, true); render(); });
  }

  // ---------- pinning someone's video (double-click a name) ----------
  function hoverOn(e) {
    ["pointerover", "pointerenter", "mouseover", "mouseenter", "mousemove"].forEach(function (t) {
      e.dispatchEvent(new MouseEvent(t, { bubbles: t !== "mouseenter" && t !== "pointerenter", cancelable: true, view: window }));
    });
  }
  // Zoom's menus wrap each option (a <li> around a button or link). Only the inner
  // button responds to a click, so pick the innermost match. Prefer "Add Pin"
  // (keeps other pins), then "Pin", then "Replace Pin" (the only choice Zoom gives
  // when the host hasn't allowed you to pin several people).
  function clickMenuItem() {
    var menus = Array.prototype.filter.call(D.querySelectorAll(".dropdown-menu.show, [role=menu]"), function (m) { return m.offsetParent; });
    var found = {};
    menus.forEach(function (m) {
      Array.prototype.forEach.call(m.querySelectorAll("button, a, [role^=menuitem]"), function (e) {
        var t = txt(e).toLowerCase();
        if (e.querySelector("button, a, [role^=menuitem]")) return;
        if (/^(add pin|pin|pin video|replace pin|remove pin|unpin)$/.test(t) && !found[t]) found[t] = e;
      });
    });
    if (found["remove pin"] || found["unpin"]) return { r: "already" };
    var pick = found["add pin"] || found["pin"] || found["pin video"] || found["replace pin"];
    if (!pick) return { r: "" };
    var how = found["add pin"] ? "added" : found["replace pin"] && pick === found["replace pin"] ? "replaced" : "pinned";
    pick.click();
    return { r: how };
  }
  function setInput(inp, v) {
    var set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    set.call(inp, v);
    inp.dispatchEvent(new Event("input", { bubbles: true }));
  }
  function pinFromTile(name) {
    var tiles = Array.prototype.filter.call(D.querySelectorAll(".video-avatar__avatar"), function (t) {
      return txt(t.querySelector(".video-avatar__avatar-footer")) === name;
    });
    if (!tiles.length) return Promise.resolve("");
    var t = tiles[0];
    hoverOn(t);
    return wait(250).then(function () {
      var b = Array.prototype.filter.call(t.querySelectorAll("button"), function (x) { return /more/i.test(x.getAttribute("aria-label") || ""); })[0];
      if (!b) return "";
      b.click();
      return wait(300).then(function () { var r = clickMenuItem().r; if (!r || r === "already") b.click(); return r; });
    });
  }
  function pinFromList(name) {
    var pbtn = Array.prototype.filter.call(D.querySelectorAll("footer button, .footer button"), function (b) { return /participant/i.test(b.getAttribute("aria-label") || ""); })[0];
    var opened = false;
    var p = Promise.resolve();
    if (!D.querySelector(".participants-search-box__input") && pbtn) { pbtn.click(); opened = true; p = wait(700); }
    function close() { var inp = D.querySelector(".participants-search-box__input"); if (inp) setInput(inp, ""); if (opened && pbtn) pbtn.click(); }
    return p.then(function () {
      var inp = D.querySelector(".participants-search-box__input");
      if (!inp) return "";
      setInput(inp, name);
      return wait(500).then(function () {
        var it = Array.prototype.filter.call(D.querySelectorAll(".participants-item__item-layout"), function (e) {
          return txt(e.querySelector(".participants-item__display-name")) === name;
        })[0];
        if (!it) return "";
        hoverOn(it);
        return wait(250).then(function () {
          var b = Array.prototype.filter.call(it.querySelectorAll("button"), function (x) { return /more/i.test((x.getAttribute("aria-label") || "") + " " + txt(x)); })[0];
          if (!b) return "";
          b.click();
          return wait(300).then(function () { var r = clickMenuItem().r; if (!r || r === "already") b.click(); return r; });
        });
      });
    }).then(function (r) { close(); return r; }, function (e) { close(); throw e; });
  }
  function pin(name) {
    if (!name || name === "Everyone") return;
    toast("Pinning " + name + "…");
    pinFromTile(name).then(function (r) { return r || pinFromList(name); }).then(function (r) {
      if (r === "pinned" || r === "added") toast("Pinned " + name + "'s video");
      else if (r === "replaced") toast("Pinned " + name + " (replaced your other pin; the host hasn't allowed you to pin more than one person)");
      else if (r === "already") toast(name + " is already pinned");
      else toast("Couldn't pin " + name + ". Zoom didn't offer Pin for them (they may have left or have no video).", true);
    }).catch(function () { toast("Couldn't pin " + name + ".", true); });
  }
  var toastT;
  function toast(msg, bad) {
    var t = D.getElementById("zcs-toast");
    if (!t) { t = el("div"); t.id = "zcs-toast"; (root || D.body).appendChild(t); }
    if (root && t.parentElement !== root) root.appendChild(t);
    t.textContent = msg; t.className = bad ? "bad" : "";
    clearTimeout(toastT); toastT = setTimeout(function () { if (t.parentElement) t.remove(); }, 3500);
  }
  function pinnable(node, name) {
    node.title = "Double-click to pin " + name + "'s video";
    node.style.cursor = "pointer";
    node.addEventListener("dblclick", function (e) { e.preventDefault(); var sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges(); pin(name); });
  }

  // ---------- conversations ----------
  function list(conv) { return S.order.map(function (id) { return S.msgs[id]; }).filter(function (m) { return m && convOf(m) === conv; }); }
  function convs() {
    var map = {};
    S.order.forEach(function (id) {
      var m = S.msgs[id]; if (!m) return;
      var c = convOf(m);
      var o = map[c] || (map[c] = { key: c, name: c === "all" ? "Everyone" : null, last: null, unread: 0 });
      if (c !== "all" && !mine(m)) o.name = m.from;
      if (c !== "all" && !o.name) o.name = m.to;
      if (c !== "all" && mine(m)) o.name = o.name || m.to;
      o.last = m;
      if (!mine(m) && m.seq > (S.seen[c] || 0)) o.unread++;
    });
    if (!map.all) map.all = { key: "all", name: "Everyone", last: null, unread: 0 };
    var dms = Object.keys(map).filter(function (k) { return k !== "all"; }).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.last.seq - a.last.seq; });
    return { all: map.all, dms: dms };
  }

  // ---------- interface ----------
  var CSS = "#zcs{position:absolute;inset:0;z-index:50;display:flex;flex-direction:column;background:#1f1f1f;color:#eee;font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif}" +
    "#zcs[hidden]{display:none!important}#zcs *{box-sizing:border-box}" +
    "#zcs .top{display:flex;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid #333;min-height:40px}" +
    "#zcs .top b{flex:1;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#zcs button{font:inherit;cursor:pointer;border:0;border-radius:6px;background:#2d2d2d;color:#ddd;padding:5px 9px}" +
    "#zcs button:hover{background:#3a3a3a}#zcs .back{background:none;color:#4ea1ff;padding:4px 2px}" +
    "#zcs .scroll{flex:1;overflow-y:auto}" +
    "#zcs .sec{padding:10px 12px 4px;color:#888;font-size:11px;text-transform:uppercase;letter-spacing:.05em}" +
    "#zcs .row{display:flex;gap:8px;align-items:center;padding:9px 12px;cursor:pointer;border-bottom:1px solid #2a2a2a}" +
    "#zcs .row:hover{background:#2a2a2a}#zcs .row .nm{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#zcs .row .pv{color:#999;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}" +
    "#zcs .row .tx{flex:1;min-width:0}#zcs .row .tm{color:#777;font-size:11px;white-space:nowrap}" +
    "#zcs .row.everyone .nm{color:#9fd0ff}" +
    "#zcs .badge{background:#e5484d;color:#fff;border-radius:10px;padding:0 7px;font-size:11px;font-weight:700;min-width:20px;text-align:center}" +
    "#zcs .empty{padding:16px 12px;color:#888}" +
    "#zcs .thread{padding:10px 10px 4px;display:flex;flex-direction:column;gap:6px}" +
    "#zcs .msg{max-width:88%;padding:6px 10px;border-radius:12px;background:#2d2d2d;white-space:pre-wrap;word-wrap:break-word;align-self:flex-start}" +
    "#zcs .msg.me{background:#0e5ecf;color:#fff;align-self:flex-end}" +
    "#zcs .who{font-size:11px;color:#9a9a9a;margin:4px 4px 0}#zcs .who.me{align-self:flex-end}" +
    "#zcs .who b{color:#cfcfcf;font-weight:600}" +
    "#zcs form{display:flex;gap:6px;padding:8px;border-top:1px solid #333;align-items:flex-end}" +
    "#zcs textarea{flex:1;resize:none;min-height:36px;max-height:120px;background:#2a2a2a;color:#eee;border:1px solid #3a3a3a;border-radius:8px;padding:7px 9px;font:inherit}" +
    "#zcs .send{background:#0e72ed;color:#fff;font-weight:600;padding:8px 12px}#zcs .send:disabled{opacity:.5}" +
    "#zcs .to{padding:4px 10px 0;font-size:11px;color:#aaa}#zcs .to b{color:#ffd166}" +
    "#zcs .err{color:#ff8a8a;font-size:12px;padding:0 10px 6px}" +
    "#zcs .line{display:flex;align-items:center;gap:4px;max-width:100%}#zcs .line.me{flex-direction:row-reverse}#zcs .line .msg{min-width:0}" +
    "#zcs .acts{display:flex;gap:2px;opacity:0;flex:none}#zcs .line:hover .acts,#zcs .acts:focus-within{opacity:1}" +
    "@media (hover:none){#zcs .acts{opacity:1}}" +
    "#zcs .acts button{background:none;padding:2px 5px;font-size:14px;line-height:1.2}#zcs .acts button:hover{background:#3a3a3a}" +
    "#zcs .quote{font-size:11px;color:#9a9a9a;border-left:2px solid #555;padding-left:6px;max-width:80%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#zcs .quote.me{align-self:flex-end}" +
    "#zcs .reacts,#zcs .pick{display:flex;flex-wrap:wrap;gap:4px}#zcs .reacts.me,#zcs .pick.me{align-self:flex-end}" +
    "#zcs .reacts button{display:flex;align-items:center;gap:4px;padding:1px 7px;border:1px solid #3a3a3a;border-radius:10px;font-size:11px}#zcs .reacts button.on{border-color:#4ea1ff;background:#17324f}" +
    "#zcs .reacts img{width:15px;height:15px}#zcs .pick{background:#2a2a2a;border:1px solid #3a3a3a;border-radius:10px;padding:4px}#zcs .pick button{background:none;padding:3px 5px}#zcs .pick button:hover{background:#3a3a3a}#zcs .pick img{width:22px;height:22px;display:block}" +
    "#zcs .rebar{display:flex;align-items:center;gap:8px;padding:6px 10px 0;font-size:12px;color:#bbb}#zcs .rebar span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#zcs .rebar button{padding:2px 7px}" +
    "#zcs-toast{position:absolute;left:10px;right:10px;bottom:64px;z-index:60;background:#333;color:#fff;border-radius:8px;padding:8px 10px;font-size:12px;box-shadow:0 4px 14px rgba(0,0,0,.4)}#zcs-toast.bad{background:#5a1f22}" +
    "#zcs-restore{position:absolute;top:6px;right:44px;z-index:51;font:12px Segoe UI,sans-serif;border:0;border-radius:6px;background:#0e72ed;color:#fff;padding:4px 9px;cursor:pointer}";

  var root, restoreBtn, ui = {};
  function el(tag, cls, text) { var e = D.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  function mount() {
    var zc = zoomChat();
    if (!zc) return false;
    var host = zc.closest(".window-content") || zc.parentElement;
    if (root && host.contains(root)) return true;
    if (!D.getElementById("zcs-css")) { var st = el("style"); st.id = "zcs-css"; st.textContent = CSS; D.head.appendChild(st); }
    if (getComputedStyle(host).position === "static") host.style.position = "relative";
    root = el("div"); root.id = "zcs";
    restoreBtn = el("button", null, "Split view"); restoreBtn.id = "zcs-restore";
    restoreBtn.onclick = function () { S.on = true; save(); render(); fillGaps(); };
    host.appendChild(root); host.appendChild(restoreBtn);
    // Keep typing here from triggering Zoom's keyboard shortcuts.
    ["keydown", "keyup", "keypress"].forEach(function (t) { root.addEventListener(t, function (e) { e.stopPropagation(); }); });
    render();
    sweep();
    return true;
  }

  function render() {
    if (!root) return;
    root.hidden = !S.on; restoreBtn.hidden = S.on;
    if (!S.on) return;
    var keepDraft = ui.box ? ui.box.value : "";
    var keepConv = ui.conv;
    var caret = ui.box && D.activeElement === ui.box ? [ui.box.selectionStart, ui.box.selectionEnd] : null;
    // Stay put if they've scrolled up; otherwise follow the newest message.
    var old = root.querySelector(".scroll");
    var keepTop = old && S.open && keepConv === S.open && old.scrollHeight - old.scrollTop - old.clientHeight > 40 ? old.scrollTop : null;
    root.textContent = "";
    var top = el("div", "top");
    if (S.open) {
      var back = el("button", "back", "‹ Chats"); back.onclick = function () { S.open = null; S.reply = S.pick = null; render(); };
      top.append(back);
    }
    var c = convs();
    var title = S.open ? (S.open === "all" ? "Everyone" : ((c.dms.filter(function (x) { return x.key === S.open; })[0] || {}).name || "Direct messages")) : "Meeting chat";
    var tb = el("b", null, title);
    if (S.open && S.open !== "all") pinnable(tb, title);
    top.append(tb);
    var zv = el("button", null, "Zoom view"); zv.title = "Show Zoom's original chat"; zv.onclick = function () { S.on = false; save(); render(); };
    top.append(zv);
    root.append(top);
    if (!S.open) renderList(c); else renderThread(S.open, keepConv === S.open ? keepDraft : "");
    if (keepTop != null) root.querySelector(".scroll").scrollTop = keepTop;
    if (caret && S.open && keepConv === S.open && ui.box) { ui.box.focus(); ui.box.setSelectionRange(caret[0], caret[1]); }
    ui.conv = S.open;
  }

  function row(o, cls) {
    var r = el("div", "row" + (cls ? " " + cls : ""));
    var tx = el("div", "tx");
    var nm = el("div", "nm", o.name || "Someone");
    if (o.key !== "all" && o.name) pinnable(nm, o.name);
    tx.append(nm);
    var pv = o.last ? (mine(o.last) ? "You: " : (o.key === "all" ? o.last.from + ": " : "")) + o.last.text : "No messages yet";
    tx.append(el("div", "pv", pv));
    r.append(tx);
    if (o.last) r.append(el("span", "tm", o.last.time));
    if (o.unread) r.append(el("span", "badge", String(o.unread)));
    // Wait a moment before opening, so a double-click on the name pins instead.
    r.onclick = function () { clearTimeout(r.t); r.t = setTimeout(function () { S.open = o.key; render(); }, 240); };
    r.ondblclick = function () { clearTimeout(r.t); };
    return r;
  }

  function renderList(c) {
    var sc = el("div", "scroll");
    sc.append(row(c.all, "everyone"));
    sc.append(el("div", "sec", "Direct messages"));
    if (!c.dms.length) sc.append(el("div", "empty", "No direct messages yet. When someone messages you privately, they'll get their own conversation here."));
    c.dms.forEach(function (o) { sc.append(row(o)); });
    root.append(sc);
  }

  function emojiBtn(e, fn) {
    var b = el("button"); b.title = e.name; b.onclick = fn;
    if (e.src) { var i = el("img"); i.src = e.src; i.alt = e.name; b.append(i); } else b.append(D.createTextNode(e.name));
    return b;
  }

  function renderThread(conv, draft) {
    var ms = list(conv);
    var sc = el("div", "scroll"), th = el("div", "thread");
    var prev = null;
    ms.forEach(function (m) {
      var me = mine(m);
      var showWho = !prev || prev.fromId !== m.fromId || prev.time !== m.time;
      if (showWho) {
        var w = el("div", "who" + (me ? " me" : ""));
        if (!me) { var wb = el("b", null, m.from); pinnable(wb, m.from); w.append(wb); w.append(D.createTextNode(" · " + m.time)); }
        else w.textContent = "You · " + m.time;
        th.append(w);
      }
      var side = me ? " me" : "", start = m.root && S.msgs[m.root];
      if (start) th.append(el("div", "quote" + side, "↩ " + (mine(start) ? "You" : start.from) + ": " + start.text));
      var line = el("div", "line" + side), acts = el("div", "acts");
      var rx = el("button", null, "☺"); rx.title = "Add reaction"; rx.setAttribute("aria-label", "Add reaction");
      rx.onclick = function () { openPicker(m.id); };
      var rp = el("button", null, "↩"); rp.title = "Reply to this message"; rp.setAttribute("aria-label", "Reply to this message");
      rp.onclick = function () { S.reply = { conv: conv, id: m.id }; render(); if (ui.box) ui.box.focus(); };
      acts.append(rx, rp);
      line.append(el("div", "msg" + side, m.text), acts);
      line.style.alignSelf = me ? "flex-end" : "flex-start";
      th.append(line);
      if (S.pick && S.pick.id === m.id) {
        var pk = el("div", "pick" + side);
        S.pick.choices.forEach(function (c) { pk.append(emojiBtn(c, function () { react(m.id, c); })); });
        if (S.pick.more) { var mo = el("button", null, "More…"); mo.title = "Open Zoom's full emoji picker"; mo.onclick = function () { moreReactions(m.id); }; pk.append(mo); }
        th.append(pk);
      }
      if (m.reacts && m.reacts.length) {
        var rs = el("div", "reacts" + side);
        m.reacts.forEach(function (r) {
          var b = emojiBtn(r, function () { toggleReaction(m.id, r); });
          b.append(D.createTextNode(String(r.n)));
          if (r.me) b.className = "on";
          rs.append(b);
        });
        th.append(rs);
      }
      prev = m;
    });
    if (!ms.length) th.append(el("div", "empty", "No messages yet."));
    sc.append(th);
    root.append(sc);
    var last = ms.slice(-1)[0];
    if (last && root.offsetParent !== null) S.seen[conv] = Math.max(S.seen[conv] || 0, ms.reduce(function (a, m) { return Math.max(a, m.seq); }, 0));
    var to = el("div", "to");
    to.append(D.createTextNode("Sending to: "));
    to.append(el("b", null, conv === "all" ? "Everyone" : (last ? partnerName(last) : "")));
    if (conv !== "all") to.append(D.createTextNode(" (private)"));
    root.append(to);
    var target = S.reply && S.reply.conv === conv ? S.msgs[S.reply.id] : null;
    if (target) {
      var bar = el("div", "rebar");
      bar.append(el("span", null, "↩ Replying to " + (mine(target) ? "yourself" : target.from) + ": " + target.text));
      var x = el("button", null, "✕"); x.title = "Cancel reply"; x.setAttribute("aria-label", "Cancel reply"); x.onclick = function () { S.reply = null; render(); };
      bar.append(x); root.append(bar);
    }
    var f = el("form");
    var box = el("textarea"); box.rows = 1;
    if (S.sending) { /* keep the Send button disabled while a send is in progress */ } box.placeholder = target ? "Write a reply…" : conv === "all" ? "Message everyone…" : "Private message…"; box.value = draft || "";
    var btn = el("button", "send", S.sending ? "Sending…" : "Send"); btn.type = "submit"; btn.disabled = !!S.sending;
    var err = el("div", "err", S.err && S.errConv === conv ? S.err : "");
    f.append(box, btn);
    root.append(f, err);
    ui.box = box;
    box.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } });
    f.onsubmit = function (e) {
      e.preventDefault();
      var t = box.value.trim();
      if (!t || S.sending) return;
      S.sending = true; btn.disabled = true; err.textContent = ""; S.err = "";
      var replyTo = S.reply && S.reply.conv === conv ? S.reply.id : null;
      job(function () { return replyTo ? sendReply(replyTo, t) : send(conv, t); }).then(function () { S.reply = null; if (ui.box && ui.box.value.trim() === t) ui.box.value = ""; })
        .catch(function (x) { S.err = x.message || String(x); S.errConv = conv; var e2 = root.querySelector(".err"); if (e2) e2.textContent = S.err; })
        .then(function () { S.sending = false; btn.disabled = false; setTimeout(function () { scan(); render(); fillGaps(); var b = root.querySelector("textarea"); if (b) b.focus(); }, 300); });
    };
    sc.scrollTop = sc.scrollHeight;
    if (D.activeElement === D.body || !D.activeElement) setTimeout(function () { box.focus(); }, 0);
  }

  // ---------- start ----------
  var mo = new MutationObserver(function () {
    clearTimeout(mo.t);
    mo.t = setTimeout(function () {
      if (!D.querySelector(".footer-chat-button")) return;
      mount();
      var had = S.order.length;
      scan();
      if (S.order.length !== had && S.on && !S.open) render();
    }, 150);
  });
  function start() {
    if (!D.body) return setTimeout(start, 500);
    mo.observe(D.body, { childList: true, subtree: true });
    mount(); // in case the chat is already open
  }
  start();
  window.__zcs = { version: VERSION, state: S, sweep: sweep };
})();
