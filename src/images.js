import { mkdirSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

const TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// Card pictures live next to the database, e.g. data/cards/1234.png.
// (Discord's own attachment links expire, so the bot keeps its own copy.)
export const imageDir = () => join(dirname(config.dbPath), 'cards');
export const imagePath = (file) => join(imageDir(), file);

/** Check an uploaded attachment. Returns an error message, or null if it's fine. */
export function checkAttachment(att) {
  const type = (att.contentType || '').split(';')[0];
  if (!TYPES[type]) return 'Please attach a picture (PNG, JPG, WEBP or GIF).';
  if (att.size > MAX_IMAGE_BYTES) return 'That picture is too big. Please keep it under 8 MB.';
  return null;
}

/** Download an attachment and return the stored file name. */
export async function saveAttachment(att) {
  const res = await fetch(att.url);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_IMAGE_BYTES) throw new Error('image too big');
  mkdirSync(imageDir(), { recursive: true });
  const file = `${randomUUID()}.${TYPES[(att.contentType || '').split(';')[0]]}`;
  writeFileSync(imagePath(file), buf);
  return file;
}

export function deleteImage(file) {
  if (!file) return;
  try { if (existsSync(imagePath(file))) unlinkSync(imagePath(file)); } catch { /* ignore */ }
}

export const hasImage = (file) => !!file && existsSync(imagePath(file));
