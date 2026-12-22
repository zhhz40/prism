// Font check for the harness: three families must render (not fallbacks).
document.getElementById('screens').innerHTML = '<div style="padding:24px;pointer-events:auto"><div style="font:900 64px var(--display)">PRISM TAG 0123</div><div style="font:600 28px var(--ui)">Barlow Condensed — Start match · Leave match</div><div style="font:700 28px var(--mono)">24 / 96  04:59</div></div>';
document.fonts.ready.then(() => { window.__info = () => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family + ' ' + f.weight); window.__ready = true; });
