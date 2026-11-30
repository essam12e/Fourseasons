/**
 * Every CSS selector / DOM assumption about WhatsApp Web lives here so a UI
 * change in WhatsApp means editing one file. Selectors use stable attributes
 * (data-id, data-icon, roles, ids) rather than generated class names.
 */
export const SEL = {
  chatList: '#pane-side',
  qrCode: 'canvas[aria-label], [data-ref] canvas, div[data-ref]',
  mainPanel: '#main',
  headerTitle: '#main header span[dir="auto"], #main header [title]',
  messageRow: '[data-id]',
  messageImage: 'img[src^="blob:"]',
  thumbnailImage: 'img[src^="data:image"]',
  caption: 'span.selectable-text, [data-testid="image-caption"], .copyable-text span[dir]',
  prePlainText: '[data-pre-plain-text]',
  downloadButton: '[data-icon="media-download"], [data-icon="download"], [data-icon*="download"]',
  loading: '[role="progressbar"], [data-icon="loading"], svg[class*="spinner"]',
  startOfChat: '[data-icon*="lock"], [data-testid*="encryption"]',
  sticker: '[data-testid*="sticker"], [aria-label*="sticker" i], [aria-label*="ملصق"]',
} as const;
