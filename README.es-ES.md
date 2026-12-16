<h1 align="center"><picture><source media="(max-width: 600px)" srcset="docs/assets/logo.svg" width="72" height="72"><img src="docs/assets/logo.svg" width="96" height="96" alt=""></picture><br>Baton</h1>
<p align="center"><a href="README.md">English</a> · <a href="README.zh-CN.md">中文</a> · <b>Español</b></p>
<p align="center">Continúa en tu teléfono las tareas de tus agentes de programación justo donde las dejaste en tu ordenador.</p>

https://github.com/user-attachments/assets/50b82f39-cb9b-46d1-8744-2f7634f6034a

Baton transmite y muestra en tiempo real, sin interferir en tu forma de trabajar, las Sessions de tus agentes de programación en todos tus dispositivos. Todo va cifrado de extremo a extremo y tus conversaciones permanecen en tu propio ordenador.

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/agents/works-with-mobile.svg" width="460"><img src="docs/assets/agents/works-with.svg" width="100%" alt="Works with Claude Code, Codex, DeepSeek Harness, Kiro, Antigravity, Pi, OpenCode, Hermes and Grok Build"></picture>
</p>


## Inicio rápido

### Opción A: Relay alojado por Baton

#### 1. Instala el Bridge en tu ordenador

```bash
curl -fsSL https://agentbaton.app/install | bash
```

<details>
<summary>Windows</summary>

En PowerShell, con la opción **Ejecutar como administrador**:

```powershell
irm https://agentbaton.app/install.ps1 | iex
```

</details>

#### 2. Descarga la App y conéctate

<!-- One line, no spaces: cards and gap images add up to the full width (first card at the left edge, last at the right). -->
<p align="center"><a href="https://apps.apple.com/app/id6801868004"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/ios.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/ios.svg?v=a2e0562c" width="15%" alt="iOS: App Store"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.apk"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/android.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/android.svg?v=a2e0562c" width="15%" alt="Android: Baton.apk"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="harmony/README.md"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/harmonyos-es.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/harmonyos-es.svg?v=a2e0562c" width="15%" alt="HarmonyOS: instalación"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="0%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.dmg"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/macos.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/macos.svg?v=a2e0562c" width="15%" alt="macOS: Baton.dmg"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.exe"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/windows.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/windows.svg?v=a2e0562c" width="15%" alt="Windows: Baton.exe"></picture></a><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/gap.svg" width="3.45%"><img src="docs/assets/downloads/gap.svg" width="1.98%" alt=""></picture><a href="https://dl.agentbaton.app/Baton.deb"><picture><source media="(max-width: 600px)" srcset="docs/assets/downloads/linux.svg?v=a2e0562c" width="31%"><img src="docs/assets/downloads/linux.svg?v=a2e0562c" width="15%" alt="Linux: Baton.deb"></picture></a></p>

Escanea el código QR que muestra el Bridge o pega su **Start URL**.

### Opción B: Relay alojado en tu cuenta de AWS

<details>
<summary>Pasos de despliegue</summary>

**1. Desplegar el servidor**

Requiere [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html) con permisos para crear pilas de CloudFormation, además de `git`, `zip` y `openssl`.

```bash
curl -fsSL https://raw.githubusercontent.com/agentbaton/baton/main/server/install.sh | bash
```

Tarda unos 6–8 minutos. Al finalizar, muestra una **Start URL** (y un código QR si Node.js está instalado). Admite las opciones `--region`, `--stack` y `--profile` (añádelas después de `bash -s --`).

**2. Instalar el Bridge**

1. Abre la **Start URL** en tu navegador (también sirve como visor web).
2. Copia el comando de una línea **Install bridge** de la página Setup.
3. Ejecuta el comando en el ordenador donde usas tu agente de programación.

En Windows, ejecuta el comando de instalación en PowerShell con la opción **Ejecutar como administrador**.

Después, descarga la App indicada arriba y escanea el código QR o introduce la Start URL.

</details>

---

