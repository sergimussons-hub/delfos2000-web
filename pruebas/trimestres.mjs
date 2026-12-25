/*
 * Comprobar los trimestres que se dibujan sobre el precio.
 *
 * Lo que aquí se puede torcer no se ve mirando la pantalla: una barra puesta
 * dos meses a la izquierda sale igual de bonita y cuenta otra historia —que el
 * precio se movió por unos resultados que todavía no se habían publicado—.
 *
 * node pruebas/trimestres.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const entero = readFileSync(join(raiz, 'app.html'), 'utf8').replace(/\r\n/g, '\n');

const sacar = function (firma) {
	const desde = entero.indexOf(firma);
	const hasta = entero.indexOf('\n}\n', desde);
	if (desde < 0 || hasta < 0) throw new Error('no se encuentra «' + firma + '» en app.html');
	return entero.slice(desde, hasta + 2);
};

const ext = new Function(
	sacar('function elegir(obj, nombres)') +
		'\n' +
		sacar('function diaDe(v)') +
		'\n' +
		sacar('function calcularTendenciaFilas(filasN, modo)') +
		'\n' +
		sacar('function unoPorSemana(serie, desdeMs)') +
		'\nreturn { diaDe, calcularTendenciaFilas, unoPorSemana };',
)();

let fallos = 0;
function comprobar(titulo, ok, detalle) {
	if (!ok) fallos++;
	console.log(`  ${ok ? 'ok ' : 'FALLA'}  ${titulo}`);
	if (!ok && detalle) console.log(`         ${detalle}`);
}

/** Ocho trimestres inventados, del más reciente al más antiguo, como llega FMP. */
function trimestres() {
	const filas = [];
	for (let k = 0; k < 8; k++) {
		filas.push({
			revenue: 1000 - k * 50,
			netIncome: 100 - k * 10,
			operatingIncome: 120 - k * 10,
			grossProfit: 400 - k * 20,
			epsD: 1 - k * 0.1,
			fecha: '2026-10-28',
			publicada: true,
			etiqueta: 'T' + k,
		});
	}
	return filas;
}

console.log('\nEl día de una fecha, venga como venga');
{
	const { diaDe } = ext;
	comprobar('la corta de una con hora dentro', diaDe('2026-10-28 16:31:02') === '2026-10-28',
		'acceptedDate viene así, y pasarla entera por Date() la mueve según la zona horaria de quien mira');
	comprobar('deja la que ya es un día', diaDe('2026-09-30') === '2026-09-30');
	comprobar('y de lo que no es una fecha, nada', diaDe('') === null && diaDe(null) === null && diaDe('ayer') === null,
		'devolver algo inventado pondría una barra en un sitio cualquiera del eje');
}

console.log('\nLas series que se dibujan');
{
	const { calcularTendenciaFilas } = ext;
	const r = calcularTendenciaFilas(trimestres(), 'trimestral');
	comprobar('van del más antiguo al más nuevo', r.trimestres[0] === 'T7' && r.trimestres[7] === 'T0',
		'al revés, el dibujo iría hacia atrás en el tiempo');
	comprobar('la fecha viaja con cada uno', r.fechas.length === 8 && r.fechas.every((f) => f === '2026-10-28'),
		'sin fecha no se puede poner una barra en un eje de tiempo: es justo lo que faltaba');
	comprobar('el margen neto sale de los dos', Math.abs(r.margenSerie[7] - 0.1) < 1e-9,
		'100 sobre 1000 es un 10 %; es la fila que dice si crecer le sale a cuenta');
	comprobar('y el margen va con el trimestre que le toca',
		Math.abs(r.margenSerie[0] - 30 / 650) < 1e-9,
		'el más antiguo es el primero del dibujo, y su margen ha de ser el suyo');
}

console.log('\nEl dibujo puede ir más atrás que la comparación');
{
	const { calcularTendenciaFilas } = ext;
	// Veinte trimestres, como los que ahora se piden.
	const muchos = [];
	for (let k = 0; k < 20; k++) muchos.push({ revenue: 1000, netIncome: 100, epsD: 1, fecha: '2026-01-01', publicada: true, etiqueta: 'T' + k });
	const r = calcularTendenciaFilas(muchos, 'trimestral');
	comprobar(
		'las series llevan los veinte',
		r.ventasSerie.length === 20 && r.fechas.length === 20,
		'con ocho, los botones de 3 y 5 años dibujarían una línea larga con las barras en el último palmo',
	);
	comprobar(
		'y la comparación sigue siendo cuatro contra cuatro',
		r.completo === true && Math.abs(r.crecVentas) < 1e-9,
		'si los TTM se comieran los veinte, el titular pasaría a comparar cinco años con nada',
	);
}

console.log('\nCuando falta algo, no se inventa');
{
	const { calcularTendenciaFilas } = ext;
	const filas = trimestres();
	filas[0].fecha = null;
	filas[0].publicada = false;
	filas[2].revenue = null;
	const r = calcularTendenciaFilas(filas, 'trimestral');
	comprobar('la que no tiene fecha se queda en nulo', r.fechas[7] === null,
		'ponerla en la fecha de otra la pintaría en un sitio que no es');
	comprobar('y se sabe cuál no viene publicada', r.publicadas[7] === false && r.publicadas[0] === true,
		'la pantalla lo avisa: esa barra está a la izquierda de donde el mercado se enteró');
	comprobar('sin ventas no hay margen', r.margenSerie[5] === null,
		'dividir por lo que no hay daría cero o infinito, y los dos se leen como un dato');
}

console.log('\nUn cierre por semana');
{
	const { unoPorSemana } = ext;
	const DIA = 86400000;
	// Del lunes 5 de enero de 2026 al viernes de la semana siguiente.
	const serie = [];
	for (let k = 0; k < 12; k++) {
		const t = Date.UTC(2026, 0, 5) + k * DIA;
		const d = new Date(t).getUTCDay();
		if (d === 0 || d === 6) continue;
		serie.push({ t, p: 100 + k });
	}
	const r = unoPorSemana(serie, 0);
	comprobar('deja uno de cada semana', r.length === 2,
		'dos semanas de mercado son diez sesiones; salen ' + r.length);
	comprobar('y es el último, no el primero',
		r[0].p === 104 && r[1].p === 111,
		'quedarse el primero adelantaría cada punto cuatro días, y el dibujo saldría igual de creíble');
	comprobar('lo de antes de la fecha pedida no entra',
		unoPorSemana(serie, Date.UTC(2026, 0, 12)).length === 1,
		'traerse dos años cuando se piden dos trimestres engorda la ficha guardada para nada');
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
