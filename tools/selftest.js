'use strict';

// Selbsttest (unsichtbar): npx electron . --selftest <ordner>
// Malt mit echten Zeiger-Ereignissen, prüft Pixel, Rückgängig, Ebenen, Formen, Text, Speichern - und macht Bilder.
const fs = require('fs');
const path = require('path');

module.exports = function selftest(win, dir, { autostart } = {}) {
  const wc = win.webContents;
  const errors = [];
  wc.on('console-message', (e) => {
    const { level, message } = e;
    if (level === 'error' || level === 3) errors.push(message);
  });
  fs.mkdirSync(dir, { recursive: true });
  const shot = async (name) => {
    await new Promise((r) => setTimeout(r, 250));
    await wc.capturePage();
    const img = await wc.capturePage();
    fs.writeFileSync(path.join(dir, `${name}.png`), img.toPNG());
  };
  const js = (code) => wc.executeJavaScript(code, true);
  // Rückgängig/Wiederholen: auf dem Mac ⌘ statt Strg
  const MOD = process.platform === 'darwin' ? 'metaKey' : 'ctrlKey';
  // Windows rundet Farben auf manchen Grafikkarten um 1 (128 -> 129)
  const near = (a, b) => Math.abs(a - b) <= 2;
  const results = [];
  const check = (name, ok, info = '') => {
    results.push(`${ok ? 'ok  ' : 'FEHL'} ${name}${info ? ` (${info})` : ''}`);
  };

  wc.once('did-finish-load', async () => {
    try {
      win.setSize(1400, 900);
      await new Promise((r) => setTimeout(r, 900));
      // Nach einem Neustart mit Stil "Klassisch": altes Aussehen samt normalem Fensterrahmen (PICLINE_LOOK=standard)
      if (process.env.PICLINE_TEST === 'classic' || process.env.PICLINE_TEST === 'migrate') {
        if (process.env.PICLINE_TEST === 'classic') {
          check('Klassisch nach Neustart: normaler Fensterrahmen ohne eigene Titelleiste', await js(`window.__picline.app.info.chrome.overlay === false && document.documentElement.dataset.chrome === 'native' && getComputedStyle(document.querySelector('.tb-caption')).display === 'none'`));
          check('Klassisch nach Neustart: altes Aussehen', await js(`document.documentElement.dataset.look === 'standard' && getComputedStyle(document.documentElement).getPropertyValue('--radius').trim() === '10px' && !document.querySelector('.fl')`));
          await shot('13-klassisch-nach-neustart');
        } else {
          const st = await js(`[window.__picline.app.settings.look, window.__picline.app.settings.accent]`);
          check('Umstellung: altes Standard-Aussehen wird einmalig Automatisch, Rest bleibt', st[0] === 'auto' && st[1] === '#ec4899', JSON.stringify(st));
        }
        const failed = results.filter((r) => !r.startsWith('ok')).length;
        fs.writeFileSync(path.join(dir, 'result.txt'), `${results.join('\n')}\n\n${failed} fehlgeschlagen`);
        require('electron').app.exit(failed ? 1 : 0);
        return;
      }
      await shot('01-start');
      // Hilfen im Fenster: Zeiger-Ereignisse in Bild-Koordinaten
      await js(`
        window.T = {
          P: window.__picline,
          ev(type, x, y, o = {}) {
            const app = this.P.app;
            const v = app.view;
            const s = v.toScreen(x, y);
            const r = v.canvas.getBoundingClientRect();
            const e = new PointerEvent(type, { clientX: r.left + s.x, clientY: r.top + s.y, button: o.button || 0, buttons: 1, pointerId: 1, pointerType: 'mouse', bubbles: true, shiftKey: !!o.shift, altKey: !!o.alt });
            v.canvas.dispatchEvent(e);
          },
          drag(pts, o) {
            this.ev('pointerdown', pts[0][0], pts[0][1], o);
            for (const [x, y] of pts.slice(1)) this.ev('pointermove', x, y, o);
            const l = pts[pts.length - 1];
            this.ev('pointerup', l[0], l[1], o);
          },
          px(x, y, all = true) {
            const d = this.P.app.doc;
            const src = all ? d.composite() : d.layer.canvas;
            return [...src.getContext('2d').getImageData(x, y, 1, 1).data];
          },
        };
        1`);

      // 1) Neues Bild 64x64 durchsichtig, Pixelstift
      await js(`T.P.newDoc(64, 64, 'transparent'); T.P.app.tools.set('pixel'); T.P.app.opts.pixel.size = 1; T.P.app.setColor('primary', { r: 255, g: 0, b: 0, a: 255 }); 1`);
      await js(`T.drag([[2.5, 2.5], [10.5, 2.5]]); 1`);
      let p = await js(`[T.px(2, 2), T.px(10, 2), T.px(11, 2), T.px(5, 3)]`);
      check('Pixelstift setzt genau eine Pixelreihe', p[0][0] === 255 && p[0][3] === 255 && p[1][3] === 255 && p[2][3] === 0 && p[3][3] === 0, JSON.stringify(p));

      // 2) Rückgängig / Wiederholen
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ${MOD}: true, bubbles: true })); 1`);
      p = await js(`T.px(5, 2)`);
      check('Rückgängig', p[3] === 0, JSON.stringify(p));
      await js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ${MOD}: true, bubbles: true })); 1`);
      p = await js(`T.px(5, 2)`);
      check('Wiederholen', p[3] === 255, JSON.stringify(p));

      // 3) Spiegelmalen links/rechts
      await js(`T.P.app.opts.mirror = 'x'; T.P.app.setColor('primary', { r: 0, g: 0, b: 255, a: 255 }); T.drag([[3.5, 20.5], [3.5, 22.5]]); T.P.app.opts.mirror = 'none'; 1`);
      p = await js(`[T.px(3, 21), T.px(60, 21)]`);
      check('Spiegelmalen', p[0][2] === 255 && p[1][2] === 255, JSON.stringify(p));

      // 4) Füllen: Rechteck-Rahmen zeichnen und innen füllen
      await js(`T.P.app.tools.set('shapes'); Object.assign(T.P.app.opts.shapes, { type: 'rect', width: 1, pixel: true, fill: 'none', stroke: true }); T.P.app.setColor('primary', { r: 0, g: 128, b: 0, a: 255 }); T.drag([[20, 30], [30, 34], [40, 40]]); T.P.app.tools.applyFloat(); 1`);
      p = await js(`[T.px(20, 30), T.px(30, 30), T.px(30, 35), T.px(19, 30)]`);
      check('Rechteck pixel-genau', near(p[0][1], 128) && p[0][3] === 255 && p[1][3] === 255 && p[2][3] === 0 && p[3][3] === 0, JSON.stringify(p));
      await js(`T.P.app.tools.set('fill'); T.P.app.opts.fill.tolerance = 0; T.P.app.setColor('primary', { r: 255, g: 200, b: 0, a: 255 }); T.ev('pointerdown', 30.5, 35.5); T.ev('pointerup', 30.5, 35.5); 1`);
      p = await js(`[T.px(30, 35), T.px(45, 35)]`);
      check('Füllen bleibt im Rahmen', p[0][0] === 255 && p[0][1] === 200 && p[1][3] === 0, JSON.stringify(p));

      // 5) Pipette
      await js(`T.P.app.tools.set('picker'); T.ev('pointerdown', 30.5, 35.5); T.ev('pointerup', 30.5, 35.5); 1`);
      p = await js(`T.P.app.colors.primary`);
      check('Pipette', p.r === 255 && p.g === 200 && p.b === 0, JSON.stringify(p));
      const back = await js(`T.P.app.tools.id`);
      check('Pipette danach zurück', back === 'fill', back);

      // 6) Ebenen: neue Ebene, malen, ausblenden, zusammenführen
      await js(`T.P.app.layerOps.add(); T.P.app.tools.set('brush'); Object.assign(T.P.app.opts.brush, { size: 8, opacity: 100, hardness: 100, style: 'round' }); T.P.app.setColor('primary', { r: 10, g: 20, b: 30, a: 255 }); T.drag([[50, 50], [55, 55]]); 1`);
      p = await js(`[T.P.app.doc.layers.length, T.px(52, 52), T.px(52, 52, false)]`);
      check('Neue Ebene + Pinsel', p[0] === 2 && p[1][3] === 255 && p[2][0] === 10, JSON.stringify(p));
      await js(`T.P.app.doc.setLayerProp(T.P.app.doc.layer, 'visible', false, 'x'); 1`);
      p = await js(`T.px(52, 52)`);
      check('Ebene ausblenden', p[3] === 0, JSON.stringify(p));
      await js(`T.P.app.doc.setLayerProp(T.P.app.doc.layer, 'visible', true, 'x'); T.P.app.layerOps.mergeDown(); 1`);
      p = await js(`[T.P.app.doc.layers.length, T.px(52, 52, false)]`);
      check('Zusammenführen', p[0] === 1 && p[1][3] === 255, JSON.stringify(p));

      // 7) Bildgröße 4x mit scharfen Pixeln
      await js(`T.P.resizeImageTo(256, 256, false); 1`);
      p = await js(`[T.P.app.doc.w, T.px(8, 8), T.px(11, 11), T.px(8, 12)]`);
      check('Vergrößern scharf', p[0] === 256 && p[1][0] === 255 && p[2][0] === 255 && p[3][3] === 0, JSON.stringify(p));
      await js(`T.P.app.doc.undo(); 1`);
      p = await js(`T.P.app.doc.w`);
      check('Größe rückgängig', p === 64, String(p));

      // 8) Auswahl verschieben
      await js(`T.P.app.tools.set('select'); T.drag([[20, 30], [30, 35], [41, 41]]); 1`);
      p = await js(`T.P.app.doc.selection`);
      check('Auswahl', p && p.w === 21 && p.h === 11, JSON.stringify(p));
      await js(`T.drag([[30, 35], [30, 40], [30, 45]]); T.P.app.tools.applyFloat(); 1`);
      p = await js(`[T.px(30, 45), T.px(30, 35), T.px(20, 40)]`);
      check('Inhalt verschoben', p[0][1] === 200 && p[1][3] === 0 && near(p[2][1], 128), JSON.stringify(p));

      // 9) Text
      await js(`T.P.app.doc.selection = null; T.P.app.tools.set('text'); Object.assign(T.P.app.opts.text, { size: 12, pixel: true, font: 'Arial', bold: true }); T.P.app.setColor('primary', { r: 0, g: 0, b: 0, a: 255 }); T.ev('pointerdown', 2, 6); T.ev('pointerup', 2, 6); 1`);
      await new Promise((r) => setTimeout(r, 100));
      await js(`const ta = document.querySelector('.text-input'); ta.value = 'Hi'; ta.dispatchEvent(new Event('input')); 1`);
      await shot('02-text-tippen');
      await js(`T.P.app.tools.commitText(); 1`);
      p = await js(`(() => { const d = T.P.app.doc.composite().getContext('2d').getImageData(0, 4, 20, 16).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] === 255 && d[i - 3] === 0 && d[i - 1] === 0) n++; return n; })()`);
      check('Text gezeichnet', p > 20, `${p} schwarze Pixel`);

      // 10) Speichern-Formate
      p = await js(`(async () => { const d = T.P.app.doc; const out = {}; for (const f of ['png', 'jpeg', 'webp', 'bmp', 'ico', 'picline']) { const b = await T.P.encode(d, f, {}); out[f] = b.length; } return out; })()`);
      check('Formate kodieren', Object.values(p).every((n) => n > 50), JSON.stringify(p));
      p = await js(`(async () => { const d = T.P.app.doc; const b = await T.P.encode(d, 'picline'); const back = await T.P.openBytes(b, 'test.picline'); return [back.w, back.layers.length, T.px(30, 45)]; })()`);
      check('Projekt laden', p[0] === 64 && p[2][1] === 200, JSON.stringify(p));
      p = await js(`(async () => { const b = await T.P.encode(T.P.app.doc, 'bmp'); const back = await T.P.openBytes(b, 'test.bmp'); return T.px(30, 45); })()`);
      check('BMP lesen/schreiben', p[1] === 200 && p[3] === 255, JSON.stringify(p));

      // 10b) Geöffnete Bilder starten im Ansehen-Modus (wie Cutline)
      p = await js(`[T.P.app.viewMode, document.body.classList.contains('viewing'), getComputedStyle(document.getElementById('cats')).display]`);
      check('Geöffnet = Ansehen-Modus', p[0] === true && p[1] === true && p[2] === 'none', JSON.stringify(p));
      await shot('07-ansehen');
      p = await js(`(() => { const before = T.px(1, 1); T.P.app.tools.id = 'brush'; T.drag([[1, 1], [6, 6]]); return [before, T.px(3, 3), T.P.app.doc.canUndo]; })()`);
      check('Ansehen malt nicht', p[2] === false, JSON.stringify(p));
      await js(`document.getElementById('q-mode').click(); 1`);
      p = await js(`[T.P.app.viewMode, getComputedStyle(document.getElementById('cats')).display]`);
      check('Knopf Bearbeiten', p[0] === false && p[1] !== 'none', JSON.stringify(p));

      // 10d) Weiches Zoomen: gleitet zum Ziel, der Punkt unter der Maus bleibt stehen
      p = await js(`(async () => { const v = T.P.app.view; v.setZoom(2); const before = v.toDoc(300, 200); v.zoomBy(1.25 ** 3, 300, 200); await new Promise((r) => setTimeout(r, 80)); const mid = v.zoom; await new Promise((r) => setTimeout(r, 700)); const after = v.toDoc(300, 200); return [mid, v.zoom, Math.abs(after.x - before.x) + Math.abs(after.y - before.y)]; })()`);
      check('Weiches Zoomen', p[0] > 2 && p[0] < 3.9 && Math.abs(p[1] - 3.90625) < 0.001 && p[2] < 0.5, JSON.stringify(p));

      // 10c) Vollbild: nur das Bild
      await js(`T.P.applyFullscreen(true); 1`);
      await new Promise((r) => setTimeout(r, 300));
      p = await js(`[getComputedStyle(document.getElementById('topbar')).display, getComputedStyle(document.getElementById('statusbar')).display, getComputedStyle(document.getElementById('fs-bar')).display]`);
      check('Vollbild zeigt nur das Bild', p[0] === 'none' && p[1] === 'none' && p[2] === 'flex', JSON.stringify(p));
      await shot('08-vollbild');
      await js(`T.P.applyFullscreen(false); 1`);

      // 11) Effekt
      await js(`T.P.app.tools.set('brush'); 1`);
      p = await js(`(async () => { const { EFFECTS } = {}; return 1; })()`);
      await js(`T.P.app.doc.selection = null; 1`);

      // Bilder für Ansicht
      await js(`T.P.app.view.setZoom(8); T.P.app.view.center(); T.P.app.setView({ gridEvery: 16 }); 1`);
      await shot('03-pixel-zoom');
      await js(`T.P.newDoc(800, 520, 'white'); T.P.app.tools.set('brush'); Object.assign(T.P.app.opts.brush, { size: 30, hardness: 30, style: 'round' }); T.P.app.setColor('primary', { r: 139, g: 92, b: 246, a: 255 }); T.drag([[100, 100], [200, 160], [320, 140], [420, 220], [560, 180], [680, 300]]); Object.assign(T.P.app.opts.brush, { style: 'spray', size: 60 }); T.P.app.setColor('primary', { r: 236, g: 72, b: 153, a: 255 }); T.drag([[120, 380], [260, 420], [400, 380]]); T.P.app.tools.set('shapes'); Object.assign(T.P.app.opts.shapes, { type: 'star', width: 6, pixel: false, fill: 'secondary' }); T.P.app.setColor('secondary', { r: 250, g: 204, b: 21, a: 255 }); T.P.app.setColor('primary', { r: 30, g: 30, b: 30, a: 255 }); T.drag([[520, 320], [600, 400], [700, 480]]); 1`);
      await shot('04-malen-form');
      await js(`T.P.app.tools.applyFloat(); 1`);
      await js(`document.querySelector('[data-cat=effects]').click(); 1`);
      await shot('05-effekte');
      await js(`document.querySelector('[data-cat=brushes]').click(); 1`);
      await shot('05b-pinsel');
      // helles Design
      await js(`T.P.app.settings.mode = 'light'; T.P.app.applyLook(); 1`);
      await shot('06-hell');
      await js(`T.P.app.settings.mode = 'dark'; T.P.app.applyLook(); 1`);
      // ---------------------------------------------------------- Aussehen wie das System (1.3)
      const set = (patch) => js(`Object.assign(T.P.app.settings, ${JSON.stringify(patch)}); T.P.app.applyLook(); 1`);
      const plat = process.platform;
      const wantSkin = { win32: 'fluent', linux: 'adwaita' }[plat] || 'standard';
      await set({ look: 'auto', accent: '#8b5cf6' });
      check('Aussehen Automatisch: Windows 11 unter Windows, GNOME unter Linux', await js(`T.P.skin() === '${wantSkin}' && document.documentElement.dataset.look === '${wantSkin}'`));
      check('Eigene Titelleiste mit Platz für die Fensterknöpfe', plat === 'darwin' || await js(`document.documentElement.dataset.chrome === 'overlay' && getComputedStyle(document.querySelector('#topbar')).webkitAppRegion === 'drag' && getComputedStyle(document.querySelector('#menu-btn')).webkitAppRegion === 'no-drag' && getComputedStyle(document.querySelector('.tb-caption')).display === 'block'`));
      await set({ look: 'fluent', mode: 'light' });
      check('Windows 11: Segoe UI Variable, Knöpfe Radius 4, Auswahl als Fläche (Strich überdeckte die Beschriftung)', await js(`/Segoe UI Variable/.test(getComputedStyle(document.body).fontFamily) && getComputedStyle(document.querySelector('.quick-btn')).borderTopLeftRadius === '4px' && getComputedStyle(document.querySelector('.cat-btn.on')).backgroundColor !== 'rgba(0, 0, 0, 0)' && getComputedStyle(document.querySelector('.cat-btn.on'), '::after').display === 'none'`));
      check('Windows 11: Akzent im Hellen lesbar abgedunkelt', (await js(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`)) !== '#8b5cf6');
      if (plat === 'win32') check('Windows 11: Symbole aus Segoe Fluent Icons', await js(`!!document.querySelector('#cats .fl') && document.fonts.check('16px "Segoe Fluent Icons"')`));
      else check('Windows-Symbole nur unter Windows', await js(`!document.querySelector('.fl')`));
      await shot('10-windows11-hell');
      await set({ look: 'adwaita', mode: 'dark' });
      check('GNOME: Umschalter in der Kopfleiste, Werkzeuge als Karten, eigene Symbole', await js(`document.documentElement.dataset.look === 'adwaita' && !document.querySelector('.fl') && getComputedStyle(document.querySelector('.cat-btn.on')).borderTopLeftRadius === '6px' && getComputedStyle(document.querySelector('.tile')).borderTopLeftRadius === '12px'`));
      await shot('11-gnome');
      // jederzeit zurück zum alten Design (Klassisch), mit Angebot zum Neustart für den Fensterrahmen
      await js('T.P.settingsDialog(); 1');
      await new Promise((r) => setTimeout(r, 400));
      await js(`(() => { const sel = [...document.querySelectorAll('.dialog select')].find((x) => [...x.options].some((o) => o.value === 'adwaita')); sel.value = 'standard'; sel.dispatchEvent(new Event('change', { bubbles: true })); return 1; })()`);
      await new Promise((r) => setTimeout(r, 400));
      check('Zurück zum alten Design: Stil Klassisch wirkt sofort', await js(`T.P.app.settings.look === 'standard' && document.documentElement.dataset.look === 'standard' && !document.querySelector('.fl') && getComputedStyle(document.documentElement).getPropertyValue('--radius').trim() === '10px'`));
      check('Zurück zum alten Design: Neustart für den Fensterrahmen wird angeboten', plat === 'darwin' || await js(`(() => { const d = [...document.querySelectorAll('.overlay')].pop(); const p = d && d.querySelector('.btn.primary'); return !!p && p.textContent === T.P.app.t('restartNow') && /Picline/.test(d.textContent); })()`));
      check('Neustart ist im Test abgeschaltet', (await js('window.api.relaunch()')) === false);
      await shot('12-klassisch-neustart');
      for (let i = 0; i < 3; i++) await js(`(() => { const d = [...document.querySelectorAll('.overlay')].pop(); if (d) d.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return 1; })()`);
      await new Promise((r) => setTimeout(r, 300));
      check('Dialoge geschlossen', await js(`!document.querySelector('.overlay')`));
      await set({ look: 'auto' });
      // Als Standard-App festlegen: nur lesen und anzeigen, nichts umstellen
      const st = await js('window.api.defaults.state()');
      check('Standard-Apps: Stand für 8 Gruppen', st && st.groups.length === 8, JSON.stringify(st.groups.map((g) => `${g.id}=${g.mine ? 'Picline' : g.current}`)));
      await js('T.P.defaultAppsDialog(); 1');
      let rows = 0;
      for (let i = 0; i < 40 && rows < 8; i++) {
        await new Promise((r) => setTimeout(r, 250));
        rows = await js(`document.querySelectorAll('.defaults-row').length`);
      }
      check('Standard-Apps: Fenster listet 8 Gruppen', rows === 8, String(rows));
      const [w0, h0] = win.getSize();
      win.setSize(w0 + 1, h0);
      await new Promise((r) => setTimeout(r, 300));
      win.setSize(w0, h0);
      await shot('09-standard-apps');
      await js(`document.querySelector('.defaults-buttons .btn:not(.primary)').click(); 1`);
      // ---------------------------------------------------------- Mit dem System starten (1.4): nur im Testordner
      const AS = autostart;
      const saveNow = async (on) => {
        await js(`T.P.app.settings.autostart = ${on}; window.api.setSettings({ ...T.P.app.settings }); 1`);
        await new Promise((r) => setTimeout(r, 400));
      };
      check('Mit dem System starten: standardmäßig aus', !AS.auto().get() && !AS.tray());
      await saveNow(true);
      const entry = AS.auto().entry();
      check('An: Eintrag beim Anmelden startet unsichtbar (--hidden)', AS.auto().get() && /^Exec=.*--hidden$/m.test(entry) && /^Name=Picline$/m.test(entry), entry.split('\n').find((l) => l.startsWith('Exec=')) || '');
      check('An: Symbol im Infobereich mit Öffnen und Beenden', !!AS.tray() && AS.menu().filter((m) => m.label).length === 2);
      win.close();
      await new Promise((r) => setTimeout(r, 400));
      check('An: Schließen versteckt nur, Picline läuft weiter', !win.isDestroyed());
      const asFile = path.join(dir, 'sofort-offen.png');
      fs.writeFileSync(asFile, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
      require('electron').app.emit('second-instance', {}, [process.execPath, '.', asFile], dir);
      let asOpen = false;
      for (let i = 0; i < 40 && !asOpen; i++) {
        await new Promise((r) => setTimeout(r, 150));
        asOpen = await js(`T.P.app.docs.some((d) => d.path === ${JSON.stringify(asFile)})`);
      }
      check('Doppelklick auf ein Bild: Fenster kommt nach vorn und das Bild ist sofort offen', AS.revealed() && asOpen);
      await saveNow(false);
      check('Aus: Eintrag und Symbol wieder weg', !AS.auto().get() && !AS.tray());
    } catch (e) {
      results.push(`FEHL Ausnahme: ${e.message || e}`);
    }
    if (errors.length) results.push(...errors.slice(0, 10).map((e) => `KONSOLE ${e}`));
    const failed = results.filter((r) => !r.startsWith('ok')).length;
    const text = `${results.join('\n')}\n\n${failed} fehlgeschlagen`;
    fs.writeFileSync(path.join(dir, 'result.txt'), text);
    console.log(text);
    require('electron').app.exit(failed ? 1 : 0);
  });
};
