// Leer las posiciones de un informe Flex de Interactive Brokers.
//
// Se equivoca caro de una manera concreta: IBKR contesta con HTTP 200 aunque el
// testigo esté caducado —el error va dentro del XML—, así que una lectura
// descuidada convierte «no has podido entrar» en «no tienes nada en cartera».
// Eso no falla: miente.
//
// node lib/prueba-ibkr.mjs
import { formaDe, leerRespuesta, posicionesDe, traerPosiciones } from './ibkr.js';

let fallos = 0;
function comprobar(titulo, ok, detalle) {
	if (!ok) fallos++;
	console.log(`  ${ok ? 'ok ' : 'FALLA'}  ${titulo}`);
	if (!ok && detalle) console.log(`         ${detalle}`);
}

const INFORME = `<?xml version="1.0" encoding="UTF-8"?>
<FlexQueryResponse queryName="Posiciones" type="AF">
<FlexStatements count="1">
<FlexStatement accountId="U1234567" fromDate="20260901" toDate="20260912">
<OpenPositions>
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="AAPL" fxRateToBase="1"
  description="APPLE INC" position="100" costBasisPrice="150.5" costBasisMoney="15050" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="aapl"
  description="APPLE INC" position="50" costBasisPrice="180.5" costBasisMoney="9025" />
<OpenPosition accountId="U1234567" currency="EUR" assetCategory="STK" symbol="ITX" fxRateToBase="1.08"
  description="INDUSTRIA DE DISENO TEXTIL" position="200" costBasisPrice="42.25" costBasisMoney="8450" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="OPT" symbol="AAPL 260116C00200000"
  description="AAPL 16JAN26 200 C" position="3" costBasisPrice="4.2" costBasisMoney="1260" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="TSLA"
  description="TESLA INC" position="0" costBasisPrice="0" costBasisMoney="0" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="MSFT"
  description="MICROSOFT CORP" position="-40" costBasisPrice="300" costBasisMoney="-12000" />
</OpenPositions>
</FlexStatement>
</FlexStatements>
</FlexQueryResponse>`;

console.log('\nLo que trae un informe');
{
	const { posiciones, fuera } = posicionesDe(INFORME);
	const por = (t) => posiciones.find((p) => p.ticker === t);

	comprobar(
		'las acciones salen, y una sola vez cada empresa',
		posiciones.length === 3,
		'salen ' + posiciones.map((p) => p.ticker).join(', '),
	);
	comprobar(
		'dos líneas de la misma empresa se juntan',
		por('AAPL')?.acciones === 150,
		'150 acciones repartidas en dos lotes, no dos posiciones de Apple',
	);
	comprobar(
		'y con el precio medio ponderado, no la media a secas',
		Math.abs(por('AAPL').precioCompra - 160.5) < 0.001,
		'(150,5×100 + 180,5×50) / 150 = 160,5; la media pelada daría 165,5 y mentiría sobre lo que costó',
	);
	comprobar(
		'el símbolo se normaliza',
		!posiciones.some((p) => p.ticker !== p.ticker.toUpperCase()),
		'«aapl» y «AAPL» son la misma empresa: si no, salen dos posiciones de lo mismo',
	);
	comprobar(
		'cada posición trae su moneda',
		por('AAPL')?.moneda === 'USD' && por('ITX')?.moneda === 'EUR',
		'sin esto la cartera suma dólares con euros y da una cifra creíble y equivocada',
	);
	comprobar(
		'y a cuánto está contra la base de la cuenta',
		por('AAPL')?.cambio === 1 && por('ITX')?.cambio === 1.08,
		'cambio 1 es la moneda base; es lo que permite saber en qué está escrito el TOTAL',
	);
	comprobar(
		'si una línea trae el cambio y la otra no, no se pierde al juntarlas',
		por('AAPL')?.cambio === 1,
		'la segunda línea de Apple viene sin fxRateToBase: juntarlas no puede borrar el de la primera',
	);
	comprobar(
		'lo que no es una acción se queda fuera, pero dicho',
		fuera.length === 1 && fuera[0].clase === 'OPT',
		'no hay PER de una opción; y callárselo haría pensar que la cartera está entera',
	);
	comprobar(
		'una posición cerrada no es una posición',
		!por('TSLA'),
		'sale en el informe porque hubo movimiento, pero ya no se tiene nada',
	);
	comprobar(
		'y un corto se trae tal cual, en negativo',
		por('MSFT')?.acciones === -40,
		'esconderlo daría una cartera que no es la que hay',
	);
	comprobar('se guarda la moneda', por('ITX')?.moneda === 'EUR');
}

console.log('\nCuando IBKR contesta que no');
{
	const caducado = `<FlexStatementResponse timestamp="12 September, 2026 08:00 AM EDT">
		<Status>Fail</Status><ErrorCode>1020</ErrorCode>
		<ErrorMessage>Invalid request or unable to validate request.</ErrorMessage></FlexStatementResponse>`;
	const leido = leerRespuesta(caducado);
	comprobar(
		'se ve que es un error y no una cartera vacía',
		Boolean(leido.error),
		'IBKR contesta 200 con el error dentro: si no se mira, un testigo caducado pasa por «no tienes nada»',
	);
	comprobar('y se dice el código, que es lo que se busca en su web', leido.error.includes('1020'));

	comprobar(
		'un informe sin posiciones sí es una cartera vacía',
		posicionesDe('<FlexQueryResponse><OpenPositions/></FlexQueryResponse>').posiciones.length === 0,
	);
}

