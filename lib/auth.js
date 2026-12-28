/**
 * Utilidades de acceso: contraseñas, sesiones y almacén de usuarios.
 * Funciona tanto en funciones Node como en el middleware (Edge).
 */

const COOKIE = 'delfos_sesion';
const DIAS_SESION = 30;

// ---------- Contraseñas ----------
// Nunca se guarda la contraseña: solo su huella (PBKDF2 con sal).

function aHex(buf) {
	return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function huella(clave, sal) {
	const material = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(clave),
		'PBKDF2',
		false,
		['deriveBits'],
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', salt: new TextEncoder().encode(sal), iterations: 120000, hash: 'SHA-256' },
		material,
		256,
	);
	return aHex(bits);
}

export function nuevaSal() {
	return aHex(crypto.getRandomValues(new Uint8Array(16)));
}

/** Comparación en tiempo constante, para no filtrar información. */
export function iguales(a = '', b = '') {
	if (a.length !== b.length) return false;
	let dif = 0;
	for (let i = 0; i < a.length; i++) dif |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return dif === 0;
}

// ---------- Sesión (cookie firmada) ----------

async function firmar(texto, secreto) {
	const clave = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secreto),
		{ name: 'HMAC', hash: 'SHA-256' },
		false,
		['sign'],
	);
	return aHex(await crypto.subtle.sign('HMAC', clave, new TextEncoder().encode(texto)));
}

export async function crearSesion(usuario, esAdmin, secreto) {
	const caduca = Date.now() + DIAS_SESION * 24 * 60 * 60 * 1000;
	const cuerpo = `${usuario}|${esAdmin ? 1 : 0}|${caduca}`;
	return `${btoa(encodeURIComponent(cuerpo))}.${await firmar(cuerpo, secreto)}`;
}

export async function leerSesion(valor, secreto) {
	if (!valor || !valor.includes('.')) return null;
	const [datos, firma] = valor.split('.');
	let cuerpo;
	try {
		cuerpo = decodeURIComponent(atob(datos));
	} catch {
		return null;
	}
	if (!iguales(firma, await firmar(cuerpo, secreto))) return null;

	const [usuario, admin, caduca] = cuerpo.split('|');
	if (!usuario || Number(caduca) < Date.now()) return null;
	return { usuario, esAdmin: admin === '1' };
}

export function cabeceraCookie(valor) {
	const base = `${COOKIE}=${valor}; Path=/; HttpOnly; Secure; SameSite=Lax`;
	return valor ? `${base}; Max-Age=${DIAS_SESION * 24 * 60 * 60}` : `${base}; Max-Age=0`;
}

export function cookieDePeticion(cabecera = '') {
	const trozo = cabecera.split(';').find((c) => c.trim().startsWith(`${COOKIE}=`));
	return trozo ? trozo.split('=').slice(1).join('=').trim() : null;
}

export { COOKIE };

// ---------- Almacén de usuarios (Upstash Redis vía REST) ----------

const PREFIJO = 'delfos:usuario:';

const FIN_URL = '_REST_API_URL';
const FIN_TOKEN = '_REST_API_TOKEN';

/*
 * Cualquier pareja de variables que valga, venga con el prefijo que venga.
 *
 * Vercel deja elegir el prefijo al crear la base, y quien lo cambie se
 * encontraba la aplicación sin almacén y sin saber por qué. Los dos han de
 * salir del mismo prefijo: juntar la dirección de una base con la credencial
 * de otra falla más tarde y explica menos que no encontrar nada.
 */
function parejaSuelta() {
	for (const nombre of Object.keys(process.env)) {
		if (!nombre.endsWith(FIN_URL)) continue;
		const prefijo = nombre.slice(0, -FIN_URL.length);
		const url = process.env[nombre];
		const token = process.env[prefijo + FIN_TOKEN];
		if (url && token) return { url, token };
	}
	return null;
}

function conf() {
	const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
	const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
	const par = url && token ? { url, token } : parejaSuelta();
	return par ? { url: par.url.replace(/\/+$/, ''), token: par.token } : null;
}

export function hayAlmacen() {
	return conf() !== null;
}

