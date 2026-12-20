/*
 * Comprobar `comoVaLaCartera` fuera del navegador.
 *
 * Se saca la función del app.html tal cual está y se le dan carteras donde el
 * resultado se sabe a mano. Es la parte que no se puede mirar en la pantalla:
 * la línea de abajo de la cartera son cuatro píxeles de alto y una cifra, y de
 * esa cifra ya ha salido mal el porcentaje una vez sin que el dibujo cambiara.
 *
 * node pruebas/cartera.mjs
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

/*
 * Las dos a la vez, porque una llama a la otra: la que dibuja la línea le
 * pregunta a la otra en qué moneda está cada posición. Sacando solo la primera,
 * lo que se probaba era una función a la que le falta la mitad del suelo.
 */
const extraidas = new Function(
	sacar('function dineroDeLaCartera(posiciones)') +
		'\n' +
		sacar('function comoVaLaCartera(posiciones, series') +
		'\nreturn { dineroDeLaCartera: dineroDeLaCartera, comoVaLaCartera: comoVaLaCartera };',
)();
const comoVaLaCartera = extraidas.comoVaLaCartera;
const dineroDeLaCartera = extraidas.dineroDeLaCartera;

let fallos = 0;
function comprobar(titulo, ok, detalle) {
	console.log((ok ? '  ok  ' : '  FALLA  ') + titulo + (ok ? '' : ' → ' + detalle));
	if (!ok) fallos++;
}

const dia = (s) => new Date(s + 'T00:00:00Z').getTime();

// --- 1. Una sola posición: el resultado es acciones × (cierre − compra).
{
	const pos = [{ ticker: 'A', acciones: 10, precioCompra: 100, fecha: '2026-01-05T10:00:00Z' }];
	const ser = { A: [
		{ t: dia('2026-01-05'), p: 90 },   // anterior a la hora de compra
		{ t: dia('2026-01-06'), p: 110 },
		{ t: dia('2026-01-07'), p: 95 },
	] };
	const l = comoVaLaCartera(pos, ser);
	/*
	 * El cierre del día de la compra cuenta, aunque se comprara a media tarde:
	 * el cierre es posterior a la compra. Comparando instantes se quedaba fuera
	 * —la serie marca los cierres a medianoche— y la línea empezaba un día
	 * tarde, con lo que el primer punto ya traía encima el movimiento de un día.
	 */
	comprobar('empieza el día de la compra, cierre incluido', l.length === 3, 'salen ' + l.length);
	comprobar('ese día pierde 10 × (100 − 90)', l[0] && l[0].resultado === -100, l[0] && l[0].resultado);
	comprobar('gana 10 × (110 − 100)', l[1] && l[1].resultado === 100, l[1] && l[1].resultado);
	comprobar('pierde 10 × (100 − 95)', l[2] && l[2].resultado === -50, l[2] && l[2].resultado);
	comprobar('lo puesto son 1000 siempre', l.every((x) => x.puesto === 1000), JSON.stringify(l.map((x) => x.puesto)));
}

// --- 2. Dos posiciones compradas en días distintos.
{
	const pos = [
		{ ticker: 'A', acciones: 10, precioCompra: 100, fecha: '2026-01-01T00:00:00Z' },
		{ ticker: 'B', acciones: 5, precioCompra: 200, fecha: '2026-01-03T00:00:00Z' },
	];
	const ser = {
		A: [{ t: dia('2026-01-01'), p: 100 }, { t: dia('2026-01-02'), p: 105 }, { t: dia('2026-01-03'), p: 105 }],
		B: [{ t: dia('2026-01-01'), p: 190 }, { t: dia('2026-01-02'), p: 195 }, { t: dia('2026-01-03'), p: 210 }],
	};
	const l = comoVaLaCartera(pos, ser);
	const el = (f) => l.find((x) => x.t === dia(f));
	comprobar('el día 2 solo cuenta A', el('2026-01-02') && el('2026-01-02').resultado === 50 && el('2026-01-02').puesto === 1000,
		JSON.stringify(el('2026-01-02')));
	comprobar('B no se cuenta antes de comprarla', el('2026-01-01') && el('2026-01-01').puesto === 1000,
		JSON.stringify(el('2026-01-01')));
	// Día 3: A da 10×(105−100)=50, B da 5×(210−200)=50.
	comprobar('el día 3 cuenta las dos', el('2026-01-03') && el('2026-01-03').resultado === 100 && el('2026-01-03').puesto === 2000,
		JSON.stringify(el('2026-01-03')));
}

