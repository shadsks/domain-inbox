const BLOCK_TAGS = "script|style|iframe|object|embed|link|meta|base|form|svg";

/**
 * Conservative HTML cleanup for message bodies shown in a sandboxed frame.
 * This is not a general HTML sanitizer; the frame is also sandboxed with
 * scripts disabled.
 */
export function sanitizeHtml(input: string): string {
  let html = input.replace(/<!--[\s\S]*?-->/g, "");
  const block = new RegExp(`<(${BLOCK_TAGS})\\b[^>]*>[\\s\\S]*?<\\/\\1>`, "gi");
  let previous = "";
  while (html !== previous) {
    previous = html;
    html = html.replace(block, "");
  }
  html = html.replace(new RegExp(`<(${BLOCK_TAGS})\\b[^>]*\\/?>`, "gi"), "");
  html = html.replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  html = html.replace(
    /\s(href|src|action)\s*=\s*(['"])\s*(javascript|vbscript|data):[^'"]*\2/gi,
    "",
  );
  html = html.replace(/\s(href|src|action)\s*=\s*(javascript|vbscript|data):[^\s>]*/gi, "");
  return html;
}

export function prepareHtml(html: string, loadImages: boolean): string {
  const clean = sanitizeHtml(html);
  if (loadImages) return clean;
  return clean
    .replace(/\ssrcset\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(/\ssrc\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, ' src=""');
}
