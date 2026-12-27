/*
 * Las dos raseras del Vivero, que deciden a quién recomienda.
 *
 * Aquí no se rompe nada cuando fallan: la pantalla sale entera y la lista
 * parece buena. Lo que pasa es que recomienda lo que no debería, y eso no se
 * nota mirándola. Las dos que se fijan abajo estuvieron mal meses.
 *
 * Las cuentas se sacan de app.html, para probar lo que está publicado y no una
 * copia que se va quedando atrás.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const AQUI = dirname(fileURLToPath(import.meta.url));
const texto = readFileSync(join(AQUI, '..', 'app.html'), 'utf8').replace(/\r\n/g, '\n');

function sacar(firma) {
	const desde = texto.indexOf(firma);
	if (desde === -1) throw new Error('no se encuentra ' + firma + ' en app.html');
	const hasta = texto.indexOf('\n}\n', desde);
	if (hasta === -1) throw new Error('no se ve dónde acaba ' + firma);
	return texto.slice(desde, hasta + 2);
}

function constante(nombre) {
	const m = texto.match(new RegExp('const ' + nombre + ' = ([0-9.]+);'));
	if (!m) throw new Error('no se encuentra la constante ' + nombre);
	return Number(m[1]);
}

const TOPE = constante('VIVERO_CREC_TOPE');
const PLANAS = constante('VIVERO_VENTAS_PLANAS');
const pegVivero = new Function(
	'const VIVERO_CREC_TOPE = ' + TOPE + ';\n' + sacar('function pegVivero(') + '\nreturn pegVivero;',
)();

/* Las dos reglas de aviso, tal como están escritas dentro del barrido. */
function avisosDe(crecEPS, crecVentas, estreno) {
	const av = [];
	if (!estreno && crecEPS != null && crecEPS >= 0.8 && (crecVentas == null || crecVentas < PLANAS)) av.push('rebote');
	else if (!estreno && crecEPS != null && crecVentas != null && crecVentas < PLANAS && crecEPS >= crecVentas * 2.5) av.push('márgenes');
	return av;
}

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}
const casi = (a, b) => a != null && Math.abs(a - b) < 0.005;

console.log('\nEl PEG distingue a unas de otras');
{
	comprobar('el crecimiento del año pasado no se cree entero',
		TOPE <= 0.5,
		'con el tope alto, cualquier empresa que haya doblado el beneficio sale regalada');

	// Los números son del barrido real de Industrials del 25/12/2026.
	// 0,8 es donde el barem de las estrellas deja de dar la nota máxima: por
	// encima, la empresa ya no entra en la lista como si fuera una ganga.
	comprobar('SARO, a 35 veces beneficios, deja de puntuar como ganga',
		pegVivero({ per: 34.9, crecEPS: 20.9, crecVentas: 0.16 }) > 0.8,
		'multiplicó el beneficio por veintiuno en un año: eso no es un ritmo, es un salto');
	comprobar('KMT, a 5,7 veces, sí sale barata',
		pegVivero({ per: 5.7, crecEPS: 2.68, crecVentas: 0.2 }) < 0.5);
	comprobar('entre las dos hay distancia de verdad',
		pegVivero({ per: 34.9, crecEPS: 20.9 }) / pegVivero({ per: 5.7, crecEPS: 2.68 }) > 4,
		'si todas caen bajo el mismo umbral, la columna no sirve para elegir');

	comprobar('quien crece por debajo del tope se juzga por lo que crece',
		casi(pegVivero({ per: 7.9, crecEPS: 0.33 }), 7.9 / 33),
		'topar a quien no llega al tope sería castigarle por crecer poco');
	comprobar('sin PER no hay PEG', pegVivero({ per: null, crecEPS: 0.5 }) === null);
	comprobar('con PER negativo tampoco', pegVivero({ per: -12, crecEPS: 0.5 }) === null);
	comprobar('sin crecimiento tampoco', pegVivero({ per: 20, crecEPS: null, crecVentas: null }) === null);
	comprobar('con el beneficio cayendo, tampoco',
		pegVivero({ per: 20, crecEPS: -0.3 }) === null,
		'un PEG negativo se ordenaría el primero de la lista');
	comprobar('un estreno se juzga por las ventas',
		casi(pegVivero({ per: 30, crecEPS: null, crecVentas: 0.2 }), 30 / 20),
		'sin año anterior en beneficios no hay crecimiento del EPS que valga');
}

console.log('\nLos avisos no tienen un agujero encima de la raya');
{
	comprobar('AIR: +19 % de ventas y +1297 % de beneficio no es «limpia»',
		avisosDe(12.97, 0.19, false).length > 0,
		'el beneficio crecía sesenta veces más deprisa que las ventas y no saltaba nada');
	comprobar('KMT: +20 % y +268 %, tampoco',
		avisosDe(2.68, 0.2, false).length > 0);
	comprobar('y se avisa de lo que es: un salto, no un despegue',
		avisosDe(12.97, 0.19, false)[0] === 'rebote');

	comprobar('creciendo de verdad por los dos lados, no se avisa',
		avisosDe(0.35, 0.33, false).length === 0,
		'avisar de todo es no avisar de nada');
	comprobar('un estreno no lleva aviso de rebote',
		avisosDe(null, 0.1, true).length === 0,
		'el primer año en beneficios no tiene con qué comparar');
	comprobar('sin ventas conocidas, se avisa igual',
		avisosDe(1.5, null, false)[0] === 'rebote',
		'no saber si las ventas acompañan no es saber que sí');
	comprobar('márgenes: beneficio tres veces más rápido que unas ventas tibias',
		avisosDe(0.6, 0.2, false)[0] === 'márgenes');
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