// --- 3. A una le falta un día: se arrastra su último cierre, no cae a cero.
{
	const pos = [
		{ ticker: 'A', acciones: 1, precioCompra: 10, fecha: '2026-01-01T00:00:00Z' },
		{ ticker: 'B', acciones: 1, precioCompra: 10, fecha: '2026-01-01T00:00:00Z' },
	];
	const ser = {
		A: [{ t: dia('2026-01-01'), p: 10 }, { t: dia('2026-01-02'), p: 12 }, { t: dia('2026-01-03'), p: 12 }],
		B: [{ t: dia('2026-01-01'), p: 10 }, /* le falta el 2 */ { t: dia('2026-01-03'), p: 10 }],
	};
	const l = comoVaLaCartera(pos, ser);
	const el = (f) => l.find((x) => x.t === dia(f));
	comprobar('el día que falta no hunde la cartera', el('2026-01-02') && el('2026-01-02').resultado === 2,
		'resultado ' + (el('2026-01-02') && el('2026-01-02').resultado) + ', esperado 2');
}

// --- 4. Sin precio de compra no entra; sin serie tampoco.
{
	const pos = [
		{ ticker: 'A', acciones: 1, precioCompra: 0, fecha: '2026-01-01T00:00:00Z' },
		{ ticker: 'B', acciones: 1, precioCompra: 10, fecha: '2026-01-01T00:00:00Z' },
		{ ticker: 'C', acciones: 1, precioCompra: 10, fecha: '2026-01-01T00:00:00Z' },
	];
	const ser = { A: [{ t: dia('2026-01-01'), p: 5 }, { t: dia('2026-01-02'), p: 5 }],
	              B: [{ t: dia('2026-01-01'), p: 10 }, { t: dia('2026-01-02'), p: 11 }] };
	const l = comoVaLaCartera(pos, ser);
	comprobar('la de coste cero y la que no tiene serie se quedan fuera',
		l.every((x) => x.puesto === 10), JSON.stringify(l.map((x) => x.puesto)));
	comprobar('y el resultado es solo el de B', l[l.length - 1].resultado === 1, l[l.length - 1].resultado);
}

// --- 5. Sin nada que dibujar, una lista vacía y no un error.
{
	comprobar('sin posiciones, vacío', comoVaLaCartera([], {}).length === 0, 'algo devuelve');
	comprobar('sin series, vacío', comoVaLaCartera([{ ticker: 'A', acciones: 1, precioCompra: 1, fecha: null }], {}).length === 0, 'algo devuelve');
	comprobar('sin fecha de compra, cuenta desde el principio de la serie',
		comoVaLaCartera([{ ticker: 'A', acciones: 1, precioCompra: 1, fecha: null }],
			{ A: [{ t: dia('2026-01-01'), p: 2 }, { t: dia('2026-01-02'), p: 3 }] }).length === 2, 'no son 2');
}

