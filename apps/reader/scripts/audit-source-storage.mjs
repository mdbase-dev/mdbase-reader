export async function blockSourceDraftStorage(page, blocked) {
  await page.evaluate((value) => {
    const prototype = globalThis.IDBObjectStore.prototype;
    globalThis.__readerOriginalStorageWrite ??= prototype.put;
    const original = globalThis.__readerOriginalStorageWrite;
    prototype.put = value
      ? function (...args) {
          if (this.transaction.db.name === "mdbase.record-drafts.v1")
            throw new Error("[test] Local storage unavailable");
          return original.apply(this, args);
        }
      : original;
  }, blocked);
}
