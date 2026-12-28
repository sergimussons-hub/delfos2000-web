/*
 * Comprobar los idiomas contra la aplicación de verdad.
 *
 * Un diccionario se estropea en silencio. Si alguien cambia una frase de la
 * pantalla y no la traducción, la clave deja de existir: no falla nada, no
 * avisa nadie, y ese texto vuelve al castellano sin que se note hasta que un
 * catalanoparlante se topa con él. Esto lo convierte en un fallo ruidoso.
 *
 * Y vigila la otra regla, la de los números: 2.697,84 en los tres idiomas.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const AQUI = dirname(fileURLToPath(import.meta.url));
const RAIZ = join(AQUI, '..');

function buscarParser() {
	for (const sitio of [join(RAIZ, 'package.json'), join(RAIZ, '..', 'sharpa2000', 'package.json')]) {
		try { return createRequire(sitio)('@babel/parser'); } catch { /* el siguiente */ }
	}
	return null;
}
const parser = buscarParser();
if (!parser) {
	console.log('\nNo encuentro @babel/parser. Instálalo con:  npm install\n');
	process.exit(1);
}

const html = readFileSync(join(RAIZ, 'app.html'), 'utf8');
const bloque = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].filter((x) => /text\/babel/.test(x[1]))[0];
const codigo = bloque[2].replace(/\r\n/g, '\n');   // el fichero va en CRLF; buscar texto en LF es más simple
const arbol = parser.parse(codigo, { sourceType: 'script', plugins: ['jsx'] });

/* Las claves que la aplicación pide de verdad: los T("…") que hay escritos. */
const enUso = new Set();
(function rec(n) {
	if (!n || typeof n !== 'object') return;
	if (Array.isArray(n)) return n.forEach(rec);
	if (!n.type) return;
	if (n.type === 'CallExpression' && n.callee && n.callee.name === 'T') {
		const a = n.arguments[0];
		if (a && a.type === 'StringLiteral') enUso.add(a.value);
	}
	for (const k of Object.keys(n)) { if (k === 'loc' || k === 'extra') continue; rec(n[k]); }
})(arbol.program);

/* Y los diccionarios, sacados del propio fichero. */
const desdeTextos = codigo.indexOf('const TEXTOS = {');
const hastaTextos = codigo.indexOf('\n};\n', desdeTextos) + 3;
if (desdeTextos === -1 || hastaTextos === 2) throw new Error('no encuentro los diccionarios en app.html');
const TEXTOS = new Function(codigo.slice(desdeTextos, hastaTextos) + '\nreturn TEXTOS;')();

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}

/*
 * Lo que llega a T() dentro de una variable.
 *
 * Hay textos que se guardan en castellano dentro de un objeto y se traducen al
 * pintarlos: T(p.e) con las nueve pruebas del F-Score, T(f.lectura) con su
 * veredicto, T(tramo) con los rótulos de los tramos —que son además el valor
 * del estado y por eso siguen en castellano en la lista—. Desde fuera ninguno
 * se ve como un T("…") escrito, así que se dan por buenos los que aparecen
 * como texto literal en alguna parte del fichero: la frase existe en el código
 * y se traduce al llegar a la pantalla.
 *
 * Esto sigue cazando lo que de verdad sobra: una clave que ya no está escrita
 * en ninguna parte porque alguien cambió la frase de la pantalla.
 */
const literales = new Set();
/*
 * Fuera el propio diccionario. Dentro de él toda clave es un texto literal, y
 * buscarlas ahí hacía que cada una se encontrara a sí misma: la comprobación
 * pasaba siempre, también con una clave muerta metida a posta para probarla.
 */
