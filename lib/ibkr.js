/**
 * Traer las posiciones reales desde Interactive Brokers.
 *
 * Por el Flex Web Service, que es el único camino que sirve para un proceso sin
 * nadie delante: se pide con un testigo por HTTPS y no hace falta iniciar sesión
 * en Client Portal ni tener ningún programa de IBKR encendido. La otra puerta
 * —la Client Portal Web API— da datos en directo, pero pide firmar con claves y
 * una sesión que caduca, y para una foto diaria de la cartera es mucha
 * maquinaria para nada.
 *
 * Solo lee. No hay aquí ninguna manera de mandar una orden, y es a propósito:
 * un fallo en un proceso automático no puede acabar tocando una cartera de
 * verdad.
 */

/**
 * Quién puede ver esta cuenta de bolsa.
 *
 * Por defecto, quien administra Delfos: la cuenta es suya y es el nombre con el
 * que entra, así que no hace falta escribirlo en ningún sitio más. IBKR_USUARIOS
 * sirve para añadir a alguien, y entonces manda ella entera.
 *
 * Nunca devuelve «todos»: sin nada configurado, la lista queda vacía y no la ve
 * nadie. Un fallo de configuración tiene que cerrar la puerta, no abrirla.
 */
export function duenosDe(entorno = {}) {
	const dichos = String(entorno.IBKR_USUARIOS || '')
		.split(',')
		.map((u) => u.trim().toLowerCase())
		.filter(Boolean);
	if (dichos.length) return dichos;

	const admin = String(entorno.ADMIN_USER || '').trim().toLowerCase();
	return admin ? [admin] : [];
}

/**
 * Con qué credenciales se lee la cartera de alguien, y de dónde salen.
 *
 * Dos sitios posibles y un orden: la cuenta que esa persona haya conectado
 * manda, y si no tiene, la del servidor —pero solo si ella es una de sus
 * dueñas—. Devuelve también `de`, porque no es lo mismo para quien lo lee:
 * una cuenta propia se desconecta desde la pantalla y la del servidor no.
 *
 * Esto lo contestaban por su cuenta el que trae las posiciones y el que le dice
 * a la pantalla si hay cuenta. Con dos respuestas, al administrador le salía el
 * panel de «conecta tu cuenta» mientras traer posiciones le funcionaba.
 */
export function credencialesDe(quien, suyo, entorno = {}) {
	if (suyo?.token && suyo?.consulta) {
		return { token: suyo.token, consulta: suyo.consulta, de: 'suya', puestoEn: suyo.puestoEn || null };
	}

	const duenos = duenosDe(entorno);
	if (!quien || !duenos.includes(String(quien).toLowerCase())) return null;
	if (!entorno.IBKR_FLEX_TOKEN || !entorno.IBKR_FLEX_QUERY) return null;

	return {
		token: entorno.IBKR_FLEX_TOKEN,
		consulta: entorno.IBKR_FLEX_QUERY,
		de: 'servidor',
		puestoEn: null,
	};
}

const BASE = 'https://ndcdyn.interactivebrokers.com/AccountManagement/FlexWebService';

/*
 * El informe no está hecho en el momento de pedirlo: hay que volver a llamar.
 *
 * Las pausas crecen y se cuentan contra un presupuesto. Antes eran cuatro fijas
 * que sumaban once segundos, y un informe de un año recién pedido tarda más:
 * se rendía antes de tiempo y lo contaba como si IBKR fuera lento.
 */
const ESPERAS = [1500, 2500, 4000, 5000, 6000, 8000, 8000, 10000];
const PRESUPUESTO = 45000;

/*
 * Los dos avisos que SÍ son «vuelve a llamar».
 *
 * 1019 es «lo estoy generando» y 1018 «me estás preguntando demasiado». Todo lo
 * demás —testigo caducado, consulta que no existe, permiso que falta— es un
 * fallo de verdad y hay que decirlo en vez de seguir esperando: lo contrario
 * manda a esperar a quien tiene que ir a arreglar algo.
 */
const MIENTRAS_SE_HACE = new Set(['1019', '1018']);

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Un valor de un atributo XML, por su nombre.
 *
 * Se lee con expresiones y no con un analizador de XML de verdad porque lo que
 * devuelve IBKR es plano: etiquetas sin hijos con todo en los atributos. Meter
 * una dependencia para esto sería cargar un motor entero para leer un renglón.
 */
