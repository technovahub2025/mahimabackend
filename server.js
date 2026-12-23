const express = require("express");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const cors = require("cors");
const {
  getAllowedOrigins,
  getProductionConfigurationErrors,
} = require("./config/runtime");

dotenv.config();

const app = express();

app.use(
  "/api/payments/webhook",
  express.raw({ type: "application/json", limit: "1mb" })
);
app.use(express.json({ limit: "1mb" }));

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || getAllowedOrigins().includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("CORS origin is not allowed"));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Cart-Token"],
    optionsSuccessStatus: 204,
  })
);

app.get("/", (req, res) => {
  res.status(200).json({ message: "Mahima backend is running" });
});

app.use("/api", require("./route/route"));

app.get("/api/health", (req, res) => {
  res.status(200).json({ status: "OK" });
});

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  try {
    const configurationErrors = getProductionConfigurationErrors();
    if (configurationErrors.length > 0) {
      throw new Error(`Production configuration is invalid: ${configurationErrors.join("; ")}`);
    }

    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI environment variable is missing");
    }

    await mongoose.connect(process.env.MONGO_URI);

    console.log("MongoDB Connected");

    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (error) {
    const message = String(error?.message || "");
    const safeMessage = message.startsWith("Production configuration is invalid:")
      ? message
      : "Unable to initialize backend services";
    console.error("Server startup failed:", safeMessage);
    process.exit(1);
  }
};

startServer();
