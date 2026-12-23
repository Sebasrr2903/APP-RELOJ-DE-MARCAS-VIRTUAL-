import { canSupervise } from '../models/users.mjs';
import { BlockList, isIP } from 'node:net';
import { listAudit } from '../models/audit.mjs';
import { fail } from '../models/errors.mjs';

function normalize(value) {
  if (typeof value!=='string' || value.includes('%')) return null;
  let address=value.trim();
  const endpoint=address.match(/^(?:\[([0-9a-f:.]+)\](?::(\d{1,5}))?|([\d.]+):(\d{1,5}))$/i);
  if (endpoint) {
    if (Number(endpoint[2]??endpoint[4]??0)>65535) return null;
    address=endpoint[1]??endpoint[3];
  }
  const family=isIP(address);
  if (family!==6) return family===4 ? address : null;
  const ip=new URL('http://['+address+']/').hostname.slice(1,-1);
  if (!ip.startsWith('::ffff:')) return ip;
  return ip.slice(7).split(':').flatMap(hex=>{
    const n=parseInt(hex,16);
    return [n>>8,n&255];
  }).join('.');
}

function ranges(cidrs) {
  const v4=new BlockList(), v6=new BlockList();
  for (const cidr of cidrs) {
    const [address,bits]=cidr.split('/');
    if (isIP(address)===6) v6.addSubnet(address,Number(bits),'ipv6');
    else v4.addSubnet(address,Number(bits),'ipv4');
  }
  return ip=>isIP(ip)===6 ? v6.check(ip,'ipv6') : v4.check(ip,'ipv4');
}

// https://www.cloudflare.com/ips-v4 and https://www.cloudflare.com/ips-v6
const cloudflare=ranges([
  '173.245.48.0/20','103.21.244.0/22','103.22.200.0/22','103.31.4.0/22',
  '141.101.64.0/18','108.162.192.0/18','190.93.240.0/20','188.114.96.0/20',
  '197.234.240.0/22','198.41.128.0/17','162.158.0.0/15','104.16.0.0/13',
  '104.24.0.0/14','172.64.0.0/13','131.0.72.0/22','2400:cb00::/32',
  '2606:4700::/32','2803:f800::/32','2405:b500::/32','2405:8100::/32',
  '2a06:98c0::/29','2c0f:f248::/32'
]);
const reserved=ranges([
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3',
  '::/3','4000::/2','8000::/1','2001:db8::/32','3fff::/20'
]);

const internal=ranges(['10.0.0.0/8','172.16.0.0/12','192.168.0.0/16','fc00::/7']);

function renderAddress(headers) {
  const unknown=reason=>({ip:null,source:'Origen sin confirmar · '+reason});
  const forwarded=headers['x-forwarded-for'];
  if (typeof forwarded!=='string' || !forwarded.trim()) return unknown('Falta X-Forwarded-For');
  // Stop at the nearest non-infrastructure hop. Never trust the leftmost entry by default.
  const hops=forwarded.split(',');
  let candidate=normalize(hops.pop());
  while (candidate && internal(candidate)) candidate=normalize(hops.pop());
  const viaEdge=candidate && cloudflare(candidate);
  if (viaEdge) candidate=normalize(hops.pop());
  const edge=headers['cf-connecting-ip'];
  if (!candidate) return unknown('Cadena incompleta');
  if (reserved(candidate) || cloudflare(candidate)) return unknown('Dirección de red reservada o proxy');
  if (edge!==undefined && normalize(edge)!==candidate) return unknown('Cabeceras distintas');
  return {ip:candidate,source:'Render · X-Forwarded-For'};
}

export function requestInfo(req, render = process.env.RENDER === 'true') {
  let ip = normalize(req.socket.remoteAddress);
  let source = 'Directa';
  if (render) {
    ({ip,source}=renderAddress(req.headers));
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
