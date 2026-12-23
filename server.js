// Servidor del juego + ranking compartido (Node 18+, sin dependencias)
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const HTML = path.join(__dirname, "index.html"), ARCHIVO = path.join(__dirname, "ranking.json");
// Lista de equipos tomada del propio juego
const EQUIPOS = [...fs.readFileSync(HTML, "utf8").split("const EQUIPOS=[")[1].split("];")[0].matchAll(/\[\s*"([^"]+)"/g)].map(m => m[1]);

// Base de datos de Replit (en la app publicada la URL está en /tmp/replitdb). Fuera de Replit usa ranking.json
function urlDB() { try { return fs.readFileSync("/tmp/replitdb", "utf8").trim(); } catch (e) { return process.env.REPLIT_DB_URL; } }
async function leer() {
  const u = urlDB();
  if (u) {
    const r = await fetch(u + "/ranking");
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("DB " + r.status); // nunca pisar datos si falla la lectura
    return JSON.parse(await r.text());
  }
  return fs.existsSync(ARCHIVO) ? JSON.parse(fs.readFileSync(ARCHIVO, "utf8")) : null;
}
async function escribir(d) {
  const u = urlDB(), texto = JSON.stringify(d);
  if (!u) return fs.writeFileSync(ARCHIVO, texto);
  const r = await fetch(u, { method: "POST", body: new URLSearchParams({ ranking: texto }) });
  if (!r.ok) throw new Error("DB " + r.status);
}
const vacio = () => ({ equipos: {}, partidas: {}, jugadores: {} });
const dia = (atras = 0) => new Date(Date.now() - 3 * 3600e3 - atras * 864e5).toISOString().slice(0, 10); // hora de Uruguay
const num = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));

async function registrar(b) {
  const { tipo, jugador, partida, equipo } = b;
  const valido = x => typeof x === "string" && /^[a-z0-9-]{8,40}$/.test(x);
  if (!valido(jugador) || !valido(partida) || !EQUIPOS.includes(equipo) || !["inicio", "fin"].includes(tipo)) return { error: "datos inválidos" };
  const d = (await leer()) || vacio();
  const e = d.equipos[equipo] ||= { puntos: 0, elegido: 0, hinchas: {}, dias: {} };
  const p = d.partidas[partida] ||= { equipo, fin: false };
  const h = crypto.createHash("sha256").update(jugador).digest("hex").slice(0, 16);
  if (!p.contada) { p.contada = true; d.equipos[p.equipo].elegido++; d.equipos[p.equipo].hinchas[h] = 1; }
  let puntos = 0;
  if (tipo === "fin" && !p.fin && p.equipo === equipo) {
    p.fin = true;
    const j = d.jugadores[h]?.dia === dia() ? d.jugadores[h] : { dia: dia(), n: 0 };
    if (j.n < 5) { // solo suman las primeras 5 carreras terminadas por día
      puntos = num(b.rendimiento, 100) + 10 * num(b.titulos, 40);
      e.puntos += puntos;
      e.dias[dia()] = (e.dias[dia()] || 0) + puntos;
      j.n++; d.jugadores[h] = j;
    }
  }
  for (const k in e.dias) if (k < dia(6)) delete e.dias[k];
  const ids = Object.keys(d.partidas);
  ids.slice(0, Math.max(0, ids.length - 5000)).forEach(k => delete d.partidas[k]);
  await escribir(d);
  return { puntos };
}

async function ranking() {
  const d = (await leer()) || vacio(), todos = new Set();
  const equipos = EQUIPOS.map(nombre => {
    const e = d.equipos[nombre] || { puntos: 0, elegido: 0, hinchas: {}, dias: {} };
    Object.keys(e.hinchas).forEach(h => todos.add(h));
    const semana = Object.entries(e.dias).reduce((a, [k, v]) => (k >= dia(6) ? a + v : a), 0);
    return { nombre, puntos: e.puntos, semana, elegido: e.elegido, hinchas: Object.keys(e.hinchas).length };
  });
  return { equipos, participantes: todos.size };
}

let cola = Promise.resolve(); // las escrituras van de a una
function responder(res, codigo, dato, tipo = "application/json") {
  res.writeHead(codigo, { "Content-Type": tipo + "; charset=utf-8", "Cache-Control": "no-store" });
  res.end(tipo === "application/json" ? JSON.stringify(dato) : dato);
}
http.createServer(async (req, res) => {
  try {
    const ruta = req.url.split("?")[0];
    if (ruta === "/api/ranking") return responder(res, 200, await ranking());
    if (ruta === "/api/partida" && req.method === "POST") {
      let cuerpo = "";
      for await (const c of req) { cuerpo += c; if (cuerpo.length > 2000) return responder(res, 413, {}); }
      let b; try { b = JSON.parse(cuerpo) || {}; } catch (e) { return responder(res, 400, {}); }
      const tarea = cola.then(() => registrar(b));
      cola = tarea.catch(() => {});
      const r = await tarea;
      return responder(res, r.error ? 400 : 200, r);
    }
    if (ruta === "/" || ruta === "/index.html") return responder(res, 200, fs.readFileSync(HTML), "text/html");
    responder(res, 404, {});
  } catch (err) { console.error(err); responder(res, 500, { error: "error del servidor" }); }
}).listen(process.env.PORT || 3000, "0.0.0.0", () => console.log("Juego listo"));
