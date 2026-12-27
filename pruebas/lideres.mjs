/*
 * Lo que decide quién sale en la lista de Líderes.
 *
 * Aquí tampoco se rompe nada cuando falla: la tabla sale entera y los números
 * parecen números. Lo que pasa es que el segundo de la lista lleva cinco
 * semanas cotizando y su «percentil a un año» se lo ha inventado el programa.
 *
 * Las cuentas se sacan de app.html, para probar lo que está publicado.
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
const retornoEnDias = new Function(sacar('function retornoEnDias(') + '\nreturn retornoEnDias;')();

const DIA = 86400000;
/* Una serie de cierres diarios que acaba hoy y empieza hace `dias`. */
function serie(dias, desde, hasta) {
	const fin = Date.UTC(2026, 11, 24);
	const n = Math.max(1, Math.round(dias));
	const out = [];
	for (let i = n; i >= 0; i--) {
		out.push({ t: fin - i * DIA, p: desde + (hasta - desde) * ((n - i) / n) });
	}
	return out;
}

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}
const casi = (a, b) => a != null && Math.abs(a - b) < 0.02;

console.log('\nUn retorno a un año es a un año');
{
	comprobar('con dos años de historia, el año sale bien',
		casi(retornoEnDias(serie(730, 50, 150), 365), 0.5),
		'de 100 a 150 en la segunda mitad de la serie es un +50 %');

	// ANT salió a bolsa el 19/11/2026 y el escaneo fue el 20/12: 25 sesiones.
	comprobar('ANT, con cinco semanas de vida, no tiene retorno a un año',
		retornoEnDias(serie(35, 100, 160), 365) === null,
		'antes devolvía su +60 % desde el estreno como si fuera el del año, y salía segunda de la lista');
	comprobar('ni a seis meses', retornoEnDias(serie(35, 100, 160), 182) === null);
	comprobar('ni a tres', retornoEnDias(serie(35, 100, 160), 91) === null);
	comprobar('pero el mes sí, que ese lo ha vivido',
		retornoEnDias(serie(35, 100, 160), 30) !== null,
		'negarle lo que sí se puede medir sería el error contrario');

	comprobar('medio año de historia no da un año',
		retornoEnDias(serie(182, 100, 130), 365) === null,
		'SPCX llevaba seis meses y estaba en el universo');
	comprobar('medio año de historia sí da medio año',
		casi(retornoEnDias(serie(182, 100, 130), 182), 0.3));

	comprobar('con menos de diez sesiones, nada',
		retornoEnDias(serie(6, 100, 200), 30) === null);
	comprobar('sin serie, nada', retornoEnDias(null, 30) === null && retornoEnDias([], 365) === null);
}

console.log('\nEl universo son empresas, y cada una una vez');
{
	comprobar('los fondos de inversión se piden fuera',
		/isFund=false/.test(texto.slice(texto.indexOf('async function escanearLideres('), texto.indexOf('async function escanearLideres(') + 1500)),
		'isEtf=false no los quita: un fondo no es un ETF, y cuarenta y dos de las ciento veinte lo eran');
	comprobar('el Vivero también los pide fuera',
		/isFund=false/.test(texto.slice(texto.indexOf('async function barrerFranja('), texto.indexOf('async function barrerFranja(') + 800)),
		'un barrido sin filtro de sector se llenaba de clases de participación');
	comprobar('y el detalle por sectores, igual',
		(texto.match(/isFund=false/g) || []).length >= 3);

	// La deduplicación, tal como está escrita en el universo de Líderes.
	const vistos = {};
	const dedup = [
		{ ticker: 'BRK-A', nombre: 'Berkshire Hathaway Inc.' },
		{ ticker: 'BRK-B', nombre: 'Berkshire Hathaway Inc.' },
		{ ticker: 'AAPL', nombre: 'Apple Inc.' },
	].filter(function (x) {
		const clave = String(x.nombre).trim().toLowerCase();
		if (vistos[clave]) return false;
		vistos[clave] = true;
		return true;
	});
	comprobar('Berkshire entra una vez, no dos',
		dedup.length === 2 && dedup[0].ticker === 'BRK-A',
		'las dos clases se mueven igual: ocupaban dos de los treinta puestos con la misma empresa');
	comprobar('se queda la mayor, que es la que llega primero ordenando por capitalización',
		dedup.map(function (x) { return x.ticker; }).join(',') === 'BRK-A,AAPL');
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
