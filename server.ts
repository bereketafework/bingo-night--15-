import http from "http";
import path from "path";
import express from "express";
import { ExpressPeerServer } from "peer";
import { WebSocketServer } from "ws";
import app, { ensureDbReady } from "./server-app";
import { getAppConfig, parseVersionArg, setCliVersion, setRealtimeAvailable } from "./server/appVersion";
import { isDbConfigured } from "./server/db";
import { createRealtime, V2_WS_PATH } from "./server/v2/realtime";
import { initV2 } from "./server/v2/routes";
import { stopEngine } from "./server/v2/engine";
import { stopDama } from "./server/v2/dama";
import { stopKarta } from "./server/v2/karta";
import { reportEmailStatus } from "./server/v2/mailer";

/** Where the self-hosted PeerJS signalling server lives (the client probes it). */
const PEER_PATH = "/peerjs";

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const server = http.createServer(app);

  // `npm run dev:v2` / `--app-version=v2` starts in that version (see server/appVersion.ts).
  const cliVersion = parseVersionArg(process.argv.slice(2));
  if (cliVersion) setCliVersion(cliVersion);

  // Self-hosted PeerJS signalling (v1): players connect through this server instead of
  // the public PeerJS cloud, so games also work on a LAN without internet.
  // Its WebSocket server runs without its own upgrade listener (a second listener
  // would reject every other WebSocket path), and the router below hands it its path.
  let peerSockets: WebSocketServer | null = null;
  app.use(
    PEER_PATH,
    ExpressPeerServer(server, {
      path: "/",
      allow_discovery: false,
      createWebSocketServer: (options) => (peerSockets = new WebSocketServer({ noServer: true, path: options.path })),
    }) as any,
  );

  // Version 2 realtime channel (game hubs, presence, wallet updates).
  const realtime = createRealtime();
  setRealtimeAvailable(true);

  const isDev = process.env.NODE_ENV !== "production";
  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === V2_WS_PATH) {
      realtime.handleUpgrade(req, socket, head);
    } else if (peerSockets?.shouldHandle(req)) {
      const wss = peerSockets;
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    } else if (isDev && ["vite-hmr", "vite-ping"].includes(String(req.headers["sec-websocket-protocol"]))) {
      // Vite's hot reload: its own upgrade listener (registered below) answers it.
    } else {
      socket.destroy();
    }
  });

  // VITE OR STATIC MIDDLEWARE (DEV vs PROD)
  if (isDev) {
    // Loaded lazily: vite is a dev dependency, so production installs
    // (e.g. the Docker image) don't have it.
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      // Hot reload shares this server's port instead of opening its own (24678),
      // so a second dev server or another project can't block it.
      server: { middlewareMode: true, hmr: { server } },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    // Express 5 needs a named wildcard; a bare "*" throws at startup.
    app.get("/{*path}", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  server.on("error", (err: NodeJS.ErrnoException) => {
    console.error(
      err.code === "EADDRINUSE"
        ? `Port ${PORT} is already in use - is another "npm run dev" still running? Stop it and try again.`
        : `Failed to start server: ${err.message}`,
    );
    process.exit(1);
  });
  server.listen(PORT, "0.0.0.0", async () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    // Prepare the database and resume running v2 games. The server keeps running
    // if the database is down; requests retry the setup later.
    if (isDbConfigured()) {
      await ensureDbReady();
      await initV2().catch((err) => console.error(`[v2] Setup failed (will retry on the next request): ${err.message}`));
    }
    const config = await getAppConfig();
    const sourceText = { cli: "command line", saved: "saved by a Super Admin", env: "APP_VERSION", fallback: "default" }[config.source];
    console.log(`App version: ${config.version} (${sourceText})${config.version !== "v2" && !config.v2Supported ? " - v2 needs DATABASE_URL" : ""}`);
    await reportEmailStatus();
  });

  // Graceful shutdown: stop calling numbers (running games resume on the next start).
  let shuttingDown = false;
  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopEngine();
    stopDama();
    stopKarta();
    realtime.close();
    server.close(() => process.exit(exitCode));
    setTimeout(() => process.exit(exitCode), 5000).unref();
  };
  process.once("SIGTERM", () => shutdown());
  process.once("SIGINT", () => shutdown());

  // A promise that failed with nobody waiting for it (a background task) is logged,
  // not fatal: one failed task must not end every game in progress.
  process.on("unhandledRejection", (reason) => {
    console.error("[server] Unhandled promise rejection (the server keeps running):", reason);
  });
  // A thrown error nothing caught leaves the process in an unknown state: stop cleanly
  // and exit with an error so Docker (restart: unless-stopped) or the process manager
  // starts it again. Running games resume on the next start; clients reconnect.
  process.on("uncaughtException", (err) => {
    console.error("[server] Uncaught exception, restarting:", err);
    shutdown(1);
  });
}

startServer();
