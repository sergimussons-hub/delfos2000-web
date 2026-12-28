import {
	borrarBroker,
	borrarDatos,
	borrarTablonDe,
	borrarUsuario,
	borrarUso,
	guardarDatos,
	cookieDePeticion,
	guardarUsuario,
	hayAlmacen,
	huella,
	leerSesion,
	leerUsuario,
	listarUsuarios,
	leerDatos,
	leerDiaDeUso,
	guardarDiaDeUso,
	leerUso,
	nuevaSal,
} from '../lib/auth.js';
import { conRastro, diasConRastro, resumir } from '../lib/uso.js';

/*
 * Rellenar el mapa de antes de que esto se contara.
 *
 * El contador nació ayer, pero lo que cada uno tiene guardado lleva fechas
 * dentro, y una fecha ahí significa que ese día estuvo trabajando. Esto saca
 * esas fechas y marca los días; nada más. Visitas, rato dentro y tokens no se
 * pueden reconstruir y se quedan en blanco, que es lo honrado.
 *
 * Del bloque de cada uno solo salen fechas: su cartera y sus análisis no pasan
 * de aquí.
 *
 * Se puede volver a lanzar las veces que haga falta. Un día que ya tiene
 * visitas medidas no se toca.
 */
async function reconstruir(usuario) {
	const datos = await leerDatos(usuario);
	if (!datos) return 0;
	const dias = diasConRastro(datos);
	let puestos = 0;
	for (const dia of dias) {
		const antes = await leerDiaDeUso(usuario, dia);
		if (antes && (antes.v || antes.s || antes.te || antes.ts || antes.r)) continue;
		await guardarDiaDeUso(usuario, dia, conRastro(antes));
		puestos++;
	}
	return puestos;
}

/** Solo el administrador puede tocar esto. */
async function comprobarAdmin(req, res) {
	const secreto = process.env.AUTH_SECRET;
	if (!secreto) {
		res.status(500).json({ ok: false, error: 'Falta configurar AUTH_SECRET.' });
		return false;
	}
	const sesion = await leerSesion(cookieDePeticion(req.headers.cookie || ''), secreto);
	if (!sesion?.esAdmin) {
		res.status(403).json({ ok: false, error: 'Necesitas entrar como administrador.' });
		return false;
	}
	return true;
}

