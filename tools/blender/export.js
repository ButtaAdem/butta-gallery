// Step 1: writes the hall's blueprint (entry, bay, room) out of js/scene.js for Blender.
//   python3 -m http.server 8765 &   then   node tools/blender/export.js OUTDIR
const { chromium } = require('playwright'), fs = require('fs'), out = process.argv[2] || '.';
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: 320, height: 200 } });
  p.on('pageerror', e => console.log('ERR', e.message));
  await p.goto((process.env.URL || 'http://localhost:8765/') + 'index.html?fast&q=high&procedural&time=12:00');
  await p.waitForFunction(() => window.GalleryScene && GalleryScene.ready, { timeout: 80000 });
  for (const k of ['entry', 'bay', 'room']) {
    const j = await p.evaluate(k => JSON.stringify(GalleryScene.exportPart(k)), k), d = JSON.parse(j);
    fs.writeFileSync(`${out}/${k}.json`, j);
    const by = {}; for (const m of d.meshes) { by[m.mat] = by[m.mat] || [0, 0]; by[m.mat][0]++; by[m.mat][1] += m.pos.length / 9; }
    console.log(k, 'meshes', d.meshes.length, JSON.stringify(by), JSON.stringify(d.pedestals), JSON.stringify(d.sconces.slice(0, 2)), d.benchZ);
  }
  await b.close();
})();
