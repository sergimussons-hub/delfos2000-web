/*
 * Comprobar las dos reglas del tablón que, si fallan, fallan en silencio.
 *
 * Aquí se cuenta lo que alguien hace con su dinero. Lo peligroso no es que la
 * pantalla salga torcida: es que algo se publique sin que su dueño lo haya
 * encendido, y que nadie se entere hasta que ya lo han leído los demás.
 *
 * La redacción de cada apunte se saca de app.html, para probar lo que está
 * publicado y no una copia que se va quedando atrás.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { AUTOMATICOS, TIPOS, limpiarTicker, quePublica } from '../api/tablon.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const texto = readFileSync(join(AQUI, '..', 'app.html'), 'utf8').replace(/\r\n/g, '\n');

function sacar(firma) {
	const desde = texto.indexOf(firma);
	if (desde === -1) throw new Error('no se encuentra ' + firma + ' en app.html');
	const hasta = texto.indexOf('\n}\n', desde);
	if (hasta === -1) throw new Error('no se ve dónde acaba ' + firma);
	return texto.slice(desde, hasta + 2);
}
/*
 * Las frases pasan por T(), que aquí no existe: fuera de la aplicación se
 * quedan en el castellano original, que es justo lo que estas pruebas leen.
 */
const frasePorTipo = new Function(
	'function T(s) { return s; }\n' + sacar('function frasePorTipo(') + '\nreturn frasePorTipo;',
)();

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}

console.log('\nNada se publica solo sin encenderlo');
{
	comprobar('sin nada guardado, no se publica nada',
		Object.values(quePublica(null)).every(function (v) { return v === false; }),
		'si algo naciera encendido, la primera compra de alguien saldría sin que lo supiera');
	comprobar('con la ficha vacía, tampoco',
		Object.values(quePublica({})).every(function (v) { return v === false; }));
	comprobar('un «sí» que no es un sí de verdad no cuenta',
		quePublica({ publica: { compras: 'sí', ventas: 1, seguimiento: 'true' } }).compras === false,
		'solo el booleano verdadero enciende: cualquier otra cosa es un descuido');
	comprobar('lo encendido se respeta',
		quePublica({ publica: { compras: true } }).compras === true);
	comprobar('encender una no enciende las otras',
		quePublica({ publica: { compras: true } }).ventas === false);
}

console.log('\nLo que puede llegar del navegador');
{
	comprobar('una nota es algo que se puede publicar', TIPOS.has('nota'));
	comprobar('las tres automáticas también', ['compra', 'venta', 'seguimiento'].every(function (x) { return TIPOS.has(x); }));
	comprobar('nombrar una empresa a mano, también', TIPOS.has('mirad'));
	comprobar('cualquier otra cosa, no', !TIPOS.has('loquesea') && !TIPOS.has('') && !TIPOS.has('__proto__'));

	comprobar('nombrarla a mano no pasa por el interruptor',
		!AUTOMATICOS.mirad,
		'es un clic que alguien acaba de dar: preguntarle si quiere publicarlo sería preguntar dos veces');
	comprobar('las tres que salen solas sí pasan por él',
		['compra', 'venta', 'seguimiento'].every(function (x) { return Boolean(AUTOMATICOS[x]); }),
		'si una se cayera de aquí, se publicaría aunque su dueño la tuviera apagada');

	comprobar('un ticker normal pasa', limpiarTicker(' nvda ') === 'NVDA');
	comprobar('uno de fuera de EE. UU. también', limpiarTicker('IP.MI') === 'IP.MI');
	comprobar('uno con espacios o barras se cae', limpiarTicker('NV DA') === '' && limpiarTicker('../otro') === '');
	comprobar('uno larguísimo se cae', limpiarTicker('A'.repeat(200)) === '');
	comprobar('nada es nada', limpiarTicker(null) === '' && limpiarTicker(undefined) === '');
}

console.log('\nCómo se lee cada apunte');
{
	comprobar('una compra se cuenta como compra', frasePorTipo({ tipo: 'compra', ticker: 'NVDA' }) === 'ha comprado NVDA');
	comprobar('una venta, como venta', frasePorTipo({ tipo: 'venta', ticker: 'KGC' }).indexOf('KGC') !== -1);
	comprobar('el seguimiento, como seguimiento', frasePorTipo({ tipo: 'seguimiento', ticker: 'SARO' }).indexOf('seguimiento') !== -1);
	comprobar('una nota no lleva frase hecha: lleva lo que escribió quien la puso',
		frasePorTipo({ tipo: 'nota', ticker: 'NVDA', texto: 'mirad esto' }) === null,
		'si devolviera una frase, el texto de la persona no se pintaría');
	comprobar('nombrarla a mano se lee, y con su empresa',
		frasePorTipo({ tipo: 'mirad', ticker: 'CDLR' }).indexOf('CDLR') !== -1);
	comprobar('la empresa entra por el hueco, no pegada al final',
		frasePorTipo({ tipo: 'seguimiento', ticker: 'SARO' }).indexOf('SARO en seguimiento') !== -1,
		'si la frase fuera un trozo + el ticker, no habría dónde poner la empresa en otro idioma');
	comprobar('ninguna frase dice cuántas acciones ni a qué precio',
		['compra', 'venta', 'seguimiento', 'mirad'].every(function (x) {
			const f = frasePorTipo({ tipo: x, ticker: 'NVDA', acciones: 12, precioCompra: 180 });
			return f.indexOf('12') === -1 && f.indexOf('180') === -1;
		}),
		'cuánto tiene alguien de algo es suyo, y para contarlo está la nota');
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
