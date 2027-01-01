---
'frontend': patch
---

Fix the hosted site loading without its JavaScript

On opndrive.app, and on any host that runs Next.js middleware apart from the
page, the browser blocked every script the framework ships. Pages showed their
server-rendered content but never started, and the drive did not work at all.
The console showed "Executing inline script violates the following Content
Security Policy directive" once for each blocked script.

The security policy now reaches Next.js the way it expects, so every script
carries the page's nonce and runs. The policy itself is unchanged. Self-hosted
deployments started with `pnpm start` were not affected.
