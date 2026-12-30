import http from 'node:http';
import { readFileSync } from 'node:fs';
import { handleApi } from './controllers/api.mjs';

const views = new Map([
  ['/map.js', ['map.js','text/javascript']],
  ['/inbox.js', ['inbox.js','text/javascript']],
  ['/', ['index.html','text/html']],
  ['/reminders.js', ['reminders.js','text/javascript']],
  ['/notification-worker.js', ['notification-worker.js','text/javascript']],
  ['/audit.js', ['audit.js','text/javascript']],
  ['/schedules.js', ['schedules.js','text/javascript']],
  ['/app.js', ['app.js','text/javascript']],
  ['/styles.css', ['styles.css','text/css']]
]);

export const server = http.createServer(async (req,res) => {
  const json = (code,data) => {
    res.writeHead(code, {
      'Content-Type':'application/json; charset=utf-8',
      'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'
    });
    res.end(JSON.stringify(data));
  };
  try {
    const {pathname:path} = new URL(req.url,'http://localhost');
    if (req.method === 'GET' && views.has(path)) {
      const [file,type] = views.get(path);
      const content = readFileSync(new URL('./views/'+file,import.meta.url));
      res.writeHead(200, {
        'Content-Type':type+'; charset=utf-8',
        'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'",
        'Permissions-Policy':'camera=(self), geolocation=(self), microphone=()'
      });
      return res.end(content);
    }
    await handleApi(req,res,path,json);
  } catch(error) {
    if (!error.status) console.error(error);
    json(error.status || 500,{message:error.status ? error.message : 'Error al guardar la solicitud.'});
  }
});
server.listen(Number(process.env.PORT || process.env.MARCACION_PORT || 4173),process.env.MARCACION_HOST || '127.0.0.1');