function atributo(trozo, nombre) {
	const m = trozo.match(new RegExp(`\\b${nombre}="([^"]*)"`));
	return m ? m[1] : null;
}

const aNumero = (v) => {
	const n = Number(String(v ?? '').replace(/,/g, ''));
	return Number.isFinite(n) ? n : null;
};

/**
 * Una fecha de IBKR, en ISO.
 *
 * Las escribe de varias maneras según el campo y según cómo esté configurada la
 * consulta: «20261124», «20261124;143000», «2026-11-24 14:30:00». Se leen como
 * UTC a propósito: la hora exacta no se usa para nada —lo que importa es el
 * día— y convertirla a la zona de quien mire haría que una compra de primera
 * hora cambiara de día según desde dónde se abra la aplicación.
 */
function aFecha(v) {
	const s = String(v ?? '').trim();
	if (!s) return null;
	const m = s.match(/^(\d{4})-?(\d{2})-?(\d{2})(?:[;\sT](\d{2}):?(\d{2}):?(\d{2}))?/);
	if (m) {
		const f = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
		return isNaN(f.getTime()) ? null : f.toISOString();
	}
	const f = new Date(s);
	return isNaN(f.getTime()) ? null : f.toISOString();
}

/**
 * Qué ha contestado IBKR a una petición.
 *
 * Cuando algo va mal contesta con un XML de error y un código, no con un HTTP
 * distinto de 200. Si no se mira, un token caducado pasa por «no tienes nada en
 * cartera», que es la peor manera de fallar: silenciosa y creíble.
 */
export function leerRespuesta(xml) {
	const texto = String(xml || '');
	const error = atributo(texto, 'ErrorMessage') || (texto.match(/<ErrorMessage>([^<]*)</) || [])[1];
	if (error) {
		const codigo = atributo(texto, 'ErrorCode') || (texto.match(/<ErrorCode>([^<]*)</) || [])[1] || null;
		// El código sale aparte y no solo pegado al texto: es lo que decide si
		// hay que esperar o si hay que ir a arreglar algo.
		return { error: codigo ? `${error} (${codigo})` : error, codigo };
	}
	const referencia =
		atributo(texto, 'ReferenceCode') || (texto.match(/<ReferenceCode>([^<]*)</) || [])[1] || null;
	/*
	 * Y a donde hay que ir a recogerlo.
	 *
	 * IBKR lo dice en la propia respuesta. Tenerlo fijo en el codigo funciona
	 * hasta el dia que cambian el camino, y ese dia no falla con un error: lo
	 * que vuelve no es el informe y uno se queda esperando sin saber por que.
	 */
	const donde = atributo(texto, 'Url') || (texto.match(/<Url>([^<]*)</) || [])[1] || null;
	return { referencia, donde };
}

/**
 * Qué trae dentro un informe, sin enseñar nada de lo que trae.
 *
 * Cuando algo falta —los lotes, la fecha de compra, el coste— lo que hay que
 * saber es si IBKR no lo manda o si no lo sabemos leer, y son dos arreglos muy
 * distintos: uno es una casilla en la consulta Flex y el otro es código. Sin
 * esto solo se ve que la pantalla sigue igual, y de ahí a adivinar hay un paso.
 *
 * Devuelve nombres de etiqueta, nombres de atributo y los valores de
 * levelOfDetail, que es la palabra que distingue una posición de un lote. Ni un
 * número, ni un símbolo, ni un número de cuenta: esto se mira en una pantalla y
 * no tiene por qué llevar dentro la cartera de nadie.
 */
