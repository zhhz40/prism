// Which camera, which picture size, and what to tell a player who said no (SPEC 14.13). Pure logic, no page needed.

/** On an iPhone or iPad (an iPad says it is a Mac, but a Mac has no touch screen). */
export const isApple = (ua, touch) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);

/** Worth asking for the list of cameras at all (that takes a moment, right after the tap)? */
export const rearUnsure = (cur, canZoom) => { const m = /(\d+)\D*facing back/i.exec(cur || ''); return m ? +m[1] > 0 : /ultra|tele/i.test(cur || '') || (!canZoom && /dual wide|triple/i.test(cur || '')); };

/** The camera to open instead of the one we got ('' = this one is right). list: enumerateDevices(), cur: label of the
 *  track, canZoom: its lens can be moved. Android numbers its cameras and the main one is always the lowest number that
 *  faces back; the browser sometimes hands out the ultra-wide or the tele. An iPhone names them (in the phone's own
 *  language, so an unknown name is left alone): the single ones that are not the main one, and the joined ones that
 *  start on the ultra-wide where the page cannot zoom, are swapped for the plain main camera. */
export function pickRear(list, cur, canZoom) {
  const cams = (list || []).filter((d) => d.kind === 'videoinput' && d.deviceId && d.label), num = (l) => { const m = /(\d+)\D*facing back/i.exec(l); return m ? +m[1] : -1; };
  const here = num(cur || '');
  if (here >= 0) {
    let best = null; for (const d of cams) { const n = num(d.label); if (n >= 0 && n < here && (!best || n < num(best.label))) best = d; }
    return best ? best.deviceId : '';
  }
  const odd = /ultra|tele/i.test(cur || '') || (!canZoom && /dual wide|triple/i.test(cur || ''));
  if (!odd) return '';
  const main = cams.find((d) => /^back camera$/i.test(d.label.trim())) || cams.find((d) => /back/i.test(d.label) && !/ultra|tele|wide|triple/i.test(d.label));
  return main ? main.deviceId : '';
}

/** The picture to ask for: { width, height, fps }. chip: what the phone can carry ('high' | 'mid' | 'low'); heat 0..2;
 *  dim: too little light for 60 pictures a second (each would be half as bright). */
export function cameraSize(chip, heat, dim) {
  const big = chip !== 'low' && !(heat > 1);
  return { width: big ? 1920 : 1280, height: big ? 1080 : 720, fps: chip === 'high' && !heat && !dim ? 60 : 30 };
}

/** What was refused and how to switch it on again, on this phone. app: opened from the home screen. */
export function refusedText(what, apple, app) {
  const name = { camera: 'Camera', motion: 'Motion sensor', location: 'Location' }[what];
  const head = name + ' access was refused. ';
  if (apple) {
    if (what === 'motion') return head + (app ? 'Close the game completely, open it again and tap Allow.' : 'Close this tab, open the link again and tap Allow.');
    if (app) return head + (what === 'camera' ? 'Close the game completely, open it again and tap Allow.' : 'Turn on Settings > Privacy & Security > Location Services for the game, then open it again.');
    return head + 'Tap the page menu beside the address, then Website Settings, and allow ' + name + '.';
  }
  if (what === 'motion') return head + 'Tap the icon beside the address, then Permissions, and allow Motion sensors.';
  return head + (app ? 'Hold the game\'s icon, tap App info, then Permissions, and allow ' + name + '.' : 'Tap the icon beside the address, then Permissions, and allow ' + name + '.');
}
