import { describe, expect, test } from "vitest";
import { prepareHtml, sanitizeHtml } from "./sanitize";

describe("sanitizeHtml", () => {
  test("drops scripts, event handlers, and javascript urls", () => {
    const dirty = [
      "<p onclick=\"alert(1)\">Hi</p>",
      "<script>alert(1)</script>",
      "<a href=\"javascript:alert(1)\">x</a>",
      "<img src=\"https://tracker.example/pixel.gif\" onerror=\"steal()\" />",
    ].join("");
    const clean = sanitizeHtml(dirty);
    expect(clean.toLowerCase()).not.toContain("<script");
    expect(clean.toLowerCase()).not.toContain("onclick");
    expect(clean.toLowerCase()).not.toContain("onerror");
    expect(clean.toLowerCase()).not.toContain("javascript:");
    expect(clean).toContain("<p>Hi</p>");
  });

  test("strips image sources unless remote images are requested", () => {
    const html = '<p>Hi</p><img src="https://tracker.example/a.gif" srcset="https://tracker.example/a.gif 2x" />';
    expect(prepareHtml(html, false)).not.toContain("tracker.example");
    expect(prepareHtml(html, true)).toContain("https://tracker.example/a.gif");
  });
});
