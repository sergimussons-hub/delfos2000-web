// Leer las posiciones de un informe Flex de Interactive Brokers.
//
// Se equivoca caro de una manera concreta: IBKR contesta con HTTP 200 aunque el
// testigo esté caducado —el error va dentro del XML—, así que una lectura
// descuidada convierte «no has podido entrar» en «no tienes nada en cartera».
// Eso no falla: miente.
//
// node lib/prueba-ibkr.mjs
import { baseDe, dividendosDe, formaDe, leerRespuesta, posicionesDe, queHacerCon, traerPosiciones, ventasDe } from './ibkr.js';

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

/*
 * Un informe con las otras dos secciones, y con la trampa dentro.
 *
 * Las ventas vienen dos veces —la orden y sus dos ejecuciones— y los dividendos
 * también —el resumen y su detalle—. Es como IBKR las manda cuando se marcan
 * las dos opciones, y leerlas todas contaría cada cosa el doble.
 */
const CON_MOVIMIENTOS = `<?xml version="1.0" encoding="UTF-8"?>
<FlexQueryResponse queryName="Completa" type="AF">
<FlexStatements count="1">
<FlexStatement accountId="U1234567" fromDate="20260101" toDate="20261218">
<AccountInformation accountId="U1234567" currency="EUR" name="Alguien" />
<Trades>
<Trade symbol="AAPL" assetCategory="STK" currency="USD" fxRateToBase="0.9" levelOfDetail="ORDER"
  buySell="SELL" quantity="-30" tradePrice="210" dateTime="20261110;153000"
  ibCommission="-1.2" fifoPnlRealized="1485" />
<Trade symbol="AAPL" assetCategory="STK" currency="USD" fxRateToBase="0.9" levelOfDetail="EXECUTION"
  buySell="SELL" quantity="-20" tradePrice="210" dateTime="20261110;153000"
  ibCommission="-0.8" fifoPnlRealized="990" />
<Trade symbol="AAPL" assetCategory="STK" currency="USD" fxRateToBase="0.9" levelOfDetail="EXECUTION"
  buySell="SELL" quantity="-10" tradePrice="210" dateTime="20261110;153100"
  ibCommission="-0.4" fifoPnlRealized="495" />
<Trade symbol="ITX" assetCategory="STK" currency="EUR" fxRateToBase="1" levelOfDetail="EXECUTION"
  buySell="BUY" quantity="50" tradePrice="44" dateTime="20260615;100000"
  ibCommission="-2" fifoPnlRealized="0" />
<Trade symbol="ESZ6" assetCategory="FUT" currency="USD" levelOfDetail="EXECUTION"
  buySell="SELL" quantity="-1" tradePrice="5000" dateTime="20260801;100000" fifoPnlRealized="400" />
</Trades>
<CashTransactions>
<CashTransaction symbol="KGC" currency="USD" fxRateToBase="0.9" levelOfDetail="SUMMARY"
  type="Dividends" amount="9" dateTime="20261015" description="KGC CASH DIVIDEND" />
<CashTransaction symbol="KGC" currency="USD" fxRateToBase="0.9" levelOfDetail="DETAIL"
  type="Dividends" amount="9" dateTime="20261015" description="KGC CASH DIVIDEND" />
<CashTransaction symbol="KGC" currency="USD" fxRateToBase="0.9" levelOfDetail="DETAIL"
  type="Withholding Tax" amount="-1.35" dateTime="20261015" description="KGC WHTAX" />
<CashTransaction symbol="RYAAY" currency="USD" fxRateToBase="0.9" levelOfDetail="DETAIL"
  type="Payment In Lieu Of Dividends" amount="4" dateTime="20260720" description="RYAAY PIL" />
<CashTransaction currency="EUR" levelOfDetail="DETAIL"
  type="Withholding Tax" amount="-0.5" dateTime="20260720" description="INTERES" />
<CashTransaction currency="EUR" levelOfDetail="DETAIL"
  type="Deposits/Withdrawals" amount="1000" dateTime="20260105" description="INGRESO" />
</CashTransactions>
</FlexStatement>
</FlexStatements>
</FlexQueryResponse>`;

console.log('\nLo que se ha vendido');
{
	const { ventas, nivel } = ventasDe(CON_MOVIMIENTOS);
	const aapl = ventas.filter((v) => v.ticker === 'AAPL');

	comprobar(
		'una orden y sus ejecuciones no se cuentan las dos veces',
		aapl.length === 2 && nivel === 'EXECUTION',
		'salen ' + aapl.length + ' filas de AAPL en nivel ' + nivel + '; sumar orden y ejecuciones duplicaría la venta',
	);
	comprobar(
		'y el resultado sale una sola vez',
		Math.abs(aapl.reduce((s, v) => s + v.resultado, 0) - 1485) < 0.001,
		'990 + 495 = 1485, que es lo mismo que dice la fila de la orden',
	);
	comprobar(
		'las compras no entran, que ya están en los lotes',
		!ventas.some((v) => v.ticker === 'ITX'),
		'la compra de ITX apuntada aquí sería la misma operación contada dos veces',
	);
	comprobar(
		'lo que no es una acción tampoco',
		!ventas.some((v) => v.ticker === 'ESZ6'),
		'un futuro no es una empresa que se pueda analizar',
	);
	comprobar(
		'las acciones salen en positivo aunque IBKR las reste',
		aapl.every((v) => v.acciones > 0),
		'IBKR escribe quantity="-20" en una venta; enseñar «-20 acciones vendidas» se lee dos veces',
	);
	const con = formaDe(CON_MOVIMIENTOS).operaciones;
	comprobar(
		'y de qué son las operaciones que sí vienen',
		con.BUY === 1 && con.SELL === 4 && con.STK === 4 && con.FUT === 1 && con['con fecha'] === 5,
		'cuando la sección viene y aun así no sale ninguna venta, esto dice si es que no hay o si el lector las tira: ' + JSON.stringify(con),
	);
	comprobar(
		'la más reciente, primero',
		ventas[0].fecha >= ventas[ventas.length - 1].fecha,
		'una lista de ventas se mira por el final, no por el principio',
	);
}

