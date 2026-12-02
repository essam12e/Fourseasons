/**
 * DOM fallback adapter – used when WA-JS is unavailable (WhatsApp changed its
 * internals and WA-JS has not been updated yet).
 *
 * Limitations (documented in README):
 *  - only the chat currently open in the WhatsApp UI can be observed/scanned;
 *  - message timestamps are approximated (DOM has no reliable epoch time);
 *  - the original image is the full-resolution blob WhatsApp renders after it
 *    downloads the media; blurred `data:` thumbnails are NEVER saved – if only a
 *    thumbnail is present, the adapter clicks WhatsApp's own download button and
 *    waits for the full image, otherwise the task fails as "original unavailable"
 *    and is retried later;
 *  - stickers are skipped.
 */
import type { ChatInfo, WaConnectionState, WaMessage } from "../../types";
import { parseMsgKey } from "../protocol";
import { SEL } from "./dom-selectors";
import { normalizeDigits } from "../../utils/text";

function waitFor<T>(
  fn: () => T | null | undefined,
  timeoutMs: number,
  intervalMs = 250,
): Promise<T | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const v = fn();
      if (v) return resolve(v);
      if (Date.now() - started > timeoutMs) return resolve(null);
      setTimeout(tick, intervalMs);
    };
    tick();
  });
}

export class DomAdapter {
  private mainEl: Element | null = null;
  private observer: MutationObserver | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private knownIds = new Set<string>();
  /** Rows already in the chat when it was opened (history, never "new"). */
  private baselineIds = new Set<string>();
  private baselineLast: Element | null = null;
  private orderCounter = 0;

  constructor(
    private readonly onMessage: (m: WaMessage) => void,
    private readonly onActiveChat: (c: ChatInfo | null) => void,
  ) {}

  connectionState(): WaConnectionState {
    if (document.querySelector(SEL.chatList)) return "connected";
    if (document.querySelector(SEL.qrCode)) return "qr";
    return "loading";
  }

  start(): void {
    if (this.pollTimer) return;
    // Cheap 1s poll only to detect that WhatsApp swapped the #main panel
    // (chat switch). Message detection itself is a scoped MutationObserver.
    this.pollTimer = setInterval(() => this.attach(), 1000);
    this.attach();
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.observer?.disconnect();
    this.observer = null;
    this.mainEl = null;
  }

  private attach(): void {
    const main = document.querySelector(SEL.mainPanel);
    if (main === this.mainEl) return;
    this.observer?.disconnect();
    this.mainEl = main;
    this.knownIds = new Set();
    if (!main) {
      this.onActiveChat(null);
      return;
    }
    // Rows present at attach time are history, not new messages.
    const initialRows = [...main.querySelectorAll(SEL.messageRow)];
    for (const row of initialRows)
      this.knownIds.add(row.getAttribute("data-id") ?? "");
    this.baselineIds = new Set(this.knownIds);
    this.baselineLast = initialRows[initialRows.length - 1] ?? null;
    this.onActiveChat(this.activeChat());
    this.observer = new MutationObserver((mutations) => {
      for (const mu of mutations) {
        for (const node of mu.addedNodes) {
          if (!(node instanceof Element)) continue;
          const rows = node.matches(SEL.messageRow)
            ? [node]
            : [...node.querySelectorAll(SEL.messageRow)];
          for (const row of rows) this.onRowAdded(row);
        }
      }
    });
    this.observer.observe(main, { childList: true, subtree: true });
  }

  private onRowAdded(row: Element): void {
    const id = row.getAttribute("data-id");
    if (!id || this.knownIds.has(id)) return;
    this.knownIds.add(id);
    // Only rows appended at the bottom are new incoming messages (rows inserted
    // at the top come from scrolling history).
    const all = this.mainEl?.querySelectorAll(SEL.messageRow);
    const last = all && all[all.length - 1];
    if (last !== row) return;
    const msg = this.parseRow(row, Math.floor(Date.now() / 1000));
    if (msg) this.onMessage(msg);
  }

  /**
   * Messages that arrived after the chat was opened, parsed NOW (the image and
   * caption are fully rendered by then – at insertion time WhatsApp often shows
   * only a placeholder). Rows loaded by scrolling up are excluded: a row counts
   * only if it is below the last row that was there when the chat was opened,
   * or if WhatsApp's own time stamp on it can be read (the engine then checks it).
   */
  newRows(chatId: string): WaMessage[] {
    this.attach();
    const out: WaMessage[] = [];
    const anchor = this.baselineLast?.isConnected ? this.baselineLast : null;
    for (const row of this.visibleRows(chatId)) {
      const id = row.getAttribute("data-id") ?? "";
      if (!id || this.baselineIds.has(id)) continue;
      const below = anchor
        ? !!(
            anchor.compareDocumentPosition(row) &
            Node.DOCUMENT_POSITION_FOLLOWING
          )
        : !this.baselineLast;
      const ts = this.parseTimestamp(row);
      if (!below && ts === null) continue;
      const m = this.parseRow(row, Math.floor(Date.now() / 1000));
      if (m) out.push(m);
    }
    return out;
  }