export default async function handler(req, res) {
	if (!(await comprobarAdmin(req, res))) return;

	if (!hayAlmacen()) {
		return res.status(503).json({
			ok: false,
			error: 'No hay base de datos conectada. Créala en Vercel → Storage.',
		});
	}

	try {
		// Listar
		if (req.method === 'GET') {
			const usuarios = await listarUsuarios();
			/*
			 * Y quien administra, que no está en la lista.
			 *
			 * Su cuenta no vive en la base: son dos variables de entorno, así que
			 * `listarUsuarios` no la ve. Daba igual mientras esta pantalla solo
			 * servía para dar de alta —a uno mismo no hay que darse—, pero ahora
			 * enseña quién entra y cuánto gasta, y faltaba justo el que más entra.
			 *
			 * Va sin los botones de vaciar y quitar: lo suyo no se borra desde
			 * aquí, se cambia en Vercel.
			 */
			const admin = (process.env.ADMIN_USER || '').trim().toLowerCase();
			if (admin && !usuarios.some((u) => u.usuario === admin)) {
				usuarios.unshift({ usuario: admin, nota: 'administra', creado: null, esAdmin: true });
			}
			/*
			 * El uso va aquí dentro y no en su propia llamada: la pantalla lo pinta
			 * en la misma fila que el nombre, y pedirlo aparte sería dibujar una
			 * tabla a medias y rellenarla después.
			 *
			 * Una lectura por persona, y si una falla se devuelve esa fila sin uso
			 * en vez de quedarse sin lista.
			 */
			const conUso = await Promise.all(
				usuarios.map(async (u) => {
					try {
						return { ...u, uso: resumir(await leerUso(u.usuario), Date.now()) };
					} catch (e) {
						return { ...u, uso: null };
					}
				}),
			);
			return res.status(200).json({ ok: true, usuarios: conUso });
		}

		const cuerpo = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};

		// Rellenar el mapa con lo que se puede deducir de lo ya guardado.
		if (cuerpo.accion === 'reconstruir') {
			const admin = (process.env.ADMIN_USER || '').trim().toLowerCase();
			const nombres = (await listarUsuarios()).map((u) => u.usuario);
			if (admin && !nombres.includes(admin)) nombres.unshift(admin);
			let total = 0;
			const detalle = [];
			for (const nombre of nombres) {
				try {
					const n = await reconstruir(nombre);
					total += n;
					if (n) detalle.push(nombre + ': ' + n);
				} catch (e) {
					console.error('reconstruir', nombre, e);
				}
			}
			return res.status(200).json({ ok: true, dias: total, detalle: detalle });
		}

		/*
		 * Vaciar lo suyo sin tocarle la cuenta.
		 *
		 * Hasta que la copia del navegador llevó nombre, quien entraba en un
		 * ordenador se traía los datos de quien lo hubiera usado antes y acababan
		 * subiendo a su cuenta. Arreglar el camino no saca de ahí lo que ya
		 * subió.
		 *
		 * Quitar el acceso y volverlo a dar ya borraba los datos, pero obliga a
		 * inventar otra contraseña y a dársela otra vez a alguien que no ha hecho
		 * nada. Esto vacía y deja la cuenta como estaba.
		 */
		if (req.method === 'POST' && cuerpo.accion === 'vaciar') {
			const usuario = String(cuerpo.usuario || '').trim().toLowerCase();
			if (!usuario) return res.status(400).json({ ok: false, error: 'Falta el usuario.' });
			/*
			 * Una marca, no un borrado.
			 *
			 * Borrando el registro, la aplicación de esa persona se encontraría el
			 * servidor vacío y haría lo que hace siempre en ese caso: dar por buena
			 * su copia del navegador y subirla. O sea, devolver justo lo que se
			 * acaba de quitar, y encima pareciendo que se había quitado.
			 *
			 * Con la marca, su aplicación sabe que esto es una orden y tira también
			 * su copia local.
			 */
			await guardarDatos(usuario, { vaciadoEn: new Date().toISOString() });
			return res.status(200).json({ ok: true, vaciado: usuario });
		}

		// Crear o cambiar contraseña
		if (req.method === 'POST') {
			const usuario = String(cuerpo.usuario || '').trim().toLowerCase();
			const clave = String(cuerpo.clave || '');
			const nota = String(cuerpo.nota || '').trim();

			if (!/^[a-z0-9._-]{3,32}$/.test(usuario)) {
				return res.status(400).json({
					ok: false,
					error: 'El usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo.',
				});
			}
			if (clave.length < 8) {
				return res
					.status(400)
					.json({ ok: false, error: 'La contraseña debe tener al menos 8 caracteres.' });
			}
			if (usuario === (process.env.ADMIN_USER || '').trim().toLowerCase()) {
				return res.status(400).json({ ok: false, error: 'Ese nombre está reservado.' });
			}

			const existia = await leerUsuario(usuario);
			const sal = nuevaSal();
			await guardarUsuario(usuario, {
				sal,
				huella: await huella(clave, sal),
				nota,
				creado: existia?.creado || new Date().toISOString(),
			});
			return res.status(200).json({ ok: true, actualizado: Boolean(existia) });
		}

		// Borrar
		if (req.method === 'DELETE') {
			const usuario = String(cuerpo.usuario || '').trim().toLowerCase();
			if (!usuario) return res.status(400).json({ ok: false, error: 'Falta el usuario.' });
			await borrarUsuario(usuario);
			/*
			 * Y lo suyo con ella: datos sin dueño no los vuelve a mirar nadie.
			 *
			 * El testigo de su cuenta de bolsa, el primero. Se quedaba: una
			 * credencial con la que se lee una cartera entera, viva en la base y sin
			 * nadie a quien pertenezca. Lo que publicó en el tablón se queda, que
			 * eso ya lo leyeron los demás.
			 */
			await borrarDatos(usuario).catch(function () {});
			await borrarBroker(usuario).catch(function () {});
			await borrarTablonDe(usuario).catch(function () {});
			// Y su rastro de uso: quitar el acceso y dejar apuntado quién entraba
			// y cuánto gastaba sería guardar de alguien que ya no está.
			await borrarUso(usuario).catch(function () {});
			return res.status(200).json({ ok: true });
		}

		return res.status(405).json({ ok: false, error: 'Método no permitido.' });
	} catch (err) {
		console.error('Usuarios:', err);
		return res.status(500).json({ ok: false, error: 'Error en la base de datos.' });
	}
}
