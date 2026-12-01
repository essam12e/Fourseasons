/**
 * Opened by the dashboard in a background tab: posts the product picture to
 * Google Lens exactly like a manual upload (multipart form, the user's own
 * browser session – no API key, no third-party service). The dashboard then
 * reads candidate product names from the results page.
 */
import { openDatabase, Repository } from '../storage/database/db';
import { KV_WEB_SEARCH_IMAGE } from '../storage/database/keys';

export const LENS_UPLOAD_URL = 'https://lens.google.com/v3/upload';

async function main(): Promise<void> {
  const repo = new Repository(await openDatabase());
  const img = await repo.getKv<{ bytes: ArrayBuffer; mime: string; requestId: string }>(KV_WEB_SEARCH_IMAGE);
  const requestId = location.hash.slice(1);
  if (!img || img.requestId !== requestId) {
    document.getElementById('msg')!.textContent = 'لم يتم العثور على الصورة.';
    return;
  }
  const form = document.createElement('form');
  form.method = 'POST';
  form.enctype = 'multipart/form-data';
  form.action = `${LENS_UPLOAD_URL}?hl=ar&re=df&ep=gisbubb&st=${Date.now()}`;
  const input = document.createElement('input');
  input.type = 'file';
  input.name = 'encoded_image';
  const dt = new DataTransfer();
  dt.items.add(new File([img.bytes], img.mime === 'image/png' ? 'product.png' : 'product.jpg', { type: img.mime }));
  input.files = dt.files;
  form.appendChild(input);
  document.body.appendChild(form);
  form.submit();
}

void main();
