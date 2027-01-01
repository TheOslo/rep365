// Keeps the reel, its videos and the finished files in this browser, so a refresh loses nothing.
let db;
const wrap = request => new Promise((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); });

async function table(mode) {
  db ??= new Promise((done, fail) => {
    const open = indexedDB.open('rep365', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('files');
    open.onsuccess = () => done(open.result);
    open.onerror = () => fail(open.error);
  });
  return (await db).transaction('files', mode);
}

export const get = async key => wrap((await table('readonly')).objectStore('files').get(key));
export const keys = async () => wrap((await table('readonly')).objectStore('files').getAllKeys());
/** Resolves once it is really on disk. Fails when the phone is out of space. */
export async function put(key, value) {
  const t = await table('readwrite');
  return new Promise((done, fail) => {
    t.oncomplete = () => done();
    t.onabort = t.onerror = () => fail(t.error ?? new Error('Could not save.'));
    t.objectStore('files').put(value, key);
  });
}
export const drop = async gone => { const t = (await table('readwrite')).objectStore('files'); await Promise.all(gone.map(key => wrap(t.delete(key)))); };
