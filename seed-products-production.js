require("dotenv").config();

const mongoose = require("mongoose");
const Product = require("./model/productmodel");

const products = [
  {
    productName: "Wheat Bread",
    category: "Bread",
    subCategory: "",
    description: "Fresh whole wheat bread",
    price: 160,
    stock: 0,
    trackInventory: false,
    soldQuantity: 0,
    rating: 4.9,
    image: "/images/products/wheat-bread.png",
    isActive: true,
  },
  {
    productName: "White Bread",
    category: "Bread",
    subCategory: "",
    description: "Fresh soft white bread",
    price: 110,
    stock: 0,
    trackInventory: false,
    soldQuantity: 0,
    rating: 4.8,
    image: "/images/products/white-bread.png",
    isActive: true,
  },
];

async function seed() {
  try {
    if (!process.env.MONGO_URI) {
      throw new Error("MONGO_URI is missing");
    }

    await mongoose.connect(process.env.MONGO_URI);

    const dbName = mongoose.connection.name;
    console.log("Connected database:", dbName);

    if (dbName !== "mahimy_production") {
      throw new Error("Safety check failed. Only mahimy_production is allowed.");
    }

    const existing = await Product.countDocuments();

    if (existing > 0) {
      throw new Error(
        `Products collection already contains ${existing} records. No changes made.`
      );
    }

    const inserted = await Product.insertMany(products);

    console.log("Production products inserted:");
    inserted.forEach((p) => {
      console.log(`${p.productName}: ?${p.price} | ID: ${p._id}`);
    });
  } catch (error) {
    console.error("Seed failed:", String(error.message).replace(/mongodb(?:\+srv)?:\/\/\S+/gi, "[redacted]"));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}

seed();
