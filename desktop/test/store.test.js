'use strict';
/**
 * Store corruption handling: an unreadable JSON file must be moved aside as
 * <file>.corrupt-<ts> and never silently overwritten by the next save.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { Store } = require('../src/main/store');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cinelab-store-test-'));
}

test('corrupt store file is moved aside as a backup, not overwritten', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, '{ not valid json !!!');

  const store = new Store(file);
  assert.deepEqual(store.data, {});

  const backups = fs.readdirSync(dir).filter((name) => /\.corrupt-\d+$/.test(name));
  assert.equal(backups.length, 1, 'a .corrupt-* backup must be left behind');
  assert.equal(fs.readFileSync(path.join(dir, backups[0]), 'utf8'), '{ not valid json !!!');
  assert.equal(fs.existsSync(file), false, 'original corrupt file is moved, not left for save() to clobber');

  // Next save starts fresh and does not destroy the backup.
  store.set('theme', 'noir');
  assert.equal(fs.existsSync(path.join(dir, backups[0])), true);
  const reloaded = new Store(file);
  assert.equal(reloaded.get('theme'), 'noir');
});

test('missing store file is treated as a fresh profile without a backup', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'library.json');
  const store = new Store(file);
  assert.deepEqual(store.data, {});
  assert.equal(fs.readdirSync(dir).filter((n) => /\.corrupt-/.test(n)).length, 0);
});

test('valid store file loads normally and produces no backup', () => {
  const dir = tmpDir();
  const file = path.join(dir, 'plugins.json');
  fs.writeFileSync(file, JSON.stringify({ keep: { id: 'keep' } }));
  const store = new Store(file);
  assert.deepEqual(store.data, { keep: { id: 'keep' } });
  assert.equal(fs.readdirSync(dir).filter((n) => /\.corrupt-/.test(n)).length, 0);
});
