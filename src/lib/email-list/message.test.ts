import { describe, expect, it } from "vitest";
import { UNSUBSCRIBE_PLACEHOLDER } from "../design/email";
import { UNSUBSCRIBE_TAG } from "../design/email-doc";
import { campaignMessage, fillUnsubscribe, footerHtml, footerText, listHeaders } from "./message";

const UNSUB = "https://app.example.com/unsubscribe/u.abc.def";
const ONE_CLICK = "https://app.example.com/api/list/unsubscribe/u.abc.def";
const FACTS = {
  senderName: "Tiernan Alexander",
  mailingAddress: "12 Clay Street\nPhiladelphia, PA 19103",
  unsubscribeUrl: UNSUB,
};

describe("listHeaders", () => {
  it("gives the one-click unsubscribe pair", () => {
    expect(listHeaders(ONE_CLICK)).toEqual([
      { Name: "List-Unsubscribe", Value: `<${ONE_CLICK}>` },
      { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
    ]);
  });

  it("refuses an address that isn't https", () => {
    expect(() => listHeaders("http://app.example.com/x")).toThrow();
    expect(() => listHeaders("mailto:me@example.com")).toThrow();
    expect(() => listHeaders("https://a.example.com/x>, <https://b")).toThrow();
  });
});

describe("footer", () => {
  it("says why, where from, and how to stop, in HTML and text", () => {
    const html = footerHtml(FACTS);
    expect(html).toContain("joined Tiernan Alexander's list");
    expect(html).toContain("12 Clay Street<br>Philadelphia, PA 19103");
    expect(html).toContain(`href="${UNSUB}"`);
    expect(html).toContain(">Unsubscribe</a>");
    const text = footerText(FACTS);
    expect(text).toContain("12 Clay Street\nPhiladelphia, PA 19103");
    expect(text).toContain(`Unsubscribe: ${UNSUB}`);
  });

  it("says it's about their class for class news", () => {
    expect(footerHtml({ ...FACTS, classNews: true })).toContain(
      "booked on a class with Tiernan Alexander",
    );
  });

  it("escapes what a person typed", () => {
    const html = footerHtml({
      ...FACTS,
      senderName: "<script>x</script>",
      mailingAddress: '1 "Main" St <b>',
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;script&gt;");
  });
});

describe("fillUnsubscribe", () => {
  it("fills either marker, wherever the designer left it", () => {
    const html = `<a href="${UNSUBSCRIBE_TAG}">a</a><a href="${UNSUBSCRIBE_PLACEHOLDER}">b</a>`;
    const filled = fillUnsubscribe(html, UNSUB);
    expect(filled).toBe(`<a href="${UNSUB}">a</a><a href="${UNSUB}">b</a>`);
  });
});

describe("campaignMessage", () => {
  const html = `<!doctype html><html><head><title>t</title></head><body><p>New mugs are in.</p><a href="${UNSUBSCRIBE_TAG}">Unsubscribe</a></body></html>`;

  it("builds the reader's own HTML, text and headers", () => {
    const message = campaignMessage({
      ...FACTS,
      html,
      previewText: "Glazes for spring",
      oneClickUrl: ONE_CLICK,
    });
    expect(message.html).not.toContain(UNSUBSCRIBE_TAG);
    expect(message.html).toContain(`href="${UNSUB}"`);
    // Preview line right after <body>, footer right before </body>.
    expect(message.html.indexOf("Glazes for spring")).toBeLessThan(
      message.html.indexOf("New mugs are in."),
    );
    expect(message.html.indexOf("12 Clay Street")).toBeGreaterThan(
      message.html.indexOf("New mugs are in."),
    );
    expect(message.html.trim().endsWith("</body></html>")).toBe(true);
    expect(message.text).toContain("New mugs are in.");
    expect(message.text).toContain(`Unsubscribe: ${UNSUB}`);
    expect(message.text).toContain("Philadelphia, PA 19103");
    expect(message.text).not.toContain("<");
    expect(message.text).not.toContain("Glazes for spring");
    expect(message.headers).toEqual(listHeaders(ONE_CLICK));
  });

  it("still carries the footer when the HTML has no body", () => {
    const message = campaignMessage({
      ...FACTS,
      html: "<p>Hello</p>",
      previewText: "",
      oneClickUrl: ONE_CLICK,
    });
    expect(message.html.startsWith("<p>Hello</p>")).toBe(true);
    expect(message.html).toContain(">Unsubscribe</a>");
  });
});