// --- 6. Las cuatro posiciones de verdad de la cartera.
{
	const pos = [
		{ ticker: 'NVDA', acciones: 1, precioCompra: 229.750003, fecha: '2026-10-21T15:14:36.672Z' },
		{ ticker: 'RYAAY', acciones: 4, precioCompra: 52.610003, fecha: '2026-10-21T15:14:36.672Z' },
		{ ticker: 'CDLR', acciones: 100, precioCompra: 5.94870557, fecha: '2026-11-24T13:31:36.106Z' },
		{ ticker: 'KGC', acciones: 34, precioCompra: 18.378678233, fecha: '2026-11-24T13:31:36.106Z' },
	];
	const serieDe = (p0, dias) => Array.from({ length: dias }, (_, i) => ({ t: dia('2026-10-20') + i * 86400000, p: p0 }));
	const ser = {
		NVDA: serieDe(229.750003, 60), RYAAY: serieDe(52.610003, 60),
		CDLR: serieDe(5.94870557, 60), KGC: serieDe(18.378678233, 60),
	};
	const l = comoVaLaCartera(pos, ser);
	// Con todos los cierres al precio de compra, el resultado es cero clavado.
	comprobar('a precio de compra, la línea va pegada al cero',
		l.length > 0 && l.every((x) => Math.abs(x.resultado) < 1e-9), 'algún día se sale del cero');
	comprobar('las dos primeras entran antes que las otras dos',
		l[0].puesto < l[l.length - 1].puesto,
		'empieza con ' + l[0].puesto + ' y acaba con ' + l[l.length - 1].puesto);
	/*
	 * Al final están las cuatro y ninguna se cuenta dos veces.
	 *
	 * Se compara contra la suma de las mismas posiciones que se le han dado, no
	 * contra la cifra de la pantalla: el número de acciones de aquí está leído
	 * de una captura y no es de fiar, así que compararlo con el TOTAL de verdad
	 * comprobaría mi lectura, no la función.
	 */
	const esperado = pos.reduce((s, p) => s + p.acciones * p.precioCompra, 0);
	comprobar('al final están las cuatro, cada una una vez',
		Math.abs(l[l.length - 1].puesto - esperado) < 1e-9,
		'sale ' + l[l.length - 1].puesto.toFixed(2) + ' y la suma de las cuatro es ' + esperado.toFixed(2));
}

// --- 7. El punto de ahora: tiene que dar lo mismo que el TOTAL de la tabla.
{
	const pos = [
		{ ticker: 'A', acciones: 10, precioCompra: 100, fecha: '2026-01-01T00:00:00Z' },
		// Comprada el sábado, después del último cierre: antes no entraba en
		// ninguna parte del dibujo y el porcentaje salía sobre una cartera más
		// pequeña que la de verdad.
		{ ticker: 'B', acciones: 2, precioCompra: 50, fecha: '2026-01-10T00:00:00Z' },
	];
	const ser = {
		A: [{ t: dia('2026-01-01'), p: 100 }, { t: dia('2026-01-02'), p: 110 }],
		B: [{ t: dia('2026-01-01'), p: 48 }, { t: dia('2026-01-02'), p: 49 }],
	};
	const precios = { A: 120, B: 55 };
	const l = comoVaLaCartera(pos, ser, precios);
	const fin = l[l.length - 1];
	// TOTAL: valor 10×120 + 2×55 = 1310; puesto 10×100 + 2×50 = 1100.
	comprobar('la punta derecha es la cifra del TOTAL', fin.resultado === 210 && fin.puesto === 1100,
		'sale ' + fin.resultado + ' sobre ' + fin.puesto + ', esperado 210 sobre 1100');
	comprobar('la comprada después del último cierre entra en el punto de ahora',
		fin.puesto === 1100, 'lo puesto es ' + fin.puesto + ', le falta B');
	comprobar('y antes de ese punto no estaba', l[l.length - 2].puesto === 1000,
		'el día anterior cuenta ' + l[l.length - 2].puesto);

	// Sin cotización, una posición cuenta a su precio de compra, como el TOTAL.
	const l2 = comoVaLaCartera(pos, ser, { A: 120 });
	comprobar('sin cotización, cuenta a precio de compra y no se cae del total',
		l2[l2.length - 1].puesto === 1100 && l2[l2.length - 1].resultado === 200,
		'sale ' + l2[l2.length - 1].resultado + ' sobre ' + l2[l2.length - 1].puesto);

	// Sin precios en vivo, no se inventa ningún punto.
	const l3 = comoVaLaCartera(pos, ser, {});
	comprobar('sin precios en vivo no se añade nada', l3.length === l.length - 1,
		'con precios ' + l.length + ' puntos, sin ellos ' + l3.length);
}

