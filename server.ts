import { createServer as createViteServer } from "vite";
import path from "path";
import express from "express";
import app from "./server-app";

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;

  // VITE OR STATIC MIDDLEWARE (DEV vs PROD)
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Express 5 reports listen failures through the callback instead of throwing.
  app.listen(PORT, "0.0.0.0", (err?: NodeJS.ErrnoException) => {
    if (err) {
      console.error(
        err.code === "EADDRINUSE"
          ? `Port ${PORT} is already in use - is another "npm run dev" still running? Stop it and try again.`
          : `Failed to start server: ${err.message}`,
      );
      process.exit(1);
    }
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
