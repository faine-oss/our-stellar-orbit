(() => {
  const databaseName = 'our-story-starry-collections-v1';
  const dateKey = 'stellar-orbit-start-date';
  const format = 'our-stellar-orbit-letters-v1';
  const status = document.getElementById('transfer-status');

  function validDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  }

  function openDatabase(allowCreate) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(databaseName, 1);
      let missing = false;
      open.onupgradeneeded = () => {
        if (!allowCreate) {
          missing = true;
          open.transaction.abort();
          return;
        }
        open.result.createObjectStore('photos', { keyPath: 'id' });
        open.result.createObjectStore('entries', { keyPath: 'id' });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => missing ? resolve(null) : reject(open.error);
    });
  }

  function readEntries(db) {
    return new Promise((resolve, reject) => {
      const request = db.transaction('entries').objectStore('entries').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  function letterRecord({ id, title, date, body, createdAt }) {
    return { id, section: 'letters', title, date, body, photoId: '', createdAt };
  }

  function saveBackup(backup) {
    const file = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'our-stellar-orbit-letters.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  async function exportBackup(button) {
    button.disabled = true;
    let db;
    try {
      const storedDate = localStorage.getItem(dateKey);
      const startDate = validDate(storedDate) ? storedDate : null;
      db = await openDatabase(false);
      const entries = db ? await readEntries(db) : [];
      const letters = entries.filter(entry => entry.section === 'letters').map(letterRecord);
      if (!letters.length && !startDate) {
        status.textContent = '这个浏览器里没有可迁移的信件或相恋日期。请回到原来写信的设备和浏览器打开。';
        return;
      }
      saveBackup({ format, startDate, letters });
      status.textContent = `已导出 ${letters.length} 封信${startDate ? '和相恋日期' : ''}。请到 GitHub 版选择此文件。`;
    } catch {
      status.textContent = '无法读取浏览器里的数据。请在能看到原信件的页面所在浏览器中重试。';
    } finally {
      db?.close();
      button.disabled = false;
    }
  }

  function readBackup(text) {
    const backup = JSON.parse(text);
    if (!backup || backup.format !== format || !Array.isArray(backup.letters) ||
        (backup.startDate !== null && !validDate(backup.startDate))) {
      throw new Error('Invalid backup');
    }
    const letters = backup.letters.map(letter => {
      if (!letter || letter.section !== 'letters' || typeof letter.id !== 'string' || !letter.id ||
          typeof letter.title !== 'string' || !letter.title.trim() ||
          typeof letter.body !== 'string' || !letter.body.trim() ||
          typeof letter.date !== 'string' || !/^\d{4,}-\d{2}-\d{2}$/.test(letter.date) ||
          !Number.isFinite(letter.createdAt)) {
        throw new Error('Invalid letter');
      }
      return letterRecord(letter);
    });
    return { startDate: backup.startDate, letters };
  }

  function entrySignature(letter) {
    return JSON.stringify([letter.title, letter.date, letter.body, letter.createdAt]);
  }

  function importLetters(db, letters) {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('entries', 'readwrite');
      const store = transaction.objectStore('entries');
      const request = store.getAll();
      let added = 0;
      transaction.oncomplete = () => resolve(added);
      transaction.onabort = () => reject(transaction.error);
      request.onsuccess = () => {
        const knownIds = new Set(request.result.map(entry => entry.id));
        const knownLetters = new Set(request.result.filter(entry => entry.section === 'letters').map(entrySignature));
        for (const letter of letters) {
          const signature = entrySignature(letter);
          if (knownLetters.has(signature)) continue;
          const id = knownIds.has(letter.id) ? crypto.randomUUID() : letter.id;
          store.add({ ...letter, id });
          knownIds.add(id);
          knownLetters.add(signature);
          added += 1;
        }
      };
    });
  }

  function setupImport(form) {
    const file = document.getElementById('backup-file');
    const summary = document.getElementById('backup-summary');
    const replaceLabel = document.getElementById('replace-date-label');
    const replaceDate = document.getElementById('replace-date');
    const button = document.getElementById('import-backup');
    let selection = 0;
    let backup;

    file.addEventListener('change', async () => {
      const selected = ++selection;
      const chosen = file.files[0];
      backup = undefined;
      button.disabled = true;
      summary.hidden = true;
      replaceLabel.hidden = true;
      status.textContent = '';
      if (!chosen) return;
      try {
        const candidate = readBackup(await chosen.text());
        if (selection !== selected) return;
        const currentDate = localStorage.getItem(dateKey);
        const conflict = candidate.startDate && validDate(currentDate) && candidate.startDate !== currentDate;
        backup = candidate;
        summary.textContent = `备份包含 ${backup.letters.length} 封信${backup.startDate ? `，相恋日期为 ${backup.startDate}` : ''}。` +
          (conflict ? `\n这个浏览器当前的相恋日期是 ${currentDate}。` : '');
        summary.hidden = false;
        replaceLabel.hidden = !conflict;
        replaceDate.checked = false;
        button.disabled = !backup.letters.length && !backup.startDate;
      } catch {
        if (selection === selected) status.textContent = '无法读取备份。请选择原网站导出的 JSON 文件。';
      }
    });

    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!backup || button.disabled) return;
      file.disabled = true;
      button.disabled = true;
      replaceDate.disabled = true;
      let db;
      let savedLetters = null;
      try {
        db = await openDatabase(true);
        savedLetters = await importLetters(db, backup.letters);
        const currentDate = localStorage.getItem(dateKey);
        const applyDate = backup.startDate && (!validDate(currentDate) || currentDate === backup.startDate || replaceDate.checked);
        if (applyDate) localStorage.setItem(dateKey, backup.startDate);
        status.textContent = `已导入 ${savedLetters} 封新信，已跳过 ${backup.letters.length - savedLetters} 封重复信件。` +
          (applyDate ? `相恋日期已设为 ${backup.startDate}。` : '') +
          (backup.startDate && !applyDate ? '已保留此浏览器当前的相恋日期。' : '');
      } catch {
        status.textContent = savedLetters === null
          ? '导入未完成。请确认浏览器允许此网站保存数据后重试。'
          : `已导入 ${savedLetters} 封新信，但相恋日期保存失败。可以重试，信件不会重复导入。`;
      } finally {
        db?.close();
        file.disabled = false;
        button.disabled = false;
        replaceDate.disabled = false;
      }
    });
  }

  if (document.body.dataset.transfer === 'export') {
    document.getElementById('transfer-export').hidden = false;
    const button = document.getElementById('download-backup');
    button.addEventListener('click', () => exportBackup(button));
  } else {
    const form = document.getElementById('transfer-import');
    form.hidden = false;
    setupImport(form);
  }
})();
