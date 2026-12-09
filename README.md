# Toxic Legacy — Liga Pokémon UNITE

Sitio de inscripción y seguimiento de torneos para equipos de Pokémon UNITE.

La web pública se publica desde `docs/` mediante GitHub Pages. Su API pública y de administración corre en la Edge Function `supabase/functions/league-api/` y guarda datos en el proyecto ToxicLeague de Supabase.

## Ejecutar

Requiere Node.js 22.13 o posterior. En una terminal de VS Code, dentro de esta carpeta:

```powershell
node server.js
```

Abre <http://localhost:3000>. No requiere instalar paquetes.

La primera vez que inicia, el servidor crea una clave de administración en `data/admin-key.txt` y la muestra en la terminal. Usa esa clave en **Administración**, al pie de la página. Sin configurar Supabase, los datos se guardan en `data/league.sqlite`; conserva esa carpeta para mantener equipos y resultados. Puedes definir `ADMIN_KEY` y `PORT` como variables de entorno si despliegas el servidor.

## Supabase

1. Crea un proyecto de Supabase y ejecuta [supabase/schema.sql](supabase/schema.sql) en su SQL Editor.
2. Copia `.env.example` a `.env` y completa `SUPABASE_URL` y `SUPABASE_SECRET_KEY` con los valores del proyecto.
3. Reinicia `node server.js`. Cuando ambas variables están presentes, el servidor utiliza Supabase en lugar de SQLite. La clave secreta debe permanecer **solo en el servidor**; nunca la pongas en `docs/` ni la subas a GitHub. Los logos se guardan en el bucket público `team-logos`; los números de identificación se guardan con los datos privados del equipo.

El esquema mantiene privados los números de identificación y los Discord de los jugadores. El servidor solo entrega al público los equipos aprobados, los nombres e ID de juego. No hay datos locales que migrar en el estado actual del proyecto: la base SQLite tiene cero equipos y cero partidas.

## Flujo

1. Un capitán registra el equipo y entre 5 y 10 jugadores. Puede subir un logo PNG, JPG o WebP de hasta 5 MB.
2. La organización revisa la solicitud y la aprueba. Solo entonces el equipo aparece públicamente.
3. La organización cierra inscripciones y genera el bracket aleatorio. La generación cierra el registro y publica los cruces.
4. La organización carga marcadores y ganadores; los vencedores avanzan automáticamente.

Cada jugador proporciona su número de identificación (solo dígitos). Este dato y el Discord de cada jugador solo se muestran en el panel de administración.

El fondo de arena fue generado para este proyecto a partir de las referencias visuales compartidas. El logotipo y el póster originales siguen siendo referencias de identidad; el fondo no incluye personajes.
