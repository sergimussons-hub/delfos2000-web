import { cookieDePeticion, guardarDiaDeUso, hayAlmacen, leerDiaDeUso, leerSesion } from '../lib/auth.js';
import { conLatido, diaDe } from '../lib/uso.js';

/*
 * El latido: «sigo aquí».
 *
 * La aplicación lo manda al abrirse y cada dos minutos mientras la pestaña
 * está delante. De aquí salen las tres cosas del panel —cuándo entra cada
 * uno, cuántas visitas y cuánto rato dentro—, porque Delfos no tiene forma de
 * enterarse de que alguien ha cerrado la pestaña.
 *
 * De quién es el latido lo dice la sesión, nunca el navegador: si el nombre
 * viniera en el cuerpo, cualquiera podría engordarle las visitas a otro o
 * inventarse un usuario que no existe.
 *
 * Contesta que sí aunque la base falle. Un contador no es motivo para que a
 * nadie le salga un aviso rojo mientras trabaja.
 */
export default async function handler(req, res) {
	res.setHeader('Cache-Control', 'no-store');
	if (req.method !== 'POST') return res.status(405).json({ ok: false });

	const secreto = process.env.AUTH_SECRET;
	const sesion = secreto
		? await leerSesion(cookieDePeticion(req.headers.cookie || ''), secreto)
		: null;
	if (!sesion) return res.status(401).json({ ok: false });
	if (!hayAlmacen()) return res.status(200).json({ ok: true, anotado: false });

	try {
		const ahora = Date.now();
		const dia = diaDe(ahora);
		const antes = await leerDiaDeUso(sesion.usuario, dia);
		await guardarDiaDeUso(sesion.usuario, dia, conLatido(antes, ahora));
		return res.status(200).json({ ok: true, anotado: true });
	} catch (e) {
		return res.status(200).json({ ok: true, anotado: false });
	}
}
