import { cookieDePeticion, guardarComun, hayAlmacen, leerComun, leerSesion } from '../lib/auth.js';
import { CLAVE_AJUSTES, PLAZOS, PLAZO_POR_DEFECTO, plazoValido } from '../lib/compartir.js';

/*
 * Los ajustes de la casa, no los de nadie.
 *
 * De momento solo hay uno: cuánto se reaprovecha una respuesta del modelo que
 * ya se ha pagado. No va en la ficha de cada usuario a propósito —es una regla
 * de la instalación, y quien la lee al contestar una pregunta no mira de quién
 * es—, ni en las variables del servidor, porque cambiarla no debería costar un
 * despliegue.
 *
 * Leer puede cualquiera que haya entrado: la pantalla de ajustes tiene que
 * poder enseñar lo que hay. Escribir, solo quien administra, y eso se mira
 * aquí y no en el navegador: esconder un selector no impide nada.
 */
export default async function handler(req, res) {
	const secreto = process.env.AUTH_SECRET;
	const sesion = secreto
		? await leerSesion(cookieDePeticion(req.headers.cookie || ''), secreto)
		: null;
	if (!sesion) return res.status(401).json({ ok: false, error: 'Sesión caducada. Vuelve a entrar.' });

	res.setHeader('Cache-Control', 'no-store');

	if (req.method === 'GET') {
		let compartir = PLAZO_POR_DEFECTO;
		if (hayAlmacen()) {
			try {
				const a = await leerComun(CLAVE_AJUSTES);
				if (a && plazoValido(a.compartir)) compartir = a.compartir;
			} catch (e) {
				console.error('ajustes: leer', e);
			}
		}
		return res.status(200).json({ ok: true, compartir, plazos: PLAZOS, puedeCambiar: Boolean(sesion.esAdmin) && !sesion.verComo });
	}

	if (req.method === 'POST') {
		// Mirando por encima del hombro de alguien, no se toca: ver cómo le llega
		// a otro no es lo mismo que cambiarle la casa a todos.
		if (!sesion.esAdmin || sesion.verComo) {
			return res.status(403).json({ ok: false, error: 'Esto solo lo cambia quien administra.' });
		}
		if (!hayAlmacen()) {
			return res.status(503).json({ ok: false, error: 'No hay almacén configurado: el ajuste no se podría guardar.' });
		}
		const cuerpo = req.body && typeof req.body === 'object' ? req.body : {};
		if (!plazoValido(cuerpo.compartir)) {
			return res.status(400).json({ ok: false, error: 'Ese plazo no es uno de los que se pueden elegir.' });
		}
		try {
			await guardarComun(CLAVE_AJUSTES, { compartir: cuerpo.compartir, cuando: Date.now(), quien: sesion.usuario });
		} catch (e) {
			console.error('ajustes: guardar', e);
			return res.status(502).json({ ok: false, error: 'No se ha podido guardar el ajuste.' });
		}
		return res.status(200).json({ ok: true, compartir: cuerpo.compartir });
	}

	res.setHeader('Allow', 'GET, POST');
	return res.status(405).json({ ok: false, error: 'Método no admitido.' });
}