console.log('\nLos dos pasos');
{
	const resguardo = `<FlexStatementResponse><Status>Success</Status>
		<ReferenceCode>9876543210</ReferenceCode></FlexStatementResponse>`;

	// Sin esperas de verdad: la prueba no tiene por qué tardar once segundos.
	const yaVoy = () => Promise.resolve();

	{
		let pedidas = [];
		const falso = async (url) => {
			pedidas.push(url);
			return { text: async () => (url.includes('SendRequest') ? resguardo : INFORME) };
		};
		const salida = await traerPosiciones({
			token: 'T', consulta: '123', buscar: falso, esperar: yaVoy,
		});
		comprobar('se piden los dos pasos en orden', pedidas.length === 2 &&
			pedidas[0].includes('SendRequest') && pedidas[1].includes('GetStatement'));
		comprobar(
			'el resguardo del primero se usa en el segundo',
			pedidas[1].includes('9876543210'),
			'sin esto se pediría cualquier otra cosa, o nada',
		);
		comprobar('y llegan las posiciones', salida.posiciones?.length === 3);
	}

	{
		// Mientras se genera, IBKR contesta que todavía no. No es un fallo.
		let vez = 0;
		const falso = async (url) => {
			if (url.includes('SendRequest')) return { text: async () => resguardo };
			vez++;
			return {
				text: async () =>
					vez < 3
						? '<FlexStatementResponse><Status>Warn</Status><ErrorCode>1019</ErrorCode><ErrorMessage>Statement generation in progress.</ErrorMessage></FlexStatementResponse>'
						: INFORME,
			};
		};
		const salida = await traerPosiciones({
			token: 'T', consulta: '123', buscar: falso, esperar: yaVoy,
		});
		comprobar(
			'«todavía se está haciendo» no se toma por un error',
			salida.posiciones?.length === 3,
			'pedir una vez y rendirse fallaría casi siempre: el informe tarda un momento en generarse',
		);
	}

	{
		const falso = async () => ({
			text: async () =>
				'<FlexStatementResponse><Status>Fail</Status><ErrorCode>1020</ErrorCode><ErrorMessage>Invalid request.</ErrorMessage></FlexStatementResponse>',
		});
		const salida = await traerPosiciones({
			token: 'malo', consulta: '123', buscar: falso, esperar: yaVoy,
		});
		comprobar('un testigo que no vale se dice, no se calla', Boolean(salida.error));
		comprobar('y no se devuelve ninguna cartera', salida.posiciones === undefined);
	}

	{
		const salida = await traerPosiciones({ token: '', consulta: '', esperar: yaVoy });
		comprobar('sin testigo ni consulta, ni se llama a IBKR', Boolean(salida.error));
	}
}

/*
 * Los lotes: cada compra con su fecha y su precio.
 *
 * Y, antes que nada, que marcarlos en la consulta no duplique la cartera. IBKR
 * no añade una etiqueta nueva para ellos: añade más filas <OpenPosition>, con
 * levelOfDetail="LOT" al lado de la de "SUMMARY". Leyéndolas todas por igual,
 * cada lote pasa por una posición más y las del mismo ticker se suman: la
 * cartera sale del doble y no falla nada. Es el error más caro de los posibles.
 */
const CON_LOTES = `<?xml version="1.0" encoding="UTF-8"?>
<FlexQueryResponse queryName="Posiciones" type="AF">
<FlexStatements count="1">
<FlexStatement accountId="U1234567" fromDate="20260901" toDate="20261220">
<OpenPositions>
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="NVDA" levelOfDetail="SUMMARY"
  description="NVIDIA CORP" position="8" costBasisPrice="135.66" costBasisMoney="1085.28"
  holdingPeriodDateTime="20260715;143000" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="NVDA" levelOfDetail="LOT"
  position="1" costBasisPrice="229.75" openDateTime="20260715;143000" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="NVDA" levelOfDetail="LOT"
  position="7" costBasisPrice="122.21" openDateTime="20261215;101500" />
<OpenPosition accountId="U1234567" currency="USD" assetCategory="STK" symbol="KGC" levelOfDetail="SUMMARY"
  description="KINROSS GOLD" position="30" costBasisPrice="18.38" costBasisMoney="551.4" />
</OpenPositions>
</FlexStatement>
</FlexStatements>
</FlexQueryResponse>`;

