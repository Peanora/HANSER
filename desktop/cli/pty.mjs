import { accessSync, chmodSync, constants, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let staged;

// node-pty 1.1 resolves spawn-helper beside the loaded binding. Keep that
// layout in a private directory, even when the installation is read-only.
export function stagePty(lib, native, parent = tmpdir()) {
  const root = mkdtempSync(path.join(parent, 'hanser-pty-'));
  const cleanup = () => rmSync(root, { recursive: true, force: true });
  try {
    const target = path.join(root, 'build', 'Release');
    mkdirSync(target, { recursive: true });
    mkdirSync(path.join(root, 'lib'));
    for (const file of readdirSync(lib)) {
      if (file.endsWith('.js') && !file.endsWith('.test.js')) {
        copyFileSync(path.join(lib, file), path.join(root, 'lib', file));
      }
    }
    for (const file of ['pty.node', 'spawn-helper']) copyFileSync(path.join(native, file), path.join(target, file));
    chmodSync(path.join(target, 'spawn-helper'), 0o700);
    const pty = require(path.join(root, 'lib', 'index.js'));
    process.once('exit', cleanup);
    return pty;
  } catch (error) {
    cleanup();
    throw error;
  }
}

export function loadMacPty() {
  if (staged) return staged;
  const lib = path.dirname(require.resolve('node-pty'));
  const native = path.resolve(lib, require('node-pty/lib/utils').loadNativeModule('pty').dir);
  try {
    accessSync(path.join(native, 'spawn-helper'), constants.X_OK);
  } catch (error) {
    if (error.code !== 'EACCES') throw error;
    staged = stagePty(lib, native);
    return staged;
  }
  return require('node-pty');
}