/*
 * El sitio al que se esta llamando, sin nada que no se pueda ensenar.
 *
 * Solo el protocolo y el nombre de la maquina: una URL de Redis lleva el token
 * dentro (redis://default:TOKEN@host) y eso no puede acabar en un mensaje de
 * error. Con el protocolo basta para ver el fallo mas tipico, que es haber
 * pegado la direccion de Redis donde va la del REST.
 */
function anfitrion(u) {
	try {
		const x = new URL(u);
		return `${x.protocol}//${x.hostname}`;
	} catch {
		return 'la direccion configurada, que no es una URL valida';
	}
}

/*
 * Un mensaje de error listo para ensenar.
 *
 * Esto no es precaucion teorica: probandolo salio que, con una URL de tipo
 * redis://usuario:TOKEN@host, el propio mensaje de Node trae la URL entera
 * dentro —token incluido— y acabaria en la pantalla del navegador. Se quita
 * el token conocido y cualquier credencial incrustada en una direccion.
 */
function sinSecretos(texto, token) {
	let t = String(texto == null ? '' : texto);
	if (token) t = t.split(token).join('···');
	// Y cualquier credencial incrustada en una dirección, que puede ser otra.
	t = t.replace(new RegExp('//[^/ @]*@', 'g'), '//···@');
	return t.slice(0, 160);
}

async function redis(camino, opciones = {}) {
	const c = conf();
	if (!c) throw new Error('No hay base de datos configurada.');
	let res;
	try {
		res = await fetch(`${c.url}/${camino}`, {
			...opciones,
			headers: { Authorization: `Bearer ${c.token}`, ...(opciones.headers || {}) },
		});
	} catch (e) {
		/*
		 * 'fetch failed' a secas no dice nada, y es lo unico que sale cuando la
		 * peticion no llega a ninguna parte. El detalle esta en la causa que
		 * envuelve Node —ENOTFOUND si el nombre ya no existe, ECONNREFUSED,
		 * TLS—, y el anfitrion dice si la direccion es siquiera la del REST.
		 */
		const detalle = sinSecretos((e && e.cause && (e.cause.code || e.cause.message)) || (e && e.message) || 'fallo de red', c.token);
		throw new Error(`No se ha podido conectar con ${anfitrion(c.url)}: ${detalle}`);
	}
	if (!res.ok) {
		/*
		 * El cuerpo dice de cual de los tres se trata: la credencial, la base que
		 * ya no existe, o el tamano. Con solo 'Redis 401' hay que adivinar, y
		 * adivinar es lo que ha costado media tarde.
		 */
		const dice = sinSecretos(await res.text().catch(() => ''), c.token);
		throw new Error(`Redis ${res.status}` + (dice ? `: ${dice}` : ''));
	}
	return (await res.json()).result;
}

export async function leerUsuario(usuario) {
	const bruto = await redis(`get/${encodeURIComponent(PREFIJO + usuario)}`);
	if (!bruto) return null;
	try {
		return typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
	} catch {
		return null;
	}
}

export async function guardarUsuario(usuario, datos) {
	await redis(`set/${encodeURIComponent(PREFIJO + usuario)}`, {
		method: 'POST',
		body: JSON.stringify(datos),
	});
}

export async function borrarUsuario(usuario) {
	await redis(`del/${encodeURIComponent(PREFIJO + usuario)}`, { method: 'POST' });
}

/*
 * Los datos de trabajo de una persona: cartera, seguimiento, análisis.
 *
 * En su propia clave y no dentro de la ficha del usuario. La ficha la lee el
 * panel de administración para listar quién entra, y ahí no pinta nada la
 * cartera de nadie: separadas, listar usuarios no arrastra los datos de todos.
 */
const PREFIJO_DATOS = 'delfos:datos:';

export async function leerDatos(usuario) {
	const bruto = await redis(`get/${encodeURIComponent(PREFIJO_DATOS + usuario)}`);
	if (!bruto) return null;
	try {
		return typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
	} catch {
		return null;
	}
}

export async function guardarDatos(usuario, datos) {
	await redis(`set/${encodeURIComponent(PREFIJO_DATOS + usuario)}`, {
		method: 'POST',
		body: JSON.stringify(datos),
	});
}

export async function borrarDatos(usuario) {
	await redis(`del/${encodeURIComponent(PREFIJO_DATOS + usuario)}`, { method: 'POST' });
}

