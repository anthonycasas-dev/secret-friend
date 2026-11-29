# 🎄 Amigo Secreto

Sitio estático para ver la lista de deseos de tu amigo secreto. Pensado para que lo usen personas mayores.

- Cada persona entra con la **clave del grupo**, toca **su nombre** y escribe **su PIN**.
- Elige a quién le tocó y ve su lista. Si no pidió nada, aparece una arañita 🕷️.
- Cada uno **agrega o cambia sus deseos con un Google Form**. Las respuestas van a un Google Sheet y la página las lee.

La página es de **solo lectura**: no tiene servidor ni base de datos, así que nadie puede subir nada desde ella.

## 1. Crear el Google Form

1. En Google Forms crea un formulario con **2 preguntas**:
   - **Nombre**: tipo *Desplegable*, con los nombres **escritos igual** que en `wishlists.json`.
   - **¿Qué te gustaría recibir? (uno por línea)**: tipo *Párrafo*. Se puede pegar un enlace en la línea.
2. En *Respuestas* toca **Vincular con Hojas de cálculo** para crear el Sheet.
3. En el Sheet abre **Archivo → Compartir → Publicar en la web**, elige la hoja de respuestas, formato **CSV** y toca *Publicar*.
   Copia el enlace (termina en `output=csv`).
4. En la configuración del Form, **no** actives "Recopilar correos" ni "Limitar a 1 respuesta".
   La página envía las respuestas directamente al Form.

**Cómo se actualiza una lista:** en "Ver lo que yo pedí" → **"Agregar o cambiar mis deseos"**, la persona edita
un cuadro de texto (ya trae sus deseos actuales) y toca *Guardar*. Se envía al Form sin salir de la página.
La **última respuesta** de cada persona reemplaza a las anteriores. Quien guarda ve el cambio al instante;
los demás lo ven cuando Google actualiza el Sheet publicado (unos **5 minutos**).

Si alguien manda algo raro, borra esa fila en el Sheet. El Sheet guarda historial de versiones.

## 2. Datos privados (`wishlists.json`)

Copia `wishlists.example.json` a `wishlists.json`. Está en `.gitignore`, así que **no se sube**.

```json
{
  "sheetCsv": "https://docs.google.com/spreadsheets/d/e/.../pub?output=csv",
  "form": { "id": "1FAIpQL...", "nameEntry": "988582354", "wishesEntry": "784726764" },
  "participants": [
    { "name": "Ana", "pin": "4821" },
    { "name": "Luis", "pin": "7302", "wishes": ["Deseo de respaldo si no llena el Form"] }
  ]
}
```

Cífralo con la clave del grupo (usa **siempre la misma** clave):
```bash
node scripts/encrypt.mjs "pino-rojo-2026"
```
`form.id` es el código que va después de `/forms/d/e/` en el enlace del Form.
`nameEntry` y `wishesEntry` son los números internos de cada pregunta: aparecen como `entry.NUMERO`
en el enlace de **⋮ → Obtener enlace rellenado previamente**.

Esto genera `data/wishlists.enc.json`, que es lo único que se publica.
Los enlaces del Sheet y del Form van dentro del archivo cifrado, así que sin la clave no se ven.
Los PIN se guardan como hash. Solo hace falta volver a cifrar si cambian personas o PIN.
Los deseos se actualizan solos desde el Form.

> El ejemplo incluido usa la clave `navidad2026` (Ana 1111, Luis 2222, María José 3333, Carlos 4444) y no tiene Form.

## 3. Publicar en GitHub Pages

1. Crea un repositorio en GitHub (puede ser público: los datos van cifrados) y sube esta carpeta:
   ```bash
   git init && git add . && git commit -m "Amigo secreto"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/amigo-secreto.git
   git push -u origin main
   ```
2. En GitHub abre **Settings → Pages → Deploy from a branch → `main` / `(root)` → Save**.
3. En 1 o 2 minutos queda en `https://TU_USUARIO.github.io/amigo-secreto/`.

También funciona en Vercel (`vercel --prod`).

## 4. Mandarlo por WhatsApp

Para que no tengan que escribir la clave, manda el enlace con la clave incluida:
```
https://TU_USUARIO.github.io/amigo-secreto/#clave=pino-rojo-2026
```
Lo que va después de `#` no llega al servidor, y la página lo borra de la barra al abrir.
Quien tenga ese enlace tiene la clave, pero el PIN sigue protegiendo a cada persona.

## Probar en tu computadora

```bash
npx serve .
```
Abre `http://localhost:3000/#clave=navidad2026`. Si abres `index.html` con doble clic no funciona.
