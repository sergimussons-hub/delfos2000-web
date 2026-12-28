/*
 * Quién entra, cuánto se queda y qué gasta.
 *
 * Esto no existía. Delfos no apuntaba nada de nadie: la ficha de un usuario
 * tenía su nombre, su nota y el día del alta, y se acabó. Así que este
 * contador empieza hoy, y el mapa de meses anteriores está vacío porque no
 * hubo nada que mirar, no porque nadie entrara.
 *
 * Una fila por persona y día, en un hash de Redis con el día por campo:
 * leer el mes de alguien es una llamada, y añadir el día de hoy no toca lo de
 * ayer. Guardar todo en un solo JSON por persona obligaría a reescribir años
 * de historia en cada latido.
 *
 * Qué se guarda de cada día:
 *   p  el primer latido        u  el último
 *   n  cuántos latidos         v  cuántas visitas
 *   s  segundos dentro         te/ts/tb  tokens de entrada, de salida, búsquedas
 *   tc  respuestas que vinieron de lo ya pensado y no costaron nada
 *
 * Nunca se guarda qué ha mirado nadie, ni desde dónde: cuánto y cuándo, que es
 * lo que se preguntó.
 */

/*
 * Media hora de silencio y se cuenta como otra visita.
 *
 * Es el corte de siempre en esto. Más corto y una llamada lenta —el análisis
 * cualitativo tarda medio minuto— partiría una visita en dos; más largo y
 * volver después de comer no contaría como volver.
 */
export const CORTE_VISITA = 30 * 60 * 1000;

/*
 * Lo que se le suma al tiempo dentro por cada latido.
 *
 * El navegador late cada dos minutos mientras la pestaña está delante, así que
 * entre dos latidos hay dos minutos de uso. Si pasa más es que la pestaña
 * estuvo tapada o el portátil cerrado, y eso no es tiempo dentro: por eso el
 * tope. Sin él, dejarse Delfos abierto toda la noche serían ocho horas de uso.
 */
export const TOPE_ENTRE_LATIDOS = 5 * 60 * 1000;

/** El día de un instante, en la zona de aquí, que es desde donde se mira. */
export function diaDe(ms, zona) {
	const f = new Intl.DateTimeFormat('sv-SE', {
		timeZone: zona || 'Europe/Madrid',
		year: 'numeric',
		month: '2-digit',
		day: '2-digit',
	});
	return f.format(new Date(ms));
}

/*
 * Un latido sobre el día que ya hubiera.
 *
 * Función aparte y sin Redis dentro a propósito: es la única cuenta que puede
 * salir mal —una visita de más, una noche entera sumada— y así se prueba sin
 * base de datos.
 */
export function conLatido(dia, ahora) {
	const d = dia && typeof dia === 'object' ? { ...dia } : {};
	if (!d.p) {
		// El primero del día: una visita, y aún sin tiempo dentro que contar.
		return { ...d, p: ahora, u: ahora, n: 1, v: 1, s: d.s || 0 };
	}
	const hueco = ahora - d.u;
	if (hueco < 0) return d; // Reloj hacia atrás: no se inventa nada.
	if (hueco >= CORTE_VISITA) {
		return { ...d, u: ahora, n: (d.n || 0) + 1, v: (d.v || 0) + 1 };
	}
	return {
		...d,
		u: ahora,
		n: (d.n || 0) + 1,
		s: (d.s || 0) + Math.min(hueco, TOPE_ENTRE_LATIDOS),
	};
}

/** Lo que gasta una llamada al modelo, sumado al día. */
export function conTokens(dia, uso) {
	const d = dia && typeof dia === 'object' ? { ...dia } : {};
	if (uso && uso.compartida) return { ...d, tc: (d.tc || 0) + 1 };
	const ent = Number(uso && uso.entrada) || 0;
	const sal = Number(uso && uso.salida) || 0;
	const bus = Number(uso && uso.busquedas) || 0;
	return { ...d, te: (d.te || 0) + ent, ts: (d.ts || 0) + sal, tb: (d.tb || 0) + bus };
}

