/**
 * Normalise WA-JS message objects (MsgModel or serialised RawMessage) into
 * our stable `WaMessage` shape. Defensive on purpose: WhatsApp renames
 * internals regularly, and a missing field must never crash the observer.
 */
import type { ChatInfo, WaMessage } from '../../types';
import { base64HashToHex } from '../../utils/bytes';
import { parseMsgKey } from '../protocol';

type AnyObj = Record<string, any>;

function serializeWid(w: unknown): string | undefined {
  if (!w) return undefined;
  if (typeof w === 'string') return w;
  const o = w as AnyObj;
  if (typeof o._serialized === 'string') return o._serialized;
  if (typeof o.toString === 'function') {
    const s = o.toString();
    if (s && s !== '[object Object]') return s;
  }
  return undefined;
}

export function normalizeWppMessage(input: unknown): WaMessage | null {
  if (!input || typeof input !== 'object') return null;
  const m = input as AnyObj;
  const idObj = m.id;
  const id = serializeWid(idObj);
  if (!id) return null;
  const key = parseMsgKey(id);
  const chatId = serializeWid(idObj?.remote) ?? key?.remote ?? serializeWid(m.chatId) ?? serializeWid(m.from);
  if (!chatId) return null;
  const fromMe = typeof idObj?.fromMe === 'boolean' ? idObj.fromMe : key?.fromMe ?? !!m.fromMe;
  const type = String(m.type ?? 'unknown');
  const mimetype = typeof m.mimetype === 'string' ? m.mimetype : undefined;
  const isImage = type === 'image' || (type === 'document' && !!mimetype && mimetype.startsWith('image/'));
  // Only the image's OWN caption. For image messages `body` can hold a base64 thumbnail – never use it.
  const caption = isImage ? (typeof m.caption === 'string' ? m.caption : '') : '';
  return {
    id,
    chatId,
    fromMe,
    timestamp: Number(m.t ?? m.timestamp ?? 0) || 0,
    type,
    isImage,
    mimetype,
    caption,
    mediaHash: base64HashToHex(m.filehash),
    size: typeof m.size === 'number' ? m.size : undefined,
    filename: typeof m.filename === 'string' ? m.filename : undefined,
  };
}

export function normalizeChat(input: unknown): ChatInfo | null {
  if (!input || typeof input !== 'object') return null;
  const c = input as AnyObj;
  const id = serializeWid(c.id);
  if (!id) return null;
  const name =
    c.formattedTitle || c.name || c.contact?.name || c.contact?.pushname || c.contact?.formattedName || id.split('@')[0] || id;
  return { id, name: String(name), isGroup: id.endsWith('@g.us') || !!c.isGroup };
}