export function formaDe(xml) {
	const texto = String(xml || '');

	const etiquetas = {};
	for (const m of texto.matchAll(/<([A-Za-z][\w:-]*)\b/g)) {
		etiquetas[m[1]] = (etiquetas[m[1]] || 0) + 1;
	}

	const atributos = new Set();
	/*
	 * Y cuáles llevan algo escrito.
	 *
	 * Que una columna esté no quiere decir que traiga valor: IBKR escribe la
	 * etiqueta igual y la deja vacía cuando ese dato no aplica a esa fila. Sin
	 * separarlo, una columna presente y vacía se lee como «ya lo manda» y se
	 * acaba buscando el fallo en el código que la lee, que está bien.
	 */
	const conValor = new Set();
	const detalles = {};
	const monedas = {};
	for (const m of texto.matchAll(/<(OpenPosition|Lot)\b[^>]*\/?>/g)) {
		for (const a of m[0].matchAll(/\b([A-Za-z][\w:-]*)="([^"]*)"/g)) {
			atributos.add(a[1]);
			if (String(a[2]).trim()) conValor.add(a[1]);
		}
		const cual = (m[0].match(/\blevelOfDetail="([^"]*)"/) || [])[1] || '(sin levelOfDetail)';
		detalles[cual] = (detalles[cual] || 0) + 1;

		/*
		 * En qué moneda cotiza cada cosa y a cuánto está contra la base.
		 *
		 * Son los dos únicos valores que esta radiografía deja salir, y es a
		 * propósito: un tipo de cambio es dato público de mercado y no dice
		 * nada de lo que nadie tiene. Sin ellos no hay manera de saber si la
		 * cuenta lleva la base en euros o en dólares, y de esa pregunta
		 * depende si la cifra del TOTAL son las unas o los otros.
		 */
		const divisa = (m[0].match(/\bcurrency="([^"]*)"/) || [])[1];
		if (divisa) {
			const tipo = (m[0].match(/\bfxRateToBase="([^"]*)"/) || [])[1];
			// La primera que lo diga manda: en el mismo informe hay filas que lo
			// traen y filas que no, y la última en pasar borraba lo que se sabía.
			if (tipo) monedas[divisa] = tipo;
			else if (!monedas[divisa]) monedas[divisa] = '(no viene)';
		}
	}

	/*
	 * Y cómo vienen las otras dos secciones que Delfos sabe leer.
	 *
	 * La misma pregunta que a las posiciones: cuántas filas y de qué nivel. El
	 * nivel importa tanto como la presencia, porque es lo que separa una orden
	 * de sus ejecuciones; sumar las dos contaría cada venta dos veces, igual
	 * que marcar los lotes llegó a duplicar la cartera entera.
	 */
	const niveles = {};
	['Trade', 'CashTransaction'].forEach(function (tag) {
		const cuenta = {};
		for (const f of texto.matchAll(new RegExp('<' + tag + '\\b[^>]*\\/?>', 'g'))) {
			const cual = (f[0].match(/\blevelOfDetail="([^"]*)"/) || [])[1] || '(sin levelOfDetail)';
			cuenta[cual] = (cuenta[cual] || 0) + 1;
		}
		niveles[tag] = Object.keys(cuenta).length ? cuenta : 'no viene';
	});

	// Lo que se pregunta siempre que falta una fecha, resuelto de una vez.
	const fechas = ['openDateTime', 'holdingPeriodDateTime', 'openDate', 'reportDate'];
	const comoEstanLasFechas = {};
	fechas.forEach(function (n) {
		comoEstanLasFechas[n] = !atributos.has(n) ? 'no viene' : conValor.has(n) ? 'con valor' : 'vacía';
	});

	/*
	 * Qué consulta ha hecho este informe, y de qué fechas.
	 *
	 * Porque «ya marqué esa casilla» y «el informe no la trae» pueden ser las
	 * dos verdad a la vez: si la aplicación está leyendo otra consulta, la
	 * casilla marcada está en una que nadie pide. El nombre lo pone quien crea
	 * la consulta, así que se reconoce de un vistazo.
	 */
	const cabecera = {};
	['queryName', 'type'].forEach(function (n) {
		const v = (texto.match(new RegExp('<FlexQueryResponse\\b[^>]*\\b' + n + '="([^"]*)"')) || [])[1];
		if (v) cabecera[n] = v;
	});
	['fromDate', 'toDate', 'period', 'whenGenerated'].forEach(function (n) {
		const v = (texto.match(new RegExp('<FlexStatement\\b[^>]*\\b' + n + '="([^"]*)"')) || [])[1];
		if (v) cabecera[n] = v;
	});

	return {
		consulta: cabecera,
		etiquetas,
		atributos: [...atributos].sort(),
		vacias: [...atributos].filter((a) => !conValor.has(a)).sort(),
		fechas: comoEstanLasFechas,
		detalles,
		monedas,
		niveles,
	};
}