export async function listarUsuarios() {
	const claves = (await redis(`keys/${encodeURIComponent(PREFIJO)}*`)) || [];
	const lista = await Promise.all(
		claves.map(async (k) => {
			const nombre = k.slice(PREFIJO.length);
			const datos = await leerUsuario(nombre);
			return { usuario: nombre, nota: datos?.nota || '', creado: datos?.creado || null };
		}),
	);
	return lista.sort((a, b) => a.usuario.localeCompare(b.usuario));
}

/*
 * Las credenciales del broker de cada persona.
 *
 * En su propia clave, y no es manía de ordenar. Dentro de la ficha del usuario
 * viajarían al panel de administración cada vez que se lista quién entra;
 * dentro de los datos de trabajo viajarían al navegador en cada lectura y
 * saldrían dentro de la copia de seguridad que cualquiera puede descargarse.
 *
 * Con este testigo se lee la cartera entera de alguien, así que el único sitio
 * donde puede estar es aquí, y de aquí solo sale hacia Interactive Brokers.
 */
const PREFIJO_BROKER = 'delfos:broker:';

/*
 * Lo que no es de nadie en particular: respuestas que valen para todos.
 *
 * Un análisis cualitativo es sobre una empresa cotizada, así que la respuesta
 * sirve igual a quien la pidió y a quien la pida después. Se guarda con la
 * hora dentro y el plazo lo decide quien lee: así se puede cambiar de idea
 * sobre cuánto dura sin tener que vaciar nada.
 *
 * No lleva de quién vino. No hace falta para nada y sería una lista de lo que
 * mira cada cual.
 */
const PREFIJO_COMUN = 'delfos:comun:';

export async function leerComun(clave) {
	const bruto = await redis(`get/${encodeURIComponent(PREFIJO_COMUN + clave)}`);
	if (!bruto) return null;
	try {
		return typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
	} catch {
		return null;
	}
}

export async function guardarComun(clave, datos) {
	await redis(`set/${encodeURIComponent(PREFIJO_COMUN + clave)}`, {
		method: 'POST',
		body: JSON.stringify(datos),
	});
}

export async function leerBroker(usuario) {
	const bruto = await redis(`get/${encodeURIComponent(PREFIJO_BROKER + usuario)}`);
	if (!bruto) return null;
	try {
		return typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
	} catch {
		return null;
	}
}

export async function guardarBroker(usuario, datos) {
	await redis(`set/${encodeURIComponent(PREFIJO_BROKER + usuario)}`, {
		method: 'POST',
		body: JSON.stringify(datos),
	});
}

export async function borrarBroker(usuario) {
	await redis(`del/${encodeURIComponent(PREFIJO_BROKER + usuario)}`, { method: 'POST' });
}

/*
 * El tablón: lo que uno publica y ven todos.
 *
 * Es una lista de Redis y no un paquete que se lee, se cambia y se vuelve a
 * escribir. La diferencia importa aunque sean cuatro personas: dos que
 * publiquen en el mismo segundo con lo segundo se pisan, y lo que se pierde
 * es el mensaje de uno de los dos, en silencio. Con una lista, cada apunte
 * entra por su cuenta y el orden lo pone la base.
 *
 * Se queda con los últimos TOPE y el resto cae. Un tablón no es un archivo
 * histórico: es lo que ha pasado últimamente.
 */
const CLAVE_TABLON = 'delfos:tablon';
const TOPE_TABLON = 300;

export async function publicarEnTablon(apunte) {
	await redis(`lpush/${encodeURIComponent(CLAVE_TABLON)}`, {
		method: 'POST',
		body: JSON.stringify(apunte),
	});
	// Y recortar. Si esto falla, el apunte ya está puesto: la lista crece un poco
	// y nadie se queda sin su mensaje, que es el orden correcto de prioridades.
	try {
		await redis(`ltrim/${encodeURIComponent(CLAVE_TABLON)}/0/${TOPE_TABLON - 1}`, { method: 'POST' });
	} catch (e) {
		console.error('tablón: recortar', e);
	}
}