// --- 8. Los lotes: una posición promediada a la baja empieza en cero.
{
	/*
	 * Es el caso que puso el problema a la vista. Ocho acciones a una media de
	 * 135,66, compradas en dos veces: una a 229,75 en julio y siete a 122,21 en
	 * diciembre. Sin lotes, el dibujo valora las ocho a la media de hoy contra
	 * el precio de julio, y el extremo izquierdo sale con una ganancia enorme
	 * que nunca existió. Con lotes, el primer día solo cuenta una acción, y al
	 * precio al que se compró: cero clavado.
	 */
	const conLotes = {
		ticker: 'NVDA', acciones: 8, precioCompra: 135.66,
		fecha: '2026-10-21T15:14:00Z',
		lotes: [
			{ fecha: '2026-07-15T14:30:00Z', acciones: 1, precio: 229.75 },
			{ fecha: '2026-12-15T10:15:00Z', acciones: 7, precio: 122.21 },
		],
	};
	const ser = { NVDA: [
		{ t: dia('2026-07-15'), p: 229.75 },
		{ t: dia('2026-08-15'), p: 240 },
		{ t: dia('2026-12-15'), p: 122.21 },
	] };

	const l = comoVaLaCartera([conLotes], ser);
	comprobar('con lotes, el primer punto es cero', Math.abs(l[0].resultado) < 1e-9,
		'sale ' + l[0].resultado + ' y tendría que ser 0');
	comprobar('y el primer día solo cuenta el lote comprado', Math.abs(l[0].puesto - 229.75) < 1e-9,
		'lo puesto el primer día es ' + l[0].puesto + ', esperado 229,75');
	comprobar('en agosto gana solo la acción que tenía', Math.abs(l[1].resultado - 10.25) < 1e-9,
		'sale ' + l[1].resultado + ', esperado 1 × (240 − 229,75)');
	// En diciembre entran las otras siete, a 122,21, el mismo día y al mismo precio.
	comprobar('al entrar el segundo lote, lo puesto son los dos',
		Math.abs(l[2].puesto - (229.75 + 7 * 122.21)) < 1e-9, 'lo puesto es ' + l[2].puesto);
	comprobar('y ese día el segundo lote no gana ni pierde nada',
		Math.abs(l[2].resultado - (122.21 - 229.75)) < 1e-9,
		'sale ' + l[2].resultado + ', esperado solo la pérdida del primer lote');

	/*
	 * Y la misma posición sin lotes, para que se vea la diferencia escrita.
	 *
	 * Sin ellos solo hay la fecha de la importación —octubre—, así que la línea
	 * se queda en lo que haya de octubre en adelante: de los cinco meses que se
	 * lleva teniendo la empresa, el dibujo enseña el último tramo y nada más. Y
	 * las ocho acciones se valoran a la media de hoy desde el primer día, que es
	 * lo que hace que el primer punto no sea cero.
	 */
	const sinLotes = { ...conLotes, lotes: undefined };
	const l2 = comoVaLaCartera([sinLotes], ser);
	comprobar('sin lotes, la línea empieza en la importación y se pierde lo anterior',
		l2.length === 1 && l.length === 3,
		'sin lotes ' + l2.length + ' puntos, con lotes ' + l.length);
	comprobar('y su primer punto no es cero, sino la media de hoy aplicada hacia atrás',
		Math.abs(l2[0].resultado - 8 * (122.21 - 135.66)) < 1e-9 && l[0].resultado === 0,
		'sin lotes ' + l2[0].resultado.toFixed(2) + ', con lotes ' + l[0].resultado);

	// Un lote con basura dentro no tira el dibujo: se cae ese lote, no la línea.
	const sucio = { ...conLotes, lotes: [{ fecha: 'ayer', acciones: 0, precio: null }] };
	const l3 = comoVaLaCartera([sucio], ser);
	comprobar('un lote ilegible no deja la posición fuera del dibujo',
		l3.length > 0 && Math.abs(l3[l3.length - 1].puesto - 8 * 135.66) < 1e-9,
		'se recae en la posición entera; sale ' + JSON.stringify(l3[l3.length - 1]));
}

