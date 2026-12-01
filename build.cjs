// src/app.html に部品を埋め込んで public/index.html（公開する1ファイル）を作る
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
/** 地図データ（map.json）と地図の絵（map.svg。原本 mockup/Main.dc.html の SVG）を埋め込む */
function mapPart() {
  const M = JSON.parse(read('data/map.json'));
  const svg = read('data/map.svg');
  if (/<script|\son\w+=|href/i.test(svg)) throw new Error('map.svg に script・イベント・リンクが入っています');
  return 'window.YY_MAP = ' + JSON.stringify(M) + ';\nwindow.YY_MAPSVG = ' + JSON.stringify(svg) + ';';
}
// 部品を足したら、ここと app.html の /*__名前__*/ を足す
const parts = { ICONS: () => read('src/icons.js'), FAMNET: () => read('src/famnet.js'), MAP: mapPart, RULES: () => read('src/rules.js'), ENGINE: () => read('src/engine.js'), CPU: () => read('src/cpu.js'), GAME: () => read('src/game.js') };
let out = read('src/app.html');
for (const [k, f] of Object.entries(parts)) {
  const code = f();
  if (/<\/script/i.test(code)) throw new Error(k + ' に </script が含まれています');
  const mark = '/*__' + k + '__*/';
  if (out.split(mark).length !== 2) throw new Error('テンプレートの ' + mark + ' が1つではありません');
  out = out.replace(mark, () => code);
}
fs.mkdirSync(path.join(__dirname, 'public'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'public', 'index.html'), out);
console.log('built public/index.html (' + out.length + ' chars)');
