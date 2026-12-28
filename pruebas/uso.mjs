/*
 * Las cuentas del panel de uso.
 *
 * Aquí no se rompe nada cuando fallan: la tabla sale entera y los números
 * parecen números. Lo que pasa es que a alguien le salen ocho horas dentro
 * porque se dejó la pestaña abierta, o tres visitas donde hubo una.
 */
import { CORTE_VISITA, TOPE_ENTRE_LATIDOS, conLatido, conRastro, conTokens, diaDe, diasConRastro, resumir } from '../lib/uso.js';

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}

const MIN = 60000;

console.log('\nUn latido cada dos minutos');
{
	const t0 = Date.UTC(2026, 11, 28, 10, 0, 0);
	let d = conLatido(null, t0);
	comprobar('el primero del día abre una visita y no suma tiempo',
		d.v === 1 && d.s === 0 && d.n === 1);

	d = conLatido(d, t0 + 2 * MIN);
	d = conLatido(d, t0 + 4 * MIN);
	comprobar('dos latidos más son cuatro minutos dentro',
		d.s === 4 * MIN && d.v === 1, 'salen ' + d.s / MIN + ' min');

	// Pestaña tapada media mañana y vuelta.
	const e = conLatido(d, t0 + 4 * MIN + CORTE_VISITA + MIN);
	comprobar('media hora de silencio abre otra visita', e.v === 2);
	comprobar('y ese hueco no se cuenta como tiempo dentro',
		e.s === d.s, 'volver después de comer no es haber estado dentro');

	// La pestaña delante pero el portátil dormido: un hueco de dos horas.
	const f = conLatido(d, t0 + 4 * MIN + 10 * MIN);
	comprobar('un hueco de diez minutos suma como mucho el tope',
		f.s === d.s + TOPE_ENTRE_LATIDOS, 'sin tope, dejarlo abierto de noche serían ocho horas');

	comprobar('un reloj que va hacia atrás no inventa nada',
		conLatido(d, t0).s === d.s);
}

console.log('\nLo que cuesta cada pregunta');
{
	let d = conTokens(null, { entrada: 2000, salida: 500, busquedas: 3 });
	comprobar('se apuntan entrada, salida y búsquedas',
		d.te === 2000 && d.ts === 500 && d.tb === 3);

	d = conTokens(d, { entrada: 1000, salida: 200, busquedas: 1 });
	comprobar('y se van sumando', d.te === 3000 && d.ts === 700 && d.tb === 4);

	const c = conTokens(d, { compartida: true });
	comprobar('una respuesta que venía de lo ya pensado no suma tokens',
		c.te === d.te && c.ts === d.ts, 'si sumara, compartir parecería más caro, no más barato');
	comprobar('pero sí se cuenta como ahorrada', c.tc === 1);

	comprobar('un latido no borra los tokens del día',
		conLatido(c, Date.now()).te === d.te);
	comprobar('y un gasto no borra las visitas del día',
		conTokens({ v: 2, s: 300, u: 1 }, { entrada: 10, salida: 5 }).v === 2,
		'los dos escriben el mismo día: pisarse sería perder la mitad de la tabla');
}

console.log('\nEl resumen que lee la pantalla');
{
	const hoy = Date.UTC(2026, 11, 28, 12, 0, 0);
	const dia = (n) => diaDe(hoy - n * 86400000);
	const dias = {};
	dias[dia(0)] = { v: 2, s: 20 * MIN, te: 1000, ts: 200, u: hoy };
	dias[dia(5)] = { v: 1, s: 10 * MIN, te: 500, ts: 100 };
	dias[dia(60)] = { v: 3, s: 30 * MIN, te: 9000, ts: 1000 };

	const r = resumir(dias, hoy);
	comprobar('las visitas totales son todas', r.visitas === 6);
	comprobar('las de treinta días dejan fuera lo viejo', r.visitas30 === 3,
		'salen ' + r.visitas30);
	comprobar('los tokens de treinta días también', r.tokens30 === 1800,
		'salen ' + r.tokens30);
	comprobar('los totales los incluyen', r.tokens === 11800);
	comprobar('la media es por visita, no por día',
		r.mediaSegundos === Math.round((60 * MIN) / 1000 / 6),
		'entrar dos veces diez minutos no es lo mismo que una vez veinte');
	comprobar('el último rastro es el más reciente', r.ultimo === hoy);
	comprobar('el mapa lleva un día por cada uno con algo', Object.keys(r.mapa).length === 3);
	comprobar('y los segundos del mapa van en segundos, no en milisegundos',
		r.mapa[dia(0)].s === 20 * 60, 'el panel pinta cuatro peldaños por horas: en ms todos serían el más oscuro');

	const vacio = resumir({}, hoy);
	comprobar('sin nada apuntado, ceros y no un fallo',
		vacio.visitas === 0 && vacio.mediaSegundos === 0 && vacio.ultimo === null,
		'este contador empieza hoy: la pantalla tiene que aguantar a quien no tiene historia');
	comprobar('y aguanta que no le den nada', resumir(null, hoy).visitas === 0);
}

console.log('\nLos días de antes, deducidos de lo guardado');
{
	const dias = diasConRastro({
		analisis: {
			AAPL: { fecha: '2026-12-01T10:00:00.000Z' },
			NVDA: { fecha: '2026-12-21T18:00:00.000Z', cualitativa: { fecha: '2026-12-19T09:00:00.000Z' } },
			ROTA: null,
			SINFECHA: { nombre: 'sin fecha' },
			MALA: { fecha: 'esto no es una fecha' },
		},
		briefingFecha: '2026-08-21T10:32:17.446Z',
		vivero: { fecha: '2026-12-21T12:00:00.000Z' },
		lideres: { fecha: '2026-12-27T22:07:46.652Z' },
		radar: null,
	});
	comprobar('salen los días con algo guardado, una vez cada uno',
		dias.join(' ') === '2026-08-21 2026-12-01 2026-12-19 2026-12-21 2026-12-27',
		'salen: ' + dias.join(' '));
	comprobar('una ficha rota o sin fecha no tumba la lista',
		dias.length === 5);
	comprobar('sin datos, ninguna fecha',
		diasConRastro(null).length === 0 && diasConRastro({}).length === 0);

	comprobar('un día deducido se marca como rastro', conRastro(null).r === 1);
	comprobar('pero no pisa un día con visitas medidas',
		conRastro({ v: 2, s: 600 }).r === undefined,
		'se puede volver a lanzar: lo medido manda siempre');
	comprobar('ni uno con tokens', conRastro({ te: 100, ts: 10 }).r === undefined);

	const hoy = Date.UTC(2026, 11, 28, 12, 0, 0);
	const r = resumir({
		'2026-12-28': { v: 1, s: 5 * MIN, u: hoy },
		'2026-12-21': { r: 1 },
		'2026-12-19': { r: 1 },
	}, hoy);
	comprobar('un día de rastro no cuenta como visita',
		r.visitas === 1, 'salen ' + r.visitas + ': dar por medido un rastro es inventarse el dato');
	comprobar('ni estropea la media por visita', r.mediaSegundos === 300,
		'cinco minutos medidos entre una visita son trescientos segundos, no doscientos');
	comprobar('pero sí se dice cuántos son', r.rastro === 2);
	comprobar('y se pintan en el mapa', r.mapa['2026-12-21'].r === 1 && r.mapa['2026-12-28'].v === 1);
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
