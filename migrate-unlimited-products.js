const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const Product = require("./model/productmodel");

dotenv.config({ path: path.resolve(__dirname, ".env") });

const EXPECTED_DATABASE_NAME = "mahimy_production";
const PRODUCT_NAMES = ["Wheat Bread", "White Bread"];

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown migration error")
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://[redacted]")
    .slice(0, 500);

const getDatabaseName = (connectionString) => {
  try {
    const parsed = new URL(connectionString);
    return decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
  } catch {
    return "";
  }
};

const assertProductionDatabase = () => {
  const connectionString = String(process.env.MONGO_URI || "").trim();
  if (!connectionString) throw new Error("MONGO_URI is not configured");

  if (getDatabaseName(connectionString) !== EXPECTED_DATABASE_NAME) {
    throw new Error("Refusing to run: MONGO_URI must explicitly target mahimy_production");
  }
};

const run = async () => {
  assertProductionDatabase();
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });

  try {
    if (mongoose.connection.name !== EXPECTED_DATABASE_NAME) {
      throw new Error("Refusing to run against a database other than mahimy_production");
    }

    const products = await Product.find({ productName: { $in: PRODUCT_NAMES } })
      .select({ _id: 1, productName: 1, trackInventory: 1 });
    const names = new Set(products.map((product) => product.productName));

    if (products.length !== PRODUCT_NAMES.length || names.size !== PRODUCT_NAMES.length) {
      throw new Error("Expected exactly one Wheat Bread and one White Bread product");
    }

    console.log("Products to update:", products.map((product) => ({
      id: String(product._id),
      name: product.productName,
      trackInventory: product.trackInventory,
    })));

    const result = await Product.updateMany(
      { _id: { $in: products.map((product) => product._id) } },
      { $set: { trackInventory: false } },
      { timestamps: false }
    );

    console.log("Unlimited inventory migration complete:", {
      matched: result.matchedCount ?? result.n,
      modified: result.modifiedCount ?? result.nModified,
    });
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exitCode = 1;
});
