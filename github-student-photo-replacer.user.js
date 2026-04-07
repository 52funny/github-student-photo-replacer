// ==UserScript==
// @name         GitHub Student Photo Replacer
// @namespace    http://tampermonkey.net/
// @version      4.2
// @description  选择本地图片，自动添加随机不可见数据后替换 GitHub Student 认证表单中的照片
// @match        https://education.github.com/*
// @match        https://github.com/education/*
// @match        https://github.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const TARGET_INPUT_NAME = 'dev_pack_form[photo_proof]';
  const IMG_SELECTOR = 'img[alt="screenshot"], img.width-full.height-full';

  let fileInput = null;
  let statusText = null;
  let injectedRoot = null;

  // ========== 图片处理函数 ==========

  function addRandomTrailingBytes(data) {
    const length = Math.floor(Math.random() * 48) + 16;
    const randomBytes = new Uint8Array(length);
    for (let i = 0; i < length; i++) {
      randomBytes[i] = Math.floor(Math.random() * 256);
    }
    const result = new Uint8Array(data.length + length);
    result.set(data);
    result.set(randomBytes, data.length);
    return result;
  }

  function addJpegComment(data) {
    if (data[0] !== 0xFF || data[1] !== 0xD8) {
      return addRandomTrailingBytes(data);
    }

    const comment = `RandomComment_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const commentBytes = new TextEncoder().encode(comment);
    const segmentLength = commentBytes.length + 2;

    const comSegment = new Uint8Array(segmentLength + 2);
    comSegment[0] = 0xFF;
    comSegment[1] = 0xFE;
    comSegment[2] = (segmentLength >> 8) & 0xFF;
    comSegment[3] = segmentLength & 0xFF;
    comSegment.set(commentBytes, 4);

    let pos = 2;
    while (pos < data.length - 1) {
      if (data[pos] === 0xFF && ![0x00, 0xFF, 0xD8, 0xD9].includes(data[pos + 1])) {
        break;
      }
      pos++;
    }

    const result = new Uint8Array(data.length + comSegment.length);
    result.set(data.slice(0, pos));
    result.set(comSegment, pos);
    result.set(data.slice(pos), pos + comSegment.length);
    return result;
  }

  function crc32(data) {
    let crc = 0xFFFFFFFF;
    const table = crc32.table || (crc32.table = (() => {
      const t = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) {
          c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        }
        t[i] = c;
      }
      return t;
    })());

    for (let i = 0; i < data.length; i++) {
      crc = table[(crc ^ data[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function addPngTextChunk(data) {
    if (data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4E || data[3] !== 0x47) {
      return addRandomTrailingBytes(data);
    }

    const keyword = 'Comment';
    const text = `Random_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
    const chunkData = new TextEncoder().encode(keyword + '\x00' + text);
    const crc = crc32(chunkData);

    const chunk = new Uint8Array(12 + chunkData.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, chunkData.length);
    chunk.set([0x74, 0x45, 0x58, 0x74], 4);
    chunk.set(chunkData, 8);
    view.setUint32(8 + chunkData.length, crc);

    let pos = 8;
    while (pos < data.length - 8) {
      const length = new DataView(data.buffer, data.byteOffset + pos, 4).getUint32(0);
      const chunkType = String.fromCharCode(data[pos + 4], data[pos + 5], data[pos + 6], data[pos + 7]);
      const nextPos = pos + 12 + length;
      if (chunkType === 'IHDR') {
        const result = new Uint8Array(data.length + chunk.length);
        result.set(data.slice(0, nextPos));
        result.set(chunk, nextPos);
        result.set(data.slice(nextPos), nextPos + chunk.length);
        return result;
      }
      pos = nextPos;
    }

    return addRandomTrailingBytes(data);
  }

  function processImage(arrayBuffer, fileName) {
    const data = new Uint8Array(arrayBuffer);
    const ext = fileName.split('.').pop().toLowerCase();

    if (ext === 'jpg' || ext === 'jpeg') {
      return addJpegComment(data);
    } else if (ext === 'png') {
      return addPngTextChunk(data);
    } else {
      return addRandomTrailingBytes(data);
    }
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  // ========== UI 和替换逻辑 ==========

  function injectButton(container) {
    if (!container || container.querySelector('#photo-replacer-root')) return;

    fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.style.display = 'none';

    const root = document.createElement('div');
    root.id = 'photo-replacer-root';
    root.style.cssText = `
      display: block;
      width: 100%;
      margin: 0 0 12px 0;
      padding: 0;
    `;

    const selectBtn = document.createElement('button');
    selectBtn.id = 'photo-replacer-btn';
    selectBtn.type = 'button';
    selectBtn.textContent = '📁 选择本地图片替换';
    selectBtn.style.cssText = `
      display: block;
      width: 100%;
      padding: 10px 16px;
      background: #238636;
      color: #ffffff;
      border: 1px solid rgba(255,255,255,0.2);
      border-radius: 6px;
      cursor: pointer;
      font-size: 14px;
      font-weight: 500;
      font-family: inherit;
      transition: background 0.2s;
    `;
    selectBtn.onmouseenter = () => { selectBtn.style.background = '#2ea043'; };
    selectBtn.onmouseleave = () => { selectBtn.style.background = '#238636'; };

    statusText = document.createElement('div');
    statusText.id = 'photo-replacer-status';
    statusText.style.cssText = `
      display: none;
      margin-top: 8px;
      padding: 8px 12px;
      background: rgba(0,0,0,0.8);
      color: #ffffff;
      border-radius: 4px;
      font-size: 12px;
      text-align: center;
    `;

    selectBtn.onclick = () => fileInput.click();

    fileInput.onchange = async () => {
      if (!fileInput.files.length) return;

      const file = fileInput.files[0];
      statusText.textContent = '⏳ 处理中...';
      statusText.style.display = 'block';
      statusText.style.background = 'rgba(0,0,0,0.8)';
      selectBtn.disabled = true;

      try {
        const arrayBuffer = await file.arrayBuffer();
        const processed = processImage(arrayBuffer, file.name);
        const base64 = arrayBufferToBase64(processed.buffer);

        const ext = file.name.split('.').pop().toLowerCase();
        const mimeMap = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp' };
        const mime = mimeMap[ext] || 'image/jpeg';
        const dataUri = `data:${mime};base64,${base64}`;

        replacePhoto(dataUri);
        statusText.textContent = '✅ 替换成功！';
        statusText.style.background = 'rgba(35,134,54,0.9)';
      } catch (err) {
        statusText.textContent = `❌ 失败: ${err.message}`;
        statusText.style.background = 'rgba(218,54,51,0.9)';
      } finally {
        selectBtn.disabled = false;
        setTimeout(() => { statusText.style.display = 'none'; }, 3000);
      }
    };

    root.appendChild(selectBtn);
    root.appendChild(fileInput);
    root.appendChild(statusText);
    container.prepend(root);
    injectedRoot = root;
    console.log('[Photo Replacer] ✅ 按钮已注入到弹窗中');
  }

  function replacePhoto(dataUri) {
    const img = document.querySelector(IMG_SELECTOR);
    if (img) {
      img.src = dataUri;
      img.style.objectFit = 'contain';
      console.log('[Photo Replacer] 🖼️ 图片预览已替换');
    }

    const input = document.querySelector(`input[name="${TARGET_INPUT_NAME}"]`);
    if (input) {
      let payload;
      try {
        payload = JSON.parse(input.value);
      } catch {
        payload = {
          image: '',
          metadata: { filename: 'camera.jpg', type: 'camera', mimeType: 'image/jpeg', deviceLabel: 'Replaced' },
        };
      }

      payload.image = dataUri;
      const newValue = JSON.stringify(payload);

      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      nativeSetter.call(input, newValue);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('blur', { bubbles: true }));

      console.log('[Photo Replacer] 📝 表单数据已替换');
    }
  }

  // ========== 查找弹窗容器并注入 ==========

  function isVisible(element) {
    if (!element) return false;
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }

  function findVisibleModal() {
    const candidates = Array.from(document.querySelectorAll('dialog, [role="dialog"], .Overlay, .overlay, .Modal, .modal'));
    for (const candidate of candidates) {
      if (isVisible(candidate)) {
        return candidate;
      }
    }
    return null;
  }

  function findInjectionContainer() {
    const input = document.querySelector(`input[name="${TARGET_INPUT_NAME}"]`);
    const img = document.querySelector(IMG_SELECTOR);
    const modal = findVisibleModal();

    if (modal) {
      const modalBody = modal.querySelector('.Box-body, .Overlay-body, .overlay-body, .Modal-body, .modal-body, form, section, div');
      if (modalBody && isVisible(modalBody)) {
        return modalBody;
      }
      return modal;
    }

    if (img) {
      const imageSection = img.closest('[class*="Box"]') || img.closest('[class*="body"]') || img.parentElement;
      if (imageSection) {
        return imageSection;
      }
    }

    if (input) {
      return input.parentElement || input.closest('form');
    }

    return null;
  }

  function tryInject() {
    const container = findInjectionContainer();
    if (!container) return;

    if (injectedRoot && injectedRoot.isConnected) {
      if (injectedRoot.parentElement !== container && !container.querySelector('#photo-replacer-root')) {
        injectedRoot.remove();
        injectedRoot = null;
      } else {
        return;
      }
    }

    injectButton(container);
  }

  // 监听 DOM 变化（弹窗通常是动态渲染的）
  const observer = new MutationObserver(() => {
    tryInject();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  // 初始尝试
  setTimeout(tryInject, 500);
  setTimeout(tryInject, 1500);
  setTimeout(tryInject, 3000);
})();
