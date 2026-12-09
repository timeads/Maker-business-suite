/**
 * The script the measuring frame runs over a Stitch page (served by
 * /api/emails/stitch/[id]/frame under its own nonce, in a sandboxed frame
 * with no way to reach the network but fonts, pictures and Tailwind). Once
 * the page has its fonts and styles, it walks the page and posts what it
 * measured (measured.ts) to the window that opened it, which checks that
 * the message came from its own frame. It reads; it changes nothing.
 */
export const WALKER_SCRIPT = String.raw`(function () {
  var MAX = 4000, count = 0;
  function px(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function rect(r) { return [r.left + scrollX, r.top + scrollY, r.width, r.height]; }
  function textRect(node) {
    var range = document.createRange();
    range.selectNodeContents(node);
    var r = range.getBoundingClientRect();
    return r.width || r.height ? rect(r) : null;
  }
  function firstUrl(v) {
    var m = /url\(["']?([^"')]+)["']?\)/.exec(v || "");
    return m ? m[1] : "";
  }
  function isIcon(el) {
    var c = (el.getAttribute("class") || "");
    return /material-(symbols|icons)/.test(c);
  }
  function walk(el, depth) {
    if (++count > MAX || depth > 40) return null;
    var cs = getComputedStyle(el);
    var widths = [px(cs.borderTopWidth), px(cs.borderRightWidth), px(cs.borderBottomWidth), px(cs.borderLeftWidth)];
    var widest = 0, bc = cs.borderTopColor;
    var colors = [cs.borderTopColor, cs.borderRightColor, cs.borderBottomColor, cs.borderLeftColor];
    for (var i = 0; i < 4; i++) if (widths[i] > widest) { widest = widths[i]; bc = colors[i]; }
    var tag = el.tagName.toLowerCase();
    var out = {
      tag: tag,
      icon: isIcon(el),
      r: rect(el.getBoundingClientRect()),
      d: cs.display,
      pos: cs.position,
      vis: cs.visibility === "visible" && parseFloat(cs.opacity) > 0.05,
      s: {
        bg: cs.backgroundColor,
        bgi: firstUrl(cs.backgroundImage),
        c: cs.color,
        ff: cs.fontFamily,
        fs: px(cs.fontSize),
        fw: parseInt(cs.fontWeight, 10) || 400,
        it: cs.fontStyle === "italic",
        lh: cs.lineHeight === "normal" ? 0 : px(cs.lineHeight),
        ls: cs.letterSpacing === "normal" ? 0 : px(cs.letterSpacing),
        up: cs.textTransform === "uppercase",
        ta: cs.textAlign,
        ul: cs.textDecorationLine.indexOf("underline") >= 0,
        st: cs.textDecorationLine.indexOf("line-through") >= 0,
        br: px(cs.borderTopLeftRadius),
        bw: widest,
        bc: bc,
        bws: widths,
        pd: [px(cs.paddingTop), px(cs.paddingRight), px(cs.paddingBottom), px(cs.paddingLeft)],
        ml: /^inline/.test(cs.display) ? px(cs.marginLeft) : 0,
        mr: /^inline/.test(cs.display) ? px(cs.marginRight) : 0,
        pre: /^pre/.test(cs.whiteSpace)
      },
      k: []
    };
    if (tag === "a") out.href = el.href;
    if (tag === "img") { out.src = el.currentSrc || el.src; out.alt = el.alt || ""; }
    var hasWords = false;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        if (n.nodeValue && n.nodeValue.trim()) hasWords = true;
        var tr = n.nodeValue && n.nodeValue.trim() ? textRect(n) : null;
        if (n.nodeValue) out.k.push({ x: n.nodeValue.slice(0, 4000), r: tr || [0, 0, 0, 0] });
      } else if (n.nodeType === 1) {
        var t = n.tagName.toLowerCase();
        if (t === "script" || t === "style" || t === "noscript" || t === "template" || t === "head") continue;
        var child = walk(n, depth + 1);
        if (child) out.k.push(child);
      }
    }
    if (hasWords || el.querySelector("span,a,b,strong,em,i")) {
      var r2 = textRect(el);
      if (r2) out.tr = r2;
    }
    return out;
  }
  function fonts() {
    var list = [];
    document.querySelectorAll('link[rel="stylesheet"][href]').forEach(function (l) { list.push(l.href); });
    return list.slice(0, 20);
  }
  function pageBg() {
    var b = getComputedStyle(document.body).backgroundColor;
    if (/rgba\(0, 0, 0, 0\)|transparent/.test(b)) b = getComputedStyle(document.documentElement).backgroundColor;
    return b;
  }
  function send() {
    try {
      var tree = walk(document.body, 0);
      parent.postMessage({ type: "mbs-stitch-measure", page: { tree: tree, fonts: fonts(), pageBg: pageBg(), width: innerWidth } }, "*");
    } catch (e) {
      parent.postMessage({ type: "mbs-stitch-measure", error: true }, "*");
    }
  }
  function ready() {
    var done = false;
    function go() { if (done) return; done = true; setTimeout(send, 400); }
    (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(go, go);
    setTimeout(go, 6000);
  }
  if (document.readyState === "complete") ready(); else addEventListener("load", ready);
})();`;
