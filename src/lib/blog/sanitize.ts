import sanitizeHtml from "sanitize-html";

// Sanitize HTML from the blog editor (TipTap output) before rendering with
// dangerouslySetInnerHTML. Allowlist covers standard rich text + YouTube and
// Instagram iframe embeds (added in the TipTap step).
// Uses sanitize-html (pure JS parser) rather than DOMPurify + jsdom: jsdom's
// ESM dependencies fail to load in the Vercel runtime, which 500'd every blog
// page rendered on demand (unknown slugs, posts published after a deploy).
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    "img",
    "iframe",
    "h1",
    "h2",
  ],
  allowedAttributes: {
    a: ["href", "name", "target", "rel"],
    img: ["src", "srcset", "alt", "title", "width", "height", "loading", "class"],
    iframe: ["src", "width", "height", "allow", "allowfullscreen", "frameborder", "scrolling", "title"],
  },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesAppliedToAttributes: ["href", "src"],
  allowProtocolRelative: false,
  // Iframes only for YouTube and Instagram embeds; anything else is dropped.
  allowedIframeHostnames: [
    "www.youtube.com",
    "youtube.com",
    "www.youtube-nocookie.com",
    "youtube-nocookie.com",
    "www.instagram.com",
    "instagram.com",
  ],
};

export function sanitizeBlogHtml(html: unknown): string {
  if (typeof html !== "string" || !html) return "";
  try {
    return sanitizeHtml(html, OPTIONS);
  } catch (err) {
    // Never 500 the page for a bad section; log so we can see it in Vercel.
    console.error("[sanitizeBlogHtml] threw on input:", {
      length: html.length,
      preview: html.slice(0, 200),
      error: err instanceof Error ? err.message : String(err),
    });
    return "";
  }
}