## Comparativa con herramientas similares

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/compare/compare-es-mobile.svg" width="460"><img src="docs/assets/compare/compare-es.svg" width="100%" alt="Baton frente a Orca, t3code, Herdr, Paseo y Happy: Baton admite Sessions en directo, detección de todas las Sessions, relevo móvil ⇄ ordenador, aprobaciones en el móvil, notificaciones push, vista previa de archivos y de localhost, cifrado de extremo a extremo y uso sin registro; instalador de macOS de 5,7 MB para Baton y de 26,4 a 266 MB para los demás"></picture>
</p>

Comparativa completa y la justificación de cada casilla en [agentbaton.app](https://agentbaton.app/#compare) (revisada en 2026-12).

---

## Funcionalidades

### Funciones principales

- **Agentes populares** — Claude Code, Codex, DeepSeek Harness, Antigravity, OpenCode, Hermes, Kiro, Pi y Grok Build, en una sola lista.
- **Relevo en ambos sentidos** — las Sessions de tu ordenador llegan en directo al móvil y ves de un vistazo cuáles están en curso, cuáles te necesitan y cuáles han terminado; las Sessions que abres en el móvil continúan en el ordenador.
- **Aprobaciones desde el móvil** — aprueba o rechaza lo que quiere hacer un agente, responde a sus preguntas y confirma sus planes sin volver al ordenador.
- **Avisos al terminar** — recibe una notificación cuando una tarea termina o te necesita; tócala para abrir esa Session.
- **Agentes que delegan en agentes** — un agente puede pasar una tarea a otro, por ejemplo Claude Code escribe el código y Codex lo revisa, y el resultado vuelve solo.
- **La seguridad, primero** — cifrado de extremo a extremo; tus conversaciones se quedan en tu ordenador y el relay solo las reenvía, sin guardarlas ni ver su contenido.

### Herramientas de desarrollo

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/project-files.avif" width="48%"><img src="docs/assets/showcase/project-files.avif" alt="Archivos del proyecto" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/git.avif" width="48%"><img src="docs/assets/showcase/git.avif" alt="Cambios de Git" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/tools-mobile.svg" width="100%"><img src="docs/assets/showcase/empty.svg" alt="" width="1%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/terminal.avif" width="48%"><img src="docs/assets/showcase/terminal.avif" alt="Terminal móvil" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/remote-preview.avif" width="48%"><img src="docs/assets/showcase/remote-preview.avif" alt="Vista previa remota" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/tools-mobile-second.svg"><img src="docs/assets/showcase/tools-desktop.svg" alt="" width="100%"></picture>
</p>

- **Archivos del proyecto** — explora el código desde el móvil, descarga o comparte archivos y envía archivos a tu ordenador.
- **Git** — mira qué ha cambiado, prepara cambios, crea commits, envíalos y explora el historial de ramas.
- **Terminales** — ejecuta comandos desde el móvil. Hasta cinco por proyecto, el mismo terminal en el móvil y en el ordenador, con barra de teclas móvil.
- **Vista previa de localhost** — abre en el móvil páginas que se ejecutan en tu ordenador, como `localhost:3000`, sin SSH, reenvío de puertos ni exposición pública.

### Visualización de contenido

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/permissions.avif" width="48%"><img src="docs/assets/showcase/permissions.avif" alt="Aprobación de permisos" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/mermaid.avif" width="48%"><img src="docs/assets/showcase/mermaid.avif" alt="Diagramas Mermaid" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/rendering-mobile.svg" width="100%"><img src="docs/assets/showcase/empty.svg" alt="" width="1%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/inline-html.avif" width="48%"><img src="docs/assets/showcase/inline-html.avif" alt="Vista previa de HTML integrado" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/empty.svg" width="2%" height="0"><img src="docs/assets/showcase/empty.svg" alt="" width="1%" height="0"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/file-preview.avif" width="48%"><img src="docs/assets/showcase/file-preview.avif" alt="Vista previa de archivos" width="24%"></picture><picture><source media="(max-width: 600px)" srcset="docs/assets/showcase/rendering-mobile-second.svg"><img src="docs/assets/showcase/rendering-desktop.svg" alt="" width="100%"></picture>
</p>

- **Cada paso a la vista** — qué herramientas ha usado el agente y qué ha obtenido; la salida larga se abre al tocarla.
- **Diferencias, diagramas y fórmulas** — las diferencias de código, los diagramas Mermaid y las fórmulas LaTeX se muestran mientras se generan; cópialos o guárdalos como imagen.
- **Páginas web que funcionan en el chat** — el HTML que escribe el agente es interactivo dentro de la conversación y se abre a pantalla completa.
- **Vista previa de archivos** — Markdown, HTML, PDF, Office, imágenes y vídeos se abren directamente en el móvil.

### Rápido, estable y ligero

- **Se abre al instante** — las listas y el historial aparecen enseguida; las respuestas y el razonamiento se muestran a medida que se generan.
- **Sin perder mensajes con mala conexión** — con cobertura intermitente en el metro, o al volver de segundo plano, los mensajes llegan completos y los pendientes se envían solos.
- **Apps ligeras** — el instalador de macOS ocupa unos 6 MB; Apps para móvil, ordenador y HarmonyOS.
- **Instalar y olvidarse** — el Bridge se inicia con macOS, Linux y Windows, se actualiza solo y conecta varios ordenadores a una misma cuenta.
- **Pantallas grandes y multitarea** — en ordenadores, iPad y plegables, el terminal, los archivos y Git se colocan junto al chat; pestañas en macOS; temas claro y oscuro y tamaño de letra ajustable.

### Más funciones

- **Comandos con barra y Skills** — escribe `/` para completar los comandos, Skills y prompts guardados de cada agente.
- **Subagentes y agentes en segundo plano** — los subagentes se agrupan bajo su Session principal con su progreso en directo; inicia y sigue los agentes en segundo plano de Claude desde el móvil.
- **Archivos, imágenes y voz** — adjunta archivos e imágenes y dicta en iOS; los mensajes y adjuntos sin enviar se guardan como borrador. Si el Bridge está conectado, guarda las imágenes que adjuntes para que puedas enviarlas más tarde.
- **Uso de Claude** — límites de uso, consumo de tokens y uso por modelo.
- **Nueve idiomas** — English, 简体中文, 繁體中文, 日本語, 한국어, Español, Português (Brasil), Deutsch y Français; sigue el idioma del sistema o elige uno en Ajustes.

---

## Arquitectura

<p align="center">
  <picture><source media="(max-width: 600px)" srcset="docs/assets/architecture-mobile.svg" width="460"><img src="docs/assets/architecture.svg" width="100%" alt="Bridge (local hosts) ⇄ WS ⇄ Relay (API Gateway + Lambda) ⇄ WS ⇄ App/Web (phone/desktop)"></picture>
</p>

- El **Bridge** se ejecuta en tu ordenador: lee las Sessions de cada agente y se encarga por ti de los mensajes, las aprobaciones, los archivos, Git y los terminales.
- El **Relay** solo reenvía mensajes cifrados entre tus dispositivos; aparte de los registros de cuentas y dispositivos no guarda nada, y los archivos solo pasan por él.
- La **App/Web** muestra tus Sessions, envía tus acciones y guarda una caché local para abrirse más rápido la próxima vez.

---

## ¿Por qué Baton?

Baton alude tanto al testigo de una carrera de relevos como a la batuta de un director de orquesta: te permite retomar el trabajo en otro dispositivo y dirigir a tus agentes a distancia.

---

## Desinstalación

### Relay alojado

- **Mover un ordenador a otra cuenta**: ejecuta `baton leave` en él (o `~/.baton-bridge/baton leave`).
- **Quitar un ordenador**: mantenlo pulsado en la pantalla de inicio de la App y elige **Remove**; su Bridge se detiene y desactiva el inicio automático.
- **Eliminar la cuenta**: **Settings** → **Delete account**.

### Relay propio

Quita todos los ordenadores y después elimina la pila de CloudFormation.

Para borrar también los archivos del Bridge, consulta la [guía de desinstalación](scripts/uninstall/README.md).

---

## Licencia

MIT