const codigoSinDiccionario = codigo.slice(0, desdeTextos) + codigo.slice(hastaTextos);
for (const m of codigoSinDiccionario.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)) literales.add(JSON.parse('"' + m[1] + '"'));
for (const m of codigoSinDiccionario.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
	try { literales.add(JSON.parse('"' + m[1].replace(/"/g, '\\"') + '"')); } catch { /* comilla rara, da igual */ }
}
const PORVARIABLE = literales;

console.log('\nCada traducción tiene su sitio en la pantalla');
for (const idioma of ['ca', 'en']) {
	const huerfanas = Object.keys(TEXTOS[idioma]).filter(function (k) { return !enUso.has(k) && !PORVARIABLE.has(k); });
	comprobar('en ' + idioma + ', ninguna traducción sobra',
		huerfanas.length === 0,
		huerfanas.length ? huerfanas.length + ' sin sitio, la primera: ' + JSON.stringify(huerfanas[0]).slice(0, 70) : '');
}

console.log('\nNinguna traducción vacía');
for (const idioma of ['ca', 'en']) {
	const vacias = Object.entries(TEXTOS[idioma]).filter(function (p) { return !String(p[1]).trim(); });
	comprobar('en ' + idioma + ', ninguna cadena en blanco', vacias.length === 0,
		vacias.length ? JSON.stringify(vacias[0][0]).slice(0, 60) : '');
}

console.log('\nLos números no cambian de idioma');
{
	const fmt = codigo.slice(codigo.indexOf('const fmt = '), codigo.indexOf('const fmt = ') + 900);
	const cuantos = (fmt.match(/toLocaleString\("es-ES"/g) || []).length;
	comprobar('fmt sigue formateando en es-ES', cuantos === 3,
		'son ' + cuantos + ': 2.697,84 tiene que leerse igual en los tres idiomas');
	comprobar('fuera de fmt no queda ningún es-ES suelto',
		(codigo.match(/toLocale(Date|Time)String\("es-ES"/g) || []).length === 0);
}

/*
 * Que el motor siga ahí.
 *
 * Esto nace de una página en blanco en producción: una inyección del
 * diccionario se llevó por delante cincuenta líneas —LOCALE, T(), los colores—
 * y el fichero seguía compilando, porque faltar una constante no es un error
 * de sintaxis. El navegador decía "LOCALE is not defined" y no pintaba nada.
 * Un fallo de los que no se ven hasta que lo ve el usuario.
 */
console.log('\nEl motor de idiomas está entero');
{
	const PIEZAS = [
		['la lista de idiomas', 'const IDIOMAS = ['],
		['los locales', 'const LOCALES = {'],
		['el idioma elegido', 'const IDIOMA = idiomaGuardado()'],
		['el locale', 'const LOCALE = LOCALES[IDIOMA]'],
		['el nombre del idioma para el modelo', 'const EN_QUE_IDIOMA'],
		['la función T()', 'function T(es)'],
		['el cambio de idioma', 'function cambiarIdioma('],
		['los colores', 'const C = {'],
	];
	for (const p of PIEZAS) comprobar(p[0] + ' sigue declarado', codigo.includes(p[1]), p[1]);
	comprobar('T() se declara antes de usarse',
		codigo.indexOf('function T(es)') < codigo.indexOf('T("'),
		'alguien usa T() más arriba de donde se define');
}

console.log('\nCuánto está traducido');
{
	const total = enUso.size;
	for (const idioma of ['ca', 'en']) {
		const hechas = [...enUso].filter(function (k) { return TEXTOS[idioma][k]; }).length;
		console.log('  ·   ' + idioma + ': ' + hechas + ' de ' + total +
			' (' + Math.round(hechas * 100 / total) + ' %) — el resto sale en castellano, que es la clave');
	}
	comprobar('la aplicación pide más de trescientos textos', total > 300, String(total));

	/*
	 * Y que ninguna frase esté traducida dos veces.
	 *
	 * Un diccionario es un objeto, así que una clave repetida no da error: gana
	 * la última y la otra se pierde en silencio. Pasó con "HOY", que ya estaba
	 * traducido y se volvió a meter sesenta líneas más arriba. Si las dos
	 * traducciones no coincidieran, la aplicación enseñaría una y quien editara
	 * la otra no entendería por qué no cambia nada.
	 */
	const trozo = codigo.slice(desdeTextos, hastaTextos);
	const repetidas = [];
	['ca', 'en'].forEach(function (idioma) {
		const dentro = trozo.indexOf('\n  ' + idioma + ': {');
		if (dentro === -1) return;
		const fin = trozo.indexOf('\n  },', dentro);
		const vistas = {};
		const claves = [...trozo.slice(dentro, fin === -1 ? undefined : fin).matchAll(/\n    "((?:[^"\\]|\\.)*)":/g)];
		claves.forEach(function (m) {
			if (vistas[m[1]]) repetidas.push(idioma + ' · ' + m[1]);
			vistas[m[1]] = true;
		});
	});
	comprobar('ninguna frase está traducida dos veces en el mismo idioma',
		repetidas.length === 0, repetidas.join(' / '));
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
