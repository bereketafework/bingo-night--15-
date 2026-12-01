import http from "http";
import path from "path";
import express from "express";
import { ExpressPeerServer } from "peer";
import app from "./server-app";

/** Where the self-hosted PeerJS signalling server lives (the client probes it). */
const PEER_PATH = "/peerjs";

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;
  const server = http.createServer(app);

  // Self-hosted PeerJS signalling: players connect through this server instead of
  // the public PeerJS cloud, so games also work on a LAN without internet.
  app.use(PEER_PATH, ExpressPeerServer(server, { path: "/", allow_discovery: false }) as any);

  // VITE OR STATIC MIDDLEWARE (DEV vs PROD)
  if (process.env.NODE_ENV !== "production") {
    // Loaded lazily: vite is a dev dependency, so production installs
    // (e.g. the Docker image) don't have it.
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
