import express from "express";
import cookieParser from "cookie-parser";
import { ApiError } from "./http.js";
import { originCheck } from "./middleware/originCheck.js";
import authRoutes from "./routes/auth.js";
import referenceRoutes from "./routes/reference.js";
import trendsRoutes from "./routes/trends.js";
import videosRoutes from "./routes/videos.js";
import insightsRoutes from "./routes/insights.js";
import adminRoutes from "./routes/admin.js";

export const createApp = ({ sessionSecret }) => {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));

  app.use(cookieParser(sessionSecret));

  app.use("/api", originCheck);

  app.get("/api/health", (_req, res) =>
    res.json({ ok: true, uptimeSeconds: Math.round(process.uptime()) }),
  );

  app.use("/api/auth", authRoutes);
  app.use("/api", referenceRoutes);
  app.use("/api/trends", trendsRoutes);
  app.use("/api", insightsRoutes);
  app.use("/api/videos", videosRoutes);
  app.use("/api/admin", adminRoutes);

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Not found." });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof ApiError) {
      return res
        .status(err.status)
        .json({
          error: err.message,
          ...(err.details ? { details: err.details } : {}),
        });
    }
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Invalid JSON body." });
    }
    console.error(err);
    res.status(500).json({ error: "Internal server error." });
  });

  return app;
};