console.log('\nLos lotes de cada posición');
{
	const { posiciones, contiene } = posicionesDe(CON_LOTES);
	const por = (t) => posiciones.find((p) => p.ticker === t);

	comprobar(
		'marcar los lotes no duplica la cartera',
		por('NVDA')?.acciones === 8,
		'salen ' + por('NVDA')?.acciones + ' acciones de NVDA; si salen 16, los lotes se están contando como posiciones',
	);
	comprobar('y no aparece una posición de más', posiciones.length === 2, 'salen ' + posiciones.length);
	comprobar(
		'el precio medio sigue siendo el del resumen',
		Math.abs(por('NVDA').precioCompra - 135.66) < 0.001,
		'sale ' + por('NVDA').precioCompra,
	);
	comprobar('los dos lotes llegan', por('NVDA').lotes?.length === 2, JSON.stringify(por('NVDA').lotes));
	comprobar(
		'y en orden, el más viejo primero',
		por('NVDA').lotes?.[0].acciones === 1 && por('NVDA').lotes?.[1].acciones === 7,
		JSON.stringify(por('NVDA').lotes),
	);
	comprobar(
		'con su fecha de verdad, no la de la importación',
		por('NVDA').lotes?.[0].fecha === '2026-07-15T14:30:00.000Z',
		'sale ' + por('NVDA').lotes?.[0].fecha,
	);
	comprobar(
		'desde cuándo se tiene es la del lote más viejo',
		por('NVDA').desde === '2026-07-15T14:30:00.000Z',
		'sale ' + por('NVDA').desde,
	);
	comprobar(
		'la que no trae lotes se queda sin ellos y no se inventa ninguno',
		por('KGC').lotes === undefined && !por('KGC').desde,
		JSON.stringify({ lotes: por('KGC').lotes, desde: por('KGC').desde }),
	);
	comprobar(
		'y el informe dice qué ha traído, para poder pedir lo que falte',
		contiene?.posiciones === 2 && contiene?.lotes === 1 && contiene?.fechas === 1,
		JSON.stringify(contiene),
	);
}

console.log('\nUn informe de los de siempre, sin lotes');
{
	const { posiciones, contiene } = posicionesDe(INFORME);
	comprobar('sigue trayendo las mismas tres', posiciones.length === 3, 'salen ' + posiciones.length);
	comprobar('ninguna con lotes', posiciones.every((p) => !p.lotes), 'alguna trae lotes de la nada');
	comprobar('y se ve que no hay ni una fecha', contiene?.lotes === 0 && contiene?.fechas === 0, JSON.stringify(contiene));
}

console.log('\nSi el informe solo trae lotes y ninguna fila de resumen');
{
	const SOLO_LOTES = `<FlexQueryResponse><FlexStatements><FlexStatement toDate="20261220"><OpenPositions>
<OpenPosition currency="USD" assetCategory="STK" symbol="AMZN" levelOfDetail="LOT" position="3" costBasisPrice="100" openDateTime="20260301" />
<OpenPosition currency="USD" assetCategory="STK" symbol="AMZN" levelOfDetail="LOT" position="2" costBasisPrice="150" openDateTime="20260601" />
</OpenPositions></FlexStatement></FlexStatements></FlexQueryResponse>`;
	const { posiciones } = posicionesDe(SOLO_LOTES);
	comprobar('se suman entre ellos y sale una sola posición', posiciones.length === 1, 'salen ' + posiciones.length);
	comprobar('con las acciones de los dos', posiciones[0]?.acciones === 5, 'salen ' + posiciones[0]?.acciones);
	comprobar(
		'y el precio medio ponderado, no la media pelada',
		Math.abs(posiciones[0].precioCompra - 120) < 0.001,
		'(100×3 + 150×2) / 5 = 120; la media pelada daría 125',
	);
}

console.log('\nLas fechas, como quiera que IBKR las escriba');
{
	const una = (texto) =>
		posicionesDe(
			`<FlexStatement toDate="1"><OpenPosition currency="USD" assetCategory="STK" symbol="X" position="1" costBasisPrice="1" holdingPeriodDateTime="${texto}" /></FlexStatement>`,
		).posiciones[0].desde;

	comprobar('solo el día', una('20261124') === '2026-11-24T00:00:00.000Z', 'sale ' + una('20261124'));
	comprobar('día y hora con punto y coma', una('20261124;143000') === '2026-11-24T14:30:00.000Z', 'sale ' + una('20261124;143000'));
	comprobar('con guiones y espacio', una('2026-11-24 14:30:00') === '2026-11-24T14:30:00.000Z', 'sale ' + una('2026-11-24 14:30:00'));
	comprobar('y lo que no se entiende no se inventa', una('ayer') === null, 'sale ' + una('ayer'));
}

console.log('\nLa radiografía del informe');
{
	const f = formaDe(INFORME);
	comprobar(
		'dice en qué monedas viene y a cuánto están',
		f.monedas.USD === '1' && f.monedas.EUR === '1.08',
		'es lo único con valor que deja salir, y a propósito: un tipo de cambio es dato público',
	);
	comprobar(
		'y avisa de las secciones que no vienen',
		f.niveles.Trade === 'no viene' && f.niveles.CashTransaction === 'no viene',
		'sin esto, «no salen mis ventas» y «no he marcado esa sección» se parecen demasiado',
	);
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');

process.exit(fallos ? 1 : 0);
