const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 8080;
const THREE_DIR = path.join(__dirname, 'node_modules', 'three');
const FILES = {
  '/three/three.module.js': [path.relative(__dirname, path.join(THREE_DIR, 'build/three.module.js')), 'text/javascript'],
  '/three/VRButton.js': [path.relative(__dirname, path.join(THREE_DIR, 'examples/jsm/webxr/VRButton.js')), 'text/javascript'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/.well-known/assetlinks.json': ['assetlinks.json', 'application/json']
};
const server = http.createServer((req, res) => {
  const [name, type] = FILES[req.url.split('?')[0]] || ['index.html', 'text/html; charset=utf-8'];
  const file = path.join(__dirname, name);
  if (!fs.existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
const wss = new WebSocketServer({ server, maxPayload: 2048 });
const rooms = new Map();
let nextId = 1;

const send = (p, m) => p.ws.readyState === WebSocket.OPEN && p.ws.send(JSON.stringify(m));
const all = (room, m) => room.players.forEach(p => send(p, m));
const reset = p => Object.assign(p, { hp: 100, medkits: 2 });
const health = p => send(p, { t: 'hp', hp: p.hp, medkits: p.medkits });

wss.on('connection', ws => {
  const me = reset({ id: nextId++, ws, team: 0, last: 0, pose: null });
  let room = null;

  function join(code) {
    room = rooms.get(code);
    const count = t => [...room.players.values()].filter(p => p.team === t).length;
    me.team = count(0) <= count(1) ? 0 : 1;
    room.players.set(me.id, me);
    send(me, { t: 'welcome', id: me.id, team: me.team, code, score: room.score });
  }

  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m) return;
    if (!room) {
      if (m.t === 'create') {
        let code;
        do code = String(Math.floor(1000 + Math.random() * 9000)); while (rooms.has(code));
        rooms.set(code, { players: new Map(), score: [0, 0] });
        join(code);
      }
      if (m.t === 'join') rooms.has(m.code) ? join(m.code) : send(me, { t: 'nocode' });
      return;
    }
    if (m.t === 'pose' && Array.isArray(m.p) && m.p.length === 14 && m.p.every(Number.isFinite)) me.pose = m.p;
    if (m.t === 'heal' && me.hp > 0 && me.hp < 100 && me.medkits > 0) {
      me.medkits--;
      me.hp = Math.min(100, me.hp + 50);
      health(me);
    }
    if (m.t === 'shot' && me.hp > 0 && Date.now() - me.last > 200) {
      me.last = Date.now();
      all(room, { t: 'shot', id: me.id, a: m.a, b: m.b });
      const v = room.players.get(m.hit);
      if (!v || v.team === me.team || v.hp <= 0) return;
      v.hp = Math.max(0, v.hp - 34);
      health(v);
      send(me, { t: 'hit' });
      if (v.hp > 0) return;
      room.score[me.team]++;
      all(room, { t: 'score', score: room.score });
      setTimeout(() => { reset(v); health(v); send(v, { t: 'spawn' }); }, 3000);
    }
  });
  ws.on('close', () => {
    if (!room) return;
    room.players.delete(me.id);
    if (!room.players.size) rooms.delete([...rooms].find(r => r[1] === room)[0]);
  });
});

setInterval(() => rooms.forEach(room => all(room, {
  t: 'state',
  players: [...room.players.values()].filter(p => p.pose).map(p => [p.id, p.team, p.hp, p.pose])
})), 50);

server.listen(PORT, () => console.log(`Game running on http://localhost:${PORT}`));
