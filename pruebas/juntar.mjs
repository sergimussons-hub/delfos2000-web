/*
 * Comprobar `juntar` y `masNueva` fuera del navegador.
 *
 * Son las dos funciones que deciden qué sobrevive cuando la copia de este
 * navegador y la del servidor no coinciden. Una equivocación aquí no falla:
 * borra, y encima en silencio. Ya pasó una vez —al traer los lotes de IBKR, la
 * fecha de una posición pasó a ser la de la compra, que va hacia atrás, el
 * registro recién traído pareció más viejo que el rancio y la importación
 * entera se perdió—, y por eso este fichero existe.
 *
 * Se sacan del propio app.html para probar lo que está publicado y no una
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
	return texto.slice(desde, hasta + 3);
}

const { juntar, masNueva } = new Function(
	sacar('function masNueva(a, b)') +
	sacar('function juntar(local, remoto)') +
	'\nreturn { juntar, masNueva };',
)();

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}

console.log('\nDe dos versiones de la misma cosa, la anotada después');
{
	const vieja = { ticker: 'NVDA', acciones: 8, fecha: '2026-10-21T15:14:00Z', anotadaEn: '2026-10-21T15:14:00Z' };
	const nueva = { ticker: 'NVDA', acciones: 8, fecha: '2026-10-12T14:30:00Z', anotadaEn: '2026-12-20T18:00:00Z', lotes: [{}, {}] };

	/*
	 * El caso exacto que borró la importación: la fecha de la nueva es NUEVE
	 * DÍAS ANTERIOR, porque es la de la compra de verdad en vez de la del día
	 * que se importó. Mirando `fecha` gana la vieja y se van los lotes.
	 */
	comprobar('gana la anotada después, aunque su fecha sea anterior',
		masNueva(vieja, nueva) === nueva, 'ha ganado la vieja: los lotes se pierden');
	comprobar('y da igual en qué orden se pregunte',
		masNueva(nueva, vieja) === nueva, 'el orden de los argumentos cambia el resultado');

	comprobar('quien lleva la marca gana a quien no la lleva',
		masNueva({ fecha: '2026-12-31T00:00:00Z' }, { fecha: '2026-01-01T00:00:00Z', anotadaEn: '2026-06-01T00:00:00Z' }).anotadaEn === '2026-06-01T00:00:00Z',
		'lo escribió una versión que ya la ponía, así que es posterior');

	// Y sin la marca en ninguno de los dos, lo de antes: no se rompe nada de lo
	// que haya guardado de cuando no existía.
	const a = { fecha: '2026-01-01T00:00:00Z' };
	const b = { fecha: '2026-06-01T00:00:00Z' };
	comprobar('sin marca en ninguno, manda la fecha como siempre', masNueva(a, b) === b);
	comprobar('uno vacío devuelve el otro', masNueva(null, b) === b && masNueva(a, null) === a);
}

console.log('\nJuntar las dos copias de la cartera');
{
	const local = {
		posiciones: [
			{ ticker: 'NVDA', acciones: 8, precioCompra: 135.66, fecha: '2026-10-21T15:14:00Z', anotadaEn: '2026-10-21T15:14:00Z' },
			{ ticker: 'SOLOAQUI', acciones: 1, precioCompra: 10, fecha: '2026-11-01T00:00:00Z' },
		],
		watchlist: ['AAA'],
	};
	const remoto = {
		posiciones: [
			{ ticker: 'NVDA', acciones: 8, precioCompra: 135.66, fecha: '2026-10-12T14:30:00Z', anotadaEn: '2026-12-20T18:00:00Z',
				lotes: [{ fecha: '2026-10-12T14:30:00Z', acciones: 1, precio: 229.75 }, { fecha: '2026-12-16T10:00:00Z', acciones: 7, precio: 122.22 }] },
			{ ticker: 'SOLOALLI', acciones: 2, precioCompra: 20, fecha: '2026-11-02T00:00:00Z' },
		],
		watchlist: ['BBB'],
	};

	const j = juntar(local, remoto);
	const por = (t) => j.posiciones.filter((p) => p.ticker === t)[0];

	comprobar('la importación del servidor sobrevive al juntar',
		por('NVDA') && por('NVDA').lotes && por('NVDA').lotes.length === 2,
		'NVDA ha venido sin lotes: ' + JSON.stringify(por('NVDA')));
	comprobar('con su fecha de compra, no la de la importación',
		por('NVDA').fecha === '2026-10-12T14:30:00Z', 'sale ' + por('NVDA').fecha);
	comprobar('lo que solo estaba aquí no se pierde', Boolean(por('SOLOAQUI')));
	comprobar('lo que solo estaba allí tampoco', Boolean(por('SOLOALLI')));
	comprobar('ninguna empresa sale dos veces', j.posiciones.length === 3, 'salen ' + j.posiciones.length);
	comprobar('las listas de seguimiento se suman',
		j.watchlist.indexOf('AAA') !== -1 && j.watchlist.indexOf('BBB') !== -1, JSON.stringify(j.watchlist));

	// Y al revés: una pestaña rancia abierta después no puede machacar lo nuevo.
	const alReves = juntar(remoto, local);
	comprobar('y al revés también, que es como se perdió',
		alReves.posiciones.filter((p) => p.ticker === 'NVDA')[0].lotes.length === 2,
		'juntando en el otro orden, la copia vieja gana');
}

console.log('Lo vendido y lo cobrado');
{
	/*
	 * La prueba que vigila una lista escrita a mano.
	 *
	 * «juntar» devuelve un objeto con las claves nombradas una a una, así que
	 * cualquier cosa nueva que no se añada ahí desaparece en cuanto se junten
	 * dos copias. No falla, no avisa: la clave llega del servidor, se pinta un
	 * momento y en el primer guardado ya no está.
	 */
	const traido = {
		ventas: { anotadaEn: '2026-12-20T10:00:00Z', lista: [{ ticker: 'AAPL', resultado: 1485 }] },
		dividendos: { anotadaEn: '2026-12-20T10:00:00Z', lista: [{ ticker: 'KGC', neto: 7.65 }] },
	};

	const j = juntar({ posiciones: [] }, traido);
	comprobar('lo que trajo el broker sobrevive al juntar',
		j.ventas && j.ventas.lista.length === 1 && j.dividendos && j.dividendos.lista.length === 1,
		'una clave que no esté nombrada en el return de juntar se pierde en silencio');

	const viejo = { ventas: { anotadaEn: '2026-11-01T10:00:00Z', lista: [] } };
	comprobar('y manda la importación más reciente',
		juntar(viejo, traido).ventas.lista.length === 1 &&
			juntar(traido, viejo).ventas.lista.length === 1,
		'llegan enteras del broker en cada importación, así que no se mezclan: gana la última');

	comprobar('si solo las tiene un lado, no se pierden',
		juntar({ posiciones: [] }, traido).dividendos !== null &&
			juntar(traido, { posiciones: [] }).dividendos !== null,
		'un ordenador que nunca las ha traído no puede borrarle las del otro');
}


console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