console.log('\nLos dividendos cobrados');
{
	const { dividendos, nivel } = dividendosDe(CON_MOVIMIENTOS);
	const kgc = dividendos.find((d) => d.ticker === 'KGC');

	comprobar(
		'el resumen y el detalle no se suman entre ellos',
		nivel === 'DETAIL' && Math.abs(kgc.bruto - 9) < 0.001,
		'bruto ' + (kgc && kgc.bruto) + ': con los dos niveles saldrían 18, el doble de lo cobrado',
	);
	comprobar(
		'la retención resta, y se ve aparte',
		Math.abs(kgc.retencion + 1.35) < 0.001 && Math.abs(kgc.neto - 7.65) < 0.001,
		'9 brutos menos 1,35 de retención son 7,65 netos; sin separarlo no se sabe cuánto se fue en impuestos',
	);
	comprobar(
		'el pago en lugar de dividendo también cuenta',
		Math.abs(dividendos.find((d) => d.ticker === 'RYAAY').neto - 4) < 0.001,
		'IBKR lo llama «Payment In Lieu Of Dividends» y es dinero cobrado igual',
	);
	comprobar(
		'una retención sin empresa no inventa una',
		dividendos.length === 2,
		'la de intereses no es de ningún dividendo; salen ' + dividendos.map((d) => d.ticker).join(', '),
	);
	comprobar(
		'y un ingreso no es un dividendo',
		!dividendos.some((d) => d.neto === 1000),
		'meter los ingresos haría que la cartera pareciera rentar lo que uno le mete',
	);
}

console.log('\nEn qué moneda lleva la cuenta sus cuentas');
{
	comprobar(
		'la dice, si viene la sección',
		baseDe(CON_MOVIMIENTOS) === 'EUR',
		'sin ella se sabe que hay conversión, pero no cómo se llama lo que sale',
	);
	comprobar(
		'y si no viene, no se la inventa',
		baseDe(INFORME) === null,
		'poner «EUR» por defecto escribiría una moneda que nadie ha dicho',
	);
}

console.log('\nSi la sección venía, aunque no trajera nada');
{
	comprobar(
		'con la sección marcada lo dice',
		ventasDe(CON_MOVIMIENTOS).seccion === true && dividendosDe(CON_MOVIMIENTOS).seccion === true,
		'sin esto, un año sin vender y una consulta mal montada dan los dos cero',
	);
	comprobar(
		'y sin ella, también',
		ventasDe(INFORME).seccion === false && dividendosDe(INFORME).seccion === false,
		'decir que venía cuando no venía manda a no arreglar lo que sí está roto',
	);
	comprobar(
		'la sección vacía cuenta como que vino',
		ventasDe('<FlexQueryResponse><Trades></Trades></FlexQueryResponse>').seccion === true,
		'un año entero sin vender trae la etiqueta vacía, y eso es una respuesta, no un fallo',
	);
}

console.log('\nDe qué son los movimientos de caja');
{
	const m = formaDe(CON_MOVIMIENTOS).movimientos;
	comprobar(
		'los cuenta por tipo',
		Object.keys(m).some((k) => /Dividend/i.test(k)),
		'sin los tipos, «vienen tres y no sale ninguno» no se puede distinguir de «no los sabemos leer»',
	);
	comprobar(
		'y dice cuántos traen empresa',
		m['con empresa'] > 0 && m['sin empresa'] > 0,
		'una retención sin empresa no es de ningún dividendo, y es la que hace cuadrar las cuentas',
	);
}

console.log('\nQué hacer cuando el testigo caduca');
{
	const suya = queHacerCon('Token has expired. (1012)', 'suya');
	const delServidor = queHacerCon('Token has expired. (1012)', 'servidor');
	comprobar(
		'dice que no se ha leído nada',
		/no se ha leído nada/.test(suya),
		'sin eso, un «Token has expired» se puede leer como «no tienes nada»',
	);
	comprobar(
		'y dónde se saca otro',
		/Flex Web Service/.test(suya),
		'el aviso es el único sitio donde mirarlo cuando pasa',
	);
	comprobar(
		'la cuenta propia se arregla en la pantalla',
		/Mi cuenta de IBKR/.test(suya) && !/IBKR_FLEX_TOKEN/.test(suya),
		'mandar a las variables del proyecto a quien pegó el suyo en la pantalla es mandarlo donde no puede entrar',
	);
	comprobar(
		'y la del servidor, también desde la pantalla',
		/Mi cuenta de IBKR/.test(delServidor) && /manda sobre el del servidor/.test(delServidor),
		'mandar a Vercel a quien puede pegarlo aquí es mandarlo a dar una vuelta de media hora',
	);
	comprobar(
		'lo que no conocemos se enseña tal cual',
		queHacerCon('Statement could not be generated (1021)', 'suya') === 'Statement could not be generated (1021)',
		'inventar una instrucción para un error que no hemos visto manda a arreglar lo que no está roto',
	);
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');

process.exit(fallos ? 1 : 0);
