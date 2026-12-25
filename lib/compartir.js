/*
 * Lo que ya ha pensado el modelo, aprovechado por quien lo pida después.
 *
 * Delfos lo usan varias personas y muchas preguntas son la misma: el foso de
 * una empresa, su cadena de valor, el estado del mercado de hoy. Pagarlas dos
 * veces no compra nada: la respuesta sería la misma.
 *
 * La clave sale del contenido exacto de la pregunta y no de un nombre que
 * mande el navegador. Eso hace dos cosas a la vez:
 *
 *   · Nadie puede pedir ni pisar lo que no le toca escribiendo otro nombre.
 *   · Se puede compartir hasta lo que lleva datos de quien pregunta —el
 *     briefing lleva su cartera dentro—, porque solo hay acierto cuando la
 *     pregunta es idéntica letra por letra. Y si lo es, lo que vuelve está
 *     hecho con los mismos datos que ya tenía quien la hace ahora.
 */
import { createHash } from 'node:crypto';

/*
 * Cuánto vale una respuesta ya dada.
 *
 * Lo elige quien administra, en Ajustes, y no está escrito aquí: según para
 * qué se use Delfos, «fresco» es un día o es un mes. `null` es sin caducidad:
 * se calcula una vez y no se vuelve a pagar hasta que alguien pulse rehacer.
 */
export const PLAZOS = [
	{ valor: '12h', horas: 12, etiqueta: '12 horas' },
	{ valor: '1d', horas: 24, etiqueta: '1 día' },
	{ valor: '3d', horas: 72, etiqueta: '3 días' },
	{ valor: '1s', horas: 168, etiqueta: '1 semana' },
	{ valor: '2s', horas: 336, etiqueta: '2 semanas' },
	{ valor: '1m', horas: 720, etiqueta: '1 mes' },
	{ valor: 'siempre', horas: null, etiqueta: 'sin caducidad' },
];

export const PLAZO_POR_DEFECTO = '1s';

/*
 * Dónde vive lo que elige quien administra.
 *
 * En el mismo cajón común que las respuestas y no en la ficha de nadie: es
 * un ajuste de la casa, no de una persona, y quien lo lee al contestar una
 * pregunta no sabe ni quién la hace.
 */
export const CLAVE_AJUSTES = 'ajustes:v1';

/** Las horas de un plazo guardado; si no se reconoce, el de por defecto. */
export function horasDe(valor) {
	const p = PLAZOS.filter(function (x) { return x.valor === valor; })[0];
	if (p) return p.horas;
	return PLAZOS.filter(function (x) { return x.valor === PLAZO_POR_DEFECTO; })[0].horas;
}

/** Si un plazo es uno de los que se pueden elegir. */
export function plazoValido(valor) {
	return PLAZOS.some(function (x) { return x.valor === valor; });
}

const TIPOS = new Set(['cualitativa', 'cadena', 'radar', 'briefing']);

/*
 * Lo que distingue una pregunta de otra, además de su texto.
 *
 * El texto ya va en la huella, así que esto es solo para que la clave se pueda
 * leer de un vistazo en la base y para separar por días lo que depende del día:
 * un briefing de hoy y el de ayer tienen el mismo texto —no lleva fecha
 * dentro— y la respuesta no es la misma, porque la hace buscando noticias.
 */
function trozoLimpio(v, tope) {
	const s = String(v || '').trim().toUpperCase();
	if (!s || s.length > tope || !/^[A-Z0-9.:\-]+$/.test(s)) return '';
	return s;
}

/**
 * La clave de una respuesta compartida, o null si esto no se comparte.
 *
 * @param compartir lo que dice el navegador: { tipo, ticker?, dia? }
 * @param cuerpo    la petición tal cual se le va a mandar al modelo
 */
export function claveDe(compartir, cuerpo) {
	if (!compartir || !TIPOS.has(compartir.tipo)) return null;
	if (!cuerpo || typeof cuerpo !== 'object') return null;

	const huella = createHash('sha256').update(JSON.stringify(cuerpo)).digest('hex').slice(0, 32);
	const ticker = trozoLimpio(compartir.ticker, 15);
	const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(compartir.dia || '')) ? String(compartir.dia) : '';

	return ['ia', 'v2', compartir.tipo, ticker, dia, huella].join(':');
}

/** Si una respuesta guardada todavía vale. */
export function todaviaVale(guardado, horas) {
	if (!guardado || !guardado.respuesta || !guardado.cuando) return false;
	if (horas === null) return true;
	return (Date.now() - guardado.cuando) / 3600000 < horas;
}
