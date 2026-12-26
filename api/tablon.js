import {
	borrarDelTablon,
	cookieDePeticion,
	guardarTablonDe,
	hayAlmacen,
	leerSesion,
	leerTablon,
	leerTablonDe,
	publicarEnTablon,
} from '../lib/auth.js';

/*
 * El tablón: lo que uno publica y ven todos los que entran.
 *
 * Delfos lo usan varias personas sobre las mismas empresas, y hasta ahora cada
 * una miraba sola. Esto es el sitio donde se dice «mirad esta» y lo ve el
 * resto.
 *
 * Tres reglas, y las tres por el mismo motivo —aquí se cuenta lo que alguien
 * hace con su dinero—:
 *
 *   · No se publica nada sin que su dueño lo haya encendido. Lo automático
 *     —compras, ventas, seguimiento— nace apagado, y se mira aquí: si la
 *     preferencia viviera solo en el navegador, bastaría una pantalla vieja
 *     para publicar lo que alguien ya había apagado.
 *   · De quién es un apunte sale de la sesión, nunca del cuerpo.
 *   · Lo automático lleva la empresa y lo que ha pasado, y ni cuántas acciones
 *     ni a qué precio. Eso es de cada uno, y para contarlo está la nota.
 */

export const TIPOS = new Set(['nota', 'compra', 'venta', 'seguimiento', 'mirad']);

/*
 * «mirad» no está abajo a propósito. Es un clic deliberado desde la ficha
 * —como una nota, pero sin texto—, así que no pregunta por el interruptor: uno
 * no apaga lo que acaba de pedir. Abajo va lo que sale solo, y eso sí.
 */
export const AUTOMATICOS = { compra: 'compras', venta: 'ventas', seguimiento: 'seguimiento' };
const POR_DEFECTO = { compras: false, ventas: false, seguimiento: false };

export function limpiarTicker(v) {
	const s = String(v || '').trim().toUpperCase();
	if (!s) return '';
	if (s.length > 15 || !/^[A-Z0-9.\-]+$/.test(s)) return '';
	return s;
}

export function quePublica(mio) {
	const p = (mio && mio.publica) || {};
	return {
		compras: p.compras === true,
		ventas: p.ventas === true,
		seguimiento: p.seguimiento === true,
	};
}

