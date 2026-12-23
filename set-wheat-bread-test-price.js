const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const Product = require("./model/productmodel");

dotenv.config({ path: path.resolve(__dirname, ".env") });

const PRODUCT_NAME = "Wheat Bread";
const EXPECTED_CURRENT_PRICE = 160;
const TEST_PRICE = 1;
const EXPECTED_DATABASE_NAME = "mahimy_test";

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown error")
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://[redacted]")
    .slice(0, 500);

const getDatabaseName = (connectionString) => {
  try {
    return decodeURIComponent(new URL(connectionString).pathname.replace(/^\/+/, ""));
  } catch {
    return "";
  }
};

const assertTestDatabase = () => {
  const connectionString = String(process.env.MONGO_URI || "").trim();
  if (!connectionString) throw new Error("MONGO_URI is not configured");

  const databaseName = getDatabaseName(connectionString);
  if (databaseName !== EXPECTED_DATABASE_NAME) {
    throw new Error("Refusing to run: MONGO_URI must explicitly target mahimy_test");
  }

  return databaseName;
};

const run = async () => {
  const databaseName = assertTestDatabase();
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });

  try {
    if (mongoose.connection.name !== EXPECTED_DATABASE_NAME) {
      throw new Error("Refusing to run against a database other than mahimy_test");
    }
    const matches = await Product.find({
      productName: PRODUCT_NAME,
      price: EXPECTED_CURRENT_PRICE,
    }).select({ _id: 1, productName: 1, price: 1 });

    if (matches.length !== 1) {
      throw new Error(`Expected exactly one ${PRODUCT_NAME} document priced at ₹${EXPECTED_CURRENT_PRICE}; found ${matches.length}`);
    }

    const product = matches[0];
    console.log(`Collection: ${Product.collection.name}`);
    console.log(`Database: ${databaseName}`);
    console.log(`Before: ${product.productName} (id ${product._id}) — ₹${product.price}`);

    const result = await Product.updateOne(
      { _id: product._id, productName: PRODUCT_NAME, price: EXPECTED_CURRENT_PRICE },
      { $set: { price: TEST_PRICE } }
    );
    if (result.modifiedCount !== 1) throw new Error("No product was updated");

    const updated = await Product.findById(product._id).select({ _id: 1, productName: 1, price: 1 });
    console.log(`After: ${updated.productName} (id ${updated._id}) — ₹${updated.price}`);
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exitCode = 1;
});
