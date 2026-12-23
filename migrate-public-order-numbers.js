const path = require("path");
const mongoose = require("mongoose");
const dotenv = require("dotenv");
const Order = require("./model/ordermodel");
const OrderCounter = require("./model/ordercountermodel");
const { formatDateKey, generatePublicOrderNumber } = require("./services/publicOrderNumberService");

dotenv.config({ path: path.resolve(__dirname, ".env"), quiet: true });

const EXPECTED_DATABASE_NAME = "mahimy_production";
const dryRun = process.argv.includes("--dry-run");

const getDatabaseName = (connectionString) => {
  try {
    return decodeURIComponent(new URL(connectionString).pathname.replace(/^\/+/, ""));
  } catch {
    return "";
  }
};

const safeErrorMessage = (error) =>
  String(error?.message || error || "Unknown migration error")
    .replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "mongodb://[redacted]")
    .slice(0, 500);

const assertProductionDatabase = () => {
  const connectionString = String(process.env.MONGO_URI || "").trim();
  if (!connectionString || getDatabaseName(connectionString) !== EXPECTED_DATABASE_NAME) {
    throw new Error("Refusing to run: MONGO_URI must explicitly target mahimy_production");
  }
};

const orderNumberFor = (dateKey, sequence) =>
  `MF-${dateKey}-${String(sequence).padStart(4, "0")}`;

const preflight = async (orders) => {
  const existing = await Order.find({
    publicOrderNumber: { $exists: true, $nin: ["", null] },
  }).select({ _id: 1, publicOrderNumber: 1 });
  const existingNumbers = new Map();
  const duplicateNumbers = [];
  for (const order of existing) {
    const number = String(order.publicOrderNumber);
    if (existingNumbers.has(number)) duplicateNumbers.push(number);
    existingNumbers.set(number, order._id);
  }
  if (duplicateNumbers.length > 0) {
    throw new Error(`Preflight failed: duplicate public order numbers exist (${[...new Set(duplicateNumbers)].join(", ")})`);
  }

  // The production generator allocates numbers using the current UTC date, so
  // preflight the exact sequence range that the migration will consume.
  const dateKey = formatDateKey(new Date());
  const dateKeys = [dateKey];
  const counters = await OrderCounter.find({ _id: { $in: dateKeys.map((key) => `order:${key}`) } })
    .select({ _id: 1, sequence: 1 });
  const sequences = new Map(counters.map((counter) => [counter._id, Number(counter.sequence) || 0]));
  const projected = new Set();
  const assignments = orders.map((order) => {
    const counterId = `order:${dateKey}`;
    const sequence = (sequences.get(counterId) || 0) + 1;
    sequences.set(counterId, sequence);
    const publicOrderNumber = orderNumberFor(dateKey, sequence);
    if (existingNumbers.has(publicOrderNumber) || projected.has(publicOrderNumber)) {
      throw new Error(`Preflight failed: generated public order number collision (${publicOrderNumber})`);
    }
    projected.add(publicOrderNumber);
    return { order, publicOrderNumber };
  });
  return assignments;
};

const run = async () => {
  assertProductionDatabase();
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });

  try {
    if (mongoose.connection.name !== EXPECTED_DATABASE_NAME) {
      throw new Error("Refusing to run against a database other than mahimy_production");
    }

    const orders = await Order.find({
      $or: [{ publicOrderNumber: { $exists: false } }, { publicOrderNumber: "" }],
    })
      .sort({ createdAt: 1, _id: 1 })
      .select({ _id: 1, createdAt: 1 });

    const assignments = await preflight(orders);
    if (dryRun) {
      console.log("Public order number migration dry run:", {
        matched: assignments.length,
        modified: 0,
        skipped: 0,
        dryRun: true,
      });
      return;
    }

    let modified = 0;
    let skipped = 0;
    for (const { order } of assignments) {
      const publicOrderNumber = await generatePublicOrderNumber();
      try {
        const result = await Order.updateOne(
          {
            _id: order._id,
            $or: [{ publicOrderNumber: { $exists: false } }, { publicOrderNumber: "" }],
          },
          { $set: { publicOrderNumber } },
          { timestamps: false }
        );
        if ((result.modifiedCount ?? result.nModified ?? 0) === 1) modified += 1;
        else skipped += 1;
      } catch (error) {
        throw new Error(`Migration stopped after ${modified} modifications; order ${order._id}: ${safeErrorMessage(error)}`);
      }
    }

    console.log("Public order number migration complete:", {
      matched: assignments.length,
      modified,
      skipped,
      dryRun: false,
    });
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((error) => {
  console.error(safeErrorMessage(error));
  process.exitCode = 1;
});
