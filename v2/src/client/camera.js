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
 *  light: see lightLevel (1: too little for 60 pictures a second, each would be half as bright). In the dark an iPhone is
 *  asked for 24: Safari holds exactly the rate it is given, so each picture may take a quarter longer (a third of a step
 *  more light; a friend who runs past at 5 m smears over 14 instead of 11 pixels). Chrome on Android asks the camera for
 *  "up to 30" as it is and the exposure stretches by itself: fewer would only be less smooth.
 *  alone: nobody but bots plays (company below). Then nothing looks for people, and an iPhone is asked for 30: 60 is among what heats
 *  it most, and the one that was filmed gave 30 a second in the sun although it was asked for 60. The picture stays as sharp. */
export function cameraSize(chip, heat, light, apple, alone) {
  const big = chip !== 'low' && !(heat > 1);
  return { width: big ? 1920 : 1280, height: big ? 1080 : 720, fps: light > 1 && apple ? 24 : chip === 'high' && !heat && !light && !(apple && alone) ? 60 : 30 };
}
/** Who plays? 'friends': a real person is in this match, or, before it, one may still come (may: a lobby is open, or the search for people was asked for).
 *  'alone': nobody but me and bots, for certain. '': not known yet: from the word that a match begins until its first snapshot a host's list of players is empty.
 *  A guest is never alone, and in solo practice nobody can come. */
export function crew(G, may) {
  if (G.phase !== 'countdown' && G.phase !== 'play' && G.phase !== 'end') return may ? 'friends' : 'alone';
  let me = G.role === 'solo';
  if (G.players) for (const q of G.players.values()) if (q.isMe) me = true; else if (!q.bot) return 'friends';
  return G.role === 'guest' ? 'friends' : me ? 'alone' : '';
}
/** Is a real person here, or may one be? What is not known counts as yes. */
export const company = (G, may) => crew(G, may) !== 'alone';
const DIM = 70, BRIGHT = 95, DARK = 34, DUSK = 58;       // mean brightness of the camera's picture, 0..255
/** How much light there is: 0 bright, 1 dim, 2 dark. was: the last answer, luma: how bright the picture is, ev: the
 *  exposure compensation it was taken with, which is taken out again, or the camera would argue with itself. */
export function lightLevel(was, luma, ev) {
  const y = luma / Math.pow(2, (ev || 0) / 2.2);
  if (y < DARK || (was > 1 && y < DUSK)) return 2;
  return y < DIM || (was > 0 && y < BRIGHT) ? 1 : 0;
}
/** Exposure compensation in the dark, in steps of light (EV): one, or what the phone allows; 0 where it has none. */
export function evFor(light, cap) {
  if (!(light > 1) || !cap || !(cap.max > 0)) return 0;
  const step = cap.step > 0 ? cap.step : 1 / 3; return Math.min(cap.max, Math.round(1 / step) * step || step);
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