/**
 * Las posiciones abiertas que vienen dentro de un informe Flex.
 *
 * Se queda solo con las acciones. Un Flex puede traer también opciones, futuros
 * y divisas, y meterlas en una cartera que analiza empresas por sus cuentas no
 * dice nada: no hay PER de un futuro del maíz.
 *
 * Las posiciones cerradas —cantidad cero— se descartan: aparecen en el informe
 * porque hubo movimiento, pero ya no se tiene nada.
 */
export function posicionesDe(xml) {
	const texto = String(xml || '');
	const fuera = [];
	const dentro = [];

	/*
	 * Hasta qué día llega el informe.
	 *
	 * `toDate` es el último día que cubre; `whenGenerated`, cuándo lo hizo
	 * IBKR. Se lee el primero que haya y se devuelve tal cual —viene como
	 * 20261122—, que convertirlo a una fecha aquí dentro obligaría a decidir
	 * zona horaria por una cosa que solo se enseña.
	 */
	const cabecera = texto.match(/<FlexStatement\b[^>]*>/);
	const hasta = cabecera
		? atributo(cabecera[0], 'toDate') || atributo(cabecera[0], 'whenGenerated') || null
		: null;

	/*
	 * Las filas, separando las de resumen de las de lote.
	 *
	 * Esto es la parte delicada. Cuando en la consulta Flex se marcan los lotes,
	 * IBKR no añade ninguna etiqueta nueva: añade más filas <OpenPosition>, con
	 * levelOfDetail="LOT", junto a la de levelOfDetail="SUMMARY". Leyéndolas
	 * todas por igual —que es lo que se hacía— cada lote pasaba por una posición
	 * más, y como las del mismo ticker se suman, marcar esa casilla duplicaba la
	 * cartera sin que nada lo dijera. Una cartera del doble de grande no falla:
	 * miente, y encima hacia arriba.
	 *
	 * También se admite la forma <Lot>, que es como lo escriben otras versiones
	 * del informe. Cuesta una palabra más en la expresión y evita tener que
	 * averiguarlo el día que cambie.
	 */
	const filas = [];
	for (const m of texto.matchAll(/<(OpenPosition|Lot)\b[^>]*\/?>/g)) {
		filas.push({ etiqueta: m[1], trozo: m[0] });
	}
	const esLote = function (f) {
		return (
			f.etiqueta === 'Lot' ||
			String(atributo(f.trozo, 'levelOfDetail') || '').toUpperCase() === 'LOT'
		);
	};
	const filasLote = filas.filter(esLote);
	const filasResumen = filas.filter((f) => !esLote(f));

	/*
	 * De qué fila salen las posiciones.
	 *
	 * De las de resumen, si las hay. Si el informe solo trae lotes —puede
	 * pasar—, de los lotes, que entonces se suman entre ellos como siempre.
	 * Lo que no puede pasar nunca es contar las dos cosas.
	 */
	const deDondeSalen = filasResumen.length ? filasResumen : filasLote;

	const lotesPorTicker = new Map();
	for (const f of filasLote) {
		const simbolo = atributo(f.trozo, 'symbol');
		const cantidad = aNumero(atributo(f.trozo, 'position'));
		const cuando = aFecha(
			atributo(f.trozo, 'openDateTime') ||
				atributo(f.trozo, 'holdingPeriodDateTime') ||
				atributo(f.trozo, 'openDate'),
		);
		// Un lote sin símbolo no se puede pegar a ninguna posición, y uno sin
		// fecha no sirve para lo que se quiere: saber cuándo empezó a ser tuyo.
		if (!simbolo || !cantidad || !cuando) continue;
		const precio =
			aNumero(atributo(f.trozo, 'costBasisPrice')) ??
			(aNumero(atributo(f.trozo, 'costBasisMoney')) !== null
				? aNumero(atributo(f.trozo, 'costBasisMoney')) / cantidad
				: null);
		if (precio === null) continue;
		const t = simbolo.toUpperCase();
		if (!lotesPorTicker.has(t)) lotesPorTicker.set(t, []);
		lotesPorTicker.get(t).push({ fecha: cuando, acciones: cantidad, precio: precio });
	}
	for (const lista of lotesPorTicker.values()) {
		lista.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
	}

	for (const { trozo } of deDondeSalen) {
		const cantidad = aNumero(atributo(trozo, 'position'));
		if (!cantidad) continue;

		const clase = atributo(trozo, 'assetCategory');
		const simbolo = atributo(trozo, 'symbol');
		if (!simbolo) continue;

		if (clase && clase !== 'STK') {
			fuera.push({ ticker: simbolo, clase });
			continue;
		}

		dentro.push({
			ticker: simbolo.toUpperCase(),
			acciones: cantidad,
			// El coste medio por acción. IBKR lo da ya dividido; si no viniera, se
			// saca del coste total, que siempre está.
			precioCompra:
				aNumero(atributo(trozo, 'costBasisPrice')) ??
				(aNumero(atributo(trozo, 'costBasisMoney')) !== null
					? aNumero(atributo(trozo, 'costBasisMoney')) / cantidad
					: null),
			moneda: atributo(trozo, 'currency'),
			/*
			 * Y a cuánto está esa moneda contra la base de la cuenta.
			 *
			 * Vale 1 cuando la posición ya cotiza en la moneda base. Sin esto
			 * la cartera suma dólares con euros como si fueran lo mismo, y eso
			 * no falla: da una cifra creíble y equivocada, que es la manera
			 * cara de equivocarse.
			 */
			cambio: aNumero(atributo(trozo, 'fxRateToBase')),
			nombre: atributo(trozo, 'description'),
			cuenta: atributo(trozo, 'accountId'),
			/*
			 * Desde cuándo es tuya.
			 *
			 * Sin esto, la aplicación le pone la fecha de la importación, que no
			 * es la de la compra: un gráfico que arranca ahí nace con todo lo que
			 * el precio se había movido antes ya encima.
			 */
			/*
			 * openDateTime primero, que es la de la compra.
			 *
			 * holdingPeriodDateTime no lo es: es el arranque del periodo de
			 * tenencia, y una operación de lavado lo reajusta. Son la misma
			 * fecha casi siempre, y por eso se cuela; el día que no lo sean, la
			 * primera dice cuándo se compró y la segunda cuenta otra cosa.
			 */
			desde: aFecha(
				atributo(trozo, 'openDateTime') || atributo(trozo, 'holdingPeriodDateTime'),
			),
		});
	}

	/*
	 * Una misma empresa puede venir en varias líneas: dos cuentas, o lotes
	 * comprados por separado. Se juntan con el precio medio ponderado, que es lo
	 * que la app guarda por cada posición.
	 */
	const juntas = new Map();
	for (const p of dentro) {
		const ya = juntas.get(p.ticker);
		if (!ya) {
			juntas.set(p.ticker, { ...p });
			continue;
		}
		const total = ya.acciones + p.acciones;
		const coste =
			ya.precioCompra !== null && p.precioCompra !== null
				? (ya.precioCompra * ya.acciones + p.precioCompra * p.acciones) / total
				: (ya.precioCompra ?? p.precioCompra);
		// De dos fechas se queda la primera: es desde cuándo se tiene algo de
		// esta empresa, que es lo que cuenta para dibujarla.
		const desde =
			ya.desde && p.desde ? (ya.desde < p.desde ? ya.desde : p.desde) : (ya.desde ?? p.desde);
		juntas.set(p.ticker, {
			...ya,
			acciones: total,
			precioCompra: coste,
			desde: desde,
			// Una línea puede traerlas y la otra no: se queda la que las tenga.
			moneda: ya.moneda || p.moneda,
			cambio: ya.cambio != null ? ya.cambio : p.cambio,
		});
	}

	// Y a cada una, sus lotes, si el informe los traía.
	for (const [t, p] of juntas) {
		const suyos = lotesPorTicker.get(t);
		if (suyos && suyos.length) {
			p.lotes = suyos;
			if (!p.desde) p.desde = suyos[0].fecha;
		}
	}

	const posiciones = [...juntas.values()];

	/*
	 * Qué traía el informe, para poder decirlo en la pantalla.
	 *
	 * Lo que falta aquí no se arregla en el código: se arregla marcando una
	 * casilla en la consulta Flex de IBKR. Sin decirlo, el que mira solo ve que
	 * el gráfico sigue empezando donde no debe.
	 */
	const contiene = {
		lotes: posiciones.filter((p) => p.lotes && p.lotes.length).length,
		fechas: posiciones.filter((p) => p.desde).length,
		posiciones: posiciones.length,
	};

	/*
	 * Cuándo lo generó IBKR, que no es cuándo se lo pedimos.
	 *
	 * IBKR guarda el informe recién hecho y lo vuelve a servir durante un rato
	 * en vez de hacer otro. Así, quien acaba de cambiar la consulta Flex importa
	 * y lee el informe de antes del cambio, con lo que su arreglo parece no
	 * haber servido de nada. Con la marca a la vista se distingue de un vistazo.
	 */
	const generado = (texto.match(/<FlexStatement\b[^>]*\bwhenGenerated="([^"]*)"/) || [])[1] || null;

	return { posiciones, fuera, hasta, contiene, generado };
}