export async function leerTablon(cuantos = 60) {
	const bruto = await redis(`lrange/${encodeURIComponent(CLAVE_TABLON)}/0/${Math.max(1, cuantos) - 1}`);
	if (!Array.isArray(bruto)) return [];
	return bruto
		.map(function (x) {
			if (x && typeof x === 'object') return x;
			try { return JSON.parse(x); } catch { return null; }
		})
		.filter(Boolean);
}

export async function borrarDelTablon(id) {
	const todos = await leerTablon(TOPE_TABLON);
	const queda = todos.filter(function (x) { return x && x.id !== id; });
	if (queda.length === todos.length) return false;
	/*
	 * Rehacer la lista entera. Es lo único que se puede hacer con LREM cuando
	 * el valor exacto ya no se conoce letra por letra, y borrar es raro: pasa
	 * cuando alguien se arrepiente, no cuarenta veces al día.
	 */
	await redis(`del/${encodeURIComponent(CLAVE_TABLON)}`, { method: 'POST' });
	for (let i = queda.length - 1; i >= 0; i--) {
		await redis(`lpush/${encodeURIComponent(CLAVE_TABLON)}`, {
			method: 'POST',
			body: JSON.stringify(queda[i]),
		});
	}
	return true;
}

/*
 * Lo de cada uno sobre el tablón: qué publica y hasta dónde lo ha leído.
 *
 * Fuera de sus datos de trabajo a propósito. Dentro, cada apunte nuevo haría
 * que su copia y la del servidor dejaran de coincidir, y la que junta las dos
 * tendría que aprender a juntar también esto; y «hasta dónde he leído» es de
 * esta persona y de ningún ordenador suyo en concreto.
 */
const PREFIJO_TABLON_UNO = 'delfos:tablonuno:';

export async function leerTablonDe(usuario) {
	const bruto = await redis(`get/${encodeURIComponent(PREFIJO_TABLON_UNO + usuario)}`);
	if (!bruto) return null;
	try {
		return typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
	} catch {
		return null;
	}
}

export async function guardarTablonDe(usuario, datos) {
	await redis(`set/${encodeURIComponent(PREFIJO_TABLON_UNO + usuario)}`, {
		method: 'POST',
		body: JSON.stringify(datos),
	});
}

export async function borrarTablonDe(usuario) {
	await redis(`del/${encodeURIComponent(PREFIJO_TABLON_UNO + usuario)}`, { method: 'POST' });
}

/*
 * El uso de cada persona: un hash por usuario, un campo por día.
 *
 * Aquí viven las llamadas a Redis; las cuentas están en lib/uso.js, que no
 * sabe de bases de datos y por eso se puede probar sola.
 */
const PREFIJO_USO = 'delfos:uso:';

export async function leerUso(usuario) {
	const bruto = await redis(`hgetall/${encodeURIComponent(PREFIJO_USO + usuario)}`);
	const out = {};
	if (!bruto) return out;
	// Upstash devuelve la lista plana campo, valor, campo, valor…
	if (Array.isArray(bruto)) {
		for (let i = 0; i + 1 < bruto.length; i += 2) {
			try {
				out[bruto[i]] = JSON.parse(bruto[i + 1]);
			} catch {
				/* un día ilegible no se lleva por delante el resto */
			}
		}
		return out;
	}
	if (typeof bruto === 'object') {
		Object.keys(bruto).forEach((k) => {
			try {
				out[k] = typeof bruto[k] === 'string' ? JSON.parse(bruto[k]) : bruto[k];
			} catch {
				/* igual */
			}
		});
	}
	return out;
}

export async function leerDiaDeUso(usuario, dia) {
	const bruto = await redis(
		`hget/${encodeURIComponent(PREFIJO_USO + usuario)}/${encodeURIComponent(dia)}`,
	);
	if (!bruto) return null;
	try {
		return typeof bruto === 'string' ? JSON.parse(bruto) : bruto;
	} catch {
		return null;
	}
}

export async function guardarDiaDeUso(usuario, dia, datos) {
	await redis(
		`hset/${encodeURIComponent(PREFIJO_USO + usuario)}/${encodeURIComponent(dia)}`,
		{ method: 'POST', body: JSON.stringify(datos) },
	);
}

export async function borrarUso(usuario) {
	await redis(`del/${encodeURIComponent(PREFIJO_USO + usuario)}`, { method: 'POST' });
}
