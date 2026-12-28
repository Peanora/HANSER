import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('player capture uses a windowed borderless launch and rechecks the Unity window after settling',async()=>{
  const src=await readFile(new URL('../lib/runtime/templates/player-smoke.ps1',import.meta.url),'utf8');
  assert.match(src,/-popupwindow -screen-fullscreen 0 -screen-width 1280 -screen-height 720/u);
  assert.match(src,/OwnedClass\(\$window,\$player.Id\) -eq '#32770'\) \{ throw/u);
  assert.match(src,/Start-Sleep -Milliseconds 5000\s+\$player.Refresh\(\)\s+if \(\$player.HasExited -or \$player.MainWindowHandle -ne \$window -or !\[HANSERFrame\]::CanCapture/u);
  assert.match(src,/if \(\$colors.Count -lt 3\) \{ continue \}/u);
});