/**
 * Pide el informe y espera a que esté.
 *
 * Dos pasos porque así lo hace IBKR: el primero devuelve un resguardo y el
 * segundo el informe, que tarda un momento en generarse. Se reintenta unas
 * cuantas veces con esperas cada vez más largas, que es más barato que pedir una
 * sola vez y fallar por llegar medio segundo pronto.
 */
export async function traerPosiciones({ token, consulta, buscar = fetch, esperar = dormir, forma = false }) {
	if (!token || !consulta) {
		return { error: 'Faltan el testigo o el identificador de la consulta Flex.' };
	}

	const uno = await buscar(`${BASE}/SendRequest?t=${encodeURIComponent(token)}&q=${encodeURIComponent(consulta)}&v=3`);
	const pedida = leerRespuesta(await uno.text());
	if (pedida.error) return { error: pedida.error };
	if (!pedida.referencia) return { error: 'IBKR no ha devuelto ningún resguardo.' };

	// Donde lo dice la respuesta; si no lo dice, donde siempre.
	const recogida = pedida.donde || `${BASE}/GetStatement`;

	let esperado = 0;
	// Lo ultimo que contesto, para poder contarlo si se agota el tiempo.
	let ultimo = null;
	for (let vuelta = 0; ; vuelta++) {
		const espera = ESPERAS[Math.min(vuelta, ESPERAS.length - 1)];
		if (esperado + espera > PRESUPUESTO) break;
		await esperar(espera);
		esperado += espera;

		const dos = await buscar(
			`${recogida}?t=${encodeURIComponent(token)}&q=${encodeURIComponent(pedida.referencia)}&v=3`,
		);
		const xml = await dos.text();
		const hecho = /<FlexQueryResponse/.test(xml);
		if (hecho) {
			const salida = { ...posicionesDe(xml), cuando: new Date().toISOString() };
			if (forma) salida.forma = formaDe(xml);
			return salida;
		}

		/*
		 * Sin informe todavía: o lo está haciendo, o algo va mal de verdad.
		 *
		 * Antes se seguía esperando en los dos casos, y así un testigo caducado
		 * acababa diciendo «está tardando más de lo normal». Ahora el aviso de
		 * «lo estoy generando» espera y lo demás se cuenta tal cual.
		 */
		const fallo = leerRespuesta(xml);
		ultimo = {
			codigo: fallo.codigo ?? null,
			// Un recorte corto y en una linea, con el testigo tapado por si acaso:
			// es para leerlo en pantalla, no para guardarlo.
			muestra: String(xml).replace(token, '···').replace(/\s+/g, ' ').trim().slice(0, 180),
		};
		if (fallo.error && !MIENTRAS_SE_HACE.has(String(fallo.codigo ?? ''))) return { error: fallo.error };
	}

	const segundos = Math.round(esperado / 1000);

	/*
	 * Dos finales distintos, y antes se decia el mismo para los dos.
	 *
	 * Si lo ultimo fue «lo estoy generando», es lentitud y se espera. Si fue
	 * cualquier otra cosa, no hay nada que esperar: se enseña lo que dijo, que
	 * es lo unico que permite ir a mirar donde toca.
	 */
	if (ultimo && MIENTRAS_SE_HACE.has(String(ultimo.codigo ?? ''))) {
		return {
			error: 'El informe de IBKR sigue generándose después de ' + segundos +
				' segundos. Suele pasar la primera vez o con consultas de un año entero: vuelve a darle en un minuto, o acorta el periodo de la consulta Flex.',
		};
	}

	return {
		error: 'IBKR no ha devuelto el informe en ' + segundos +
			' segundos, y lo último que ha contestado no es ni el informe ni un error conocido: ' +
			(ultimo ? ultimo.muestra : 'nada'),
	};
}