export default async function handler(req, res) {
	const secreto = process.env.AUTH_SECRET;
	const sesion = secreto
		? await leerSesion(cookieDePeticion(req.headers.cookie || ''), secreto)
		: null;
	if (!sesion) return res.status(401).json({ ok: false, error: 'Sesión caducada. Vuelve a entrar.' });

	res.setHeader('Cache-Control', 'no-store');

	if (!hayAlmacen()) {
		return res.status(503).json({ ok: false, error: 'No hay almacén configurado: sin él no hay tablón.' });
	}

	const quien = String(sesion.usuario || '').toLowerCase();

	try {
		if (req.method === 'GET') {
			const mio = await leerTablonDe(quien);
			const visto = Number(mio && mio.visto) || 0;

			// Solo la cuenta, para la marca de la pestaña: no hace falta traerse
			// el tablón entero cada vez que se abre la aplicación.
			if (req.query && req.query.cuenta) {
				const apuntes = await leerTablon(60);
				return res.status(200).json({
					ok: true,
					pendientes: apuntes.filter(function (a) { return a.cuando > visto && a.quien !== quien; }).length,
				});
			}

			const apuntes = await leerTablon(60);
			return res.status(200).json({
				ok: true,
				apuntes,
				yo: quien,
				esAdmin: Boolean(sesion.esAdmin),
				publica: quePublica(mio),
				visto,
				pendientes: apuntes.filter(function (a) { return a.cuando > visto && a.quien !== quien; }).length,
			});
		}

		const cuerpo = req.body && typeof req.body === 'object' ? req.body : {};

		if (req.method === 'POST') {
			/*
			 * Mirando por encima del hombro de alguien, no se publica. Ver cómo le
			 * llega a otro no es hablar en su nombre delante de todos.
			 */
			if (sesion.verComo) {
				return res.status(403).json({ ok: false, error: 'Mirando como otra persona solo se puede mirar.' });
			}

			const tipo = String(cuerpo.tipo || '').trim();
			if (!TIPOS.has(tipo)) return res.status(400).json({ ok: false, error: 'Eso no es algo que se pueda publicar.' });

			const ticker = limpiarTicker(cuerpo.ticker);
			const texto = String(cuerpo.texto || '').trim().slice(0, 500);

			if (tipo === 'nota' && !texto && !ticker) {
				return res.status(400).json({ ok: false, error: 'Una nota vacía no dice nada.' });
			}

			// Sin empresa, «mirad» no nombra a nadie: sería un apunte en blanco.
			if (tipo === 'mirad' && !ticker) {
				return res.status(400).json({ ok: false, error: 'Falta la empresa.' });
			}

			/*
			 * Lo automático solo sale si su dueño lo tiene encendido, y eso se mira
			 * aquí. Callar es la respuesta correcta y no un error: el navegador que
			 * lo intenta no ha hecho nada malo, solo no estaba al día.
			 */
			if (AUTOMATICOS[tipo]) {
				const mio = await leerTablonDe(quien);
				if (!quePublica(mio)[AUTOMATICOS[tipo]]) {
					return res.status(200).json({ ok: true, publicado: false, porque: 'apagado' });
				}
				if (!ticker) return res.status(400).json({ ok: false, error: 'Falta la empresa.' });
			}

			const apunte = {
				id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 8),
				cuando: Date.now(),
				quien,
				tipo,
				ticker,
				// Lo automático no lleva texto de nadie: lo arma la pantalla al leerlo.
				texto: tipo === 'nota' ? texto : '',
			};
			await publicarEnTablon(apunte);
			return res.status(200).json({ ok: true, publicado: true, apunte });
		}

		// Qué publico y hasta dónde he leído.
		if (req.method === 'PUT') {
			if (sesion.verComo) {
				return res.status(403).json({ ok: false, error: 'Mirando como otra persona solo se puede mirar.' });
			}
			const antes = (await leerTablonDe(quien)) || {};
			const nuevo = { ...antes };

			if (cuerpo.publica && typeof cuerpo.publica === 'object') {
				nuevo.publica = { ...POR_DEFECTO, ...quePublica({ publica: cuerpo.publica }) };
			}
			if (cuerpo.visto === true) nuevo.visto = Date.now();

			await guardarTablonDe(quien, nuevo);
			return res.status(200).json({ ok: true, publica: quePublica(nuevo), visto: Number(nuevo.visto) || 0 });
		}

		if (req.method === 'DELETE') {
			if (sesion.verComo) {
				return res.status(403).json({ ok: false, error: 'Mirando como otra persona solo se puede mirar.' });
			}
			const id = String(cuerpo.id || '').trim();
			if (!id) return res.status(400).json({ ok: false, error: 'Falta cuál.' });

			/*
			 * Cada uno quita lo suyo; quien administra, cualquiera. Y se mira por el
			 * apunte de verdad, no por lo que diga el navegador de quién es.
			 */
			const todos = await leerTablon(300);
			const suyo = todos.filter(function (a) { return a.id === id; })[0];
			if (!suyo) return res.status(404).json({ ok: false, error: 'Ese apunte ya no está.' });
			if (suyo.quien !== quien && !sesion.esAdmin) {
				return res.status(403).json({ ok: false, error: 'Eso lo publicó otra persona.' });
			}

			await borrarDelTablon(id);
			return res.status(200).json({ ok: true });
		}

		res.setHeader('Allow', 'GET, POST, PUT, DELETE');
		return res.status(405).json({ ok: false, error: 'Método no admitido.' });
	} catch (err) {
		console.error('Tablón:', err);
		return res.status(500).json({ ok: false, error: 'No se ha podido hablar con el almacén.' });
	}
}
