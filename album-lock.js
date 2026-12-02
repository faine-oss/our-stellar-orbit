const form = document.getElementById('album-unlock');
const input = document.getElementById('album-passphrase');
const submit = document.getElementById('album-unlock-submit');
const status = document.getElementById('album-lock-status');
const saltLength = 16;
const ivLength = 12;
const headerLength = saltLength + ivLength;
let encryptedAlbum;

async function fetchAlbum() {
  const response = await fetch(new URL('assets/album-v2.bin', import.meta.url));
  if (!response.ok) throw new Error('Album request failed');
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length <= headerLength + 16) throw new Error('Invalid encrypted album');
  return bytes;
}

async function decryptAlbum(bytes, passphrase) {
  const secret = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes.subarray(0, saltLength), iterations: 600000 },
    secret, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
  return crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.subarray(saltLength, headerLength) },
    key, bytes.subarray(headerLength),
  );
}

function readAlbum(buffer) {
  const bytes = new Uint8Array(buffer);
  const manifestLength = new DataView(buffer).getUint32(0);
  let offset = 4 + manifestLength;
  if (offset > bytes.length) throw new Error('Invalid album manifest');
  const { html, photos } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, offset)));
  const totalPhotoBytes = photos.reduce((total, photo) => total + photo.length, 0);
  if (offset + totalPhotoBytes !== bytes.length) throw new Error('Invalid album data');
  return {
    html,
    photos: photos.map(({ length, ...photo }) => {
      const src = URL.createObjectURL(new Blob([bytes.subarray(offset, offset + length)], { type: 'image/webp' }));
      offset += length;
      return { ...photo, src };
    }),
  };
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.async = false;
    script.src = src;
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
}

async function enterSite({ html, photos }) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  await Promise.all([...page.head.querySelectorAll('script[src]')].map(script => loadScript(script.getAttribute('src'))));
  const start = window.startStellarOrbit;
  if (typeof start !== 'function') throw new Error('Site did not initialize');
  document.body.replaceChildren(...page.body.childNodes);
  start(photos);
  document.querySelector('.site-nav button')?.focus({ preventScroll: true });
}

function setBusy(busy) {
  input.disabled = busy;
  submit.disabled = busy;
  form.setAttribute('aria-busy', String(busy));
}

async function unlock(event) {
  event.preventDefault();
  const passphrase = input.value.trim();
  if (!passphrase || submit.disabled) return;
  input.value = '';
  setBusy(true);
  status.textContent = encryptedAlbum ? '正在解锁…' : '正在下载加密相册…';
  let album;
  try {
    encryptedAlbum ??= await fetchAlbum();
    status.textContent = '正在解锁…';
    album = readAlbum(await decryptAlbum(encryptedAlbum, passphrase));
  } catch (error) {
    status.textContent = error.name === 'OperationError'
      ? '口令不正确，或者相册文件已损坏。'
      : '相册暂时无法加载，请稍后重试。';
    setBusy(false);
    input.focus();
    return;
  }

  try {
    await enterSite(album);
    encryptedAlbum = undefined;
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) album.photos.forEach(photo => URL.revokeObjectURL(photo.src));
    });
  } catch {
    album.photos.forEach(photo => URL.revokeObjectURL(photo.src));
    document.body.replaceChildren(form.closest('.album-lock'));
    status.textContent = '页面未能打开，请刷新后重试。';
  }
}

if (globalThis.crypto?.subtle) {
  input.disabled = false;
  submit.disabled = false;
  form.addEventListener('submit', unlock);
} else {
  status.textContent = '请使用支持相册解密的浏览器打开 HTTPS 链接。';
}