  activeChat(): ChatInfo | null {
    const main = document.querySelector(SEL.mainPanel);
    if (!main) return null;
    const row = main.querySelector(SEL.messageRow);
    const key = row ? parseMsgKey(row.getAttribute("data-id") ?? "") : null;
    if (!key) return null;
    const title = main.querySelector(SEL.headerTitle);
    const name =
      title?.getAttribute("title") || title?.textContent || key.remote;
    return {
      id: key.remote,
      name: name.trim(),
      isGroup: key.remote.endsWith("@g.us"),
    };
  }

  parseRow(row: Element, fallbackTs: number): WaMessage | null {
    const id = row.getAttribute("data-id");
    const key = id ? parseMsgKey(id) : null;
    if (!id || !key) return null;
    const isSticker = !!row.querySelector(SEL.sticker);
    const img = row.querySelector<HTMLImageElement>(SEL.messageImage);
    const thumb = row.querySelector<HTMLImageElement>(SEL.thumbnailImage);
    const isImage =
      !isSticker &&
      !!(
        img ||
        (thumb && row.querySelector(SEL.downloadButton)) ||
        (thumb && thumb.width > 80)
      );
    let caption = "";
    if (isImage) {
      const capEl = row.querySelector(SEL.caption);
      caption =
        (capEl as HTMLElement | null)?.innerText ?? capEl?.textContent ?? "";
    }
    return {
      id,
      chatId: key.remote,
      fromMe: key.fromMe,
      timestamp: this.parseTimestamp(row) ?? fallbackTs,
      order: ++this.orderCounter,
      type: isImage ? "image" : "other",
      isImage,
      caption: caption.trim(),
    };
  }

  /** "[19:30, 30/11/2026] Name: " → epoch seconds (best effort; day/month order is locale-dependent). */
  private parseTimestamp(row: Element): number | null {
    const raw = row
      .querySelector(SEL.prePlainText)
      ?.getAttribute("data-pre-plain-text");
    return raw ? parsePrePlainTime(raw) : null;
  }

  visibleRows(chatId: string): Element[] {
    const main = document.querySelector(SEL.mainPanel);
    if (!main) return [];
    return [...main.querySelectorAll(SEL.messageRow)].filter(
      (r) => parseMsgKey(r.getAttribute("data-id") ?? "")?.remote === chatId,
    );
  }

  async downloadMedia(msgId: string): Promise<ArrayBuffer> {
    return downloadRowMedia(msgId);
  }
}

/** "[19:30, 30/11/2026] Name: " / "[٨:٠٣ م، ١‏/١٢‏/٢٠٢٦] الاسم: " → epoch seconds (best effort). */
export function parsePrePlainTime(raw: string): number | null {
  const pre = normalizeDigits(raw)
    .replace(/[\u200e\u200f\u061c]/g, "")
    .replace(/،/g, ",");
  const m =
    /\[(\d{1,2}):(\d{2})(?:\s*([AP]\.?M\.?|ص|م))?\s*,\s*(\d{1,4})[./-](\d{1,2})[./-](\d{1,4})\]/i.exec(
      pre,
    );
  if (!m) return null;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (/^(p|م)/i.test(m[3]) ? 12 : 0);
  const a = Number(m[4]),
    b = Number(m[5]),
    c = Number(m[6]);
  let y: number, mo: number, d: number;
  if (a > 31) [y, mo, d] = [a, b, c];
  else {
    y = c < 100 ? 2000 + c : c;
    // Prefer day/month (most locales); swap if impossible.
    [d, mo] = b > 12 ? [b, a] : [a, b];
  }
  const t = new Date(y, mo - 1, d, h, Number(m[2])).getTime();
  return Number.isFinite(t) ? Math.floor(t / 1000) : null;
}

async function downloadRowMedia(msgId: string): Promise<ArrayBuffer> {
  const row = document.querySelector(`[data-id="${CSS.escape(msgId)}"]`);
  if (!row)
    throw new Error(
      "original unavailable: message is not rendered (open the chat and scroll to it)",
    );
  let img = row.querySelector<HTMLImageElement>(SEL.messageImage);
  if (!img) {
    const btn = row.querySelector(SEL.downloadButton);
    const clickable = (btn?.closest('button, [role="button"]') ??
      btn) as HTMLElement | null;
    clickable?.click();
    img = await waitFor(
      () => row.querySelector<HTMLImageElement>(SEL.messageImage),
      20_000,
    );
  }
  if (!img)
    throw new Error("original unavailable: only a thumbnail is available");
  const res = await fetch(img.src);
  if (!res.ok) throw new Error(`media fetch failed ${res.status}`);
  return res.arrayBuffer();
}