console.log('');
// --- En qué moneda está la cartera.
{
	const sinNada = dineroDeLaCartera([{ ticker: 'A', acciones: 1, precioCompra: 1 }]);
	comprobar(
		'sin moneda no se inventa ninguna, y no se convierte nada',
		sinNada.moneda === null && sinNada.mezcla === false && sinNada.factor({}) === 1,
		'una cartera apuntada a mano no dice en qué cotiza; poner una sería escribirla por ella',
	);

	const una = dineroDeLaCartera([
		{ ticker: 'A', acciones: 1, precioCompra: 1, moneda: 'USD', cambio: 0.93751, base: 'EUR' },
		{ ticker: 'B', acciones: 1, precioCompra: 1, moneda: 'USD', cambio: 0.93751 },
	]);
	comprobar(
		'con una sola moneda se dice cuál es, pero no se convierte',
		una.mezcla === false && una.moneda === 'USD' && una.cambio === 0.93751 && una.base === 'EUR' && una.factor({ cambio: 0.93751 }) === 1,
		'convertir metería el cambio de hoy en un recorrido de meses; lo que se mira es cómo se movieron los precios',
	);

	const dos = dineroDeLaCartera([
		{ ticker: 'A', acciones: 1, precioCompra: 1, moneda: 'USD', cambio: 0.5 },
		{ ticker: 'B', acciones: 1, precioCompra: 1, moneda: 'EUR', cambio: 1 },
	]);
	comprobar(
		'con dos, no queda más remedio que llevarlo todo a la base',
		dos.mezcla === true && dos.factor({ cambio: 0.5 }) === 0.5 && dos.factor({ cambio: 1 }) === 1,
		'sumar dólares con euros no falla: da una cifra creíble y equivocada',
	);
	comprobar(
		'y la que no trae cambio no se cuenta como si valiera lo mismo',
		dos.factor({}) === null,
		'contarla a su valor en otra moneda sería inventarse el tipo de cambio',
	);
}

// --- Y la línea se dibuja con ese mismo criterio.
{
	const ser = {
		A: [{ t: dia('2026-01-05'), p: 100 }, { t: dia('2026-01-06'), p: 110 }],
		B: [{ t: dia('2026-01-05'), p: 10 }, { t: dia('2026-01-06'), p: 10 }],
	};
	const base = { acciones: 10, fecha: '2026-01-05T00:00:00Z' };

	const sola = comoVaLaCartera(
		[{ ...base, ticker: 'A', precioCompra: 100, moneda: 'USD', cambio: 0.5 },
		 { ...base, ticker: 'B', precioCompra: 10, moneda: 'USD', cambio: 0.5 }],
		ser,
	);
	comprobar(
		'todo en la misma moneda: la línea no se convierte',
		Math.abs(sola[sola.length - 1].resultado - 100) < 1e-9,
		'10 × (110 − 100) = 100, en dólares, que es lo que dice el TOTAL justo encima',
	);

	const mezcla = comoVaLaCartera(
		[{ ...base, ticker: 'A', precioCompra: 100, moneda: 'USD', cambio: 0.5 },
		 { ...base, ticker: 'B', precioCompra: 10, moneda: 'EUR', cambio: 1 }],
		ser,
	);
	comprobar(
		'con dos monedas, la línea sale en la base',
		Math.abs(mezcla[mezcla.length - 1].resultado - 50) < 1e-9,
		'100 dólares a 0,5 son 50; sin convertir saldrían 100 y la línea diría el doble',
	);

	const coja = comoVaLaCartera(
		[{ ...base, ticker: 'A', precioCompra: 100, moneda: 'USD', cambio: 0.5 },
		 { ...base, ticker: 'B', precioCompra: 10, moneda: 'EUR' }],
		ser,
	);
	comprobar(
		'y la que no se puede convertir se queda fuera, no a cero',
		Math.abs(coja[coja.length - 1].puesto - 500) < 1e-9,
		'solo cuenta A: 10 × 100 × 0,5 = 500; meter B a su valor en euros sería sumar monedas distintas',
	);
}

console.log(fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan');
process.exit(fallos ? 1 : 0);
