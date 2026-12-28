/*
 * Cuándo Delfos puede corregir un ticker por su cuenta y cuándo tiene que
 * preguntar.
 *
 * Esto no se rompe de forma visible cuando falla: la ficha sale entera y los
 * números son buenos, solo que son de otra empresa. Por eso la regla está
 * aparte y probada.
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
const unicaEmpresa = new Function(sacar('function unicaEmpresa(') + '\nreturn unicaEmpresa;')();

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}

console.log('\nCuándo corregir solo y cuándo preguntar');
{
	// Lo que devuelve FMP para «vertiv»: la misma empresa en dos mercados.
	const vertiv = [
		{ symbol: 'VRT', nombre: 'Vertiv Holdings Co', mercado: 'NYSE' },
		{ symbol: 'VRT.TO', nombre: 'Vertiv Holdings Co', mercado: 'TSX' },
	];
	const elegida = unicaEmpresa(vertiv);
	comprobar('la misma empresa en dos mercados no es una pregunta',
		elegida && elegida.symbol === 'VRT',
		'elegir entre NYSE y Toronto no lo puede hacer quien ni sabía el ticker');

	// Y si el principal viniera el segundo, da igual: manda no llevar sufijo.
	comprobar('se coge la cotización principal, esté donde esté en la lista',
		unicaEmpresa([vertiv[1], vertiv[0]]).symbol === 'VRT');

	comprobar('una sola coincidencia se coge sin más',
		unicaEmpresa([{ symbol: 'VRT', nombre: 'Vertiv Holdings Co' }]).symbol === 'VRT');

	// Dos empresas distintas: ahí la pregunta es de verdad.
	const banco = [
		{ symbol: 'SAN', nombre: 'Banco Santander SA', mercado: 'NYSE' },
		{ symbol: 'SAN.MC', nombre: 'Banco Santander, S.A.', mercado: 'MCE' },
		{ symbol: 'SNN', nombre: 'Smith & Nephew plc', mercado: 'NYSE' },
	];
	comprobar('con empresas distintas no se elige por nadie',
		unicaEmpresa(banco) === null,
		'corregir a la empresa equivocada enseña una ficha entera y buena de otra cosa');

	comprobar('sin coincidencias, nada', unicaEmpresa([]) === null && unicaEmpresa(null) === null);

	// Que el nombre se compare sin manías de mayúsculas ni espacios.
	comprobar('el mismo nombre escrito distinto sigue siendo el mismo',
		unicaEmpresa([
			{ symbol: 'VRT', nombre: 'Vertiv Holdings Co' },
			{ symbol: 'VRT.TO', nombre: '  vertiv holdings co ' },
		]).symbol === 'VRT');
}

console.log('\nY que el segundo intento no vuelva a buscar');
{
	comprobar('analizar lleva la marca de reintento',
		/const analizar = async \(simboloExterno, reintentando\)/.test(texto),
		'sin ella, un ticker encontrado que también falle se queda dando vueltas sobre el mismo nombre');
	comprobar('y la corrección se cuenta siempre',
		texto.includes('setTraducido('),
		'cambiar de empresa por su cuenta y callárselo sería lo peor de los dos');
}

console.log('\nY que la pregunta sobre el negocio sea la misma para todos');
{
	/*
	 * Esto es lo que hace que aprovechar lo ya pensado funcione de verdad.
	 *
	 * La respuesta se guarda bajo la huella de la pregunta, así que si la
	 * pregunta lleva dentro los números de quien pregunta —su PER, su nota—,
	 * dos personas que analizaron la misma empresa en días distintos preguntan
	 * cosas distintas y cada una paga la suya. Que es justo lo que esto venía
	 * a evitar, y lo que pasaba sin que se notara: no falla nada, solo se
	 * gastan los tokens dos veces.
	 */
	const prompt = texto.slice(texto.indexOf('function construirPromptCualitativo('),
		texto.indexOf('function sacarJSON('));

	const prohibidos = [
		['la nota cuantitativa', 'cuant'],
		['el PER', 'a.per'],
		['el CAGR del EPS', 'a.cagrEPS'],
		['el veredicto de múltiplos', 'a.filtro'],
		['el precio', 'a.precio'],
		['la fecha de la ficha', 'a.fecha'],
	];
	prohibidos.forEach(function (p) {
		comprobar('la pregunta no lleva dentro ' + p[0],
			prompt.indexOf(p[1]) === -1,
			'cambia de un día para otro, así que dos personas preguntarían cosas distintas y pagarían dos veces');
	});

	// Y lo que sí tiene que llevar: quién es la empresa, que no cambia.
	['a.nombre', 'a.ticker', 'a.sector', 'a.industria', 'a.pais', 'EN_QUE_IDIOMA'].forEach(function (x) {
		comprobar('la pregunta sigue diciendo ' + x, prompt.indexOf(x) !== -1);
	});

	comprobar('y ya no se le pasa la nota cuantitativa',
		/construirPromptCualitativo\(a\)/.test(texto) && !/construirPromptCualitativo\(a, /.test(texto));
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