/*
 * Los días que alguien usó Delfos antes de que esto se contara.
 *
 * No es una medición, es un rastro. Lo que cada uno tiene guardado lleva
 * fechas dentro —la ficha de cada empresa, cada análisis con IA, el barrido
 * del Vivero, el Radar, los Líderes, el briefing— y una fecha ahí dentro
 * significa que ese día estuvo trabajando.
 *
 * Es un mínimo, y conviene no olvidarlo: la ficha de una empresa guarda solo
 * la última vez que se analizó, así que un día en que se miró algo que luego
 * se volvió a mirar ya no está. Por eso en el mapa van marcados aparte: dicen
 * «aquí hubo alguien», no «aquí hubo esto».
 *
 * Solo salen fechas. El contenido —la cartera, los análisis— no sale de aquí.
 */
export function diasConRastro(datos) {
	const d = datos && typeof datos === 'object' ? datos : {};
	const dias = new Set();
	const anotar = function (f) {
		if (!f) return;
		const ms = typeof f === 'number' ? f : Date.parse(f);
		if (!ms || Number.isNaN(ms)) return;
		dias.add(diaDe(ms));
	};
	const an = d.analisis && typeof d.analisis === 'object' ? d.analisis : {};
	Object.keys(an).forEach(function (k) {
		const a = an[k];
		if (!a) return;
		anotar(a.fecha);
		if (a.cualitativa) anotar(a.cualitativa.fecha);
	});
	anotar(d.briefingFecha);
	if (d.vivero) anotar(d.vivero.fecha);
	if (d.lideres) anotar(d.lideres.fecha);
	if (d.radar) anotar(d.radar.fecha);
	if (d.cadena) anotar(d.cadena.fecha);
	return Array.from(dias).sort();
}

/*
 * El resumen que lee el panel.
 *
 * `dias` llega como lo devuelve Redis: el día por clave. Se devuelve también el
 * mapa día a día, porque el panel lo pinta y pedirlo aparte sería una segunda
 * llamada para lo mismo.
 */
export function resumir(dias, ahora, cuantosDias) {
	const todo = dias && typeof dias === 'object' ? dias : {};
	const hoy = ahora == null ? Date.now() : ahora;
	const ventana = cuantosDias || 30;
	const desde = diaDe(hoy - (ventana - 1) * 86400000);

	let visitas = 0;
	let visitas30 = 0;
	let segundos = 0;
	let segundos30 = 0;
	let tokens = 0;
	let tokens30 = 0;
	let busquedas = 0;
	let compartidas = 0;
	let ultimo = null;
	let rastro = 0;
	const mapa = {};

	Object.keys(todo).forEach(function (dia) {
		const d = todo[dia] || {};
		const v = d.v || 0;
		const s = d.s || 0;
		const t = (d.te || 0) + (d.ts || 0);
		visitas += v;
		segundos += s;
		tokens += t;
		busquedas += d.tb || 0;
		compartidas += d.tc || 0;
		if (dia >= desde) {
			visitas30 += v;
			segundos30 += s;
			tokens30 += t;
		}
		if (v || s || t) mapa[dia] = { v: v, s: Math.round(s / 1000), t: t };
		/*
		 * Un día reconstruido pinta el mapa y no toca ningún número. Sumarlo a
		 * las visitas sería dar por medido lo que solo es un rastro, y la media
		 * por visita saldría dividida por días que nadie cronometró.
		 */
		else if (d.r) { mapa[dia] = { r: 1 }; rastro++; }
		if (d.u && (!ultimo || d.u > ultimo)) ultimo = d.u;
	});

	return {
		visitas: visitas,
		visitas30: visitas30,
		/*
		 * El tiempo medio es por visita, no por día: entrar dos veces diez
		 * minutos no es lo mismo que una vez veinte, y es la primera lectura que
		 * alguien hace de un número así.
		 */
		mediaSegundos: visitas ? Math.round(segundos / 1000 / visitas) : 0,
		segundos: Math.round(segundos / 1000),
		segundos30: Math.round(segundos30 / 1000),
		tokens: tokens,
		tokens30: tokens30,
		busquedas: busquedas,
		compartidas: compartidas,
		ultimo: ultimo,
		rastro: rastro,
		mapa: mapa,
	};
}

/*
 * Marcar un día como rastro sin pisar lo medido.
 *
 * Importa el orden: la reconstrucción se puede volver a lanzar cuando llegue
 * más historia, y si un día ya tiene visitas de verdad, esas mandan.
 */
export function conRastro(dia) {
	const d = dia && typeof dia === 'object' ? { ...dia } : {};
	if (d.v || d.s || d.te || d.ts) return d;
	return { ...d, r: 1 };
}
