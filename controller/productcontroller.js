const Product = require("../model/productmodel");

const isFiniteNumber = (value) => Number.isFinite(Number(value));

const createProduct = async (req, res) => {
  try {
    const {
      productName,
      category,
      subCategory = "",
      description,
      price,
      stock,
      rating = 0,
      isActive = true,
      trackInventory = true,
    } = req.body;

    if (!productName || !category || !description || price === undefined) {
      return res.status(400).json({
        success: false,
        message: "productName, category, description, and price are required",
      });
    }

    if (!isFiniteNumber(price) || Number(price) < 0) {
      return res.status(400).json({ success: false, message: "Product price is invalid" });
    }
    if (stock !== undefined && (!Number.isInteger(Number(stock)) || Number(stock) < 0)) {
      return res.status(400).json({ success: false, message: "Product stock is invalid" });
    }
    if (!isFiniteNumber(rating) || Number(rating) < 0 || Number(rating) > 5) {
      return res.status(400).json({ success: false, message: "Product rating is invalid" });
    }

    const image = req.file
      ? `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`
      : "";

    const product = await Product.create({
      productName: String(productName).trim(),
      category: String(category).trim(),
      subCategory,
      description: String(description).trim(),
      price: Number(price),
      stock: stock === undefined ? 0 : Number(stock),
      rating: Number(rating),
      isActive: isActive !== false && String(isActive).toLowerCase() !== "false",
      trackInventory: trackInventory !== false && String(trackInventory).toLowerCase() !== "false",
      image,
    });

    return res.status(201).json({
      success: true,
      message: "Product created successfully",
      data: product,
    });
  } catch (error) {
    console.error("Product creation failed:", error?.name || "database error");
    return res.status(500).json({
      success: false,
      message: "Unable to create product",
    });
  }
};

const createGetProductsHandler = ({ ProductModel = Product } = {}) => async (req, res) => {
  try {
    const storedProducts = await ProductModel.find();

    if (storedProducts.length > 0) {
      return res.status(200).json({
        message: "Products fetched successfully",
        products: storedProducts,
      });
    }

    // Empty production catalogs stay empty. The legacy demo catalog below is
    // intentionally unreachable so a missing database cannot become fake stock.
    return res.status(200).json({
      message: "Products fetched successfully",
      products: [],
    });

    /* Legacy demo catalog disabled: production must never serve hardcoded products.
    const products = [
      {



        _id: "1",



        productName: "Wheat Bread",



        description: "Fresh whole wheat bread",



        price: 160,



        rating: 4.9,



        category: "Bread",



        image:

"/images/products/wheat-bread.png",



      },



      {



        _id: "2",



        productName: "White Bread",



        description: "Fresh soft white bread",



        price: 110,



        rating: 4.8,



        category: "Bread",



        image:



          "/images/products/white-bread.png",


      },
    ];

    res.status(200).json({
      message: "Products fetched successfully",
      products,
    });
    */
  } catch (error) {
    console.error("Product catalog query failed:", error?.name || "database error");
    res.status(503).json({
      message: "Product catalog is temporarily unavailable",
      products: [],
    });
  }
};

const getProducts = createGetProductsHandler();

module.exports = {
  createProduct,
  createGetProductsHandler,
  getProducts,
};
