/*
 * Comprobar la clave de lo que se comparte entre quienes usan Delfos.
 *
 * Aquí se decide qué respuesta del modelo vale para otra persona. Dos
 * equivocaciones posibles, y las dos caras:
 *
 *   · Que dos preguntas distintas compartan clave. Entonces alguien lee sobre
 *     una empresa el análisis de otra, y nada en la pantalla lo delata.
 *   · Que la clave la mande el navegador. Entonces basta con pedir otro nombre
 *     para leer o pisar lo que no toca.
 *
 * Por eso la clave sale del contenido exacto de la petición y por eso esto se
 * prueba.
 */
import { CLAVE_AJUSTES, PLAZOS, PLAZO_POR_DEFECTO, claveDe, horasDe, plazoValido, todaviaVale } from '../lib/compartir.js';

let fallos = 0;
function comprobar(que, bien, pista) {
	if (bien) { console.log('  ok  ' + que); return; }
	fallos++;
	console.log('  FALLA  ' + que + (pista ? ' → ' + pista : ''));
}

const CUERPO = { model: 'claude-sonnet-4-6', max_tokens: 1000, messages: [{ role: 'user', content: 'habla de NVDA' }] };

console.log('\nLa misma pregunta, la misma clave');
{
	const a = claveDe({ tipo: 'cualitativa', ticker: 'NVDA' }, CUERPO);
	const b = claveDe({ tipo: 'cualitativa', ticker: 'nvda' }, JSON.parse(JSON.stringify(CUERPO)));
	comprobar('dos peticiones idénticas dan la misma clave', a === b, a + ' vs ' + b);
	comprobar('el ticker da igual en mayúsculas o minúsculas', a.indexOf(':NVDA:') !== -1, a);
}

console.log('\nUna pregunta distinta, una clave distinta');
{
	const a = claveDe({ tipo: 'cualitativa', ticker: 'NVDA' }, CUERPO);
	const otroTexto = claveDe({ tipo: 'cualitativa', ticker: 'NVDA' }, { ...CUERPO, messages: [{ role: 'user', content: 'habla de SARO' }] });
	const otroTope = claveDe({ tipo: 'cualitativa', ticker: 'NVDA' }, { ...CUERPO, max_tokens: 2000 });
	const otroTipo = claveDe({ tipo: 'cadena', ticker: 'NVDA' }, CUERPO);

	comprobar('cambiar el texto de la pregunta cambia la clave', a !== otroTexto);
	comprobar('cambiar cualquier otro campo del cuerpo también', a !== otroTope,
		'si no, una pregunta recortada se guardaría encima de la entera');
	comprobar('el tipo separa, aunque el cuerpo fuera el mismo', a !== otroTipo);
}

console.log('\nLo que el navegador no puede hacer');
{
	comprobar('un tipo que no existe no se comparte', claveDe({ tipo: 'loquesea', ticker: 'NVDA' }, CUERPO) === null);
	comprobar('sin nada que compartir, nada', claveDe(null, CUERPO) === null);
	comprobar('sin cuerpo no hay huella, y sin huella no hay clave', claveDe({ tipo: 'cadena' }, null) === null);

	const sucio = claveDe({ tipo: 'cadena', ticker: 'NV DA/../otro' }, CUERPO);
	comprobar('un ticker con cosas raras se cae del nombre, no lo ensucia',
		sucio !== null && sucio.indexOf('/') === -1 && sucio.indexOf(' ') === -1, sucio);

	const largo = claveDe({ tipo: 'cadena', ticker: 'A'.repeat(400) }, CUERPO);
	comprobar('un ticker larguísimo tampoco entra', largo !== null && largo.length < 80, String(largo && largo.length));

	/*
	 * Y aun cayéndose el ticker del nombre, la clave sigue siendo distinta para
	 * dos empresas distintas: la huella del cuerpo no se puede falsear desde
	 * fuera, porque es lo que se le va a preguntar al modelo.
	 */
	const unaEmpresa = claveDe({ tipo: 'cadena', ticker: 'raro raro' }, { ...CUERPO, messages: [{ role: 'user', content: 'cadena de A' }] });
	const otraEmpresa = claveDe({ tipo: 'cadena', ticker: 'raro raro' }, { ...CUERPO, messages: [{ role: 'user', content: 'cadena de B' }] });
	comprobar('mintiendo con el ticker no se llega a la respuesta de otro', unaEmpresa !== otraEmpresa);
}

console.log('\nLo que depende del día');
{
	const hoy = claveDe({ tipo: 'briefing', dia: '2026-12-25' }, CUERPO);
	const ayer = claveDe({ tipo: 'briefing', dia: '2026-12-24' }, CUERPO);
	comprobar('el briefing de ayer no pasa por el de hoy', hoy !== ayer);
	comprobar('el día sale en la clave', hoy.indexOf('2026-12-25') !== -1, hoy);

	const inventado = claveDe({ tipo: 'briefing', dia: 'mañana por la tarde' }, CUERPO);
	comprobar('un día que no es un día se cae', inventado !== null && inventado.indexOf('mañana') === -1, inventado);
}

console.log('\nCuánto vale una respuesta guardada');
{
	const haceUnaHora = { respuesta: { content: [] }, cuando: Date.now() - 3600000 };
	const haceUnMes = { respuesta: { content: [] }, cuando: Date.now() - 31 * 86400000 };

	comprobar('con doce horas de plazo, la de hace una hora vale', todaviaVale(haceUnaHora, 12));
	comprobar('con doce horas de plazo, la de hace un mes no', !todaviaVale(haceUnMes, 12));
	comprobar('sin caducidad, hasta la de hace un mes vale', todaviaVale(haceUnMes, null));
	comprobar('lo que no tiene respuesta dentro no vale nunca', !todaviaVale({ cuando: Date.now() }, null));
	comprobar('lo que no tiene fecha tampoco', !todaviaVale({ respuesta: { content: [] } }, null),
		'sin fecha no se puede saber si ha caducado, y suponer que no es lo peligroso');
	comprobar('y lo que no hay, menos', !todaviaVale(null, null));
}

console.log('\nLos plazos que se pueden elegir');
{
	comprobar('el de por defecto es uno de la lista', plazoValido(PLAZO_POR_DEFECTO));
	comprobar('por defecto es una semana', horasDe(PLAZO_POR_DEFECTO) === 168, String(horasDe(PLAZO_POR_DEFECTO)));
	comprobar('«sin caducidad» no son cero horas, son ninguna', horasDe('siempre') === null,
		'cero horas haría caducar todo al instante, que es lo contrario de lo que pide');
	comprobar('un plazo inventado cae en el de por defecto', horasDe('un rato') === horasDe(PLAZO_POR_DEFECTO));
	comprobar('un plazo inventado no se puede guardar', !plazoValido('un rato'));
	comprobar('todos los plazos de la lista se reconocen', PLAZOS.every(function (p) { return plazoValido(p.valor); }));
	comprobar('todos tienen etiqueta para la pantalla', PLAZOS.every(function (p) { return Boolean(p.etiqueta); }));
	comprobar('los ajustes viven en el cajón común', CLAVE_AJUSTES === 'ajustes:v1');
}

console.log('\n' + (fallos ? fallos + ' comprobaciones fallan' : 'Todas las comprobaciones pasan') + '\n');
process.exit(fallos ? 1 : 0);
