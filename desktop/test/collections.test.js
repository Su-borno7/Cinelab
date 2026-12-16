'use strict';
/**
 * Collections (custom lists) for the library: creation with case-insensitive
 * dedupe, rename conflict handling, delete-with-cleanup, and list membership
 * via library:setLists (which must NOT bump lastTouched).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { AppState } = require('../src/main/store');

function tmpState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-collections-'));
  return new AppState(dir);
}

test('creating a collection sanitizes the name and dedupes case-insensitively', () => {
  const state = tmpState();
  const a = state.collectionsCreate('  Weekend   Watch  ');
  assert.ok(a, 'created');
  assert.equal(a.name, 'Weekend Watch');
  const b = state.collectionsCreate('weekend watch');
  assert.equal(b.id, a.id, 'same list is returned, not a duplicate');
  const c = state.collectionsCreate('WEEKEND WATCH');
  assert.equal(c.id, a.id);
  assert.equal(state.collectionsList().length, 1);
});

test('empty / non-string collection names are refused', () => {
  const state = tmpState();
  assert.equal(state.collectionsCreate(''), null);
  assert.equal(state.collectionsCreate('   '), null);
  assert.equal(state.collectionsCreate(null), null);
  assert.equal(state.collectionsCreate(42), null);
  assert.equal(state.collectionsList().length, 0);
});

test('collections persist across AppState reloads', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-collections-'));
  const state = new AppState(dir);
  const rec = state.collectionsCreate('Marvel');
  const reloaded = new AppState(path.dirname(path.join(dir, 'store')));
  const lists = reloaded.collectionsList();
  assert.deepEqual(lists, [{ id: rec.id, name: 'Marvel', createdAt: rec.createdAt }]);
});

test('rename changes the display name; a name taken by another list is refused', () => {
  const state = tmpState();
  const a = state.collectionsCreate('Marvel');
  const b = state.collectionsCreate('DC');
  const renamed = state.collectionsRename(a.id, 'Marvel Phase 5');
  assert.equal(renamed.name, 'Marvel Phase 5');
  // conflict with another list
  assert.equal(state.collectionsRename(b.id, 'marvel phase 5'), null);
  assert.equal(state.collectionsList().find((c) => c.id === b.id).name, 'DC');
  // empty rename refused
  assert.equal(state.collectionsRename(a.id, '   '), null);
  // unknown id
  assert.equal(state.collectionsRename('cl_missing', 'Whatever'), null);
});

test('librarySetLists sets and clears membership without touching lastTouched', () => {
  const state = tmpState();
  state.libraryUpsert({ key: 'p:u1', provider: 'p', url: 'u1', name: 'Movie', type: 'Movie', hidden: false, lastTouched: 12345 });
  const listA = state.collectionsCreate('A');
  const listB = state.collectionsCreate('B');
  const updated = state.librarySetLists('p:u1', [listA.id, listB.id]);
  assert.deepEqual(updated.lists, [listA.id, listB.id]);
  assert.equal(updated.lastTouched, 12345, 'membership changes must not reorder the library');
  const cleared = state.librarySetLists('p:u1', []);
  assert.equal(cleared.lists, undefined, 'empty list is stored as absence, not []');
});

test('librarySetLists rejects unsafe ids, trims and dedupes', () => {
  const state = tmpState();
  state.libraryUpsert({ key: 'p:u2', provider: 'p', url: 'u2', name: 'Movie', type: 'Movie', hidden: false });
  const listA = state.collectionsCreate('A');
  const updated = state.librarySetLists('p:u2', ['__proto__', 'constructor', listA.id, listA.id, 'x'.repeat(200), 'ok-id', 'ok-id']);
  assert.deepEqual(updated.lists, [listA.id, 'ok-id']);
});

test('deleting a collection strips its id from every library entry', () => {
  const state = tmpState();
  const listA = state.collectionsCreate('A');
  const listB = state.collectionsCreate('B');
  state.libraryUpsert({ key: 'p:u1', provider: 'p', url: 'u1', name: 'One', type: 'Movie', hidden: false });
  state.libraryUpsert({ key: 'p:u2', provider: 'p', url: 'u2', name: 'Two', type: 'Movie', hidden: false });
  state.librarySetLists('p:u1', [listA.id, listB.id]);
  state.librarySetLists('p:u2', [listA.id]);
  state.collectionsRemove(listA.id);
  assert.deepEqual(state.libraryGet('p:u1').lists, [listB.id]);
  assert.equal(state.libraryGet('p:u2').lists, undefined, 'emptied list is removed entirely');
  assert.equal(state.collectionsList().length, 1);
  assert.equal(state.collectionsList()[0].id, listB.id);
});

test('librarySetLists on an unknown key returns null', () => {
  const state = tmpState();
  assert.equal(state.librarySetLists('p:missing', ['id']), null);
});
