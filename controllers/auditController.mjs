import { canSupervise } from '../models/users.mjs';
import { isIP } from 'node:net';
import { listAudit } from '../models/audit.mjs';
import { fail } from '../models/errors.mjs';

function normalize(value) {
  if (!isIP(value)) return null;
  if (value.startsWith('::ffff:') && isIP(value.slice(7)) === 4) return value.slice(7);
  return isIP(value) === 6 ? new URL('http://['+value+']/').hostname.slice(1,-1) : value;
}

export function requestInfo(req, render = process.env.RENDER === 'true') {
  let ip = normalize(req.socket.remoteAddress);
  let source = 'Directa';
  if (render) {
    // Only use a reported address when both edge headers agree.
    const chain = (req.headers['x-forwarded-for'] || '').split(',').slice(-2).map(v=>normalize(v.trim()));
    const edge = normalize(req.headers['cf-connecting-ip']);
    ip = edge && chain.includes(edge) ? edge : null;
    source = ip ? 'Proxy Render' : 'Origen sin confirmar';
  }
  const ua = req.headers['user-agent'] || '';
  const browser = /Edg[A-Za-z]*\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera'
    : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome'
    : /Safari/.test(ua) ? 'Safari' : 'Otro';
  const device = /iPad|Tablet/i.test(ua) ? 'Tableta' : /Mobile|Android|iPhone/i.test(ua)
    ? 'Celular' : /Windows|Macintosh|Linux/.test(ua) ? 'Computadora' : 'Desconocido';
  return { ip, source, browser, device };
}

export async function auditHistory(user) {
  if (!canSupervise(user)) throw fail(403,'Acceso exclusivo de supervisión.');
  return listAudit();
}
