import {isIPv4} from 'node:net';
import {fail} from './errors.mjs';

const prefix='AS-PC/1 ';
function privateAddress(value) {
  if (typeof value!=='string' || !isIPv4(value)) return false;
  const [first,second]=value.split('.').map(Number);
  return first===10 || (first===172 && second>=16 && second<=31) || (first===192 && second===168);
}

// Only the target of Entrada / Salida audit events carries a Windows card.
// Keeping it here gives it the same retention and permissions as the connection IP.
export function equipmentTarget(input) {
  if (input==null) return null;
  const {host,model,system,lan,issued}=input;
  if (typeof host!=='string' || !/^[\p{L}\p{N}_.-]{1,63}$/u.test(host)
      || ![model,system].every(s=>typeof s==='string' && s.trim() && s.length<=120 && !/[\p{Cc}\p{Cf}]/u.test(s))
      || (lan!==null && !privateAddress(lan))) {
    throw fail(400,'Ficha de equipo inválida. Volvé a adjuntarla o quitá la ficha.');
  }
  const age=Date.now()-Date.parse(issued);
  if (typeof issued!=='string' || !Number.isFinite(age) || age>600000 || age< -120000) {
    throw fail(400,'La ficha venció o el reloj del equipo es incorrecto. Generá una nueva o quitá la ficha.');
  }
  return prefix+JSON.stringify({host,model:model.trim(),system:system.trim(),lan,issued:new Date(issued).toISOString()});
}

export function readEquipment(target) {
  if (!target?.startsWith(prefix)) return null;
  try { return JSON.parse(target.slice(prefix.length)); }
  catch { return null; }
}
